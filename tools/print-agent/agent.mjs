/** GB Print Agent. Windows, Node 22+, built-in modules only. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, rm, access, readdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline/promises';
import { deflateSync } from 'node:zlib';
const execute = promisify(execFile), MAX_PDF = 50 * 1024 * 1024;
export const AGENT_VERSION = '2026.12.27.1';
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
  for (const candidate of [configured, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'GBGrafica', 'PrintAgent', 'SumatraPDF.exe'), process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'SumatraPDF', 'SumatraPDF.exe'), process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'SumatraPDF', 'SumatraPDF.exe'), process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'SumatraPDF', 'SumatraPDF.exe')].filter(Boolean)) {
    try { await access(candidate); return candidate; } catch { /* Try another standard installation. */ }
  }
  throw new Error('Instale o SumatraPDF antes de iniciar o agente.');
}
export function printArguments(printer, file) {
  if (typeof printer !== 'string' || !printer || /[\x00-\x1f]/.test(printer) || !path.isAbsolute(file)) throw new Error('Impressora ou arquivo inválido.');
  // Explicit single copy, regardless of defaults embedded in the PDF. Never use a shell.
  return ['-print-to', printer, '-print-settings', 'fit,simplex,1x', '-silent', file];
}
/** Clean only the temporary output; let the original Sumatra/driver path handle printing. */
export function cleanRenderArguments(file, output) {
  if (!path.isAbsolute(file) || !path.isAbsolute(output) || !output.endsWith('page-%03d.pbm')) throw new Error('Arquivo de renderizacao invalido.');
  return ['-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=pbmraw', '-r300', '-dUseCropBox', '-dFirstPage=1', '-dLastPage=2',
    '-dTextAlphaBits=1', '-dGraphicsAlphaBits=1', '-sOutputFile=' + output, '-c', THERMAL_PAGE_SETUP, '-f', file];
}
export function readMonoPbm(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_PDF) throw new Error('Imagem monocromatica invalida.');
  let at = 0;
  const white = byte => [9, 10, 11, 12, 13, 32].includes(byte);
  const token = () => {
    for (;;) {
      while (white(bytes[at])) at++;
      if (bytes[at] !== 35) break;
      while (at < bytes.length && bytes[at] !== 10) at++;
    }
    const start = at; while (at < bytes.length && !white(bytes[at])) at++;
    return bytes.toString('ascii', start, at);
  };
  const magic = token(), widthText = token(), heightText = token();
  const width = Number(widthText), height = Number(heightText);
  if (magic !== 'P4' || !/^\d{1,5}$/.test(widthText) || !/^\d{1,5}$/.test(heightText) || width < 1 || height < 1 ||
    Math.max(width, height) > 32767 || width * height > 64000000 || !white(bytes[at])) throw new Error('Imagem monocromatica invalida.');
  // Exactly one separator: the first raster byte may itself be whitespace or '#'.
  if (bytes[at] === 13 && bytes[at + 1] === 10) at += 2; else at++;
  const stride = Math.ceil(width / 8), data = bytes.subarray(at);
  if (data.length !== stride * height) throw new Error('Imagem monocromatica incompleta.');
  let ink = false;
  for (let y = 0; y < height && !ink; y++) {
    for (let x = 0; x < width; x++) if (data[y * stride + (x >> 3)] & (128 >> (x % 8))) { ink = true; break; }
  }
  if (!ink) throw new Error('A etiqueta renderizada ficou em branco. Nenhum trabalho foi enviado a impressora.');
  return { width, height, data };
}
export function monoPbmPdf(bytes) {
  const image = readMonoPbm(bytes), width = image.width * 72 / 300, height = image.height * 72 / 300;
  const content = Buffer.from(`q ${width} 0 0 ${height} 0 0 cm /Label Do Q\n`);
  const pixels = deflateSync(image.data);
  const objects = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Label 5 0 R >> >> /Contents 4 0 R >>`),
    Buffer.concat([Buffer.from(`<< /Length ${content.length} >>\nstream\n`), content, Buffer.from('endstream')]),
    Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceGray /BitsPerComponent 1 /Decode [1 0] /Interpolate false /Filter /FlateDecode /Length ${pixels.length} >>\nstream\n`), pixels, Buffer.from('\nendstream')]),
  ];
  const chunks = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')], offsets = [0];
  let offset = chunks[0].length;
  objects.forEach((object, index) => { offsets.push(offset); const chunk = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), object, Buffer.from('\nendobj\n')]); chunks.push(chunk); offset += chunk.length; });
  chunks.push(Buffer.from(`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(value => String(value).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`));
  return Buffer.concat(chunks);
}
export async function prepareSumatraPdf(executable, file, directory, run = execute) {
  await rm(directory, { force: true, recursive: true }); await mkdir(directory, { recursive: true, mode: 0o700 });
  await run(executable, cleanRenderArguments(file, path.join(directory, 'page-%03d.pbm')), { windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024 });
  const files = await readdir(directory);
  if (files.length !== 1 || files[0] !== 'page-001.pbm') throw new Error('A etiqueta precisa produzir exatamente uma pagina antes de imprimir.');
  const clean = monoPbmPdf(await readFile(path.join(directory, files[0]))), target = path.join(directory, 'label-clean.pdf');
  const handle = await open(target, 'wx', 0o600); try { await handle.writeFile(clean); await handle.sync(); } finally { await handle.close(); }
  return target;
}
export function validSumatraReceipt(value, job) {
  return Boolean(value && value.version === 1 && value.engine === 'sumatra' && value.taskId === job.id && value.printer === job.printer &&
    value.sourceSha256 === job.sha256 && /^[a-f0-9]{64}$/.test(value.renderedSha256) && value.exitCode === 0 && value.pages === 1);
}
export async function submitSumatra(executable, printer, file, job, run = execute) {
  if (!/^[a-f0-9]{32}$/.test(job.id) || printer !== job.printer || !/^[a-f0-9]{64}$/.test(job.sha256)) throw new Error('Tarefa invalida.');
  const bytes = await readFile(file);
  if (bytes.length < 8 || bytes.length > MAX_PDF || bytes.toString('ascii', 0, 5) !== '%PDF-') throw new Error('PDF de impressao invalido.');
  await run(executable, printArguments(printer, file), { windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024 });
  // Sumatra's exit code confirms its print operation, not a physical sheet or spooler ID.
  return { version: 1, engine: 'sumatra', taskId: job.id, printer, sourceSha256: job.sha256, renderedSha256: digest(bytes), exitCode: 0, pages: 1 };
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
  if (config.printEngine !== undefined && !['thermal', 'sumatra'].includes(config.printEngine)) throw new Error('Modo de impressão inválido. Use thermal ou sumatra no config.json.');
  return { executable: await sumatraPath(config.sumatra), renderer: await ghostscriptPath(config.ghostscript), name: 'SumatraPDF + limpeza P&B' };
}
export function client(config, fetcher = fetch) {
  const origin = serverOrigin(config.server, config.development === true);
  return async (action, body = {}, pdf = false, signedSource = undefined) => {
    if (!['pair', 'heartbeat', 'next', 'file', 'start', 'finish'].includes(action)) throw new Error('Operação inválida.');
    let source = signedSource;
    if (!pdf || action !== 'file' || !source) {
      const response = await fetcher(origin + '/api/print-agent/' + action, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(pdf ? 60000 : 20000), headers: { 'Content-Type': 'application/json', ...(config.token ? { Authorization: 'Bearer ' + config.token } : {}) }, body: JSON.stringify(body) });
      if (!response.ok) { const error = await response.json().catch(() => ({})); throw Object.assign(new Error(error.error || 'Falha de comunicação com a loja.'), { status: response.status }); }
      if (!pdf) return response.json();
      source = await response.json();
    }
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
  const timed = async (stage, action) => {
    const start = performance.now();
    try { return await action(); } finally { try { deps.timing?.(stage, Math.round(performance.now() - start)); } catch { /* Diagnostics only. */ } }
  };
  const save = async patch => { Object.assign(state, patch); await deps.save(state); };
  const reply = async requested => {
    const outcome = requested === 'accepted' && !validSpoolReceipt(state.spool, state) && !validSumatraReceipt(state.submission, state) ? 'uncertain' : requested;
    const answer = await timed('recibo', () => deps.api('finish', { id: state.id, claimToken: state.claimToken, outcome, receipt: state.id + ':' + state.sha256, ...(outcome === 'accepted' ? { ...(state.spool ? { spool: state.spool } : {}), ...(state.submission ? { submission: state.submission } : {}) } : {}) }));
    await save({ phase: 'acked' }); await deps.clean?.();
    await reportPrintStatus(deps, 'Recibo confirmado: ' + ({ accepted: state.submission ? 'envio confirmado pelo SumatraPDF' : 'tarefa confirmada no spooler Windows', failed: 'falha antes da impressao', uncertain: 'impressao incerta' }[answer?.outcome ?? outcome] || answer?.outcome || outcome)); return 'done';
  };
  if (state.phase === 'submitted') return reply('accepted');
  if (['submitting', 'uncertain'].includes(state.phase)) { await save({ phase: 'uncertain' }); return reply('uncertain'); }
  if (state.phase === 'failed') return reply('failed');
  if (state.phase === 'acked') return 'done';
  const reservationStarted = performance.now();
  const answer = await deps.api('next', { claimToken: state.claimToken, includeFile: true });
  if (answer.job) { try { deps.timing?.('consulta e reserva', Math.round(performance.now() - reservationStarted)); } catch { /* Diagnostics only. */ } }
  if (!answer.job) return answer.blocked ? 'blocked' : 'idle';
  const job = answer.job;
  if (!/^[a-f0-9]{32}$/.test(job.id)) throw new Error('Tarefa inválida.');
  if (state.id && state.id !== job.id) await save({ phase: 'new', spool: null, submission: null });
  await save({ id: job.id, sha256: job.sha256, printer: job.printer });
  if (job.state === 'uncertain' || (job.state === 'printing' && !['authorizing', 'downloaded'].includes(state.phase))) {
    await save({ phase: 'uncertain' }); return reply('uncertain');
  }
  await reportPrintStatus(deps, 'Tarefa recebida ' + job.id.slice(0, 8) + '. Conferindo impressora e PDF.');
  let file;
  try {
    const input = { id: job.id, claimToken: state.claimToken };
    const [destination, bytes] = await Promise.all([
      timed('verificacao da impressora', () => deps.preflight(job.printer)),
      timed('download PDF', async () => {
        if (answer.file) { try { return await deps.api('file', input, true, answer.file); } catch { /* Refresh expired/failed signed URL. */ } }
        return deps.api('file', input, true);
      }),
    ]);
    file = destination;
    verifyPdf(bytes, job); await timed('limpeza e renderizacao', () => deps.storePdf(file, bytes)); await save({ phase: 'downloaded' });
    await reportPrintStatus(deps, 'PDF validado.');
  } catch (error) {
    // No OS printing call has happened in this branch. A retry can be safely authorized.
    await reportPrintFailure(deps, 'Preparacao', error);
    await save({ phase: 'failed' }); return reply('failed');
  }
  await save({ phase: 'authorizing' });
  // A lost start acknowledgement may be repeated: it has no printing side effect.
  await timed('autorizacao', () => deps.api('start', { id: job.id, claimToken: state.claimToken }));
  await save({ phase: 'submitting' });
  await reportPrintStatus(deps, 'Enviando etiqueta ao Windows...');
  let receipt;
  try { receipt = await timed('envio Windows', () => deps.print(job.printer, file, job)); if (!validSpoolReceipt(receipt, job) && !validSumatraReceipt(receipt, job)) throw new Error('O programa de impressao terminou sem confirmar o envio da etiqueta. O pedido permanece sem embalar.'); }
  catch (error) { await reportPrintFailure(deps, 'Envio ao Windows', error); await save({ phase: 'uncertain' }); return reply('uncertain'); }
  const sumatra = validSumatraReceipt(receipt, job);
  await save({ phase: 'submitted', spool: sumatra ? null : receipt, submission: sumatra ? receipt : null });
  await reportPrintStatus(deps, sumatra ? 'SumatraPDF concluiu o envio para ' + job.printer + '. Confirmando recibo no site...' : 'Spooler Windows confirmou tarefa ' + receipt.jobId + ' em ' + receipt.printer + '. Confirmando recibo no site...'); return reply('accepted');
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
    await printEngine({});
    const paired = await client({ server })('pair', { code, printers, platform: 'win32', deviceName: os.hostname().slice(0, 100) });
    await atomicJson(path.join(directory, 'config.json'), { server, token: paired.token, stationId: paired.stationId });
    await atomicJson(path.join(directory, 'journal.json'), { phase: 'acked' });
    console.log('Pareamento concluído. Selecione a estação e a impressora no checkout do site.');
  } finally { input.close(); }
}
/** Tray shutdown waits for the current iteration, including its durable print receipt. */
export function stopControl(input) {
  let requested = false;
  const reader = input ? readline.createInterface({ input, terminal: false }) : undefined;
  reader?.on('line', line => { if (line === 'GB_STOP') requested = true; });
  reader?.on('close', () => { requested = true; });
  return { get requested() { return requested; }, request() { requested = true; }, close() { reader?.close(); } };
}
export async function runWhileActive(iteration, stop, pause = result => new Promise(resolve => setTimeout(resolve, result === 'idle' ? 750 : 1500))) {
  while (!stop.requested) { const result = await iteration(); if (!stop.requested && result !== 'done') await pause(result); }
}
async function main() {
  if (process.platform !== 'win32') throw new Error('Este agente foi preparado para Windows.');
  console.log('Agente GB ' + AGENT_VERSION);
  const directory = path.join(process.env.LOCALAPPDATA || os.homedir(), 'GBGrafica', 'PrintAgent');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const release = await lock(directory);
  let timer, stop;
  try {
    if (process.argv.includes('--setup')) { await setup(directory); return; }
    if (!await readJson(path.join(directory, 'config.json'))) {
      if (process.argv.includes('--background')) throw new Error('Estacao nao pareada. Execute Instalar.cmd antes de iniciar pela bandeja.');
      await setup(directory);
    }
    const config = await readJson(path.join(directory, 'config.json')), api = client(config);
    const journal = path.join(directory, 'journal.json'), pdf = path.join(directory, 'label.pdf'), raster = path.join(directory, 'raster');
    const clean = async () => { await rm(pdf, { force: true }); await rm(raster, { force: true, recursive: true }); };
    let state = await readJson(journal), printerList = [], executable, lastHeartbeat = 0, busyHeartbeat = false, queueState;
    const heartbeat = async () => {
      if (busyHeartbeat) return; busyHeartbeat = true;
      try { printerList = await windowsPrinters(); await api('heartbeat', { printers: printerList, claimToken: state?.claimToken }); lastHeartbeat = Date.now(); }
      catch (error) { console.error('Conexão da estação:', error.message); }
      finally { busyHeartbeat = false; }
    };
    const engine = await printEngine(config); executable = engine.executable; await heartbeat();
    timer = setInterval(() => void heartbeat(), 20000);
    console.log('Modo de impressão: ' + engine.name);
    console.log('Renderizador: ' + executable);
    console.log('Limpeza P&B: ' + engine.renderer);
    console.log('Impressoras disponiveis: ' + (printerList.join(', ') || 'nenhuma; confira o driver no Windows'));
    console.log('Aguardando tarefa do checkout do site.');
    console.log(process.argv.includes('--background') ? 'Agente GB em execucao. Minimizar ou fechar o diagnostico mantem o icone na bandeja. Use Sair no icone para encerrar.' : 'Agente GB em execucao. Ctrl+C para encerrar apos a tarefa atual.');
    stop = stopControl(process.argv.includes('--background') ? process.stdin : undefined);
    process.once('SIGINT', () => { console.log('Encerrando apos a tarefa atual...'); stop.request(); });
    await runWhileActive(async () => {
      try {
        if (!state || state.phase === 'acked') { state = { claimToken: randomBytes(32).toString('hex'), phase: 'new' }; await atomicJson(journal, state); }
        let prepared;
        const result = await processTask(state, {
          api, save: value => atomicJson(journal, value),
          report: (stage, message) => console.error('Falha de impressao [' + stage + ']: ' + message),
          status: message => console.log(message),
          timing: (stage, ms) => console.log('Tempo [' + stage + ']: ' + ms + ' ms'),
          preflight: async printer => {
            if (!printerList.includes(printer)) { await heartbeat(); if (!printerList.includes(printer)) throw new Error('Impressora não instalada.'); }
            await access(executable);
            console.log('Impressora selecionada: ' + printer);
            return pdf;
          },
          storePdf: async (file, bytes) => { const handle = await open(file, 'w', 0o600); try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); } prepared = await prepareSumatraPdf(engine.renderer, file, raster); },
          print: async (printer, _file, job) => submitSumatra(executable, printer, prepared, job),
          clean,
        });
        if (result === 'blocked' && queueState !== 'blocked') console.error('Estacao aguardando uma tentativa anterior ainda sem encerramento. Confira a impressao pendente no checkout; nenhuma nova copia foi enviada.');
        if (queueState === 'blocked' && result === 'idle') console.log('Estacao liberada. Aguardando uma nova tarefa.');
        queueState = result;
        if (result === 'idle' && state.id) {
          // A manager may have resolved the previous task while this agent was disconnected.
          await atomicJson(journal, { ...state, phase: 'acked' }); state.phase = 'acked'; await clean();
        }
        if (Date.now() - lastHeartbeat > 45000) console.log('Aguardando conexão com a loja…');
        return result;
      } catch (error) {
        console.error(error.status === 401 ? 'Estação revogada. Feche o agente e faça novo pareamento.' : 'Tarefa pendente: ' + error.message);
        if (error.status === 401) { clearInterval(timer); throw error; }
        // Explicit manager resolution makes the old receipt obsolete; never reprint it.
        if (error.status === 409 && ['submitted', 'failed', 'uncertain', 'submitting'].includes(state?.phase)) {
          const current = await api('next', { claimToken: state.claimToken }).catch(() => ({ blocked: true }));
          if (!current.blocked && !current.job) { state.phase = 'acked'; await atomicJson(journal, state); await clean(); }
        }
      }
    }, stop);
    console.log('Agente encerrado. Diario preservado.');
  } finally { clearInterval(timer); stop?.close(); await release(); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1; });
