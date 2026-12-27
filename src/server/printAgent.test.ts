import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { processTask, digest, printArguments, serverOrigin, windowsPrinters, client, verifyPdf, printFailureSummary, validSpoolReceipt, validSumatraReceipt, stopControl, runWhileActive } from '../../tools/print-agent/agent.mjs';
const spool = { version: 1, jobId: 123, pages: 1, printer: 'USB \"nome\" & $(não executar)', document: 'GB-' + 'a'.repeat(32), queueStatus: 0 };
const bytes = Buffer.from('%PDF-1.7 teste'), job = { id: 'a'.repeat(32), printer: 'USB "nome" & $(não executar)', sha256: digest(bytes), bytes: bytes.length, state: 'claimed' };

test('Sair pela bandeja aguarda impressão e recibo em andamento antes de encerrar o loop', async () => {
  const channel = new PassThrough(), stop = stopControl(channel), f = fixture();
  let started!: () => void, finish!: () => void, cycles = 0;
  const printing = new Promise<void>(resolve => { started = resolve; });
  const release = new Promise<void>(resolve => { finish = resolve; });
  const loop = runWhileActive(async () => {
    cycles++;
    await processTask(f.state, { ...f.deps, print: async () => { f.calls.push('OS print'); started(); await release; return spool; } });
  }, stop, async () => { throw new Error('Não deve iniciar outro ciclo após Sair'); });
  await printing; channel.write('GB_STOP\n'); assert.equal(stop.requested, true);
  assert.equal(f.state.phase, 'submitting'); assert.ok(!f.calls.includes('finish'));
  finish(); await loop; assert.equal(cycles, 1); assert.equal(f.state.phase, 'acked');
  assert.equal(f.calls.filter(call => call === 'OS print').length, 1); assert.equal(f.calls.at(-1), 'finish');
  stop.close(); channel.destroy();
});

test('canal da bandeja ignora comandos desconhecidos e para com EOF sem matar processo externo', async () => {
  const channel = new PassThrough(), stop = stopControl(channel);
  channel.write('qualquer texto\n'); assert.equal(stop.requested, false);
  channel.end(); await new Promise(resolve => setImmediate(resolve)); assert.equal(stop.requested, true);
  let called = false; await runWhileActive(async () => { called = true; }, stop); assert.equal(called, false);
  stop.close();
});
function fixture() {
  const calls: string[] = [], journal: any[] = [], state = { claimToken: 'b'.repeat(64), phase: 'new' } as any;
  const deps = {
    api: async (action: string, _body?: any, _pdf?: boolean): Promise<any> => { calls.push(action); return action === 'next' ? { job } : action === 'file' ? bytes : { ok: true }; },
    save: async value => { journal.push(structuredClone(value)); }, preflight: async () => '/tmp/etiqueta.pdf', storePdf: async () => {}, print: async () => { calls.push('OS print'); return spool; },
  };
  return { state, deps, calls, journal };
}
test('agente imprime uma cópia sem shell e confirma somente depois do diário durável de submissão', async () => {
  const f = fixture(); await processTask(f.state, f.deps);
  assert.deepEqual(f.calls, ['next', 'file', 'start', 'OS print', 'finish']);
  assert.ok(f.journal.find(value => value.phase === 'submitting'));
  assert.equal(f.state.phase, 'acked');
  assert.deepEqual(printArguments(job.printer, '/tmp/etiqueta.pdf'), ['-print-to', job.printer, '-print-settings', 'fit,simplex,1x', '-silent', '/tmp/etiqueta.pdf']);
});

test('Sumatra confirma envio com recibo próprio e reinício repete somente esse recibo', async () => {
  const f = fixture(), receipt = { version: 1, engine: 'sumatra', taskId: job.id, printer: job.printer, sourceSha256: job.sha256, renderedSha256: digest('imagem limpa'), exitCode: 0, pages: 1 };
  let prints = 0, lose = true; const original = f.deps.api, messages: string[] = [];
  const deps = { ...f.deps, print: async () => { prints++; return receipt; }, status: message => { messages.push(message); }, api: async (action, input, pdf) => {
    if (action === 'finish') { assert.equal(input.outcome, 'accepted'); assert.deepEqual(input.submission, receipt); assert.equal(input.spool, undefined); if (lose) { lose = false; throw new Error('Sem rede'); } }
    return original(action, input, pdf);
  } };
  await assert.rejects(() => processTask(f.state, deps), /Sem rede/);
  assert.equal(f.state.phase, 'submitted'); assert.deepEqual(f.state.submission, receipt);
  await processTask(structuredClone(f.state), deps); assert.equal(prints, 1);
  assert.equal(messages.at(-1), 'Recibo confirmado: envio confirmado pelo SumatraPDF');
  assert.ok(!messages.join(' ').includes('Spooler Windows confirmou'));
  for (const patch of [{ exitCode: 1 }, { taskId: 'f'.repeat(32) }, { printer: 'Outra' }, { sourceSha256: 'f'.repeat(64) }, { pages: 2 }, { renderedSha256: 'invalido' }]) assert.equal(validSumatraReceipt({ ...receipt, ...patch }, job), false);
});
test('resposta perdida após impressão repete apenas o recibo, mesmo depois de reiniciar', async () => {
  const f = fixture(), original = f.deps.api; let lose = true;
  f.deps.api = async (action, ...rest) => { if (action === 'finish' && lose) { lose = false; throw new Error('Sem rede'); } return original(action, ...rest); };
  await assert.rejects(() => processTask(f.state, f.deps), /Sem rede/);
  assert.equal(f.state.phase, 'submitted');
  await processTask(structuredClone(f.state), f.deps);
  assert.equal(f.calls.filter(value => value === 'OS print').length, 1);
  assert.equal(f.calls.filter(value => value === 'next').length, 1);
});
test('reiniciar durante submissão ou timeout da impressora exige conferência física e nunca reimprime', async () => {
  const f = fixture(); f.state.phase = 'submitting'; f.state.id = job.id; f.state.sha256 = job.sha256;
  let outcome = ''; f.deps.api = async (action, input) => { f.calls.push(action); outcome = input.outcome; return {}; };
  await processTask(f.state, f.deps); assert.equal(outcome, 'uncertain'); assert.deepEqual(f.calls, ['finish']);
  const second = fixture(); second.deps.print = async () => { throw new Error('timeout'); };
  await processTask(second.state, second.deps); assert.ok(second.journal.some(value => value.phase === 'uncertain'));
});
test('falha de impressora antes do envio ou integridade inválida não chama impressão do Windows', async () => {
  const f = fixture(); f.deps.preflight = async () => { throw new Error('USB removida'); };
  await processTask(f.state, f.deps); assert.ok(!f.calls.includes('OS print')); assert.ok(f.journal.some(value => value.phase === 'failed'));
  assert.throws(() => verifyPdf(Buffer.from('%PDF-diferente'), job), /não corresponde/);
});
test('URL HTTPS fixa, sem redirecionamento, credenciais ou endpoints arbitrários', async () => {
  assert.throws(() => serverOrigin('http://loja.com'), /HTTPS/); assert.throws(() => serverOrigin('https://user:secret@loja.com'), /HTTPS/);
  assert.throws(() => serverOrigin('https://loja.com/evil'), /HTTPS/);
  assert.equal(serverOrigin('https://loja.com'), 'https://loja.com');
  let request: any; const api = client({ server: 'https://loja.com', token: 'segredo' }, async (url, options) => { request = { url, options }; return new Response('{}', { headers: { 'content-type': 'application/json' } }); });
  await api('next', {}); assert.equal(request.url, 'https://loja.com/api/print-agent/next'); assert.equal(request.options.redirect, 'error');
  await assert.rejects(() => api('https://outro.com'), /inválida/);
});
test('nomes Unicode e impressoras únicas são lidos do Windows sem interpolação no PowerShell', async () => {
  const names = await windowsPrinters((async (_exe, args) => { assert.ok(args.at(-1).includes('Get-Printer')); return { stdout: '"Térmica USB"' }; }) as any);
  assert.deepEqual(names, ['Térmica USB']);
});

test('download direto do Firebase aceita só Storage HTTPS e não transmite o token da estação', async () => {
  const requests: any[] = [];
  const api = client({ server: 'https://loja.com', token: 'segredo' }, async (url, options) => {
    requests.push({ url, options });
    return requests.length === 1 ? new Response(JSON.stringify({ url: 'https://storage.googleapis.com/bucket/etiqueta.pdf?assinatura=teste', bytes: bytes.length }), { headers: { 'content-type': 'application/json' } }) : new Response(bytes, { headers: { 'content-type': 'application/pdf' } });
  });
  assert.deepEqual(await api('file', {}, true), bytes);
  assert.equal(requests[1].options.headers, undefined); assert.equal(requests[1].options.credentials, 'omit'); assert.equal(requests[1].options.redirect, 'error');
  const bad = client({ server: 'https://loja.com', token: 'segredo' }, async () => new Response(JSON.stringify({ url: 'https://outro.com/arquivo', bytes: bytes.length })));
  await assert.rejects(() => bad('file', {}, true), /não autorizada/);
});


test('falhas exibem etapa e causa sem mudar os recibos nem repetir uma impressão incerta', async () => {
  const before = fixture(), reports: any[] = [];
  const deps = { ...before.deps, preflight: async () => { throw new Error('Papel da etiqueta nao configurado'); }, report: async (stage, message) => { reports.push({ stage, message }); } };
  await processTask(before.state, deps);
  assert.deepEqual(reports, [{ stage: 'Preparacao', message: 'Papel da etiqueta nao configurado' }]);
  assert.ok(!before.calls.includes('OS print')); assert.equal(before.state.phase, 'acked');
  const during = fixture(); let calls = 0;
  await processTask(during.state, { ...during.deps, print: async () => { calls++; throw Object.assign(new Error('Command failed'), { stderr: 'Ghostscript: invalid device parameter' }); }, report: async (stage, message) => { reports.push({ stage, message }); throw new Error('Diagnostico indisponivel'); } });
  assert.deepEqual(reports.at(-1), { stage: 'Envio ao Windows', message: 'Ghostscript: invalid device parameter' });
  assert.ok(during.journal.some(state => state.phase === 'uncertain'));
  await processTask(during.state, during.deps); assert.equal(calls, 1);
  assert.equal(printFailureSummary({ code: 'ENOENT' }).includes('instalador atualizado'), true);
  assert.ok(!printFailureSummary({ message: 'Falha https://storage.googleapis.com/pdf?token=segredo Bearer segredo' }).includes('segredo'));
});


test('progresso distingue tarefa recebida de aceite do Windows e não registra conteúdo do pedido', async () => {
  const f = fixture(), messages: string[] = [];
  await processTask(f.state, { ...f.deps, status: message => { messages.push(message); } });
  assert.deepEqual(messages, ['Tarefa recebida aaaaaaaa. Conferindo impressora e PDF.', 'PDF validado.', 'Enviando etiqueta ao Windows...', 'Spooler Windows confirmou tarefa 123 em ' + job.printer + '. Confirmando recibo no site...', 'Recibo confirmado: tarefa confirmada no spooler Windows']);
  assert.ok(messages.join(' ').includes(job.printer)); assert.ok(!messages.join(' ').includes(job.sha256));
  const next = fixture(); await processTask(next.state, { ...next.deps, status: () => { throw new Error('Log indisponivel'); } }); assert.equal(next.state.phase, 'acked');
});

test('processo encerrado com sucesso sem recibo da fila permanece incerto e nunca confirma aceite', async () => {
  const f = fixture(), outcomes: string[] = [];
  const api = f.deps.api;
  await processTask(f.state, { ...f.deps, api: async (action, input, pdf) => { if (action === 'finish') outcomes.push(input.outcome); return api(action, input, pdf); }, print: async () => ({ stdout: '', stderr: '' }) });
  assert.deepEqual(outcomes, ['uncertain']); assert.ok(f.journal.some(row => row.phase === 'uncertain')); assert.ok(!f.journal.some(row => row.phase === 'submitted'));
  const legacy = fixture(); legacy.state.phase = 'submitted'; legacy.state.id = job.id; legacy.state.sha256 = job.sha256;
  await processTask(legacy.state, { api: async (action, input) => { assert.equal(action, 'finish'); assert.equal(input.outcome, 'uncertain'); return {}; }, save: async () => {} });
  for (const patch of [{ jobId: 0 }, { printer: 'Outra' }, { document: 'GB-outra-tarefa' }, { pages: 2 }, { queueStatus: 0x20 }]) assert.equal(validSpoolReceipt({ ...spool, ...patch }, job), false);
});

test('URL assinado recebido na reserva elimina a chamada intermediária sem transmitir credenciais', async () => {
  const requests: any[] = [];
  const api = client({ server: 'https://loja.com', token: 'segredo' }, async (url, options) => {
    requests.push({ url, options });
    return new Response(bytes, { headers: { 'content-type': 'application/pdf' } });
  });
  assert.deepEqual(await api('file', {}, true, { url: 'https://storage.googleapis.com/bucket/etiqueta.pdf?generation=123', bytes: bytes.length }), bytes);
  assert.equal(requests.length, 1); assert.equal(requests[0].options.headers, undefined);
  await assert.rejects(() => api('file', {}, true, { url: 'https://outro.com/arquivo', bytes: bytes.length }), /não autorizada/);
});
test('agente segue imediatamente à próxima tarefa depois do recibo, mas aguarda quando ocioso', async () => {
  const stop = { requested: false }, results = ['done', 'idle', 'done'], pauses: string[] = [];
  await runWhileActive(async () => { const result = results.shift(); if (!results.length) stop.requested = true; return result; }, stop, async result => { pauses.push(result); });
  assert.deepEqual(pauses, ['idle']);
});
