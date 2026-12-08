import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { PDFDocument, PDFName, PDFRawStream, rgb } from 'pdf-lib';
import { LOCAL_LIMITS, validateLocalRequest, parseLocalRequest, localPrintArguments, localRenderArguments, localMonoPdf, processLocalBatch, prepareLocalPdf, lockLocalBatch } from '../../tools/print-agent/local-print.mjs';
import { cleanRenderArguments, printArguments, monoPbmPdf, readMonoPbm } from '../../tools/print-agent/agent.mjs';

const execute = promisify(execFile), hasGs = spawnSync('gs', ['--version']).status === 0;
const pbm = (byte = 0x81) => Buffer.concat([Buffer.from('P4\n8 1\n'), Buffer.from([byte])]);
const printer = 'Térmica USB " $(literal) & nome';
const encode = value => Buffer.from(value).toString('base64');

test('trava local impede dois workers mesmo após reabrir a bandeja e não toca na trava do checkout', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'gb-local-lock-'));
  try {
    const journal = path.join(directory, 'agent.lock'); await writeFile(journal, 'site');
    const release = await lockLocalBatch(directory);
    await assert.rejects(() => lockLocalBatch(directory), /lote local ja esta em andamento/);
    assert.equal((await readFile(journal)).toString(), 'site'); await release();
    await writeFile(path.join(directory, 'local.lock'), '2147483647');
    const releaseStale = await lockLocalBatch(directory); assert.equal((await readFile(path.join(directory, 'local.lock'))).toString(), String(process.pid)); await releaseStale();
    await writeFile(path.join(directory, 'local.lock'), 'invalida'); await assert.rejects(() => lockLocalBatch(directory), /Trava local invalida/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('solicitação local mantém caminhos Unicode e quantidade literal; recusa arquivos repetidos e entradas inválidas', () => {
  const file = path.join(tmpdir(), 'nome com espaço é & (pedido).pdf');
  const request = { printer, copies: 3, files: [file] };
  const bytes = Buffer.from(['GB_LOCAL_PRINT_V1', encode(printer), '3', encode(file), ''].join('\r\n'));
  assert.deepEqual(parseLocalRequest(bytes), request);
  for (const patch of [{ copies: 0 }, { copies: 1.5 }, { copies: 1001 }, { copies: '2' }, { printer: 'x\nGB_STOP' }, { files: [] }, { files: ['relative.pdf'] }, { files: [file, file] }, { files: [file + '.exe'] }, { files: Array.from({ length: 51 }, (_, i) => path.join(tmpdir(), i + '.pdf')) }])
    assert.throws(() => validateLocalRequest({ ...request, ...patch }));
  for (const value of ['INVALID\n', 'GB_LOCAL_PRINT_V1\n' + encode(printer) + '\n2x\n' + encode(file), 'GB_LOCAL_PRINT_V1\n!invalid!\n2\n' + encode(file)]) assert.throws(() => parseLocalRequest(Buffer.from(value)));
  assert.throws(() => parseLocalRequest(Buffer.alloc(2 * 1024 * 1024 + 1)));
});

test('cópias e todas as páginas pertencem apenas ao modo local; checkout continua com uma página e uma cópia', () => {
  const file = path.join(tmpdir(), 'arquivo.pdf'), output = path.join(tmpdir(), 'page-%03d.pbm');
  assert.deepEqual(localPrintArguments(printer, file, 7), ['-print-to', printer, '-print-settings', 'fit,simplex,7x', '-silent', file]);
  assert.deepEqual(printArguments(printer, file), ['-print-to', printer, '-print-settings', 'fit,simplex,1x', '-silent', file]);
  assert.ok(localRenderArguments(file, output).includes('-dLastPage=1001'));
  assert.ok(localRenderArguments(file, output, 5).includes('-dLastPage=6'));
  assert.ok(cleanRenderArguments(file, output).includes('-dLastPage=2'));
  for (const count of [0, -1, 1.1, NaN, 1001]) assert.throws(() => localPrintArguments(printer, file, count));
  assert.throws(() => localRenderArguments(file, output, 0));
});

test('PDF local preserva ordem, dimensões e raster de 1 bit em várias páginas e coincide com o checkout na página única', async () => {
  assert.deepEqual(localMonoPdf([pbm()]), monoPbmPdf(pbm()));
  const pages = [pbm(0x81), Buffer.concat([Buffer.from('P4\n16 2\n'), Buffer.from([0x20, 0x80, 0x81, 0x01])])];
  const pdf = await PDFDocument.load(localMonoPdf(pages)); assert.equal(pdf.getPageCount(), 2);
  for (let i = 0; i < pages.length; i++) {
    const expected = readMonoPbm(pages[i]), page = pdf.getPage(i), xobjects = page.node.Resources()!.lookup(PDFName.of('XObject')) as any;
    const image = xobjects.lookup(PDFName.of('Label')) as PDFRawStream;
    assert.equal(image.dict.get(PDFName.of('BitsPerComponent'))!.toString(), '1');
    assert.equal(image.dict.get(PDFName.of('Interpolate'))!.toString(), 'false');
    assert.deepEqual(inflateSync(image.contents), expected.data);
    assert.deepEqual(page.getSize(), { width: expected.width * 72 / 300, height: expected.height * 72 / 300 });
  }
  assert.throws(() => localMonoPdf([pbm(), Buffer.from('P4\n8 1\n\0')]), /em branco/);
});

async function fixture(count = 2) {
  const directory = await mkdtemp(path.join(tmpdir(), 'gb-local-test-'));
  const files = Array.from({ length: count }, (_, i) => path.join(directory, 'pedido ' + i + ' é.pdf'));
  for (const file of files) await writeFile(file, '%PDF-1.7\noriginal local');
  const journal = path.join(directory, 'journal.json'), config = path.join(directory, 'config.json');
  await writeFile(journal, '{"phase":"submitting","id":"tarefa-do-site"}'); await writeFile(config, '{"token":"segredo-local"}');
  const events: string[] = [], logs: string[] = [], stop = { requested: false };
  const deps = {
    directory: path.join(directory, 'runs'), engine: { renderer: 'ghostscript-teste', executable: 'sumatra-teste' },
    printers: async () => [printer], stop, status: message => logs.push(message),
    run: async (executable: string, args: string[], options: any) => {
      assert.equal(options.shell, undefined); assert.equal(options.windowsHide, true);
      if (executable === 'ghostscript-teste') {
        events.push('prepare'); const output = args.find(value => value.startsWith('-sOutputFile=')).slice('-sOutputFile='.length);
        assert.match((await readFile(args.at(-1)!)).toString(), /^%PDF-/);
        await writeFile(output.replace('%03d', '001'), pbm());
        if (events.filter(value => value === 'prepare').length === 1) await writeFile(output.replace('%03d', '002'), pbm(0x23));
      } else {
        assert.equal(executable, 'sumatra-teste'); assert.equal(events.filter(value => value === 'prepare').length, count, 'prepara todos os PDFs antes de qualquer impressão');
        events.push('print'); assert.deepEqual(args.slice(0, 5), ['-print-to', printer, '-print-settings', 'fit,simplex,3x', '-silent']);
        const prepared = await PDFDocument.load(await readFile(args.at(-1)!)); assert.ok(prepared.getPageCount() >= 1);
      }
      return { stdout: '', stderr: '' };
    },
    // A local batch cannot touch the shop's HTTP protocol even when a client is available.
    api: async () => { throw new Error('Não pode chamar a API do site'); },
  };
  return { directory, files, events, logs, stop, deps, request: { printer, copies: 3, files }, journal, config, close: () => rm(directory, { force: true, recursive: true }) };
}

test('lote local prepara todos os PDFs e envia cada arquivo uma vez com as cópias confirmadas, sem alterar originais ou diário do site', async () => {
  const f = await fixture();
  try {
    const journal = await readFile(f.journal), config = await readFile(f.config), sources = await Promise.all(f.files.map(file => readFile(file)));
    const answer = await processLocalBatch(f.request, f.deps);
    assert.deepEqual(answer, { cancelled: false, submitted: 2, files: 2, pages: 3, copies: 3 });
    assert.deepEqual(f.events, ['prepare', 'prepare', 'print', 'print']);
    assert.deepEqual(await readFile(f.journal), journal); assert.deepEqual(await readFile(f.config), config);
    assert.deepEqual(await Promise.all(f.files.map(file => readFile(file))), sources);
    assert.deepEqual(await readdir(f.deps.directory), []);
    assert.ok(f.logs.some(message => message.includes('Total: 9 pagina(s).')));
  } finally { await f.close(); }
});

test('PDF inválido no fim do lote impede o envio dos anteriores, limpa os temporários e não altera o checkout', async () => {
  const f = await fixture();
  try {
    await writeFile(f.files[1], 'nao e PDF');
    await assert.rejects(() => processLocalBatch(f.request, f.deps), /nao e um PDF/);
    assert.deepEqual(f.events, ['prepare']); assert.deepEqual(await readdir(f.deps.directory), []);
    assert.equal((await readFile(f.journal)).toString(), '{"phase":"submitting","id":"tarefa-do-site"}');
    await assert.rejects(() => processLocalBatch({ ...f.request, printer: 'Ausente' }, f.deps), /nao esta instalada/);
  } finally { await f.close(); }
});

test('erro ou timeout de envio interrompe o restante e não repete automaticamente o arquivo incerto', async () => {
  const f = await fixture(3), original = f.deps.run; let attempts = 0;
  try {
    await assert.rejects(() => processLocalBatch(f.request, { ...f.deps, run: async (exe, args, options) => {
      if (exe === 'sumatra-teste' && ++attempts === 2) throw Object.assign(new Error('Timeout'), { killed: true });
      return original(exe, args, options);
    } }), /Envio local incerto no PDF 2/);
    assert.equal(attempts, 2); assert.equal(f.events.filter(value => value === 'print').length, 1);
    assert.deepEqual(await readdir(f.deps.directory), []);
  } finally { await f.close(); }
});

test('Sair aguarda o comando local em andamento e não começa o próximo PDF', async () => {
  const f = await fixture(), original = f.deps.run;
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; }), finish = new Promise<void>(resolve => { release = resolve; });
  try {
    const running = processLocalBatch(f.request, { ...f.deps, run: async (exe, args, options) => {
      if (exe === 'sumatra-teste') { entered(); await finish; }
      return original(exe, args, options);
    } });
    await started; f.stop.requested = true;
    assert.ok(!f.events.includes('print')); release();
    assert.deepEqual(await running, { cancelled: true, submitted: 1, files: 2 });
    assert.equal(f.events.filter(value => value === 'print').length, 1);
  } finally { await f.close(); }
});

test('falha no diagnóstico não interrompe nem repete o envio local', async () => {
  const f = await fixture();
  try {
    await processLocalBatch(f.request, { ...f.deps, status: () => { throw new Error('log indisponivel'); } });
    assert.equal(f.events.filter(value => value === 'print').length, 2);
  } finally { await f.close(); }
});

test('limpeza real de PDF local multipágina mantém ordem, tamanho e fundo branco; excesso ou página em branco falha antes da impressão', { skip: !hasGs }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'gb-local-gs-'));
  try {
    const source = path.join(directory, 'original.pdf'), pdf = await PDFDocument.create();
    for (const size of [[72, 108], [108, 72]] as [number, number][]) {
      const page = pdf.addPage(size); page.drawRectangle({ x: 0, y: 0, width: size[0], height: size[1], color: rgb(.995, .995, .995) });
      page.drawRectangle({ x: 5, y: 5, width: 10, height: 10, color: rgb(0, 0, 0) });
    }
    await writeFile(source, await pdf.save());
    const budget = { pages: 0, bytes: 0 }, clean = await prepareLocalPdf('gs', source, path.join(directory, 'render'), budget, execute);
    assert.equal(clean.pages, 2); assert.equal(budget.pages, 2);
    const output = await PDFDocument.load(await readFile(clean.file));
    assert.deepEqual(output.getPages().map(page => page.getSize()), [{ width: 72, height: 108 }, { width: 108, height: 72 }]);
    // Reopen without threshold to ensure the PDF container itself does not introduce dots or flip the image.
    await execute('gs', ['-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=pbmraw', '-r300', '-sOutputFile=' + path.join(directory, 'roundtrip-%03d.pbm'), '-f', clean.file]);
    for (let i = 1; i <= 2; i++) {
      const name = 'page-' + String(i).padStart(3, '0') + '.pbm';
      const before = readMonoPbm(await readFile(path.join(directory, 'render', name)));
      const after = readMonoPbm(await readFile(path.join(directory, 'roundtrip-' + String(i).padStart(3, '0') + '.pbm')));
      assert.deepEqual(after.data, before.data);
      assert.ok(after.data.subarray(0, Math.ceil(after.width / 8) * 80).every(value => value === 0), 'fundo claro continua branco');
    }
    await assert.rejects(() => prepareLocalPdf('gs', source, path.join(directory, 'overflow'), { pages: 999, bytes: 0 }, execute), /excede 1000 paginas/);
    const blank = await PDFDocument.create(); blank.addPage([72, 108]); await writeFile(source, await blank.save());
    await assert.rejects(() => prepareLocalPdf('gs', source, path.join(directory, 'blank'), { pages: 0, bytes: 0 }, execute), /em branco/);
    assert.equal(LOCAL_LIMITS.sheets, 10000);
  } finally { await rm(directory, { force: true, recursive: true }); }
});
