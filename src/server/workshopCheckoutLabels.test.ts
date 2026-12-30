import { testSpoolReceipt } from '../../test/helpers/workshopCheckoutFixture';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { checkoutFixture, checkoutActor as actor, labelOnlyBarcode, legacyLabelBarcode } from '../../test/helpers/workshopCheckoutFixture';
import { productionOrderId, importProductionOrders } from './workshopProduction';
import { productionMetrics, PRODUCTION_ORDERS, productionDay } from '../lib/workshopProduction';
import { labelCheckoutManifest } from './workshopCheckoutLabels';
const claimToken = 'c'.repeat(64);
const scan = (f: Awaited<ReturnType<typeof checkoutFixture>>, code: string, requestId = randomUUID()) => f.service.scan(actor, { code, stationId: f.paired.stationId, printer: 'Térmica USB', requestId });
const source = (f: Awaited<ReturnType<typeof checkoutFixture>>, code: string) => f.docs.get(PRODUCTION_ORDERS + '/' + productionOrderId(code)) as any;
async function printed(f: Awaited<ReturnType<typeof checkoutFixture>>, jobId: string) {
  await f.service.next(f.paired.stationId, { claimToken });
  await f.service.start(f.paired.stationId, { id: jobId, claimToken });
  await f.service.finish(f.paired.stationId, { id: jobId, claimToken, outcome: 'accepted', spool: testSpoolReceipt(jobId) });
}
test('etiqueta sem planilha confere cada unidade, embala no painel após o recibo e não inventa design ou prazo', async () => {
  const f = await checkoutFixture(), requestId = randomUUID(), session = await scan(f, labelOnlyBarcode, requestId);
  assert.equal(session.source, 'label'); assert.equal(session.units.length, 2);
  assert.match(session.units[0].title, /Caderno personalizado com foto.*Azul.*FOTO/);
  assert.notEqual(session.units[0].id, session.units[1].id);
  assert.equal((await scan(f, labelOnlyBarcode, requestId)).id, session.id);
  const args = { id: session.id, requestId: randomUUID(), label: session.labels[0] };
  await assert.rejects(() => f.service.print(actor, args), /cada unidade/);
  for (const unit of session.units) await f.service.confirm(actor, { id: session.id, unitId: unit.id });
  const job = await f.service.print(actor, args);
  assert.equal(source(f, labelOnlyBarcode).packedDay, null);
  await printed(f, job.jobId);
  const order = source(f, labelOnlyBarcode);
  assert.equal(order.imported, false); assert.equal(order.dueDay, null); assert.equal(order.productionComplete, true); assert.equal(typeof order.producedAt, 'number');
  assert.deepEqual(order.required, []); assert.equal(order.shippedDay, order.packedDay);
  const metrics = productionMetrics([{ ...order, id: session.orderId }], productionDay());
  assert.equal(metrics.packed, 1); assert.equal(metrics.designed, 0); assert.equal(metrics.printed, 0); assert.equal(metrics.missingDates, 0);
  const date = order.packedDay;
  const reprintSession = await scan(f, labelOnlyBarcode);
  assert.equal(reprintSession.status, 'packed');
  const copy = await f.service.print(actor, { ...args, id: reprintSession.id, requestId: randomUUID(), reprint: true });
  await printed(f, copy.jobId);
  assert.equal(source(f, labelOnlyBarcode).packedDay, date);
  await importProductionOrders(f.db, [{ barcode: labelOnlyBarcode, reference: 'Planilha posterior', dueDay: '2026-12-01', units: ['["Caderno com foto",0]', '["Caderno com foto",1]'] }]);
  assert.equal(source(f, labelOnlyBarcode).packedDay, date);
  assert.equal([...f.docs.keys()].filter(path => path === PRODUCTION_ORDERS + '/' + session.orderId).length, 1);
});
test('quantidade ausente bloqueia impressão e edição manual; quantidade relida do PDF libera nova conferência', async () => {
  const f = await checkoutFixture(), session = await scan(f, legacyLabelBarcode);
  assert.equal(session.quantityReview?.length, 1); assert.equal(session.units.length, 0);
  await f.service.password(actor, { password: 'segredo-123', expectedVersion: 0 });
  const grant = await f.service.bypass(actor, { stationId: f.paired.stationId, password: 'segredo-123' });
  await assert.rejects(() => f.service.print(actor, { id: session.id, requestId: randomUUID(), label: session.labels[0], grantId: grant.id }), /quantidades/);
  await assert.rejects(() => f.service.quantities(actor, { id: session.id, items: [{ id: session.quantityReview![0].id, quantity: 3 }] }), /lidas do PDF/);
  await f.service.cancel(actor, { id: session.id });
  const page = f.docs.get(`_staffLabelImports/${f.label.importId}/versions/${f.label.revision}/pages/3`)!;
  (page.label as any).products[0].quantity = 3;
  const next = await scan(f, legacyLabelBarcode);
  assert.equal(next.units.length, 3); assert.equal(next.quantityReview, undefined);
});

test('duplicar a mesma etiqueta não duplica unidades; divergência e códigos parciais não passam', async () => {
  const f = await checkoutFixture();
  const page = `_staffLabelImports/${f.label.importId}/versions/${f.label.revision}/pages/2`;
  f.docs.set(page.replace(/2$/, '4'), { ...f.docs.get(page)! });
  f.docs.set('_staffLabelBarcodeIndex/duplicate', { ...f.label, number: 4, barcode: labelOnlyBarcode });
  const session = await scan(f, labelOnlyBarcode); assert.equal(session.units.length, 2); assert.equal(session.labels.length, 2);
  await f.service.cancel(actor, { id: session.id });
  f.docs.set(page.replace(/2$/, '4'), { state: 'ready', label: { tracking: { barcode: labelOnlyBarcode }, products: [{ sku: 'OUTRO', quantity: 4 }] } });
  await assert.rejects(() => scan(f, labelOnlyBarcode), /diferentes/);
  await assert.rejects(() => scan(f, labelOnlyBarcode.slice(2)), /Nenhum pedido/);
  assert.equal(source(f, labelOnlyBarcode.slice(2)), undefined);
});
test('mudança na etiqueta e importação posterior da planilha invalidam uma conferência avulsa antiga', async () => {
  const f = await checkoutFixture(), session = await scan(f, labelOnlyBarcode);
  for (const unit of session.units) await f.service.confirm(actor, { id: session.id, unitId: unit.id });
  const { jobId } = await f.service.print(actor, { id: session.id, requestId: randomUUID(), label: session.labels[0] });
  await f.service.next(f.paired.stationId, { claimToken });
  const path = `_staffLabelImports/${f.label.importId}/versions/${f.label.revision}/pages/2`;
  f.docs.set(path, { state: 'ready', label: { tracking: { barcode: labelOnlyBarcode }, products: [{ sku: 'FOTO', quantity: 3 }] } });
  await assert.rejects(() => f.service.start(f.paired.stationId, { id: jobId, claimToken }), /produtos da etiqueta mudaram/);
  assert.equal(source(f, labelOnlyBarcode).packedDay, null);
  const g = await checkoutFixture(), old = await scan(g, labelOnlyBarcode);
  await importProductionOrders(g.db, [{ barcode: labelOnlyBarcode, reference: 'P', dueDay: null, units: ['["modelo",0]'] }]);
  await assert.rejects(() => g.service.confirm(actor, { id: old.id, unitId: old.units[0].id }), /itens deste pedido mudaram/);
});
test('etiquetas excluídas, de revisão antiga ou sem importação pronta não criam pedido avulso', async () => {
  for (const mode of ['excluded', 'revision', 'uploading']) {
    const f = await checkoutFixture();
    if (mode === 'excluded') f.docs.get(`_staffLabelImports/${f.label.importId}/versions/${f.label.revision}/pages/2`)!.excluded = true;
    else f.docs.get('_staffLabelImports/' + f.label.importId)![mode === 'revision' ? 'revision' : 'state'] = mode === 'revision' ? 'd'.repeat(32) : 'uploading';
    await assert.rejects(() => scan(f, labelOnlyBarcode), /Nenhum pedido/);
    assert.equal(source(f, labelOnlyBarcode), undefined);
  }
});
test('alertas de leitura exigem revisão e a soma das unidades é limitada', () => {
  assert.equal(labelCheckoutManifest({ products: [{ sku: 'A', quantity: 2 }], warning: 'Total divergente' }).reviewed, false);
  assert.equal(labelCheckoutManifest({ products: [] }).reviewed, false);
  assert.throws(() => labelCheckoutManifest({ products: [{ sku: 'A', quantity: 1000 }, { sku: 'B', quantity: 1 }] }), /1.000/);
});
test('prévia na própria tela usa o PDF individual ativo, exige sessão/etiqueta correspondentes e não imprime', async () => {
  const f = await checkoutFixture(), session = await scan(f, labelOnlyBarcode);
  const result = await f.service.preview(actor, { id: session.id, label: session.labels[0] });
  assert.match(result.url, /\/2.pdf\?generation=123/);
  assert.equal([...f.docs.keys()].filter(path => path.startsWith('_workshopPrintJobs/')).length, 0);
  assert.equal(source(f, labelOnlyBarcode).packedDay, null);
  await assert.rejects(() => f.service.preview({ uid: 'outro', admin: true } as any, { id: session.id, label: session.labels[0] }), /não encontrada/);
  await assert.rejects(() => f.service.preview(actor, { id: session.id, label: { ...session.labels[0], number: 1 } }), /não pertence/);
  f.docs.get(`_staffLabelImports/${f.label.importId}/versions/${f.label.revision}/pages/2`)!.excluded = true;
  await assert.rejects(() => f.service.preview(actor, { id: session.id, label: session.labels[0] }), /excluída/);
});

test('contagem absoluta verifica somente o grupo correspondente, aceita redução e exige versão atual', async () => {
  const f = await checkoutFixture();
  const page = f.docs.get(`_staffLabelImports/${f.label.importId}/versions/${f.label.revision}/pages/2`)!;
  (page.label as { products: unknown[] }).products.push({ sku: 'FOTO', description: 'Caderno personalizado com foto', variation: 'Verde', quantity: 1 });
  const session = await scan(f, labelOnlyBarcode);
  const azul = session.units.find(unit => unit.title.includes('Azul'))!, verde = session.units.find(unit => unit.title.includes('Verde'))!;
  const change = (unitId: string, quantity: number, version = f.current(session.id).version) => f.service.verifyQuantity(actor, { id: session.id, unitId, quantity, version });
  const one = await change(azul.id, 1);
  assert.equal(one.confirmed.length, 1);
  await assert.rejects(() => change(azul.id, 3), /entre zero e o total/);
  await assert.rejects(() => change(verde.id, -1), /inválida/);
  await assert.rejects(() => change(verde.id, 1, session.version), /mudou/);
  assert.equal((await change(azul.id, 1, session.version)).version, one.version);
  const two = await change(verde.id, 1);
  assert.equal(two.confirmed.length, 2);
  const reduced = await change(azul.id, 0);
  assert.deepEqual(reduced.confirmed, [verde.id]);
  const args = { id: session.id, requestId: randomUUID(), label: session.labels[0] };
  await assert.rejects(() => f.service.print(actor, args), /cada unidade/);
  await change(azul.id, 2);
  await f.service.print(actor, args);
  await assert.rejects(() => change(azul.id, 0), /não pode mais ser alterada/);
});
test('o total lido do PDF não pode ser substituído pela conferência', async () => {
  const f = await checkoutFixture(), session = await scan(f, labelOnlyBarcode);
  await f.service.confirm(actor, { id: session.id, unitId: session.units[0].id });
  const items = session.labelItems!.map(item => ({ id: item.id, quantity: 3 }));
  await assert.rejects(() => f.service.quantities(actor, { id: session.id, items, correctionVersion: f.current(session.id).version }), /lidas do PDF/);
  assert.equal(f.current(session.id).units.length, 2);
  // A quantity manually saved under the old workflow must not override the PDF.
  await f.service.cancel(actor, { id: session.id });
  const previous = source(f, labelOnlyBarcode).labelCheckout;
  previous.items[0].quantity = 1;
  previous.units = previous.units.slice(0, 1);
  const next = await scan(f, labelOnlyBarcode);
  assert.equal(next.units.length, 2);
});

test('uma única unidade permite impressão sem confirmação e sem senha, mas aguarda recibo', async () => {
  const f = await checkoutFixture();
  const page = f.docs.get(`_staffLabelImports/${f.label.importId}/versions/${f.label.revision}/pages/2`)!;
  (page.label as any).products[0].quantity = 1;
  const operator = { uid: 'operador', admin: false, permissions: ['checkout.operate'] } as any;
  const session = await f.service.scan(operator, { code: labelOnlyBarcode, stationId: f.paired.stationId, printer: 'Térmica USB', requestId: randomUUID() });
  assert.equal(session.units.length, 1); assert.deepEqual(session.confirmed, []);
  const args = { id: session.id, requestId: randomUUID(), label: session.labels[0] };
  const job = await f.service.print(operator, args);
  assert.equal((await f.service.print(operator, args)).jobId, job.jobId);
  assert.equal(source(f, labelOnlyBarcode).packedDay, null);
  await printed(f, job.jobId);
  assert.ok(source(f, labelOnlyBarcode).packedDay);
});
