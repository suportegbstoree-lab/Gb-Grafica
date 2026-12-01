/** GB Print Agent. Windows, Node 22+, built-in modules only. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, access } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline/promises';
const execute = promisify(execFile), MAX_PDF = 50 * 1024 * 1024;
export const digest = value => createHash('sha256').update(value).digest('hex');
export function serverOrigin(value, development = false) {
  const url = new URL(value);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
    (url.protocol !== 'https:' && !(development && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) throw new Error('Informe a origem HTTPS da loja, sem caminhos ou credenciais.');
  return url.origin;
}
export async function atomicJson(target, value) {
  const temporary = target + '.tmp-' + randomBytes(8).toString('hex');
  const handle = await open(temporary, 'wx', 0o600);
  try { await handle.writeFile(JSON.stringify(value)); await handle.sync(); } finally { await handle.close(); }
  await rename(temporary, target);
}
export async function windowsPrinters(run = execute) {
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; @(Get-Printer -ErrorAction Stop | Select-Object -ExpandProperty Name) | ConvertTo-Json -Compress'], { windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024 });
  const data = stdout.trim() ? JSON.parse(stdout.replace(/^\uFEFF/, '')) : [];
  return (Array.isArray(data) ? data : [data]).filter(value => typeof value === 'string' && value && value.length <= 200 && !/[\x00-\x1f]/.test(value));
}
export async function sumatraPath(configured) {
  for (const candidate of [configured, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'SumatraPDF', 'SumatraPDF.exe'), process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'SumatraPDF', 'SumatraPDF.exe'), process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'SumatraPDF', 'SumatraPDF.exe')].filter(Boolean)) {
    try { await access(candidate); return candidate; } catch { /* Try another standard installation. */ }
  }
  throw new Error('Instale o SumatraPDF antes de iniciar o agente.');
}
export function printArguments(printer, file) {
  if (typeof printer !== 'string' || !printer || /[\x00-\x1f]/.test(printer) || !path.isAbsolute(file)) throw new Error('Impressora ou arquivo inválido.');
  // Explicit single copy, regardless of defaults embedded in the PDF. Never use a shell.
  return ['-print-to', printer, '-print-settings', 'fit,simplex,1x', '-silent', file];
}
export function client(config, fetcher = fetch) {
  const origin = serverOrigin(config.server, config.development === true);
  return async (action, body = {}, pdf = false) => {
    if (!['pair', 'heartbeat', 'next', 'file', 'start', 'finish'].includes(action)) throw new Error('Operação inválida.');
    const response = await fetcher(origin + '/api/print-agent/' + action, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(pdf ? 60000 : 20000), headers: { 'Content-Type': 'application/json', ...(config.token ? { Authorization: 'Bearer ' + config.token } : {}) }, body: JSON.stringify(body) });
    if (!response.ok) { const error = await response.json().catch(() => ({})); throw Object.assign(new Error(error.error || 'Falha de comunicação com a loja.'), { status: response.status }); }
    if (!pdf) return response.json();
    const source = await response.json();
    const url = new URL(source.url);
    if (url.protocol !== 'https:' || url.hostname !== 'storage.googleapis.com' || url.username || url.password || url.port || !Number.isSafeInteger(source.bytes) || source.bytes < 8 || source.bytes > MAX_PDF) throw new Error('Origem da etiqueta não autorizada.');
    // Never forward the station token to Storage. Signed access expires after one minute.
    const download = await fetcher(url.href, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(60000) });
    if (!download.ok) throw new Error('Não foi possível baixar a etiqueta do Firebase.');
    if (!download.body || download.headers.get('content-type')?.split(';')[0] !== 'application/pdf' || Number(download.headers.get('content-length') || 0) > MAX_PDF) throw new Error('Resposta de PDF inválida.');
    const parts = []; let size = 0;
    for await (const part of download.body) { size += part.length; if (size > MAX_PDF) { await download.body.cancel().catch(() => {}); throw new Error('Etiqueta maior que 50 MB.'); } parts.push(Buffer.from(part)); }
    return Buffer.concat(parts);
  };
}
export function verifyPdf(bytes, job) {
  if (!Number.isSafeInteger(job.bytes) || job.bytes < 8 || job.bytes > MAX_PDF || !/^[a-f0-9]{64}$/.test(job.sha256) || bytes.length !== job.bytes || bytes.subarray(0, 5).toString() !== '%PDF-' || digest(bytes) !== job.sha256) throw new Error('O PDF recebido não corresponde à tarefa autorizada.');
}
/** All external operations are injectable, including the durable journal, for crash tests. */
export async function processTask(state, deps) {
  const save = async patch => { Object.assign(state, patch); await deps.save(state); };
  const reply = async outcome => { await deps.api('finish', { id: state.id, claimToken: state.claimToken, outcome, receipt: state.id + ':' + state.sha256 }); await save({ phase: 'acked' }); await deps.clean?.(); return 'done'; };
  if (state.phase === 'submitted') return reply('accepted');
  if (['submitting', 'uncertain'].includes(state.phase)) { await save({ phase: 'uncertain' }); return reply('uncertain'); }
  if (state.phase === 'failed') return reply('failed');
  if (state.phase === 'acked') return 'done';
  const answer = await deps.api('next', { claimToken: state.claimToken });
  if (!answer.job) return answer.blocked ? 'blocked' : 'idle';
  const job = answer.job;
  if (!/^[a-f0-9]{32}$/.test(job.id)) throw new Error('Tarefa inválida.');
  if (state.id && state.id !== job.id) await save({ phase: 'new' });
  await save({ id: job.id, sha256: job.sha256 });
  if (job.state === 'uncertain' || (job.state === 'printing' && !['authorizing', 'downloaded'].includes(state.phase))) {
    await save({ phase: 'uncertain' }); return reply('uncertain');
  }
  let file;
  try {
    file = await deps.preflight(job.printer);
    const bytes = await deps.api('file', { id: job.id, claimToken: state.claimToken }, true);
    verifyPdf(bytes, job); await deps.storePdf(file, bytes); await save({ phase: 'downloaded' });
  } catch (error) {
    // No OS printing call has happened in this branch. A retry can be safely authorized.
    await save({ phase: 'failed' }); return reply('failed');
  }
  await save({ phase: 'authorizing' });
  // A lost start acknowledgement may be repeated: it has no printing side effect.
  await deps.api('start', { id: job.id, claimToken: state.claimToken });
  await save({ phase: 'submitting' });
  try { await deps.print(job.printer, file); }
  catch (error) { await save({ phase: 'uncertain' }); return reply('uncertain'); }
  await save({ phase: 'submitted' }); return reply('accepted');
}
async function readJson(file) { try { return JSON.parse(await readFile(file, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return undefined; throw error; } }
async function lock(directory) {
  const file = path.join(directory, 'agent.lock');
  try { const handle = await open(file, 'wx', 0o600); await handle.writeFile(String(process.pid)); await handle.close(); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const pid = Number(await readFile(file, 'utf8'));
    if (!Number.isSafeInteger(pid) || pid < 1) throw new Error('Arquivo de trava inválido. Feche os agentes antes de removê-lo.');
    try { process.kill(pid, 0); } catch (failure) { if (failure.code === 'ESRCH') { await rm(file); return lock(directory); } throw failure; }
    throw new Error('O agente já está aberto neste usuário do Windows.');
  }
  const release = () => rm(file, { force: true }).catch(() => {});
  process.once('exit', () => { /* A stale PID is safely checked on next startup. */ });
  return release;
}
async function setup(directory) {
  const input = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const server = serverOrigin((await input.question('URL HTTPS da loja [https://www.gblgrafica.com.br]: ')).trim() || 'https://www.gblgrafica.com.br');
    const existing = await readJson(path.join(directory, 'journal.json'));
    if (existing?.id && existing.phase !== 'acked') throw new Error('Resolva a impressão pendente e aguarde o agente concluir antes de parear novamente.');
    const code = (await input.question('Código de pareamento do checkout: ')).trim();
    const printers = await windowsPrinters(); if (!printers.length) throw new Error('Instale o driver da impressora no Windows e tente novamente.');
    await sumatraPath();
    const paired = await client({ server })('pair', { code, printers, platform: 'win32', deviceName: os.hostname().slice(0, 100) });
    await atomicJson(path.join(directory, 'config.json'), { server, token: paired.token, stationId: paired.stationId });
    await atomicJson(path.join(directory, 'journal.json'), { phase: 'acked' });
    console.log('Pareamento concluído. Selecione a estação e a impressora no checkout do site.');
  } finally { input.close(); }
}
async function main() {
  if (process.platform !== 'win32') throw new Error('Este agente foi preparado para Windows.');
  const directory = path.join(process.env.LOCALAPPDATA || os.homedir(), 'GBGrafica', 'PrintAgent');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const release = await lock(directory);
  try {
    if (process.argv.includes('--setup') || !await readJson(path.join(directory, 'config.json'))) await setup(directory);
    const config = await readJson(path.join(directory, 'config.json')), api = client(config);
    const journal = path.join(directory, 'journal.json'), pdf = path.join(directory, 'label.pdf');
    let state = await readJson(journal), printerList = [], executable, lastHeartbeat = 0, busyHeartbeat = false;
    const heartbeat = async () => {
      if (busyHeartbeat) return; busyHeartbeat = true;
      try { printerList = await windowsPrinters(); await api('heartbeat', { printers: printerList, claimToken: state?.claimToken }); lastHeartbeat = Date.now(); }
      catch (error) { console.error('Conexão da estação:', error.message); }
      finally { busyHeartbeat = false; }
    };
    executable = await sumatraPath(config.sumatra); await heartbeat();
    const timer = setInterval(() => void heartbeat(), 20000);
    console.log('Agente GB conectado. Mantenha esta janela aberta ou minimizada. Ctrl+C para sair.');
    process.once('SIGINT', () => { clearInterval(timer); void release().finally(() => process.exit(0)); });
    for (;;) {
      try {
        if (!state || state.phase === 'acked') { state = { claimToken: randomBytes(32).toString('hex'), phase: 'new' }; await atomicJson(journal, state); }
        const result = await processTask(state, {
          api, save: value => atomicJson(journal, value),
          preflight: async printer => {
            if (!printerList.includes(printer)) { await heartbeat(); if (!printerList.includes(printer)) throw new Error('Impressora não instalada.'); }
            await access(executable); return pdf;
          },
          storePdf: async (file, bytes) => { const handle = await open(file, 'w', 0o600); try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); } },
          print: (printer, file) => execute(executable, printArguments(printer, file), { windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024 }),
          clean: () => rm(pdf, { force: true }),
        });
        if (result === 'idle' && state.id) {
          // A manager may have resolved the previous task while this agent was disconnected.
          await atomicJson(journal, { ...state, phase: 'acked' }); state.phase = 'acked'; await rm(pdf, { force: true });
        }
        if (Date.now() - lastHeartbeat > 45000) console.log('Aguardando conexão com a loja…');
      } catch (error) {
        console.error(error.status === 401 ? 'Estação revogada. Feche o agente e faça novo pareamento.' : 'Tarefa pendente: ' + error.message);
        if (error.status === 401) { clearInterval(timer); throw error; }
        // Explicit manager resolution makes the old receipt obsolete; never reprint it.
        if (error.status === 409 && ['submitted', 'failed', 'uncertain', 'submitting'].includes(state?.phase)) {
          const current = await api('next', { claimToken: state.claimToken }).catch(() => ({ blocked: true }));
          if (!current.blocked && !current.job) { state.phase = 'acked'; await atomicJson(journal, state); await rm(pdf, { force: true }); }
        }
      }
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
  } finally { await release(); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1; });
