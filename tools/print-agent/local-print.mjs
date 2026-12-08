/** Explicit local batches. No shop API, checkout journal or automatic retry. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, open, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { cleanRenderArguments, printArguments, printEngine, printFailureSummary, readMonoPbm, stopControl, windowsPrinters } from './agent.mjs';

const execute = promisify(execFile);
export const LOCAL_LIMITS = Object.freeze({ files: 50, copies: 1000, pages: 1000, sheets: 10000, pdfBytes: 50 * 1024 * 1024, sourceBytes: 250 * 1024 * 1024, rasterBytes: 512 * 1024 * 1024 });
const validText = value => typeof value === 'string' && value.length > 0 && !/[\0\r\n]/.test(value);
export function validateLocalRequest(value) {
  if (!value || !validText(value.printer) || value.printer.length > 200 || /[\x00-\x1f]/.test(value.printer) ||
      !Number.isSafeInteger(value.copies) || value.copies < 1 || value.copies > LOCAL_LIMITS.copies ||
      !Array.isArray(value.files) || !value.files.length || value.files.length > LOCAL_LIMITS.files ||
      value.files.some(file => !validText(file) || file.length > 32767 || !path.isAbsolute(file) || path.extname(file).toLowerCase() !== '.pdf'))
    throw new Error('Selecione de 1 a 50 PDFs, uma impressora e de 1 a 1000 copias de cada arquivo.');
  const keys = value.files.map(file => process.platform === 'win32' ? path.normalize(file).toLowerCase() : path.normalize(file));
  if (new Set(keys).size !== keys.length) throw new Error('O mesmo PDF foi selecionado mais de uma vez. Ajuste o numero de copias.');
  return { printer: value.printer, copies: value.copies, files: [...value.files] };
}
/** Base64 keeps Unicode paths literal across the Windows/.NET/Node boundary. */
export function parseLocalRequest(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > 2 * 1024 * 1024) throw new Error('Solicitacao local invalida.');
  const lines = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '').trimEnd().split(/\r?\n/);
  if (lines.shift() !== 'GB_LOCAL_PRINT_V1' || lines.length < 3 || lines.length > LOCAL_LIMITS.files + 2) throw new Error('Solicitacao local invalida.');
  const decode = value => {
    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) throw new Error('Solicitacao local invalida.');
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(value, 'base64'));
  };
  const printer = decode(lines.shift()), copies = lines.shift();
  if (!/^[1-9]\d{0,3}$/.test(copies)) throw new Error('Quantidade de copias invalida.');
  return validateLocalRequest({ printer, copies: Number(copies), files: lines.map(decode) });
}
export function localPrintArguments(printer, file, copies) {
  if (!Number.isSafeInteger(copies) || copies < 1 || copies > LOCAL_LIMITS.copies) throw new Error('Quantidade de copias invalida.');
  const args = printArguments(printer, file);
  args[3] = 'fit,simplex,' + copies + 'x';
  return args;
}
/** @param {number} remainingPages */
export function localRenderArguments(file, output, remainingPages = LOCAL_LIMITS.pages) {
  if (!Number.isSafeInteger(remainingPages) || remainingPages < 1 || remainingPages > LOCAL_LIMITS.pages) throw new Error('Limite de paginas locais excedido.');
  // Render one extra page to detect overflow instead of silently truncating a PDF.
  return cleanRenderArguments(file, output).map(value => value === '-dLastPage=2' ? '-dLastPage=' + (remainingPages + 1) : value);
}
/** The local output may contain many pages; the checkout's one-page renderer is unchanged. */
export function localMonoPdf(pages) {
  if (!Array.isArray(pages) || !pages.length || pages.length > LOCAL_LIMITS.pages) throw new Error('Quantidade de paginas invalida.');
  const objects = [Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from(`<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] /Count ${pages.length} >>`)];
  for (const bytes of pages) {
    const image = readMonoPbm(bytes), width = image.width * 72 / 300, height = image.height * 72 / 300, id = objects.length + 1;
    const content = Buffer.from(`q ${width} 0 0 ${height} 0 0 cm /Label Do Q\n`), pixels = deflateSync(image.data);
    objects.push(Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Label ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`),
      Buffer.concat([Buffer.from(`<< /Length ${content.length} >>\nstream\n`), content, Buffer.from('endstream')]),
      Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceGray /BitsPerComponent 1 /Decode [1 0] /Interpolate false /Filter /FlateDecode /Length ${pixels.length} >>\nstream\n`), pixels, Buffer.from('\nendstream')]));
  }
  const chunks = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')], offsets = [0]; let offset = chunks[0].length;
  objects.forEach((object, index) => { offsets.push(offset); const chunk = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), object, Buffer.from('\nendobj\n')]); chunks.push(chunk); offset += chunk.length; });
  const size = objects.length + 1;
  chunks.push(Buffer.from(`xref\n0 ${size}\n0000000000 65535 f \n${offsets.slice(1).map(value => String(value).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`));
  return Buffer.concat(chunks);
}
async function readLocalPdf(file) {
  const handle = await open(file, 'r');
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size < 8 || info.size > LOCAL_LIMITS.pdfBytes) throw new Error('Cada arquivo deve ser um PDF de ate 50 MB.');
    const parts = []; let size = 0;
    for await (const part of handle.createReadStream({ autoClose: false })) {
      size += part.length; if (size > LOCAL_LIMITS.pdfBytes) throw new Error('Cada arquivo deve ter ate 50 MB.'); parts.push(part);
    }
    const bytes = Buffer.concat(parts);
    if (bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error('O arquivo selecionado nao e um PDF valido.');
    return bytes;
  } finally { await handle.close(); }
}
export async function prepareLocalPdf(renderer, source, directory, budget, run = execute) {
  await mkdir(directory, { mode: 0o700 });
  await run(renderer, localRenderArguments(source, path.join(directory, 'page-%03d.pbm'), LOCAL_LIMITS.pages - budget.pages), { windowsHide: true, timeout: 300000, maxBuffer: 1024 * 1024 });
  const entries = await readdir(directory, { withFileTypes: true });
  if (!entries.length || entries.some(entry => !entry.isFile() || !/^page-\d{3,}\.pbm$/.test(entry.name))) throw new Error('O PDF nao produziu paginas validas.');
  const files = entries.map(entry => entry.name).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
  if (files.length + budget.pages > LOCAL_LIMITS.pages) throw new Error('O lote excede 1000 paginas. Divida os arquivos em lotes menores.');
  const pages = [];
  for (let i = 0; i < files.length; i++) {
    if (Number(files[i].match(/\d+/)[0]) !== i + 1) throw new Error('A preparacao do PDF ficou incompleta.');
    const file = path.join(directory, files[i]), info = await stat(file);
    if (info.size > LOCAL_LIMITS.pdfBytes || info.size + budget.bytes > LOCAL_LIMITS.rasterBytes) throw new Error('O lote e grande demais para preparar. Divida os arquivos.');
    budget.bytes += info.size;
    pages.push(await readFile(file));
  }
  const output = path.join(directory, 'local-clean.pdf');
  await writeFile(output, localMonoPdf(pages), { flag: 'wx', mode: 0o600 }); budget.pages += files.length;
  return { file: output, pages: files.length };
}
export async function processLocalBatch(request, deps) {
  const batch = validateLocalRequest(request), stopped = () => deps.stop?.requested === true;
  const report = value => { try { deps.status?.('Local: ' + value); } catch { /* Diagnostics never trigger a retry or interrupt submission. */ } };
  const printers = await deps.printers();
  if (!printers.includes(batch.printer)) throw new Error('A impressora selecionada nao esta instalada no Windows.');
  await mkdir(deps.directory, { recursive: true, mode: 0o700 });
  const temporary = await mkdtemp(path.join(deps.directory, 'local-')), budget = { bytes: 0, pages: 0 }, prepared = [];
  let sourceBytes = 0, submitted = 0;
  try {
    for (let i = 0; i < batch.files.length; i++) {
      if (stopped()) return { cancelled: true, submitted, files: batch.files.length };
      report('preparando PDF ' + (i + 1) + '/' + batch.files.length + '.');
      const bytes = await readLocalPdf(batch.files[i]); sourceBytes += bytes.length;
      if (sourceBytes > LOCAL_LIMITS.sourceBytes) throw new Error('Os PDFs selecionados excedem 250 MB. Divida os arquivos.');
      const snapshot = path.join(temporary, 'source-' + i + '.pdf'); await writeFile(snapshot, bytes, { flag: 'wx', mode: 0o600 });
      prepared.push(await prepareLocalPdf(deps.engine.renderer, snapshot, path.join(temporary, 'pdf-' + i), budget, deps.run));
      if (budget.pages * batch.copies > LOCAL_LIMITS.sheets) throw new Error('O lote excede 10000 paginas contando as copias. Diminua a quantidade.');
    }
    // Every PDF is validated before the first printing command. No network or checkout side effects.
    report(budget.pages + ' pagina(s), ' + batch.copies + ' copia(s) de cada PDF. Total: ' + budget.pages * batch.copies + ' pagina(s).');
    for (let i = 0; i < prepared.length; i++) {
      if (stopped()) { report('lote interrompido. PDFs enviados: ' + submitted + '/' + prepared.length + '.'); return { cancelled: true, submitted, files: prepared.length }; }
      report('enviando PDF ' + (i + 1) + '/' + prepared.length + ' para ' + batch.printer + '.');
      try {
        await deps.run(deps.engine.executable, localPrintArguments(batch.printer, prepared[i].file, batch.copies), { windowsHide: true, timeout: 300000, maxBuffer: 1024 * 1024 });
      } catch (error) {
        throw new Error('Envio local incerto no PDF ' + (i + 1) + '. Confira a impressora e a fila do Windows antes de repetir. Nenhuma tentativa sera repetida automaticamente. ' + printFailureSummary(error));
      }
      submitted++; report('PDF ' + submitted + '/' + prepared.length + ': envio concluido pelo SumatraPDF.');
    }
    report('lote enviado. Confira a saida na impressora. Nenhum pedido do site foi alterado.');
    return { cancelled: false, submitted, files: prepared.length, pages: budget.pages, copies: batch.copies };
  } finally { await rm(temporary, { force: true, recursive: true }); }
}
/** An orphaned worker may still be finishing a print after the tray was forcibly closed. */
export async function lockLocalBatch(directory) {
  const file = path.join(directory, 'local.lock');
  try { const handle = await open(file, 'wx', 0o600); try { await handle.writeFile(String(process.pid)); await handle.sync(); } finally { await handle.close(); } }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const pid = Number(await readFile(file, 'utf8'));
    if (!Number.isSafeInteger(pid) || pid < 1) throw new Error('Trava local invalida. Confira os processos de impressao antes de remove-la.');
    try { process.kill(pid, 0); }
    catch (failure) { if (failure.code === 'ESRCH') { await rm(file); return lockLocalBatch(directory); } throw failure; }
    throw new Error('Um lote local ja esta em andamento. Aguarde o envio atual antes de iniciar outro.');
  }
  return () => rm(file, { force: true });
}
async function main() {
  if (process.platform !== 'win32') throw new Error('A impressao local foi preparada para Windows.');
  const directory = path.join(process.env.LOCALAPPDATA || os.homedir(), 'GBGrafica', 'PrintAgent');
  const request = process.argv[2];
  if (!request || process.argv.length !== 3 || path.dirname(path.resolve(request)).toLowerCase() !== path.resolve(directory, 'local-requests').toLowerCase() || !/^[a-f0-9]{32}\.request$/.test(path.basename(request))) throw new Error('Abra a impressao local pelo icone do Agente GB.');
  const stop = stopControl(process.stdin); let release;
  try {
    release = await lockLocalBatch(directory);
    const info = await stat(request); if (info.size > 2 * 1024 * 1024) throw new Error('Solicitacao local invalida.');
    const batch = parseLocalRequest(await readFile(request)), config = JSON.parse(await readFile(path.join(directory, 'config.json'), 'utf8'));
    const engine = await printEngine(config);
    await processLocalBatch(batch, { directory: path.join(directory, 'local-runs'), engine, printers: windowsPrinters, run: execute, stop, status: message => console.log(message) });
  } finally { stop.close(); try { await release?.(); } finally { await rm(request, { force: true }); } }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error('Impressao local: ' + printFailureSummary(error)); process.exitCode = 1; });
