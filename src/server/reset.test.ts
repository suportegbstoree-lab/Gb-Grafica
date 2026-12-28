import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Timestamp } from 'firebase-admin/firestore';
import { openResetLog, resetTimestamp } from '../../scripts/reset-log.js';
import { parseResetArgs, runReset as runResetCommand } from '../../scripts/reset.js';
import { memoryFirestore } from '../../test/helpers/memoryFirestore.js';
import type { AdminServices } from './firebaseAdmin.js';

const target = 'test-project/test-db/test-bucket';
const apply = '--apply=' + target;
const log = () => {};
const logs = mkdtempSync(join(tmpdir(), 'gb-reset-'));
after(() => rmSync(logs, { recursive: true, force: true }));
const runReset = (args: string[], provider: Parameters<typeof runResetCommand>[1], stdout: (line: string) => void) =>
  runResetCommand(args, provider, stdout, { logDirectory: logs });
const auditOf = (lines: string[]) => readFileSync(lines.find(line => line.startsWith('Log detalhado: '))!.slice('Log detalhado: '.length), 'utf8');
const marker = '_workshopProductionEvents/reset-control';
const signal = '_workshopProductionEvents/manual-designs';

function fixture(extra: [string, Record<string, unknown>][] = []) {
  const data: [string, Record<string, unknown>][] = [
    ['_staffLabelImports/import/versions/revision/pages/1/parts/1', { bytes: 'orphan' }],
    ['_staffLabelBarcodeIndex/index', {}], ['_staffLabelImportHistory/old', {}],
    ['_workshopProductionOrders/late', { open: true, dueDay: '2026-12-01' }],
    ['_workshopManualOrders/worksheet', { worksheetPending: true, worksheet: { sourceId: 'old' } }],
    ['_workshopProductionEvents/ev', { state: 'pending' }],
    [marker, { workspaceResetId: 'old-workspace', labelsResetId: 'old-labels' }],
    ['_staffPdfBatches/batch', {}], ['_staffPdfBatchItems/item', {}],
    ['_staffDocuments/art', {}], ['_staffDocumentShares/share', {}], ['_staffDocumentMails/mail', {}],
    ['_workshopCheckoutSessions/session', { status: 'packed' }],
    ['_workshopPrintJobs/job', { state: 'accepted' }],
    ['_workshopCheckoutLocks/lock', {}], ['_workshopCheckoutAudit/audit', {}],
    ['_workshopCheckoutGrants/grant', {}], ['_workshopPrintPairings/pair', {}],
    ['_workshopPrintStations/station', { enabled: true, authDigest: 'token', activeJobId: 'job' }],
    ['_workshopPrintStations/station/queue/old', { jobId: 'job' }],
    ['_workshopPrintStationViews/station', { enabled: true, printers: ['Térmica'] }],
    ['_workshopCheckoutSettings/main', { secret: 'protected' }],
    ['_workshopCheckoutAttempts/user', { attempts: 2 }],
    ['_staffPdfBases/base', {}], ['_staffPdfBaseNames/name', {}], ['_staffPdfLayouts/mold', {}],
    ['_staffPdfSettings/compound-marker', {}], ['_staffPdfSettings/packing-marker', {}],
    ['_staffLabelCategories/category', {}], ['_staffLabelCategoryNames/name', {}],
    ['_staffLabelBaseBindings/sku', {}], ['_staffLabelProductCategories/sku', {}], ['_staffLabelSettings/retention', {}],
    ['_operationsActivity/document', { action: 'document.generated' }],
    ['_workdays/day', {}], ['_staffProfiles/employee', {}], ['anuncios/product', {}], ['config/main', {}],
    ...extra,
  ];
  const { db, docs } = memoryFirestore(data);
  Object.defineProperty(db, 'databaseId', { value: 'test-db' });
  const stats = { reads: [] as number[], writes: [] as number[], listings: 0 };
  const versions = new WeakMap<object, Timestamp>();
  let clock = 0;
  function version(path: string) {
    const data = docs.get(path);
    if (!data) return undefined;
    if (!versions.has(data)) versions.set(data, Timestamp.fromMillis(++clock));
    return versions.get(data);
  }
  (db as any).getAll = async (...args: any[]) => {
    const options = args.pop();
    assert.ok(Array.isArray(options.fieldMask));
    stats.reads.push(args.length);
    return args.map(ref => {
      const data = docs.get(ref.path);
      return { ref, exists: Boolean(data), updateTime: version(ref.path),
        data: () => data && Object.fromEntries(options.fieldMask.filter((field: string) => field in data).map((field: string) => [field, data[field]])) };
    });
  };
  (db as any).batch = () => {
    const deletes: { path: string; stamp: Timestamp }[] = [];
    const batch = {
      delete(ref: { path: string }, precondition: { lastUpdateTime: Timestamp }) {
        deletes.push({ path: ref.path, stamp: precondition.lastUpdateTime }); return batch;
      },
      async commit() {
        stats.writes.push(deletes.length);
        for (const { path, stamp } of deletes) if (!version(path)?.isEqual(stamp)) throw new Error('Precondition failed: ' + path);
        for (const { path } of deletes) docs.delete(path);
        return [];
      },
    };
    return batch;
  };
  const files = new Map([
    ['staff-label-imports/old.pdf@1', { name: 'staff-label-imports/old.pdf', generation: '1' }],
    ['staff-label-imports/old.pdf@2', { name: 'staff-label-imports/old.pdf', generation: '2' }],
    ['staff-label-imports/checkout-print-copies/old.pdf@3', { name: 'staff-label-imports/checkout-print-copies/old.pdf', generation: '3' }],
    ['staff-pdf-batches/batch/file.pdf@4', { name: 'staff-pdf-batches/batch/file.pdf', generation: '4' }],
    ['staff-documents/user/art/document.pdf@5', { name: 'staff-documents/user/art/document.pdf', generation: '5' }],
    ['staff-pdf-bases/base/original.pdf@6', { name: 'staff-pdf-bases/base/original.pdf', generation: '6' }],
    ['artworks/user/orders/GB-TESTE/arquivo.pdf@7', { name: 'artworks/user/orders/GB-TESTE/arquivo.pdf', generation: '7' }],
    ['staff-label-imports-other/keep.pdf@8', { name: 'staff-label-imports-other/keep.pdf', generation: '8' }],
    ['catalog/templates/keep.pdf@9', { name: 'catalog/templates/keep.pdf', generation: '9' }],
  ]);
  const deletions: string[] = [];
  const bucket = {
    name: 'test-bucket',
    // Deliberately include unrelated keys, exercising the allowlisted prefix checks.
    async getFiles() { stats.listings++; return [[...files.values()].map(({ name, generation }) => ({ name, metadata: { generation } }))]; },
    file(name: string, { generation }: { generation: string }) {
      return { async delete() { deletions.push(name + '@' + generation); files.delete(name + '@' + generation); } };
    },
  } as unknown as AdminServices['bucket'];
  const provider = () => ({ db, bucket, app: { options: { projectId: 'test-project' } } } as AdminServices);
  return { db, docs, files, deletions, provider, bucket, stats };
}

test('argumentos, destino exato, prévia padrão, --dry-run prevalece sobre --apply e ajuda sem Firebase', async () => {
  assert.deepEqual(parseResetArgs(['--labels', '--orders', '--dry-run', apply])?.scope, { labels: true, orders: true, production: false });
  assert.equal(parseResetArgs(['--workshop', '--labels', apply])?.apply, true);
  const unavailable = () => { throw new Error('Firebase inicializado indevidamente'); };
  await runReset(['--help'], unavailable, log);
  for (const invalid of [['--apply=a/b/c'], ['--all'], ['--labels', '--apply'], ['--labels', '--dry-run', '--dry-run'], ['--labels', '--apply=a/b/c/d']])
    await assert.rejects(runReset(invalid, unavailable, log), /Uso: npm run reset/);
  const f = fixture(), docs = structuredClone([...f.docs]), files = structuredClone([...f.files]);
  await assert.rejects(runReset(['--workshop', '--apply=other/test-db/test-bucket'], f.provider, log), /Destino divergente/);
  const lines: string[] = [];
  await runReset(['--workshop', apply, '--dry-run'], f.provider, line => lines.push(line));
  assert.deepEqual([...f.docs], docs); assert.deepEqual([...f.files], files);
  const audit = auditOf(lines);
  assert.ok(!lines.some(line => line.includes('_workshopProductionOrders/late') || line.includes('staff-label-imports/old.pdf (geração 2)')));
  assert.match(audit, /_workshopProductionOrders\/late/);
  assert.match(audit, /staff-label-imports\/old.pdf \(geração 2\)/);
  assert.match(audit, /activeJobId em _workshopPrintStations\/station/);
  assert.ok(lines.some(line => line.includes('Para aplicar: npm run reset -- --workshop ' + apply)));
});

test('Oficina completa remove importações, atrasados, históricos operacionais e versões órfãs, mantendo venda real e vínculos', async () => {
  const f = fixture([['orders/GB-TESTE', { paymentStatus: 'pago', pagbankChargeId: 'real' }],
    ['orders/GB-TESTE/pagbankEvents/event', { providerStatus: 'PAID' }], ['_melhorEnvioLabels/GB-TESTE', { environment: 'production' }]]);
  const before = structuredClone([...f.docs]);
  await runReset(['--workshop', '--labels', apply], f.provider, log);
  const preserved = before.filter(([path]) => /^(orders\/|_melhorEnvioLabels\/|_staffPdf(?:Bases|BaseNames|Layouts|Settings)\/|_staffLabel(?:Categories|CategoryNames|BaseBindings|ProductCategories|Settings)\/|_workshop(?:CheckoutSettings|CheckoutAttempts|PrintStationViews)\/|_operationsActivity\/|_workdays\/|_staffProfiles\/|anuncios\/|config\/)/.test(path));
  for (const [path, value] of preserved) assert.deepEqual(f.docs.get(path), value, path);
  assert.deepEqual(f.docs.get('_workshopPrintStations/station'), { enabled: true, authDigest: 'token', activeJobId: null });
  assert.deepEqual([...f.docs.keys()].sort(), [...preserved.map(([path]) => path), '_workshopPrintStations/station', marker, signal].sort());
  assert.equal(f.deletions.length, 5);
  assert.equal(f.files.size, 4);
  assert.notEqual(f.docs.get(marker)?.workspaceResetId, 'old-workspace');
  assert.notEqual(f.docs.get(marker)?.labelsResetId, 'old-labels');
  await runReset(['--workshop', apply], f.provider, log);
  assert.equal(f.deletions.length, 5);
});

test('escopos independentes: labels mantém produção e production mantém etiquetas, mas remove cópias de checkout', async () => {
  const a = fixture();
  await runReset(['--labels', apply], a.provider, log);
  assert.ok(a.docs.has('_workshopProductionOrders/late'));
  assert.ok(a.docs.has('_staffPdfBatches/batch'));
  assert.equal(a.docs.get(marker)?.workspaceResetId, 'old-workspace');
  assert.ok(a.files.has('staff-pdf-batches/batch/file.pdf@4'));
  const b = fixture();
  await runReset(['--production', apply], b.provider, log);
  assert.ok(b.docs.has('_staffLabelBarcodeIndex/index'));
  assert.ok(b.files.has('staff-label-imports/old.pdf@1'));
  assert.ok(!b.docs.has('_workshopProductionOrders/late'));
  assert.ok(!b.files.has('staff-label-imports/checkout-print-copies/old.pdf@3'));
  assert.equal(b.docs.get(marker)?.labelsResetId, 'old-labels');
});

test('venda paga, evidência órfã de pagamento, sessão aberta, frete externo ou NF-e bloqueiam todas as áreas selecionadas', async () => {
  const protectedRecords: [string, Record<string, unknown>][] = [
    ['orders/GB-TESTE', { paymentStatus: 'pago' }],
    ['orders/GB-TESTE/pagbankEvents/event', { providerStatus: 'PAID' }],
    ['orders/GB-TESTE', { pagbankCheckoutId: 'CHEC_123', status: 'Pendente' }],
    ['orders/GB-TESTE/fiscal/checkout', { paymentEnvironment: 'production' }],
    ['orders/GB-TESTE/fiscal/authorization', { status: 'authorized' }],
    ['_pagbankHomologation/GB-TESTE', { environment: 'production' }],
    ['_melhorEnvioLabels/GB-TESTE', { phase: 'issued', environment: 'production' }],
  ];
  for (const record of protectedRecords) {
    const f = fixture([record]), saved = structuredClone([...f.docs]), lines: string[] = [];
    await runReset(['--orders', '--workshop', '--dry-run'], f.provider, line => lines.push(line));
    assert.ok(lines.some(line => line.startsWith('BLOQUEADO:')), record[0]);
    await assert.rejects(runReset(['--orders', '--workshop', apply], f.provider, log), /bloqueada/);
    assert.deepEqual([...f.docs], saved); assert.equal(f.deletions.length, 0);
  }
});

test('orders e labels juntos removem dados de teste sem movimentação e preservam operação restante', async () => {
  const f = fixture([
    ['orders/GB-TESTE', { paymentStatus: 'pendente' }],
    ['_salesCoupons/TESTE', { used: 3, name: 'preservado' }],
    ['_checkoutRequests/old', { orderId: 'GB-TESTE' }],
  ]);
  await runReset(['--labels', '--orders', apply], f.provider, log);
  assert.ok(!f.docs.has('orders/GB-TESTE')); assert.ok(!f.docs.has('_checkoutRequests/old'));
  assert.deepEqual(f.docs.get('_salesCoupons/TESTE'), { used: 0, name: 'preservado' });
  assert.ok(f.docs.has('_workshopProductionOrders/late'));
  assert.ok(!f.files.has('artworks/user/orders/GB-TESTE/arquivo.pdf@7'));
});

test('impressões incertas ou em andamento e arquivos sem geração válida abortam antes de qualquer escrita', async () => {
  for (const state of ['queued', 'claimed', 'printing', 'uncertain']) {
    const f = fixture([['_workshopPrintJobs/running', { state }]]), saved = structuredClone([...f.docs]);
    await assert.rejects(runReset(['--workshop', apply], f.provider, log), /bloqueada/);
    assert.deepEqual([...f.docs], saved); assert.equal(f.deletions.length, 0);
  }
  const f = fixture(), saved = structuredClone([...f.docs]);
  f.files.set('invalid', { name: 'staff-documents/user/file.pdf', generation: '' });
  await assert.rejects(runReset(['--workshop', apply], f.provider, log), /sem geração válida/);
  assert.deepEqual([...f.docs], saved); assert.equal(f.deletions.length, 0);
});

test('arquivo criado durante a limpeza é preservado e impede sucesso falso', async () => {
  const f = fixture(), file = f.bucket.file.bind(f.bucket);
  test.mock.method(f.bucket, 'file', (name, options) => {
    const original = file(name, options);
    return { delete: async (value: any) => {
      await original.delete(value);
      f.files.set('new@99', { name: 'staff-label-imports/new.pdf', generation: '99' });
    } } as any;
  });
  await assert.rejects(runReset(['--workshop', apply], f.provider, log), /Ainda há dados/);
  assert.ok(f.files.has('new@99'));
  assert.equal(f.docs.get(marker)?.workspaceResetId, 'old-workspace');
});

test('pedido pago em sandbox comprovado pode ser resetado; frete real ainda bloqueia', async () => {
  const order: [string, Record<string, unknown>][] = [
    ['orders/GB-SBX', { paymentStatus: 'pago', pagbankChargeId: 'sandbox' }],
    ['orders/GB-SBX/fiscal/checkout', { paymentEnvironment: 'sandbox' }],
    ['orders/GB-SBX/pagbankEvents/event', { providerStatus: 'PAID' }],
    ['_melhorEnvioLabels/GB-SBX', { environment: 'sandbox', phase: 'issued' }],
  ];
  const f = fixture(order);
  await runReset(['--orders', apply], f.provider, log);
  assert.ok(!f.docs.has('orders/GB-SBX'));
  assert.ok(!f.docs.has('orders/GB-SBX/fiscal/checkout'));
  const blocked = fixture([...order, ['_melhorEnvioLabels/GB-SBX', { environment: 'production', phase: 'issued' }]]);
  await assert.rejects(runReset(['--orders', apply], blocked.provider, log), /bloqueada/);
  assert.ok(blocked.docs.has('orders/GB-SBX'));
});

test('leituras e escritas em blocos, log completo e terminal resumido', async () => {
  const f = fixture(Array.from({ length: 450 }, (_, index) => [`_workshopProductionOrders/bulk-${index}`, { open: true }]));
  const lines: string[] = [];
  await runReset(['--workshop', apply], f.provider, line => lines.push(line));
  assert.ok(f.stats.reads.some(size => size === 100));
  assert.ok(f.stats.reads.every(size => size <= 100));
  assert.ok(f.stats.reads.length < 100);
  assert.ok(f.stats.writes.some(size => size === 200));
  assert.ok(f.stats.writes.every(size => size <= 200));
  assert.ok(f.stats.writes.length < 10);
  assert.equal(f.stats.listings, 9);
  const audit = auditOf(lines);
  for (let index = 0; index < 450; index++) {
    assert.ok(audit.includes('Excluído Firestore: _workshopProductionOrders/bulk-' + index + '\n'));
  }
  assert.ok(!lines.some(line => line.includes('/bulk-')));
  assert.match(audit, /RESULTADO: APLICAÇÃO VERIFICADA/);
  assert.match(audit, /Exclusão Storage confirmada: staff-label-imports\/old.pdf \(geração 2\)/);
});

test('log ISO 8601 com fuso, sem sobrescrever outra execução', () => {
  const now = new Date('2026-12-27T23:13:14.123Z');
  const stamp = resetTimestamp(now, false);
  assert.match(stamp, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{2}:\d{2}$/);
  assert.equal(Date.parse(stamp), now.getTime());
  assert.match(resetTimestamp(now, true), /^\d{8}T\d{6}\.\d{3}[+-]\d{4}$/);
  const a = openResetLog(logs, now), b = openResetLog(logs, now);
  try {
    assert.notEqual(a.path, b.path);
    a.write('primeira execução'); b.write('segunda execução');
  } finally { a.close(); b.close(); }
  assert.equal(readFileSync(a.path, 'utf8'), 'primeira execução\n');
  assert.equal(readFileSync(b.path, 'utf8'), 'segunda execução\n');
});

test('precondição impede exclusão de documento modificado após a segunda leitura', async () => {
  const f = fixture(), originalBatch = f.db.batch.bind(f.db);
  test.mock.method(f.db, 'batch', () => {
    const batch = originalBatch(), commit = batch.commit.bind(batch);
    batch.commit = async () => {
      f.docs.set('_workshopProductionOrders/late', { open: true, dueDay: '2026-12-28' });
      return commit();
    };
    return batch;
  });
  const lines: string[] = [];
  await assert.rejects(runReset(['--workshop', apply], f.provider, line => lines.push(line)), /Precondition failed/);
  assert.deepEqual(f.docs.get('_workshopProductionOrders/late'), { open: true, dueDay: '2026-12-28' });
  assert.equal(f.deletions.length, 0);
  assert.match(auditOf(lines), /RESULTADO: FALHA/);
});
