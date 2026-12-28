import dotenv from 'dotenv';
import type { CollectionReference, DocumentReference } from 'firebase-admin/firestore';
import { pathToFileURL } from 'node:url';
import { getAdminServices } from '../src/server/firebaseAdmin.js';
import { touchManualDesigns } from '../src/server/workshopManualSignals.js';
import { uploadBatch } from '../src/lib/uploadBatch.js';

export const labelCollections = ['_staffLabelImports', '_staffLabelBarcodeIndex', '_staffLabelImportHistory'] as const;
export const storagePrefix = 'staff-label-imports/';
const usage = 'Uso: npm run labels:reset -- [--apply=PROJETO/BANCO/BUCKET]';
type Services = Pick<ReturnType<typeof getAdminServices>, 'db' | 'bucket'>;

/** Include orphan parents and every revision, without loading all page contents at once. */
async function inspectCollection(collection: CollectionReference) {
  const pending = (await collection.listDocuments()).map(ref => ({ ref, depth: 0 }));
  const counts = { direct: 0, descendants: 0, missing: 0 };
  let offset = 0;
  while (offset < pending.length) {
    const batch = pending.slice(offset, offset + 6); offset += batch.length;
    const results = await Promise.all(batch.map(async ({ ref, depth }) => {
      const [snapshot, children] = await Promise.all([ref.get(), ref.listCollections()]);
      if (snapshot.exists) { if (depth === 0) counts.direct++; else counts.descendants++; }
      else counts.missing++;
      const refs = (await Promise.all(children.map(child => child.listDocuments()))).flat();
      return refs.map(ref => ({ ref, depth: depth + 1 }));
    }));
    pending.push(...results.flat());
  }
  return counts;
}

/** Delete parents first to block readers, then drain descendants with bounded concurrency. */
async function deleteCollectionTree(collection: CollectionReference) {
  const pending: DocumentReference[] = await collection.listDocuments();
  let offset = 0;
  while (offset < pending.length) {
    const batch = pending.slice(offset, offset + 6); offset += batch.length;
    const children = await Promise.allSettled(batch.map(async ref => {
      await ref.delete();
      const collections = await ref.listCollections();
      return (await Promise.all(collections.map(child => child.listDocuments()))).flat();
    }));
    const failure = children.find((result): result is PromiseRejectedResult => result.status === 'rejected');
    if (failure) throw failure.reason;
    for (const result of children) if (result.status === 'fulfilled') pending.push(...result.value);
  }
  // listDocuments includes parents whose only remaining data is in subcollections.
  if ((await collection.listDocuments()).length)
    throw new Error(`Ainda há registros em ${collection.id}. Interrompa as escritas simultâneas e rode a prévia novamente.`);
}

export async function resetLabelData({ db, bucket }: Services, apply: boolean, log = console.log) {
  const collections = labelCollections.map(name => db.collection(name));
  const listFiles = async () => {
    const [files] = await bucket.getFiles({ prefix: storagePrefix, versions: true });
    return files.filter(file => file.name.startsWith(storagePrefix));
  };
  log('Escopo: todas as importações de etiquetas, inclusive abertas e protegidas, seus índices e histórico de importação.');
  for (const collection of collections) {
    const { direct, descendants, missing } = await inspectCollection(collection);
    log(`${collection.id}: ${direct} no nível principal, ${descendants} em subcoleções, ${missing} pais sem documento`);
  }
  const files = await listFiles();
  log(`Objetos e versões de PDFs de etiquetas no Storage: ${files.length}`);
  log('Preservados: categorias, vínculos de produtos/categorias/bases, bases, moldes, retenção, pedidos, produção, embalados e configurações de impressão.');
  if (!apply) return;
  // Validate the complete Storage plan before the first Firestore write.
  const objects = files.map(file => {
    const generation = file.metadata.generation;
    if (typeof generation !== 'string' || !/^[1-9]\d*$/.test(generation))
      throw new Error('O Storage retornou um objeto sem geração válida. Nenhum registro foi apagado.');
    return { name: file.name, generation };
  });
  log('Limpando etiquetas. Mantenha importações e impressão sem atividade até concluir.');
  for (const collection of collections) {
    await deleteCollectionTree(collection);
    log(`${collection.id}: limpeza verificada.`);
  }
  await uploadBatch(objects, async ({ name, generation }) => {
    await bucket.file(name, { generation }).delete({ ignoreNotFound: true });
  }, { concurrency: 6, rollback: async () => undefined });
  for (const collection of collections) {
    if ((await collection.listDocuments()).length)
      throw new Error(`Ainda há registros em ${collection.id}. Interrompa as escritas simultâneas e rode a prévia novamente.`);
  }
  if ((await listFiles()).length)
    throw new Error('Ainda há PDFs ou versões de etiquetas no Storage. Confira as escritas simultâneas e rode a prévia novamente.');
  await db.runTransaction(async tx => { touchManualDesigns(db, tx, true); });
  log('Limpeza das etiquetas verificada no Firestore e no Storage.');
}

export async function runLabelReset(
  args: string[],
  servicesProvider = getAdminServices,
  log = console.log,
) {
  if (args.length === 1 && args[0] === '--help') { log(usage); return; }
  if (args.length > 1 || (args.length === 1 && !/^--apply=[^/]+\/[^/]+\/[^/]+$/.test(args[0]))) throw new Error(usage);
  dotenv.config({ path: ['.env.local', '.env'], quiet: true });
  const services = servicesProvider();
  const target = [services.app.options.projectId, services.db.databaseId, services.bucket.name].join('/');
  if (!services.app.options.projectId || !services.db.databaseId || !services.bucket.name)
    throw new Error('Não foi possível identificar projeto, banco e bucket do Firebase.');
  const apply = args.length === 1;
  if (apply && args[0] !== `--apply=${target}`) throw new Error(`Destino divergente. Firebase configurado em ${target}.`);
  log(`Destino ${target}`);
  await resetLabelData(services, apply, log);
  if (!apply) log(`Para apagar as etiquetas deste destino: npm run labels:reset -- --apply=${target}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void import('./reset.js').then(({ runReset }) => runReset(process.argv[2] === '--help' ? ['--help'] : ['--labels', ...process.argv.slice(2)])).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Falha na limpeza das etiquetas.');
    process.exitCode = 1;
  });
}
