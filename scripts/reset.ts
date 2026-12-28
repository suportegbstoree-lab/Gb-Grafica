import dotenv from 'dotenv';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import type { DocumentReference, Timestamp } from 'firebase-admin/firestore';
import { getAdminServices, type AdminServices } from '../src/server/firebaseAdmin.js';
import { chunks, concurrent, readLimiter, settled } from './reset-io.js';
import { openResetLog } from './reset-log.js';
import { PRODUCTION_EVENTS, PRODUCTION_ORDERS } from '../src/lib/workshopProduction.js';
import { MANUAL_ORDERS } from '../src/lib/workshopManualOrders.js';
import { CHECKOUT_SESSIONS } from '../src/lib/workshopCheckout.js';
import { MANUAL_DESIGN_SIGNAL, WORKSHOP_RESET_CONTROL } from '../src/lib/workshopManualMetrics.js';
import { labelCollections, storagePrefix } from './reset-test-labels.js';
import { orderCollections, orderArtwork, mixedDocuments } from './reset-test-orders.js';

type Services = Pick<AdminServices, 'db' | 'bucket'>;
type Log = (message: string) => void;
const areas = ['labels', 'orders', 'production', 'workshop'] as const;
type Area = typeof areas[number];
type Scope = { labels: boolean; orders: boolean; production: boolean };
const productionCollections = [
  PRODUCTION_ORDERS, PRODUCTION_EVENTS, MANUAL_ORDERS,
  '_staffPdfBatches', '_staffPdfBatchItems', '_staffDocuments', '_staffDocumentShares', '_staffDocumentMails',
  CHECKOUT_SESSIONS, '_workshopPrintJobs', '_workshopCheckoutLocks', '_workshopCheckoutGrants',
  '_workshopCheckoutAudit', '_workshopPrintPairings',
] as const;
const productionPrefixes = ['staff-pdf-batches/', 'staff-documents/', storagePrefix + 'checkout-print-copies/'];
const stations = '_workshopPrintStations';
const jobs = '_workshopPrintJobs';
const signalPath = PRODUCTION_EVENTS + '/' + MANUAL_DESIGN_SIGNAL;
const resetControlPath = PRODUCTION_EVENTS + '/' + WORKSHOP_RESET_CONTROL;
const terminalPrintStates = new Set(['accepted', 'failed', 'cancelled']);
const usage = `Uso: npm run reset -- --[área] [--outra-área] [--dry-run] [--apply=PROJETO/BANCO/BUCKET]
  --labels      Importações de etiquetas, páginas, índices, histórico e arquivos.
  --orders      Pedidos da loja e dependências; bloqueado se houver movimentação financeira ou logística a preservar.
  --production  Planilhas XLSX/CSV, pedidos manuais, produção, lotes, documentos gerados e checkout da Oficina.
  --workshop    Equivale a --labels --production; preserva bases, moldes, vínculos, categorias e impressoras.
  --dry-run     Apenas prévia (também é o padrão sem --apply). Nunca grava no Firebase.
  --apply=...   Destino exato exibido pela prévia; sem --dry-run, aplica.
  --help        Mostra esta ajuda. Não conecta ao Firebase.
  Log detalhado: ./.personal_infos/reset-logs/reset-{ISO 8601 com fuso}.log`;

export function parseResetArgs(args: readonly string[]) {
  if (!args.length || (args.length === 1 && args[0] === '--help')) return null;
  const selected = new Set<Area>();
  let dryRun = false, target: string | undefined;
  for (const arg of args) {
    if (areas.includes(arg.slice(2) as Area) && arg.startsWith('--')) selected.add(arg.slice(2) as Area);
    else if (arg === '--dry-run' && !dryRun) dryRun = true;
    else if (/^--apply=[^/\s]+\/[^/\s]+\/[^/\s]+$/.test(arg) && !target) target = arg.slice(8);
    else throw new Error(usage);
  }
  if (!selected.size) throw new Error(usage);
  return { selected, target, apply: Boolean(target && !dryRun), scope: {
    labels: selected.has('labels') || selected.has('workshop'),
    orders: selected.has('orders'),
    production: selected.has('production') || selected.has('workshop'),
  } };
}

type Doc = { ref: DocumentReference; exists: boolean; updateTime?: Timestamp; data?: Record<string, unknown>; group: string };
type ObjectVersion = { name: string; generation: string };
type Plan = { docs: Map<string, Doc>; files: Map<string, ObjectVersion>; coupons: DocumentReference[];
  stationUpdates: DocumentReference[]; blockers: Set<string>; sandboxOrders: Set<string>; scope: Scope };
const keyOf = (file: ObjectVersion) => JSON.stringify([file.name, file.generation]);
const paid = (data: Record<string, unknown>) => {
  const values = [data.paymentStatus, data.pagbankStatus, data.providerStatus, data.status, data.fulfillmentStatus]
    .map(value => String(value ?? '').toLowerCase());
  return values.some(value => ['pago', 'paid', 'aprovado', 'approved', 'pagamento_confirmado', 'em_producao',
    'processando', 'pronto_retirada', 'enviado', 'entregue', 'refunded', 'devolvido', 'chargeback'].includes(value)) ||
    Number(data.pagbankRefundedAmountCents ?? data.refundedCents ?? 0) > 0 ||
    Boolean(data.pagbankChargeId || data.chargeId || data.pagbankOrderId || data.pagbankCheckoutId);
};
const parentOrder = (path: string) => path.split('/').slice(0, 2).join('/');

const FIRESTORE_READ_CONCURRENCY = 24;
const FIRESTORE_READ_BATCH = 100;
const FIRESTORE_WRITE_BATCH = 200;
const FIRESTORE_WRITE_CONCURRENCY = 4;
const STORAGE_DELETE_CONCURRENCY = 32;
const safetyFields = ['paymentStatus', 'pagbankStatus', 'providerStatus', 'status', 'fulfillmentStatus',
  'pagbankRefundedAmountCents', 'refundedCents', 'pagbankChargeId', 'chargeId', 'pagbankOrderId', 'pagbankCheckoutId',
  'paymentEnvironment', 'environment', 'providerId', 'phase'];
type Read = ReturnType<typeof readLimiter>;
const safetyGroup = (group: string) => ['orders', '_melhorEnvioLabels', '_pagbankHomologation'].includes(group);
const quiet = () => {};
const newPlan = (scope: Scope): Plan => ({ docs: new Map(), files: new Map(), coupons: [], stationUpdates: [],
  blockers: new Set(), sandboxOrders: new Set(), scope });

/** Traverse every explicit subtree, including parents that exist only because of descendants.
 * BatchGetDocuments avoids downloading PDF/part payloads and reduces round trips, while
 * ListCollectionIds is still necessary to discover arbitrary orphaned subcollections.
 */
async function inspectRoots(db: Services['db'], plan: Plan, roots: DocumentReference[], group: string, read: Read, log: Log, detail: Log) {
  const pending = [...roots], seen = new Set(roots.map(ref => ref.path));
  let done = 0, existing = 0, missing = 0, nextProgress = 500;
  while (done < pending.length) {
    const batch = pending.slice(done, done + FIRESTORE_READ_BATCH);
    const [snapshots, descendants] = await settled([
      read(() => db.getAll(...batch, { fieldMask: safetyGroup(group) ? safetyFields : [] })),
      settled(batch.map(ref => read(() => ref.listCollections()).then(children =>
        settled(children.map(child => read(() => child.listDocuments()))).then(rows => rows.flat())))),
    ] as const);
    // The Admin SDK returns snapshots in request order, but use paths explicitly.
    const byPath = new Map(snapshots.map(snapshot => [snapshot.ref.path, snapshot]));
    for (const ref of batch) {
      const snapshot = byPath.get(ref.path);
      if (!snapshot || (snapshot.exists && !snapshot.updateTime)) throw new Error('Leitura incompleta do Firestore em ' + ref.path);
      const doc = { ref, exists: snapshot.exists, updateTime: snapshot.updateTime,
        data: safetyGroup(group) ? snapshot.data() : undefined, group };
      if (!plan.docs.has(ref.path)) {
        plan.docs.set(ref.path, doc);
        if (doc.exists) existing++; else missing++;
      }
    }
    for (const ref of descendants.flat()) {
      if (!seen.has(ref.path)) { seen.add(ref.path); pending.push(ref); }
    }
    done += batch.length;
    if (done >= nextProgress) {
      log(`  ${group}: ${done}/${pending.length} caminhos encontrados...`);
      nextProgress = done + 500;
    }
  }
  const summary = `${group}: ${existing} documento(s), ${missing} pai(s) órfão(s).`;
  // Individual station groups would flood the terminal; their totals are shown together.
  if (group.startsWith(stations + '/')) detail(summary); else log(summary);
}

async function inspectFirestore({ db }: Services, scope: Scope, log: Log, detail: Log = quiet): Promise<Plan> {
  const plan = newPlan(scope), read = readLimiter(FIRESTORE_READ_CONCURRENCY);
  const collections = new Set<string>([
    ...(scope.labels ? labelCollections : []),
    ...(scope.production ? productionCollections : []),
    ...(scope.orders ? orderCollections : []),
  ]);
  await settled([...collections].map(async name => {
    const refs = await read(() => db.collection(name).listDocuments());
    await inspectRoots(db, plan, refs.filter(ref => ref.path !== resetControlPath), name, read, log, detail);
  }));
  if (scope.orders) {
    const ids = new Set([...plan.docs.values()].filter(doc => [ 'orders', '_orderDocuments', '_trackingJobs', '_melhorEnvioLabels', '_pagbankHomologation', '_salesCouponHolds'].includes(doc.group))
      .map(doc => doc.ref.path.split('/')[1]));
    const mixed = await mixedDocuments(db, ids);
    await settled([...mixed].map(([name, refs]) => inspectRoots(db, plan, refs, name, read, log, detail)));
    plan.coupons = (await db.collection('_salesCoupons').select('used').get()).docs.filter(doc => Number(doc.get('used')) > 0).map(doc => doc.ref);
    // A payment is disposable only when the server's original checkout snapshot
    // explicitly proves it was in sandbox. Legacy/unknown environments fail closed.
    for (const { ref, data } of plan.docs.values()) {
      if (/^orders\/[^/]+\/fiscal\/checkout$/.test(ref.path) && data?.paymentEnvironment === 'sandbox')
        plan.sandboxOrders.add(parentOrder(ref.path));
    }
    for (const { ref, data } of plan.docs.values()) {
      if (!data) continue;
      // A paid, refunded, or provider-backed order must not lose its webhook/financial history.
      // Even an unpaid provider checkout can still be paid after its local record is erased.
      if (ref.path.startsWith('orders/') && ((paid(data) && !plan.sandboxOrders.has(parentOrder(ref.path))) || data.paymentEnvironment === 'production' || (ref.path.includes('/fiscal/') && !['checkout', 'draft'].includes(ref.id))))
        plan.blockers.add(`Pedido com pagamento, sessão do provedor ou documento fiscal a preservar: ${parentOrder(ref.path)}`);
      if (ref.path.startsWith('_melhorEnvioLabels/') && data.environment !== 'sandbox' && (data.providerId || data.phase !== 'none'))
        plan.blockers.add(`Registro de frete externo sem confirmação de sandbox: ${parentOrder(ref.path)}`);
      if (ref.path.startsWith('_pagbankHomologation/') && data.environment === 'production')
        plan.blockers.add(`Evidência de pagamento em produção: ${parentOrder(ref.path)}`);
    }
  }
  if (scope.labels || scope.production) {
    const printJobs = await db.collection(jobs).select('state').get();
    for (const row of printJobs.docs) {
      if (!terminalPrintStates.has(String(row.data().state)))
        plan.blockers.add(`Impressão não concluída ou incerta: ${row.ref.path} (${String(row.data().state ?? 'desconhecido')}). Resolva/cancele antes da limpeza.`);
    }
  }
  if (scope.production) {
    const stationRefs = await read(() => db.collection(stations).listDocuments());
    const before = plan.docs.size;
    // Retain station credentials/settings. Project only the active job and scan queues concurrently.
    await settled(chunks(stationRefs, FIRESTORE_READ_BATCH).map(async refs => {
      const snapshots = await read(() => db.getAll(...refs, { fieldMask: ['activeJobId'] }));
      for (const saved of snapshots) if (saved.data()?.activeJobId != null) plan.stationUpdates.push(saved.ref);
      await settled(refs.map(async station => {
        const queue = await read(() => station.collection('queue').listDocuments());
        await inspectRoots(db, plan, queue, station.path + '/queue', read, quiet, detail);
      }));
    }));
    log(`Filas de ${stationRefs.length} estação(ões): ${plan.docs.size - before} caminho(s).`);
  }
  return plan;
}

async function inspectStorage({ bucket }: Services, scope: Scope, log: Log) {
  const objects = new Map<string, ObjectVersion>();
  const prefixes = new Set<string>([
    ...(scope.labels ? [storagePrefix] : []),
    ...(scope.production ? productionPrefixes.filter(prefix => !scope.labels || !prefix.startsWith(storagePrefix)) : []),
    ...(scope.orders ? ['artworks/'] : []),
  ]);
  await settled([...prefixes].map(async prefix => {
    const [files] = await bucket.getFiles({ prefix, versions: true, ...(prefix === 'artworks/' ? { matchGlob: 'artworks/*/orders/**' } : {}) });
    let count = 0;
    for (const file of files) {
      if (!file.name.startsWith(prefix) || (prefix === 'artworks/' && !orderArtwork.test(file.name))) continue;
      const generation = file.metadata.generation;
      if (typeof generation !== 'string' || !/^[1-9]\d*$/.test(generation))
        throw new Error(`O Storage retornou um objeto sem geração válida: ${file.name}. Nenhum registro foi apagado.`);
      const version = { name: file.name, generation };
      objects.set(keyOf(version), version); count++;
    }
    log(`Storage ${prefix}: ${count} objeto(s)/versão(ões).`);
  }));
  return objects;
}

export async function buildResetPlan(services: Services, scope: Scope, log: Log = console.log, detail: Log = quiet): Promise<Plan> {
  const [plan, files] = await Promise.allSettled([inspectFirestore(services, scope, log, detail), inspectStorage(services, scope, log)]);
  if (plan.status === 'rejected') throw plan.reason;
  if (files.status === 'rejected') throw files.reason;
  plan.value.files = files.value;
  return plan.value;
}

function showPlan(plan: Plan, log: Log, detail: Log) {
  detail('--- Plano: documentos (caminhos exatos, sem conteúdo) ---');
  for (const { ref, exists } of [...plan.docs.values()].sort((a, b) => a.ref.path.localeCompare(b.ref.path))) detail(`  ${exists ? 'Excluir' : 'Varrer pai órfão'} ${ref.path}`);
  detail('--- Plano: arquivos e versões ---');
  for (const { name, generation } of [...plan.files.values()].sort((a, b) => a.name.localeCompare(b.name) || a.generation.localeCompare(b.generation))) detail(`  Excluir ${name} (geração ${generation})`);
  for (const ref of plan.coupons) detail(`  Zerar used em ${ref.path}`);
  for (const ref of plan.stationUpdates) detail(`  Limpar activeJobId em ${ref.path} (preserva pareamento)`);
  if (plan.scope.labels || plan.scope.production) detail(`  Atualizar sinais ${signalPath} e ${resetControlPath} (invalidar dados locais do escopo)`);
  log(`Total: ${[...plan.docs.values()].filter(doc => doc.exists).length} documentos; ${plan.files.size} versões de arquivos; ${plan.coupons.length} cupons; ${plan.stationUpdates.length} estações.`);
  log('Preservados: bases e arquivos de bases, moldes, vínculos permanentes, categorias, fontes, contas, cargos, produtos e configurações das impressoras.');
  if (!plan.scope.orders) log('Pedidos, pagamentos e fretes da loja estão fora do escopo.');
  if (!plan.scope.production) log('Histórico e lotes de produção estão fora do escopo.');
  if (plan.sandboxOrders.size) log(`Pedidos com ambiente sandbox comprovado: ${plan.sandboxOrders.size}.`);
  if (plan.blockers.size) {
    log(`BLOQUEADO: ${plan.blockers.size} impedimento(s); nenhuma área será alterada. Consulte o log detalhado.`);
    for (const item of plan.blockers) detail('  ' + item);
  }
}
async function applyPlan(services: Services, plan: Plan, log: Log, detail: Log, flush: () => void) {
  if (plan.blockers.size) throw new Error('Limpeza bloqueada na prévia. Nenhuma alteração foi feita.');
  const { db, bucket } = services;
  // Check the entire plan again immediately before destructive work. The system must remain idle.
  log('Conferindo novamente o plano antes de excluir...');
  const fresh = await buildResetPlan(services, plan.scope, quiet);
  if (fresh.blockers.size || [...fresh.docs.values()].some(doc => {
      const saved = plan.docs.get(doc.ref.path);
      return !saved || (doc.exists && (!saved.exists || !doc.updateTime?.isEqual(saved.updateTime!)));
    }) || [...fresh.files.keys()].some(key => !plan.files.has(key)) ||
      fresh.coupons.some(ref => !plan.coupons.some(saved => saved.path === ref.path)) ||
      fresh.stationUpdates.some(ref => !plan.stationUpdates.some(saved => saved.path === ref.path))) {
    for (const blocker of fresh.blockers) detail('Impedimento na segunda verificação: ' + blocker);
    throw new Error('Os dados mudaram desde a prévia. Nenhuma alteração foi feita; pare as escritas e rode novamente.');
  }
  // Parent first to stop readers. Missing parents are not documents; removing their
  // descendants removes the orphan, without spending a redundant delete write.
  const byDepth = new Map<number, Doc[]>();
  for (const item of fresh.docs.values()) {
    if (!item.exists) { detail('Pai órfão (sem gravação própria): ' + item.ref.path); continue; }
    const depth = item.ref.path.split('/').length;
    if (!byDepth.has(depth)) byDepth.set(depth, []);
    byDepth.get(depth)!.push(item);
  }
  const totalDocs = [...byDepth.values()].reduce((total, docs) => total + docs.length, 0);
  let completed = 0, lastProgress = 0;
  const progress = (count: number) => {
    completed += count;
    if (completed - lastProgress >= 200 || completed === totalDocs) {
      log(`Firestore: ${completed}/${totalDocs}`); lastProgress = completed;
    }
  };
  detail('--- Aplicação: resultados ---');
  log(`Firestore: 0/${totalDocs}`);
  for (const depth of [...byDepth.keys()].sort((a, b) => a - b)) {
    const docs = byDepth.get(depth)!;
    // Never bulk-delete financial orders. Recheck payment/sandbox inside the
    // transaction before any other root at this level is removed.
    const orderRoots = docs.filter(doc => depth === 2 && doc.ref.path.startsWith('orders/'));
    await concurrent(orderRoots, 12, async ({ ref, updateTime }) => {
      try {
        await db.runTransaction(async tx => {
          const snapshot = await tx.get(ref), current = snapshot.data();
          if (!snapshot.exists || (snapshot.updateTime && !snapshot.updateTime.isEqual(updateTime!)))
            throw new Error('Pedido alterado durante a limpeza: ' + ref.path);
          if (current && paid(current)) {
            const fiscal = (await tx.get(ref.collection('fiscal').doc('checkout'))).data();
            if (!plan.sandboxOrders.has(ref.path) || fiscal?.paymentEnvironment !== 'sandbox')
              throw new Error('Pagamento ou sessão externa detectada durante a limpeza: ' + ref.path);
          }
          tx.delete(ref);
        });
        detail('Excluído Firestore: ' + ref.path); progress(1);
      } catch (error) { detail('Falha Firestore: ' + ref.path); throw error; }
    });
    const regular = docs.filter(doc => !(depth === 2 && doc.ref.path.startsWith('orders/')));
    await concurrent(chunks(regular, FIRESTORE_WRITE_BATCH), FIRESTORE_WRITE_CONCURRENCY, async group => {
      const batch = db.batch();
      for (const doc of group) batch.delete(doc.ref, { lastUpdateTime: doc.updateTime! });
      try {
        await batch.commit();
        for (const doc of group) detail('Excluído Firestore: ' + doc.ref.path);
        progress(group.length);
      } catch (error) {
        for (const doc of group) detail('Lote Firestore sem confirmação: ' + doc.ref.path);
        throw error;
      }
    });
    flush();
  }
  // Do not enumerate Storage redundantly in a verification that only checks Firestore.
  log('Verificando documentos e subcoleções restantes...');
  const afterDocs = await inspectFirestore(services, plan.scope, quiet);
  if (afterDocs.docs.size || afterDocs.blockers.size) {
    for (const path of afterDocs.docs.keys()) detail('Firestore restante: ' + path);
    for (const blocker of afterDocs.blockers) detail('Impedimento: ' + blocker);
    throw new Error('Ainda há registros no Firestore ou operações simultâneas. Arquivos não foram removidos; rode a prévia novamente.');
  }
  await concurrent(plan.stationUpdates, 12, async ref => {
    await db.runTransaction(async tx => {
      const current = await tx.get(ref);
      if (current.exists && current.data()?.activeJobId != null) tx.update(ref, { activeJobId: null });
    });
    detail('Verificado/limpo activeJobId: ' + ref.path);
  });
  await concurrent(plan.coupons, 12, async ref => {
    await db.runTransaction(async tx => {
      const current = await tx.get(ref);
      if (current.exists && Number(current.data()?.used) > 0) tx.update(ref, { used: 0 });
    });
    detail('Verificado/zerado used: ' + ref.path);
  });
  let fileDone = 0;
  const files = [...fresh.files.values()];
  log(`Storage: 0/${files.length}`);
  await concurrent(files, STORAGE_DELETE_CONCURRENCY, async ({ name, generation }) => {
    try {
      await bucket.file(name, { generation }).delete({ ignoreNotFound: true });
      detail(`Exclusão Storage confirmada: ${name} (geração ${generation})`);
      if (++fileDone % 200 === 0 || fileDone === files.length) log(`Storage: ${fileDone}/${files.length}`);
    } catch (error) {
      detail(`Falha Storage: ${name} (geração ${generation})`);
      throw error;
    }
  });
  flush();
  log('Verificando o estado final...');
  const remaining = await buildResetPlan(services, plan.scope, quiet);
  if (remaining.docs.size || remaining.files.size || remaining.coupons.length || remaining.stationUpdates.length || remaining.blockers.size) {
    detail('--- Dados restantes encontrados na verificação final ---');
    showPlan(remaining, detail, detail);
    throw new Error('Ainda há dados no escopo da limpeza. Confira escritas simultâneas e rode a prévia novamente.');
  }
  if (plan.scope.labels || plan.scope.production) {
    const revision = randomUUID();
    await db.runTransaction(async tx => {
      tx.set(db.collection(PRODUCTION_EVENTS).doc(MANUAL_DESIGN_SIGNAL), {
        state: 'manual-designs', revision,
        ...(plan.scope.labels ? { labelsRevision: revision } : {}),
      }, { merge: true });
      tx.set(db.collection(PRODUCTION_EVENTS).doc(WORKSHOP_RESET_CONTROL), {
        ...(plan.scope.labels ? { labelsResetId: revision } : {}),
        ...(plan.scope.production ? { workspaceResetId: revision } : {}),
      }, { merge: true });
    });
  }
  log('Limpeza verificada no Firestore e no Storage.');
}

export async function runReset(args: string[], provider = getAdminServices, stdout: Log = console.log,
  options: { logDirectory?: string } = {}) {
  const parsed = parseResetArgs(args);
  if (!parsed) { stdout(usage); return; }
  const started = performance.now();
  const audit = openResetLog(options.logDirectory);
  const log: Log = message => { audit.write(message); stdout(message); };
  try {
    log('Log detalhado: ' + audit.displayPath);
    dotenv.config({ path: ['.env.local', '.env'], quiet: true });
    const services = provider();
    const { projectId } = services.app.options, { databaseId } = services.db, { name } = services.bucket;
    if (!projectId || !databaseId || !name) throw new Error('Não foi possível identificar projeto, banco e bucket do Firebase.');
    const target = [projectId, databaseId, name].join('/');
    if (parsed.target && parsed.target !== target) throw new Error(`Destino divergente. Firebase configurado em ${target}.`);
    log(`Destino: ${target}\nÁreas: ${[...parsed.selected].join(', ')}\nModo: ${parsed.apply ? 'APLICAÇÃO' : 'PRÉVIA (nenhuma gravação no Firebase)'}`);
    log('Mantenha importações, checkout, agentes de impressão e rotinas de manutenção sem atividade durante a aplicação.');
    const plan = await buildResetPlan(services, parsed.scope, log, audit.write);
    showPlan(plan, log, audit.write);
    audit.flush(); // Persist the complete plan before the first remote write.
    if (parsed.apply) await applyPlan(services, plan, log, audit.write, audit.flush);
    else if (!plan.blockers.size) log(`Para aplicar: npm run reset -- ${[...parsed.selected].map(area => '--' + area).join(' ')} --apply=${target}`);
    else log('Prévia bloqueada. Não execute a aplicação com essas áreas até resolver as pendências.');
    audit.write(parsed.apply ? 'RESULTADO: APLICAÇÃO VERIFICADA' : plan.blockers.size ? 'RESULTADO: PRÉVIA BLOQUEADA (nenhuma gravação no Firebase)' : 'RESULTADO: PRÉVIA (nenhuma gravação no Firebase)');
  } catch (error) {
    audit.write('RESULTADO: FALHA — ' + (error instanceof Error ? error.message : String(error)));
    throw error;
  } finally {
    try { log(`Tempo total: ${((performance.now() - started) / 1000).toFixed(2)} s`); }
    finally { audit.close(); }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void runReset(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Falha na limpeza.');
    process.exitCode = 1;
  });
}
