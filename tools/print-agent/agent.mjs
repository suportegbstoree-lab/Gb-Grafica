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
export const AGENT_VERSION = '2026.12.01.3';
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
const spoolScript = path.join(path.dirname(fileURLToPath(import.meta.url)), 'windows-spool.ps1');
function validPrinter(printer) { if (typeof printer !== 'string' || !printer || printer.length > 200 || /[\x00-\x1f]/.test(printer)) throw new Error('Impressora invalida.'); }
export function validatePrinterProfile(profile) {
  if (!profile || !['width', 'height', 'dpiX', 'dpiY', 'offsetX', 'offsetY'].every(key => Number.isSafeInteger(profile[key])) ||
    profile.width < 1 || profile.height < 1 || Math.max(profile.width, profile.height) > 32767 || profile.width * profile.height > 64000000 ||
    Math.min(profile.dpiX, profile.dpiY) < 50 || Math.max(profile.dpiX, profile.dpiY) > 2400 || profile.offsetX < 0 || profile.offsetY < 0 || profile.offsetX >= profile.width || profile.offsetY >= profile.height)
    throw new Error('Papel ou resolucao invalidos no driver da impressora.');
  return profile;
}
async function windowsBridge(mode, printer, extra = {}, run = execute) {
  validPrinter(printer);
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', spoolScript, '-Mode', mode], {
    env: { ...process.env, GB_PRINT_PRINTER: printer, ...extra }, windowsHide: true, timeout: mode === 'print' ? 60000 : 20000, maxBuffer: 1024 * 1024,
  });
  return JSON.parse(stdout.replace(/^\uFEFF/, '').trim());
}
export async function windowsPrinterProfile(printer, run = execute) { return validatePrinterProfile(await windowsBridge('profile', printer, {}, run)); }
export function validSpoolReceipt(value, job) {
  return Boolean(value && value.version === 1 && Number.isSafeInteger(value.jobId) && value.jobId > 0 && value.jobId <= 2147483647 &&
    value.printer === job.printer && value.document === 'GB-' + job.id && value.pages === 1 && Number.isSafeInteger(value.queueStatus) && value.queueStatus >= 0 && value.queueStatus <= 0xffffffff && !(value.queueStatus & 0xf67));
}
export async function windowsSubmitMono(printer, bitmap, job, profile, run = execute) {
  if (!path.isAbsolute(bitmap) || !/^[a-f0-9]{32}$/.test(job.id) || job.printer !== printer) throw new Error('Tarefa ou bitmap invalidos.');
  validatePrinterProfile(profile);
  const receipt = await windowsBridge('print', printer, { GB_PRINT_BITMAP: bitmap, GB_PRINT_DOCUMENT: 'GB-' + job.id, GB_PRINT_PROFILE: JSON.stringify(profile) }, run);
  if (!validSpoolReceipt(receipt, job)) throw new Error('O Windows nao confirmou uma tarefa valida para esta impressora. Confira a fila antes de repetir.');
  return receipt;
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
// Rendering never opens a printer. Submission is a separate native Windows operation.
export const THERMAL_PAGE_SETUP = '<< /BeginPage { pop { 0.5 ge { 1 } { 0 } ifelse } settransfer } >> setpagedevice';
export function monoRenderArguments(file, output, profile) {
  validatePrinterProfile(profile);
  if (!path.isAbsolute(file) || !path.isAbsolute(output) || !output.endsWith('page-%03d.bmp')) throw new Error('Arquivo de renderizacao invalido.');
  return ['-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=bmpmono', '-r' + profile.dpiX + 'x' + profile.dpiY,
    '-g' + profile.width + 'x' + profile.height, '-dFIXEDMEDIA', '-dPDFFitPage', '-dFirstPage=1', '-dLastPage=2',
    '-dTextAlphaBits=1', '-dGraphicsAlphaBits=1', '-sOutputFile=' + output, '-c', THERMAL_PAGE_SETUP, '-f', file];
}
export function verifyMonoBitmap(bytes, profile) {
  validatePrinterProfile(profile);
  if (!Buffer.isBuffer(bytes) || bytes.length < 62 || bytes.length > MAX_PDF || bytes.toString('ascii', 0, 2) !== 'BM' ||
    bytes.readUInt32LE(2) !== bytes.length || bytes.readUInt32LE(10) !== 62 || bytes.readUInt32LE(14) !== 40 || bytes.readUInt16LE(26) !== 1 || bytes.readUInt16LE(28) !== 1 || bytes.readUInt32LE(30) !== 0)
    throw new Error('O renderizador nao produziu um BMP monocromatico valido.');
  const width = bytes.readInt32LE(18), signedHeight = bytes.readInt32LE(22), height = Math.abs(signedHeight), stride = Math.ceil(width / 32) * 4;
  if (width !== profile.width || height !== profile.height || stride * height + 62 !== bytes.length) throw new Error('As dimensoes do bitmap nao correspondem ao papel da impressora.');
  const first = [...bytes.subarray(54, 57)], second = [...bytes.subarray(58, 61)];
  const black = first.every(value => value === 0) && second.every(value => value === 255) ? 0 : first.every(value => value === 255) && second.every(value => value === 0) ? 1 : -1;
  if (black < 0) throw new Error('O bitmap deve conter somente preto e branco.');
  let ink = false;
  for (let y = 0; y < height && !ink; y++) for (let x = 0; x < width; x++) {
    if (((bytes[62 + y * stride + (x >> 3)] >> (7 - (x % 8))) & 1) === black) { ink = true; break; }
  }
  if (!ink) throw new Error('A etiqueta renderizada ficou em branco. Nenhum trabalho foi enviado a impressora.');
  return { width, height, black, stride, blackAt(x, y) { const row = signedHeight > 0 ? height - 1 - y : y; return ((bytes[62 + row * stride + (x >> 3)] >> (7 - (x % 8))) & 1) === black; } };
}
export async function renderMonoLabel(executable, file, directory, profile, run = execute) {
  await rm(directory, { force: true, recursive: true }); await mkdir(directory, { recursive: true, mode: 0o700 });
  await run(executable, monoRenderArguments(file, path.join(directory, 'page-%03d.bmp'), profile), { windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024 });
  const files = await readdir(directory);
  if (files.length !== 1 || files[0] !== 'page-001.bmp') throw new Error('A etiqueta precisa produzir exatamente uma pagina antes de imprimir.');
  const result = path.join(directory, files[0]); verifyMonoBitmap(await readFile(result), profile); return result;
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
  return { executable: await ghostscriptPath(config.ghostscript), args: monoRenderArguments, thermal: true, name: 'Termica P&B de 1 bit + spooler Windows' };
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
  const reply = async requested => {
    const outcome = requested === 'accepted' && !validSpoolReceipt(state.spool, { id: state.id, printer: state.printer }) ? 'uncertain' : requested;
    const answer = await deps.api('finish', { id: state.id, claimToken: state.claimToken, outcome, receipt: state.id + ':' + state.sha256, ...(outcome === 'accepted' ? { spool: state.spool } : {}) });
    await save({ phase: 'acked' }); await deps.clean?.();
    await reportPrintStatus(deps, 'Recibo confirmado: ' + ({ accepted: 'tarefa confirmada no spooler Windows', failed: 'falha antes da impressao', uncertain: 'impressao incerta' }[answer?.outcome ?? outcome] || answer?.outcome || outcome)); return 'done';
  };
  if (state.phase === 'submitted') return reply('accepted');
  if (['submitting', 'uncertain'].includes(state.phase)) { await save({ phase: 'uncertain' }); return reply('uncertain'); }
  if (state.phase === 'failed') return reply('failed');
  if (state.phase === 'acked') return 'done';
  const answer = await deps.api('next', { claimToken: state.claimToken });
  if (!answer.job) return answer.blocked ? 'blocked' : 'idle';
  const job = answer.job;
  if (!/^[a-f0-9]{32}$/.test(job.id)) throw new Error('Tarefa inválida.');
  if (state.id && state.id !== job.id) await save({ phase: 'new' });
  await save({ id: job.id, sha256: job.sha256, printer: job.printer });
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
  let spool;
  try { spool = await deps.print(job.printer, file, job); if (!validSpoolReceipt(spool, job)) throw new Error('O renderizador terminou sem confirmar uma tarefa no spooler Windows. O pedido permanece sem embalar.'); }
  catch (error) { await reportPrintFailure(deps, 'Envio ao Windows', error); await save({ phase: 'uncertain' }); return reply('uncertain'); }
  await save({ phase: 'submitted', spool }); await reportPrintStatus(deps, 'Spooler Windows confirmou tarefa ' + spool.jobId + ' em ' + spool.printer + '. Confirmando recibo no site...'); return reply('accepted');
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
    const journal = path.join(directory, 'journal.json'), pdf = path.join(directory, 'label.pdf'), raster = path.join(directory, 'raster');
    const clean = async () => { await rm(pdf, { force: true }); await rm(raster, { force: true, recursive: true }); };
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
        let profile, bitmap;
        const result = await processTask(state, {
          api, save: value => atomicJson(journal, value),
          report: (stage, message) => console.error('Falha de impressao [' + stage + ']: ' + message),
          status: message => console.log(message),
          preflight: async printer => {
            if (!printerList.includes(printer)) { await heartbeat(); if (!printerList.includes(printer)) throw new Error('Impressora não instalada.'); }
            await access(executable);
            console.log('Impressora selecionada: ' + printer);
            if (engine.thermal) { profile = await windowsPrinterProfile(printer); console.log('Papel: ' + profile.width + 'x' + profile.height + ' pixels; ' + profile.dpiX + 'x' + profile.dpiY + ' DPI.'); }
            return pdf;
          },
          storePdf: async (file, bytes) => { const handle = await open(file, 'w', 0o600); try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); } if (engine.thermal) bitmap = await renderMonoLabel(executable, file, raster, profile); },
          print: async (printer, file, job) => { if (engine.thermal) return windowsSubmitMono(printer, bitmap, job, profile); await execute(executable, engine.args(printer, file), { windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024 }); },
          clean,
        });
        if (result === 'idle' && state.id) {
          // A manager may have resolved the previous task while this agent was disconnected.
          await atomicJson(journal, { ...state, phase: 'acked' }); state.phase = 'acked'; await clean();
        }
        if (Date.now() - lastHeartbeat > 45000) console.log('Aguardando conexão com a loja…');
      } catch (error) {
        console.error(error.status === 401 ? 'Estação revogada. Feche o agente e faça novo pareamento.' : 'Tarefa pendente: ' + error.message);
        if (error.status === 401) { clearInterval(timer); throw error; }
        // Explicit manager resolution makes the old receipt obsolete; never reprint it.
        if (error.status === 409 && ['submitted', 'failed', 'uncertain', 'submitting'].includes(state?.phase)) {
          const current = await api('next', { claimToken: state.claimToken }).catch(() => ({ blocked: true }));
          if (!current.blocked && !current.job) { state.phase = 'acked'; await atomicJson(journal, state); await clean(); }
        }
      }
      await new Promise(resolve => setTimeout(resolve, 1500));
    }
  } finally { await release(); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1; });
