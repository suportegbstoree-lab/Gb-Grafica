/** GB Print Agent. Windows, Node 22+, built-in modules only. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, access, readdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline/promises';
const execute = promisify(execFile), MAX_PDF = 50 * 1024 * 1024;
export const AGENT_VERSION = '2026.12.01.2';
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
export async function windowsPaper(printer, run = execute) {
  if (typeof printer !== 'string' || !printer || /[\x00-\x1f]/.test(printer)) throw new Error('Impressora inválida.');
  const script = '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Add-Type -AssemblyName System.Drawing; $settings = New-Object System.Drawing.Printing.PrinterSettings; $settings.PrinterName = $env:GB_PRINT_PRINTER; if (!$settings.IsValid) { throw "Impressora indisponivel" }; $page = $settings.DefaultPageSettings; @{ width = $page.PaperSize.Width; height = $page.PaperSize.Height; landscape = $page.Landscape } | ConvertTo-Json -Compress';
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, GB_PRINT_PRINTER: printer }, windowsHide: true, timeout: 15000, maxBuffer: 4096,
  });
  const paper = JSON.parse(stdout.replace(/^\uFEFF/, '').trim());
  if (!Number.isSafeInteger(paper.width) || !Number.isSafeInteger(paper.height) || paper.width < 1 || paper.height < 1 || Math.max(paper.width, paper.height) > 20000 || typeof paper.landscape !== 'boolean')
    throw new Error('Configure o tamanho real da etiqueta nas preferencias da impressora no Windows.');
  // Windows reports hundredths of an inch. Ghostscript uses PDF points (72/inch).
  return { width: (paper.landscape ? paper.height : paper.width) * .72, height: (paper.landscape ? paper.width : paper.height) * .72 };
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
  return ['-print-to', printer, '-print-settings', 'fit,simplex,monochrome,1x', '-silent', file];
}
// Hard threshold per page: near-white stays white and dark ink stays solid black.
// No grayscale is left for the Windows driver to turn into background dot patterns.
export const THERMAL_PAGE_SETUP = '<< /BitsPerPixel 1 /NumCopies 1 /Duplex false /BeginPage { pop { 0.5 ge { 1 } { 0 } ifelse } settransfer } >> setpagedevice';
export function thermalPrintArguments(printer, file, paper) {
  if (typeof printer !== 'string' || !printer || /[\x00-\x1f]/.test(printer) || !path.isAbsolute(file)) throw new Error('Impressora ou arquivo inválido.');
  if (!paper || !Number.isFinite(paper.width) || !Number.isFinite(paper.height) || paper.width <= 0 || paper.height <= 0 || Math.max(paper.width, paper.height) > 14400) throw new Error('Tamanho da etiqueta inválido.');
  return ['-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', '-dNoCancel', '-sDEVICE=mswinpr2',
    '-sOutputFile=%printer%' + printer, '-dDEVICEWIDTHPOINTS=' + paper.width, '-dDEVICEHEIGHTPOINTS=' + paper.height, '-dFIXEDMEDIA', '-dPDFFitPage', '-dTextAlphaBits=1', '-dGraphicsAlphaBits=1',
    '-c', THERMAL_PAGE_SETUP, '-f', file];
}
export function supportedGhostscriptVersion(value) {
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?\s*$/.exec(String(value).trim());
  return Boolean(match && (Number(match[1]) > 10 || Number(match[1]) === 10 && Number(match[2]) >= 8));
}
export async function ghostscriptPath(configured, io = { access, readdir, execute }, environment = process.env) {
  const candidates = configured ? [configured] : [];
  for (const root of [environment.ProgramFiles, environment['ProgramW6432'], environment['ProgramFiles(x86)']].filter(Boolean)) {
    const folder = path.join(root, 'gs');
    let directories;
    try { directories = await io.readdir(folder); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    for (const version of directories.filter(name => /^gs\d+(?:\.\d+)+$/i.test(name)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })))
      candidates.push(path.join(folder, version, 'bin', 'gswin64c.exe'));
  }
  for (const candidate of [...new Set(candidates)]) {
    try {
      await io.access(candidate);
      const { stdout } = await io.execute(candidate, ['--version'], { windowsHide: true, timeout: 10000, maxBuffer: 1024 });
      if (supportedGhostscriptVersion(stdout)) return candidate;
    } catch { /* Try another installation. Never submit a print while discovering the engine. */ }
  }
  throw new Error('Instale ou atualize o GPL Ghostscript x64 (10.08 ou superior) pelo site oficial antes de iniciar: https://ghostscript.com/releases/gsdnld.html');
}
export async function printEngine(config) {
  if (config.printEngine === 'sumatra') return { executable: await sumatraPath(config.sumatra), args: (printer, file, _paper) => printArguments(printer, file), thermal: false, name: 'Sumatra (compatibilidade)' };
  if (config.printEngine !== undefined && config.printEngine !== 'thermal') throw new Error('Modo de impressão inválido. Use thermal ou sumatra no config.json.');
  return { executable: await ghostscriptPath(config.ghostscript), args: thermalPrintArguments, thermal: true, name: 'Térmica P&B de 1 bit' };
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
/** Print failures used to be acknowledged without showing their cause in the terminal. */
export function printFailureSummary(error) {
  const clean = value => String(value ?? '').replace(/https?:\/\/[^\s]+/gi, '[URL omitida]').replace(/Bearer\s+[^\s]+/gi, 'Bearer [omitido]').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim().slice(0, 1400);
  const details = [error?.stderr, error?.stdout].map(clean).filter(Boolean);
  if (details.length) return details.join(' | ');
  if (error?.code === 'ENOENT') return 'Programa de impressao nao encontrado. Execute o instalador atualizado do agente.';
  if (error?.killed || error?.signal === 'SIGTERM') return 'Tempo limite do renderizador excedido. Confira fisicamente a impressao antes de tentar outra copia.';
  return clean(error?.message || 'Falha sem detalhes no renderizador.');
}
async function reportPrintStatus(deps, message) {
  try { await deps.status?.(message); } catch { /* Status messages never change the printing receipt. */ }
}
async function reportPrintFailure(deps, stage, error) {
  try { await deps.report?.(stage, printFailureSummary(error)); } catch { /* Diagnostics never change the printing receipt. */ }
}
/** All external operations are injectable, including the durable journal, for crash tests. */
export async function processTask(state, deps) {
  const save = async patch => { Object.assign(state, patch); await deps.save(state); };
  const reply = async outcome => { await deps.api('finish', { id: state.id, claimToken: state.claimToken, outcome, receipt: state.id + ':' + state.sha256 }); await save({ phase: 'acked' }); await deps.clean?.(); await reportPrintStatus(deps, 'Recibo confirmado: ' + ({ accepted: 'aceite do Windows', failed: 'falha antes da impressao', uncertain: 'impressao incerta' }[outcome] || outcome)); return 'done'; };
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
  await reportPrintStatus(deps, 'Tarefa recebida ' + job.id.slice(0, 8) + '. Conferindo impressora e PDF.');
  let file;
  try {
    file = await deps.preflight(job.printer);
    const bytes = await deps.api('file', { id: job.id, claimToken: state.claimToken }, true);
    verifyPdf(bytes, job); await deps.storePdf(file, bytes); await save({ phase: 'downloaded' });
    await reportPrintStatus(deps, 'PDF validado.');
  } catch (error) {
    // No OS printing call has happened in this branch. A retry can be safely authorized.
    await reportPrintFailure(deps, 'Preparacao', error);
    await save({ phase: 'failed' }); return reply('failed');
  }
  await save({ phase: 'authorizing' });
  // A lost start acknowledgement may be repeated: it has no printing side effect.
  await deps.api('start', { id: job.id, claimToken: state.claimToken });
  await save({ phase: 'submitting' });
  await reportPrintStatus(deps, 'Enviando etiqueta ao Windows...');
  try { await deps.print(job.printer, file); }
  catch (error) { await reportPrintFailure(deps, 'Envio ao Windows', error); await save({ phase: 'uncertain' }); return reply('uncertain'); }
  await save({ phase: 'submitted' }); await reportPrintStatus(deps, 'Arquivo entregue ao Windows. Confirmando recibo no site...'); return reply('accepted');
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
    await ghostscriptPath();
    const paired = await client({ server })('pair', { code, printers, platform: 'win32', deviceName: os.hostname().slice(0, 100) });
    await atomicJson(path.join(directory, 'config.json'), { server, token: paired.token, stationId: paired.stationId });
    await atomicJson(path.join(directory, 'journal.json'), { phase: 'acked' });
    console.log('Pareamento concluído. Selecione a estação e a impressora no checkout do site.');
  } finally { input.close(); }
}
async function main() {
  if (process.platform !== 'win32') throw new Error('Este agente foi preparado para Windows.');
  console.log('Agente GB ' + AGENT_VERSION);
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
    const engine = await printEngine(config); executable = engine.executable; await heartbeat();
    const timer = setInterval(() => void heartbeat(), 20000);
    console.log('Modo de impressão: ' + engine.name);
    console.log('Renderizador: ' + executable);
    console.log('Impressoras disponiveis: ' + (printerList.join(', ') || 'nenhuma; confira o driver no Windows'));
    console.log('Aguardando tarefa do checkout do site.');
    console.log('Agente GB conectado. Mantenha esta janela aberta ou minimizada. Ctrl+C para sair.');
    process.once('SIGINT', () => { clearInterval(timer); void release().finally(() => process.exit(0)); });
    for (;;) {
      try {
        if (!state || state.phase === 'acked') { state = { claimToken: randomBytes(32).toString('hex'), phase: 'new' }; await atomicJson(journal, state); }
        let paper;
        const result = await processTask(state, {
          api, save: value => atomicJson(journal, value),
          report: (stage, message) => console.error('Falha de impressao [' + stage + ']: ' + message),
          status: message => console.log(message),
          preflight: async printer => {
            if (!printerList.includes(printer)) { await heartbeat(); if (!printerList.includes(printer)) throw new Error('Impressora não instalada.'); }
            await access(executable);
            if (engine.thermal) paper = await windowsPaper(printer);
            return pdf;
          },
          storePdf: async (file, bytes) => { const handle = await open(file, 'w', 0o600); try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); } },
          print: (printer, file) => execute(executable, engine.args(printer, file, paper), { windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024 }),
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
