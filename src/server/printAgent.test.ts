import test from 'node:test';
import assert from 'node:assert/strict';
import { processTask, digest, printArguments, serverOrigin, windowsPrinters, client, verifyPdf } from '../../tools/print-agent/agent.mjs';
const bytes = Buffer.from('%PDF-1.7 teste'), job = { id: 'a'.repeat(32), printer: 'USB "nome" & $(não executar)', sha256: digest(bytes), bytes: bytes.length, state: 'claimed' };
function fixture() {
  const calls: string[] = [], journal: any[] = [], state = { claimToken: 'b'.repeat(64), phase: 'new' } as any;
  const deps = {
    api: async (action: string, _body?: any, _pdf?: boolean): Promise<any> => { calls.push(action); return action === 'next' ? { job } : action === 'file' ? bytes : { ok: true }; },
    save: async value => { journal.push(structuredClone(value)); }, preflight: async () => '/tmp/etiqueta.pdf', storePdf: async () => {}, print: async () => { calls.push('OS print'); },
  };
  return { state, deps, calls, journal };
}
test('agente imprime uma cópia sem shell e confirma somente depois do diário durável de submissão', async () => {
  const f = fixture(); await processTask(f.state, f.deps);
  assert.deepEqual(f.calls, ['next', 'file', 'start', 'OS print', 'finish']);
  assert.ok(f.journal.find(value => value.phase === 'submitting'));
  assert.equal(f.state.phase, 'acked');
  assert.deepEqual(printArguments(job.printer, '/tmp/etiqueta.pdf'), ['-print-to', job.printer, '-print-settings', 'fit,simplex,monochrome,1x', '-silent', '/tmp/etiqueta.pdf']);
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
