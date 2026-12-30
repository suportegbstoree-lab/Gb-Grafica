import assert from 'node:assert/strict';
import test from 'node:test';
import { resetLabelData, runLabelReset } from '../../scripts/reset-test-labels.js';
import { memoryFirestore } from '../../test/helpers/memoryFirestore.js';
import { readManualDesignMetrics } from './workshopManualMetrics.js';
import { productionOrderId } from './workshopProduction.js';
import type { AdminServices } from './firebaseAdmin.js';

const importId = 'a'.repeat(64), revision = 'b'.repeat(32), barcode = 'BR123456789012A';
const root = `_staffLabelImports/${importId}`, page = `${root}/versions/${revision}/pages/1`;
const prefix = 'staff-label-imports/';
const firstPdf = `${prefix}${importId}/${revision}/1.pdf`;
const quiet = () => {};

function fixture() {
  const memory = memoryFirestore([
    [root, { state: 'ready', revision, protected: true }],
    [page, { state: 'ready', number: 1, label: { tracking: { barcode } } }],
    [page + '/parts/1', { bytes: 'pendente' }],
    [`${root}/versions/old/pages/2`, { state: 'pending' }],
    [`${root}/versions/${revision}/exports/excluded-1/files/complete`, { path: 'catalog/protected.pdf' }],
    ['_staffLabelImports/orphan/versions/missing/pages/missing/parts/1', { bytes: 'orfao' }],
    ['_staffLabelBarcodeIndex/index', { barcode, importId, revision, number: 1 }],
    ['_staffLabelBarcodeIndex/orphan/receipts/old', {}],
    ['_staffLabelImportHistory/removed', { importId: 'antigo' }],
    ['_staffLabelCategories/category', { name: 'Cadernetas' }],
    ['_staffLabelCategoryNames/name', { categoryId: 'category' }],
    ['_staffLabelProductCategories/sku', { categoryId: 'category' }],
    ['_staffLabelBaseBindings/sku', { baseId: 'base' }],
    ['_staffLabelSettings/retention', { retentionDays: 30, version: 2 }],
    ['_staffPdfBases/base', { name: 'Base.pdf' }],
    ['_staffPdfLayouts/mold', { name: 'Molde' }],
    ['_staffPdfBatches/batch/items/item', { status: 'ready' }],
    ['_staffDocuments/document', { name: 'Arte pronta' }],
    ['_workshopProductionOrders/' + productionOrderId(barcode), { barcode, imported: false, packedDay: '2026-12-04' }],
    ['_workshopProductionEvents/consolidated', { state: 'applied' }],
    ['_workshopManualOrders/historical', { barcode: 'OUTRO', completedAt: Date.parse('2026-12-03T15:00Z') }],
    ['_workshopCheckoutSessions/checking', { status: 'checking' }],
    ['_workshopPrintStations/station', { authDigest: 'preservado', enabled: true }],
    ['_workshopCheckoutSettings/main', { digest: 'preservado' }],
    ['orders/GB-TESTE', { paymentStatus: 'pago' }],
    ['_melhorEnvioLabels/GB-TESTE', { status: 'ready' }],
    ['anuncios/product', { nome: 'Produto' }],
  ]);
  const objects = new Map([
    [`${firstPdf}@12`, { name: firstPdf, generation: '12' }],
    [`${firstPdf}@13`, { name: firstPdf, generation: '13' }],
    ['excluded@14', { name: `${prefix}${importId}/${revision}/exports/excluded-1/complete.pdf`, generation: '14' }],
    ['orphan@15', { name: prefix + 'orphan/revision/2.pdf', generation: '15' }],
    ['catalog@16', { name: 'catalog/protected.pdf', generation: '16' }],
    ['artwork@17', { name: 'artworks/user/orders/GB-TESTE/art.pdf', generation: '17' }],
    ['other@18', { name: 'staff-label-imports-other/keep.pdf', generation: '18' }],
  ]);
  const deletions: string[] = [];
  const bucket = {
    name: 'test-bucket',
    async getFiles(options: { prefix: string; versions: boolean }) {
      assert.equal(options.prefix, prefix); assert.equal(options.versions, true);
      // Return unrelated objects too so the reset must enforce its prefix itself.
      return [[...objects.values()].map(({ name, generation }) => ({ name, metadata: { generation } }))];
    },
    file(name: string, { generation }: { generation: string }) {
      assert.ok(name.startsWith(prefix)); assert.match(generation, /^[1-9]\d*$/);
      return { async delete(options: { ignoreNotFound: boolean }) {
        assert.equal(options.ignoreNotFound, true); deletions.push(name + '@' + generation);
        for (const [key, value] of objects) if (value.name === name && value.generation === generation) objects.delete(key);
      } };
    },
  } as unknown as AdminServices['bucket'];
  return { ...memory, objects, bucket, deletions };
}

test('prévia não escreve; aplicação remove etiquetas, versões, partes, índices e PDFs órfãos e preserva catálogo e históricos de negócio', async () => {
  const f = fixture(), saved = structuredClone([...f.docs]), stored = structuredClone([...f.objects]), output: string[] = [];
  await resetLabelData(f, false, line => output.push(line));
  assert.deepEqual([...f.docs], saved); assert.deepEqual([...f.objects], stored); assert.equal(f.deletions.length, 0);
  assert.ok(output.includes('_staffLabelImports: 1 no nível principal, 5 em subcoleções, 6 pais sem documento'));
  assert.ok(output.includes('Objetos e versões de PDFs de etiquetas no Storage: 4'));
  const keep = saved.filter(([path]) => !/^_(staffLabelImports|staffLabelBarcodeIndex|staffLabelImportHistory)\//.test(path));
  await resetLabelData(f, true, quiet);
  for (const [path, data] of keep) assert.deepEqual(f.docs.get(path), data, path);
  assert.deepEqual([...f.docs.keys()].sort(), [...keep.map(([path]) => path), '_workshopProductionEvents/manual-designs'].sort());
  assert.deepEqual([...f.objects.keys()], ['catalog@16', 'artwork@17', 'other@18']);
  assert.equal(f.deletions.length, 4);
  await resetLabelData(f, true, quiet); assert.equal(f.deletions.length, 4);
});

test('limpeza invalida o cache das etiquetas ativas sem zerar o histórico dos designs feitos', async () => {
  const packed = fixture();
  assert.equal((await readManualDesignMetrics(packed.db, '2026-12-04')).pending, 0);
  const f = fixture();
  f.docs.get('_workshopProductionOrders/' + productionOrderId(barcode))!.packedDay = null;
  assert.equal((await readManualDesignMetrics(f.db, '2026-12-04')).pending, 1);
  await resetLabelData(f, true, quiet);
  assert.equal((await readManualDesignMetrics(f.db, '2026-12-04')).pending, 0);
  assert.ok(f.docs.has('_workshopManualOrders/historical'));
});

test('se o Firestore não apagar um documento, a verificação falha antes de apagar seus PDFs', async () => {
  const f = fixture(), collection = f.db.collection.bind(f.db), imports = collection('_staffLabelImports');
  const list = imports.listDocuments.bind(imports);
  test.mock.method(imports, 'listDocuments', async () => {
    const refs = await list(); const target = refs.find(ref => ref.id === importId);
    if (target) target.delete = async () => ({}) as Awaited<ReturnType<typeof target.delete>>;
    return refs;
  });
  test.mock.method(f.db, 'collection', name => name === '_staffLabelImports' ? imports : collection(name));
  await assert.rejects(resetLabelData(f, true, quiet), /Ainda há registros em _staffLabelImports/);
  assert.equal(f.deletions.length, 0); assert.equal(f.objects.size, 7);
  assert.ok(f.docs.has('_staffLabelBarcodeIndex/index'));
});

test('erro no Storage interrompe a limpeza e uma nova execução retoma mesmo sem cabeçalhos no Firestore', async () => {
  const f = fixture();
  const fail = test.mock.method(f.bucket, 'file', () => ({ delete: async () => { throw new Error('Storage indisponível'); } }) as any);
  await assert.rejects(resetLabelData(f, true, quiet), /Storage indisponível/);
  assert.equal(f.docs.has(root), false); assert.equal(f.objects.size, 7);
  fail.mock.restore();
  await resetLabelData(f, true, quiet);
  assert.equal(f.objects.size, 3);
});

test('objetos sem geração abortam antes de qualquer exclusão', async () => {
  const f = fixture(), saved = structuredClone([...f.docs]);
  test.mock.method(f.bucket, 'getFiles', async () => [[{ name: firstPdf, metadata: {} }]] as any);
  await assert.rejects(resetLabelData(f, true, quiet), /sem geração válida/);
  assert.deepEqual([...f.docs], saved); assert.equal(f.deletions.length, 0);
});

test('nova versão simultânea não é apagada pelo plano antigo e impede um falso sucesso', async () => {
  const f = fixture(), file = f.bucket.file.bind(f.bucket); let replaced = false;
  test.mock.method(f.bucket, 'file', (name, options) => {
    const ref = file(name, options);
    return { delete: async (input: any) => {
      await ref.delete(input);
      if (!replaced) { replaced = true; f.objects.set('new@99', { name: firstPdf, generation: '99' }); }
    } } as any;
  });
  await assert.rejects(resetLabelData(f, true, quiet), /Ainda há PDFs ou versões/);
  assert.ok(f.objects.has('new@99')); assert.equal(f.deletions.includes(firstPdf + '@99'), false);
  await resetLabelData(f, true, quiet); assert.equal(f.objects.has('new@99'), false);
});

test('CLI exige destino exato e ajuda/argumentos inválidos não inicializam o Firebase', async () => {
  const f = fixture(); Object.defineProperty(f.db, 'databaseId', { value: 'test-db' });
  const provider = () => ({ ...f, app: { options: { projectId: 'test-project' } } } as unknown as AdminServices);
  const unavailable = () => { throw new Error('Não deve inicializar Firebase'); };
  await runLabelReset(['--help'], unavailable, quiet);
  for (const args of [['--apply'], ['--force'], ['--apply=a/b/c', '--help'], ['--apply=a/b/c/d']])
    await assert.rejects(runLabelReset(args, unavailable, quiet), /Uso: npm run labels:reset/);
  const saved = structuredClone([...f.docs]);
  await assert.rejects(runLabelReset(['--apply=other/test-db/test-bucket'], provider, quiet), /Destino divergente/);
  assert.deepEqual([...f.docs], saved); assert.equal(f.deletions.length, 0);
  const output: string[] = []; await runLabelReset([], provider, line => output.push(line));
  assert.ok(output.includes('Para apagar as etiquetas deste destino: npm run labels:reset -- --apply=test-project/test-db/test-bucket'));
  assert.deepEqual([...f.docs], saved);
  await runLabelReset(['--apply=test-project/test-db/test-bucket'], provider, quiet);
  assert.equal(f.deletions.length, 4);
});
