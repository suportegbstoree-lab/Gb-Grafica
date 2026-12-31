import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { PDFArray } from 'pdf-lib';
import type { PackingPrintCopy } from './workshopPackingLabel.js';
import express from 'express';
import { createServer } from 'node:http';
import { checkoutFixture, checkoutActor as actor, testSpoolReceipt, labelOnlyBarcode } from '../../test/helpers/workshopCheckoutFixture';
import { workshopCheckoutRouter, workshopPrintAgentRouter } from './workshopCheckout';
const claimToken = 'c'.repeat(64);

test('tentativa liberada sem unidades conferidas pode confirmar e imprimir mesmo após expirar o prazo antigo', async () => {
  const f = await checkoutFixture(), value = await f.scan(), stationId = f.paired.stationId;
  await f.service.password(actor, { password: 'segredo-retry-123', expectedVersion: 0 });
  const grant = await f.service.bypass(actor, { stationId, password: 'segredo-retry-123' });
  const first = await f.service.print(actor, { id: value.id, requestId: randomUUID(), label: f.label, grantId: grant.id });
  await f.service.next(stationId, { claimToken }); await f.service.start(stationId, { id: first.jobId, claimToken });
  await f.service.finish(stationId, { id: first.jobId, claimToken, outcome: 'uncertain' });
  assert.equal(f.current(value.id).confirmed.length, 0);
  await assert.rejects(() => f.service.confirm(actor, { id: value.id, unitId: value.units[0].id }), /não pode mais ser alterada/);
  await f.service.resolve(actor, { id: value.id, printed: false, reason: 'Nada impresso; fila do Windows vazia' });
  f.advance(16 * 60000); await f.service.heartbeat(stationId, { printers: ['Térmica USB'] });
  await f.service.confirm(actor, { id: value.id, unitId: value.units[0].id });
  await assert.rejects(() => f.service.print(actor, { id: value.id, requestId: randomUUID(), label: f.label }), /Confirme cada unidade/);
  await f.service.confirm(actor, { id: value.id, unitId: value.units[1].id });
  const retry = await f.service.print(actor, { id: value.id, requestId: randomUUID(), label: f.label });
  assert.notEqual(retry.jobId, first.jobId);
  await f.service.next(stationId, { claimToken }); await f.service.start(stationId, { id: retry.jobId, claimToken });
  await f.service.finish(stationId, { id: retry.jobId, claimToken, outcome: 'accepted', spool: testSpoolReceipt(retry.jobId) });
  assert.equal(f.current(value.id).status, 'packed'); assert.ok(f.order().packedDay); assert.equal(f.order().shippedDay, f.order().packedDay);
});

test('tentativa falha expirada pode reenviar com unidades já conferidas; conferência substituída não é retomada', async () => {
  const f = await checkoutFixture(), first = await f.queued(), stationId = f.paired.stationId;
  await f.service.next(stationId, { claimToken }); await f.service.finish(stationId, { id: first.jobId, claimToken, outcome: 'failed' });
  f.advance(11 * 60000); await f.service.heartbeat(stationId, { printers: ['Térmica USB'] });
  const retry = await f.service.print(actor, { id: first.value.id, requestId: randomUUID(), label: f.label });
  assert.notEqual(retry.jobId, first.jobId);
  await f.service.next(stationId, { claimToken }); await f.service.finish(stationId, { id: retry.jobId, claimToken, outcome: 'failed' });
  f.advance(11 * 60000); await f.service.heartbeat(stationId, { printers: ['Térmica USB'] });
  const replacement = await f.scan(); assert.notEqual(replacement.id, first.value.id);
  await assert.rejects(() => f.service.confirm(actor, { id: first.value.id, unitId: first.value.units[0].id }), /não pode mais ser alterada/);
  await assert.rejects(() => f.service.print(actor, { id: first.value.id, requestId: randomUUID(), label: f.label }), /substituída/);
  assert.equal(f.order().packedDay, null);
});

test('duas unidades exigem duas confirmações distintas e a etiqueta individual é vinculada à geração imutável do Firebase', async () => {
  const f = await checkoutFixture(), value = await f.scan();
  assert.equal(value.units.length, 2); assert.equal(value.units[0].title, 'Caderneta Azul');
  const input = { id: value.id, requestId: randomUUID(), label: f.label };
  await assert.rejects(() => f.service.print(actor, { ...input, bypass: true }), /cada unidade/);
  await f.service.confirm(actor, { id: value.id, unitId: value.units[0].id });
  await f.service.confirm(actor, { id: value.id, unitId: value.units[0].id });
  assert.equal(f.current(value.id).confirmed.length, 1);
  await assert.rejects(() => f.service.print(actor, input), /cada unidade/);
  await assert.rejects(() => f.service.confirm(actor, { id: value.id, unitId: 'outro' }), /não pertence/);
  await f.service.confirm(actor, { id: value.id, unitId: value.units[1].id });
  const result = await f.service.print(actor, input);
  const downloaded = f.downloads;
  await f.service.print(actor, input);
  assert.equal(f.downloads, downloaded, 'A recuperação de resposta não baixa novamente');
  assert.equal([...f.docs.keys()].filter(key => key.startsWith('_workshopPrintJobs/')).length, 1);
  const job = f.docs.get('_workshopPrintJobs/' + result.jobId)!;
  assert.equal(job.generation, '123'); assert.equal(job.label, f.current(value.id).labels[0]);
  assert.equal(f.order().packedDay, null);
});

test('aceite conclui produção, embalagem e envio uma vez; reimpressão não duplica contagem/data', async () => {
  const f = await checkoutFixture(), task = await f.queued(), id = f.paired.stationId;
  const next = await f.service.next(id, { claimToken }); assert.equal(next.job?.id, task.jobId);
  assert.equal((await f.service.next(id, { claimToken: 'd'.repeat(64) })).blocked, true);
  const input = { id: task.jobId, claimToken, outcome: 'accepted', spool: testSpoolReceipt(task.jobId) };
  await assert.rejects(() => f.service.finish(id, input), /não foi iniciada/);
  const source = await f.service.file(id, input); assert.equal(new URL(source.url).hostname, 'storage.googleapis.com'); assert.equal(new URL(source.url).searchParams.get('generation'), (f.docs.get('_workshopPrintJobs/' + task.jobId)!.printCopy as PackingPrintCopy).generation);
  await f.service.start(id, input); await f.service.finish(id, input);
  const version = f.order().version, packedDay = f.order().packedDay, producedAt = f.order().producedAt;
  assert.equal(f.order().productionComplete, true); assert.equal(f.order().open, false);
  assert.equal(Object.keys(f.order().completed).length, 2); assert.equal(f.order().productionConfirmation.source, 'checkout');
  await f.service.finish(id, input); assert.equal(f.order().version, version);
  assert.equal(f.order().shippedDay, f.order().packedDay); assert.equal(f.current(task.value.id).status, 'packed');
  await assert.rejects(() => f.service.print(actor, { id: task.value.id, requestId: randomUUID(), label: f.label }), /já embalado/);
  f.advance(86400000); await f.service.heartbeat(id, { printers: ['Térmica USB'] });
  const reprint = await f.service.print(actor, { id: task.value.id, requestId: randomUUID(), label: f.label, reprint: true });
  await f.service.next(id, { claimToken }); await f.service.start(id, { id: reprint.jobId, claimToken });
  await f.service.finish(id, { id: reprint.jobId, claimToken, outcome: 'accepted', spool: testSpoolReceipt(reprint.jobId) });
  assert.equal(f.order().packedDay, packedDay); assert.equal(f.order().producedAt, producedAt); assert.equal(f.order().shippedDay, f.order().packedDay);
});

test('senha é validada no servidor, limitada por usuário/estação e invalidada por mudança de senha ou expiração', async () => {
  const f = await checkoutFixture(), value = await f.scan();
  await f.service.password(actor, { password: 'segredo-123', expectedVersion: 0 });
  assert.deepEqual(await f.service.settings(actor), { passwordConfigured: true, version: 1 });
  await assert.rejects(() => f.service.bypass(actor, { stationId: f.paired.stationId, password: 'errada' }), /incorreta/);
  const grant = await f.service.bypass(actor, { stationId: f.paired.stationId, password: 'segredo-123' });
  await f.service.password(actor, { password: 'segredo-456', expectedVersion: 1 });
  await assert.rejects(() => f.service.print(actor, { id: value.id, requestId: randomUUID(), label: f.label, grantId: grant.id }), /revogada/);
  const other = await f.service.bypass(actor, { stationId: f.paired.stationId, password: 'segredo-456' });
  f.advance(16 * 60000); await f.service.heartbeat(f.paired.stationId, { printers: ['Térmica USB'] });
  await assert.rejects(() => f.service.print(actor, { id: value.id, requestId: randomUUID(), label: f.label, grantId: other.id }), /expirou/);
  const fresh = await f.scan();
  const allowed = await f.service.bypass(actor, { stationId: f.paired.stationId, password: 'segredo-456' });
  await f.service.print(actor, { id: fresh.id, requestId: randomUUID(), label: f.label, grantId: allowed.id });
  assert.equal(f.current(fresh.id).bypassed, true); assert.equal(f.current(fresh.id).confirmed.length, 0);
});

test('cinco senhas incorretas bloqueiam novas tentativas e permissão não substitui a senha', async () => {
  const f = await checkoutFixture(); await f.service.password(actor, { password: 'segredo-123', expectedVersion: 0 });
  for (let n = 0; n < 5; n++) await assert.rejects(() => f.service.bypass(actor, { stationId: f.paired.stationId, password: 'errada' }), /incorreta/);
  await assert.rejects(() => f.service.bypass(actor, { stationId: f.paired.stationId, password: 'segredo-123' }), /Muitas tentativas/);
  await assert.rejects(() => f.service.bypass({ uid: 'operador', admin: false, permissions: ['checkout.operate'] } as any, { stationId: f.paired.stationId, password: 'segredo-123' }), /função não permite/);
});

test('sessões pertencem ao usuário, bloqueiam outra estação e recusam etiquetas ou quantidades alteradas', async () => {
  const f = await checkoutFixture(), value = await f.scan();
  const other = { uid: 'outro', admin: false, permissions: ['checkout.operate'] } as any;
  await assert.rejects(() => f.scan(other), /outra estação/);
  await assert.rejects(() => f.service.confirm(other, { id: value.id, unitId: value.units[0].id }), /não encontrada/);
  f.order().required.push('mudou');
  await assert.rejects(() => f.service.confirm(actor, { id: value.id, unitId: value.units[0].id }), /itens deste pedido mudaram/);
});

test('cancelamento da etiqueta entre fila e impressão bloqueia o arquivo e não marca embalado', async () => {
  const f = await checkoutFixture(), task = await f.queued(), id = f.paired.stationId;
  await f.service.next(id, { claimToken }); f.docs.get(f.pagePath)!.excluded = true;
  await assert.rejects(() => f.service.file(id, { id: task.jobId, claimToken }), /excluída/);
  await assert.rejects(() => f.service.start(id, { id: task.jobId, claimToken }), /excluída/);
  assert.equal(f.order().packedDay, null);
});

test('falha anterior à impressão permite repetição explícita; lease perdida exige conferência física e não reenvia', async () => {
  const f = await checkoutFixture(), task = await f.queued(), id = f.paired.stationId;
  await f.service.next(id, { claimToken }); await f.service.finish(id, { id: task.jobId, claimToken, outcome: 'failed' });
  assert.equal(f.order().packedDay, null); assert.equal(f.current(task.value.id).status, 'failed');
  const retry = await f.service.print(actor, { id: task.value.id, requestId: randomUUID(), label: f.label });
  await f.service.next(id, { claimToken }); await f.service.start(id, { id: retry.jobId, claimToken });
  f.advance(91000); await f.service.refresh(actor, { id: task.value.id });
  assert.equal(f.current(task.value.id).status, 'uncertain'); assert.equal(f.order().packedDay, null);
  await f.service.heartbeat(id, { printers: ['Térmica USB'] });
  await assert.rejects(() => f.service.print(actor, { id: task.value.id, requestId: randomUUID(), label: f.label }), /pendente/);
  await f.service.resolve(actor, { id: task.value.id, printed: true, reason: 'Etiqueta encontrada na impressora' });
  assert.ok(f.order().packedDay); assert.equal(f.order().shippedDay, f.order().packedDay);
});

test('tarefa expirada antes de ser recebida nunca é impressa e pode ser cancelada com segurança', async () => {
  const f = await checkoutFixture(), task = await f.queued(); f.advance(11 * 60000);
  assert.equal((await f.service.next(f.paired.stationId, { claimToken })).job, null);
  assert.equal(f.current(task.value.id).status, 'failed');
  await f.service.cancel(actor, { id: task.value.id }); assert.equal(f.current(task.value.id).status, 'cancelled');
  assert.equal(f.order().packedDay, null);
});

test('pareamento é de uso único, token é restrito à estação e revogação tem efeito imediato', async () => {
  const f = await checkoutFixture();
  assert.equal(await f.service.authenticate(f.paired.token), f.paired.stationId);
  await assert.rejects(() => f.service.pairAgent({ code: f.pair.code, platform: 'win32', deviceName: 'Outro', printers: [] }), /já utilizado/);
  const publicData = f.docs.get('_workshopPrintStationViews/' + f.paired.stationId)!;
  assert.equal(publicData.authDigest, undefined); assert.equal(publicData.token, undefined);
  assert.notEqual(f.docs.get('_workshopPrintStations/' + f.paired.stationId)!.authDigest, f.paired.token.split('.')[1]);
  await f.service.revoke(actor, { id: f.paired.stationId });
  await assert.rejects(() => f.service.authenticate(f.paired.token), /revogada/);
});

test('rotas do agente dispensam login Firebase mas exigem token próprio; usuário de checkout não acessa gestão', async () => {
  const f = await checkoutFixture(), app = express(); app.use(express.json());
  app.use('/agent', workshopPrintAgentRouter(f.deps));
  app.use('/checkout', (_req, res, next) => { res.locals.user = { uid: 'operador', admin: false, permissions: ['checkout.operate'] }; next(); }, workshopCheckoutRouter(f.deps));
  app.use((error: any, _req: any, res: any, _next: any) => res.status(error.status || 500).json({ error: error.message }));
  const server = createServer(app); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + (server.address() as any).port;
  const post = (path: string, body: object, token?: string) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) });
  try {
    assert.equal((await post('/agent/next', { claimToken })).status, 401);
    assert.equal((await post('/agent/next', { claimToken }, f.paired.token)).status, 200);
    assert.equal((await post('/agent/file', { id: 'd'.repeat(32), claimToken }, f.paired.token)).status, 403);
    assert.equal((await post('/checkout/pair', { name: 'Hack' })).status, 403);
    assert.equal((await fetch(base + '/checkout/agent-download')).status, 403);
    assert.equal((await post('/checkout/password', { password: '12345678', expectedVersion: 0 })).status, 403);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('responsável libera a estação após cancelar um pedido que tinha impressão incerta', async () => {
  const f = await checkoutFixture(), task = await f.queued(), id = f.paired.stationId;
  await f.service.next(id, { claimToken }); await f.service.start(id, { id: task.jobId, claimToken });
  await f.service.finish(id, { id: task.jobId, claimToken, outcome: 'uncertain' });
  f.order().cancelled = true;
  await assert.rejects(() => f.service.resolve(actor, { id: task.value.id, printed: true, reason: 'Conferi na impressora' }), /cancelado/);
  await f.service.resolve(actor, { id: task.value.id, printed: false, reason: 'Conferi: não saiu, pedido cancelado' });
  assert.equal(f.current(task.value.id).status, 'cancelled'); assert.equal(f.order().packedDay, null);
  assert.equal(f.docs.get('_workshopPrintStations/' + id)!.activeJobId, null);
  await f.service.finish(id, { id: task.jobId, claimToken, outcome: 'accepted', spool: testSpoolReceipt(task.jobId) });
  assert.equal(f.order().packedDay, null, 'Recibo antigo não desfaz resolução humana nem reembala cancelado');
});

test('agente completa o protocolo HTTP real e somente o recibo posterior à impressão registra embalagem', async () => {
  const { client, processTask } = await import('../../tools/print-agent/agent.mjs');
  const f = await checkoutFixture(), task = await f.queued(), app = express(); app.use(express.json()); app.use(workshopPrintAgentRouter(f.deps));
  app.use((error: any, _req: any, res: any, _next: any) => res.status(error.status || 500).json({ error: error.message }));
  const server = createServer(app); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + (server.address() as any).port;
  // The agent normally talks to /api/print-agent; mount the same prefix in this isolated server.
  const realFetch = async (url: string, options?: any) => {
    if (url.startsWith('https://storage.googleapis.com/')) { assert.equal(options.headers, undefined); return new Response(new Uint8Array(f.objects.get(new URL(url).pathname.replace(/^\/test\//, ''))!.bytes), { headers: { 'content-type': 'application/pdf' } }); }
    return fetch(url.replace('/api/print-agent/', '/'), options);
  };
  const api = client({ server: base, development: true, token: f.paired.token }, realFetch);
  let prints = 0; const journal = { claimToken, phase: 'new' } as any;
  try {
    await processTask(journal, { api, save: async () => {}, preflight: async () => '/tmp/label.pdf', storePdf: async () => {}, print: async (_printer, _file, job) => { assert.equal(f.order().packedDay, null); prints++; return testSpoolReceipt(job.id, job.printer); } });
    assert.equal(prints, 1); assert.equal(journal.phase, 'acked'); assert.equal(f.current(task.value.id).status, 'packed'); assert.ok(f.order().packedDay); assert.equal(f.order().shippedDay, f.order().packedDay);
    await processTask(journal, { api }); assert.equal(prints, 1);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('pacote autenticado contém somente os sete arquivos públicos do agente e corresponde às fontes revisadas', async () => {
  const { WORKSHOP_PRINT_AGENT_PACKAGE } = await import('./workshopPrintAgentPackage');
  const { unzipSync } = await import('fflate'); const { readFileSync } = await import('node:fs');
  const contents = unzipSync(Buffer.from(WORKSHOP_PRINT_AGENT_PACKAGE, 'base64'));
  assert.deepEqual(Object.keys(contents).sort(), ['Instalar.cmd', 'Instalar.ps1', 'Bandeja.ps1', 'LEIA-ME.md', 'agent.mjs', 'local-print.mjs', 'windows-spool.ps1'].sort());
  for (const [name, data] of Object.entries(contents)) {
    let expected = readFileSync(new URL('../../tools/print-agent/' + name, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    if (/\.(ps1|cmd)$/.test(name)) expected = expected.replace(/\n/g, '\r\n');
    assert.equal(Buffer.from(data).toString(), expected);
  }
});

test('aceite antigo ou com recibo de outra tarefa/impressora não embala e permite somente resolução explícita', async () => {
  for (const patch of [undefined, { jobId: 0 }, { document: 'GB-' + 'f'.repeat(32) }, { printer: 'Outra impressora' }, { pages: 2 }, { queueStatus: 0x40 }]) {
    const f = await checkoutFixture(), task = await f.queued(), id = f.paired.stationId;
    await f.service.next(id, { claimToken }); await f.service.start(id, { id: task.jobId, claimToken });
    const result = await f.service.finish(id, { id: task.jobId, claimToken, outcome: 'accepted', ...(patch ? { spool: { ...testSpoolReceipt(task.jobId), ...patch } } : {}) });
    assert.equal(result.outcome, 'uncertain'); assert.equal(f.current(task.value.id).status, 'uncertain'); assert.equal(f.order().packedDay, null);
    assert.match(f.current(task.value.id).error, /não confirmou o envio/);
    assert.equal((await f.service.next(id, { claimToken })).job, null);
    await f.service.resolve(actor, { id: task.value.id, printed: false, reason: 'Conferida a fila: nenhum papel impresso' });
    assert.equal(f.order().packedDay, null);
  }
});

test('recibo Sumatra é validado contra tarefa, impressora e SHA autorizado antes de embalar', async () => {
  for (const patch of [null, { exitCode: 1 }, { sourceSha256: 'f'.repeat(64) }, { printer: 'Outra' }, { taskId: 'f'.repeat(32) }, { pages: 2 }, { renderedSha256: 'invalido' }]) {
    const f = await checkoutFixture(), task = await f.queued(), id = f.paired.stationId;
    await f.service.next(id, { claimToken }); await f.service.start(id, { id: task.jobId, claimToken });
    const job = f.docs.get('_workshopPrintJobs/' + task.jobId)!;
    const submission = { version: 1, engine: 'sumatra', taskId: task.jobId, printer: job.printer, sourceSha256: job.sha256, renderedSha256: 'e'.repeat(64), exitCode: 0, pages: 1, ...patch };
    const answer = await f.service.finish(id, { id: task.jobId, claimToken, outcome: 'accepted', submission });
    assert.equal(answer.outcome, patch ? 'uncertain' : 'accepted');
    assert.equal(Boolean(f.order().packedDay), !patch); assert.equal(f.order().productionComplete, !patch); assert.equal(f.order().shippedDay, f.order().packedDay);
    assert.equal(f.docs.get('_workshopPrintJobs/' + task.jobId)!.spool, undefined);
  }
});

test('tentativa incerta já encerrada libera outros pedidos e preserva bloqueio da etiqueta original', async () => {
  const f = await checkoutFixture(), first = await f.queued(), id = f.paired.stationId;
  await f.service.next(id, { claimToken }); await f.service.start(id, { id: first.jobId, claimToken });
  await f.service.finish(id, { id: first.jobId, claimToken, outcome: 'accepted' });
  assert.equal(f.current(first.value.id).status, 'uncertain'); assert.equal(f.order().packedDay, null);
  // Reproduce a station left pointing at a finished uncertain job by version .3.
  f.docs.get('_workshopPrintStations/' + id)!.activeJobId = first.jobId;
  const nextToken = 'd'.repeat(64);
  assert.equal((await f.service.next(id, { claimToken: nextToken })).job, null);
  assert.equal(f.docs.get('_workshopPrintStations/' + id)!.activeJobId, null);
  assert.equal((await f.scan()).id, first.value.id, 'Bipar a mesma etiqueta retoma a pendência');
  await assert.rejects(() => f.service.print(actor, { id: first.value.id, requestId: randomUUID(), label: f.label }), /pendente/);
  const other = await f.service.scan(actor, { code: labelOnlyBarcode, stationId: id, printer: 'Térmica USB', requestId: randomUUID() });
  for (const unit of other.units) await f.service.confirm(actor, { id: other.id, unitId: unit.id });
  const printed = await f.service.print(actor, { id: other.id, requestId: randomUUID(), label: other.labels[0] });
  assert.equal((await f.service.next(id, { claimToken: nextToken })).job?.id, printed.jobId);
  // A delayed receipt for the old task must not clear the newer task's station lock.
  await f.service.finish(id, { id: first.jobId, claimToken, outcome: 'uncertain' });
  assert.equal(f.docs.get('_workshopPrintStations/' + id)!.activeJobId, printed.jobId);
  await f.service.start(id, { id: printed.jobId, claimToken: nextToken });
  await f.service.finish(id, { id: printed.jobId, claimToken: nextToken, outcome: 'accepted', spool: testSpoolReceipt(printed.jobId) });
  assert.equal(f.current(other.id).status, 'packed'); assert.equal(f.current(first.value.id).status, 'uncertain');
  await f.service.resolve(actor, { id: first.value.id, printed: false, reason: 'Conferido: nada saiu na impressora' });
  assert.equal(f.current(first.value.id).status, 'failed');
  assert.equal(f.order().packedDay, null);
});

test('a cópia carimbada requer uma leitura do original; agentes novos recebem URL da geração reservada', async () => {
  const f = await checkoutFixture(true), task = await f.queued(), id = f.paired.stationId;
  assert.equal(f.downloads, 1);
  const result = await f.service.next(id, { claimToken, includeFile: true });
  assert.equal(result.job?.id, task.jobId);
  assert.ok(result.file);
  assert.equal(result.file.sha256, result.job?.sha256);
  assert.equal(new URL(result.file.url).searchParams.get('generation'), (f.docs.get('_workshopPrintJobs/' + task.jobId)!.printCopy as PackingPrintCopy).generation);
  const denied = await f.service.next(id, { claimToken: 'd'.repeat(64), includeFile: true });
  assert.equal(denied.blocked, true);
  assert.equal(denied.file, undefined);
  const legacy = await checkoutFixture(); await legacy.queued(); assert.equal(legacy.downloads, 1);
});

test('notas da planilha chegam à conferência por rastreio; importação sem coluna preserva a nota', async () => {
  const { importProductionOrders } = await import('./workshopProduction');
  const { checkoutBarcode } = await import('../../test/helpers/workshopCheckoutFixture');
  const f = await checkoutFixture();
  const order = { barcode: checkoutBarcode, reference: 'Pedido teste', dueDay: '2026-11-30', units: ['["Caderneta Azul",0]', '["Caderneta Azul",1]'] };
  await importProductionOrders(f.db, [{ ...order, buyerNote: 'Eva\nCom carinho' }]);
  await importProductionOrders(f.db, [order]);
  const session = await f.scan();
  assert.equal(session.buyerNote, 'Eva\nCom carinho');
  await f.service.cancel(actor, { id: session.id });
  await importProductionOrders(f.db, [{ ...order, buyerNote: '' }]);
  assert.equal((await f.scan()).buyerNote, undefined);
});

test('cópia de impressão tem nome oficial, total e SHA próprios; original não muda e reimpressão refaz o rodapé', async () => {
  const { PDFDocument, PDFRawStream, decodePDFRawStream, StandardFonts } = await import('pdf-lib');
  const { createHash } = await import('node:crypto');
  const f = await checkoutFixture(true);
  const contents = async (bytes: Buffer, name: string, count: number) => {
    const pdf = await PDFDocument.load(bytes);
    const page = pdf.getPage(0);
    assert.equal(pdf.getPageCount(), 1);
    assert.deepEqual(page.getSize(), { width: 283.46, height: 425.2 });
    const streams = page.node.Contents() as PDFArray;
    const content = Array.from({ length: streams.size() }, (_, index) => Buffer.from(decodePDFRawStream(streams.lookup(index, PDFRawStream)).decode()).toString()).join('\n');
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    assert.ok(content.includes(font.encodeText('Etiqueta original').toString()));
    assert.ok(content.includes(font.encodeText(`Embalado por ${name} • ${count} Itens`).toString()));
  };
  const task = await f.queued(), job = f.docs.get('_workshopPrintJobs/' + task.jobId)!;
  const generated = f.objects.get((job.printCopy as PackingPrintCopy).path)!.bytes;
  assert.equal(job.packerName, 'João Teste');
  assert.equal(job.itemCount, 2);
  assert.equal(job.sha256, createHash('sha256').update(generated).digest('hex'));
  assert.equal(job.bytes, generated.length);
  await contents(generated, 'João Teste', 2);
  const sourcePath = `staff-label-imports/${f.label.importId}/${f.label.revision}/1.pdf`;
  assert.deepEqual(f.objects.get(sourcePath)!.bytes, f.originalBytes);
  await f.service.next(f.paired.stationId, { claimToken });
  await f.service.start(f.paired.stationId, { id: task.jobId, claimToken });
  await f.service.finish(f.paired.stationId, { id: task.jobId, claimToken, outcome: 'accepted', spool: testSpoolReceipt(task.jobId) });
  assert.equal(f.objects.has((job.printCopy as PackingPrintCopy).path), false);
  f.docs.set('_staffProfiles/admin', { name: 'Maria Souza' });
  const retry = await f.service.print(actor, { id: task.value.id, requestId: randomUUID(), label: f.label, reprint: true, packerName: 'Nome adulterado', itemCount: 99 });
  const retryJob = f.docs.get('_workshopPrintJobs/' + retry.jobId)!;
  await contents(f.objects.get((retryJob.printCopy as PackingPrintCopy).path)!.bytes, 'Maria Souza', 2);
  assert.deepEqual(f.objects.get(sourcePath)!.bytes, f.originalBytes);
});

test('sem nome cadastrado não envia etiqueta sem identificação', async () => {
  const f = await checkoutFixture(), value = await f.verified();
  f.docs.delete('_staffProfiles/admin');
  await assert.rejects(() => f.service.print(actor, { id: value.id, requestId: randomUUID(), label: f.label }), /Cadastre o nome/);
  assert.equal(f.order().packedDay, null);
  assert.equal([...f.docs.keys()].filter(key => key.startsWith('_workshopPrintJobs/')).length, 0);
});

test('impressão em lote nunca reutiliza conferência aberta pelo scanner na mesma estação', async () => {
  const f = await checkoutFixture(), previous = await f.scan();
  await assert.rejects(() => f.service.scan(actor, { code: previous.barcode, stationId: previous.stationId, printer: previous.printer, requestId: randomUUID(), fresh: true }), /já foi bipado/);
  assert.equal(f.current(previous.id).status, 'checking');
  assert.equal(f.current(previous.id).confirmed.length, 0);
  assert.equal(f.order().packedDay, null);
});

test('impressora removida após enfileirar falha a tarefa sem travar a estação nem marcar pedido enviado', async () => {
  const f = await checkoutFixture(), task = await f.queued(), id = f.paired.stationId;
  await f.service.heartbeat(id, { printers: ['Outra térmica'] });
  assert.equal((await f.service.next(id, { claimToken })).job, null);
  assert.equal(f.current(task.value.id).status, 'failed');
  assert.match(f.current(task.value.id).error!, /impressora selecionada não está disponível/);
  assert.equal(f.order().packedDay, null);
  assert.equal(f.order().shippedDay, null);
  // The next label uses a printer still installed on the same workstation.
  const other = await f.service.scan(actor, { code: labelOnlyBarcode, stationId: id, printer: 'Outra térmica', requestId: randomUUID() });
  for (const unit of other.units) await f.service.confirm(actor, { id: other.id, unitId: unit.id });
  const printed = await f.service.print(actor, { id: other.id, requestId: randomUUID(), label: other.labels[0] });
  assert.equal((await f.service.next(id, { claimToken })).job?.id, printed.jobId);
});
