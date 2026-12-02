import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument, rgb, PDFName, PDFRawStream } from 'pdf-lib';
import { inflateSync } from 'node:zlib';
import { cleanRenderArguments, readMonoPbm, monoPbmPdf, prepareSumatraPdf, submitSumatra, digest } from '../../tools/print-agent/agent.mjs';
const execute = promisify(execFile), hasGs = spawnSync('gs', ['--version']).status === 0;

test('PBM preserva o primeiro byte do raster mesmo quando é espaço ou # e recusa truncamento/arquivo vazio', async () => {
  for (const byte of [0x20, 0x23, 0x0a, 0x0d]) {
    const bytes = Buffer.concat([Buffer.from('P4\n# comentario\n8 1\n'), Buffer.from([byte])]);
    assert.deepEqual(readMonoPbm(bytes).data, Buffer.from([byte]));
    const pdf = await PDFDocument.load(monoPbmPdf(bytes)); assert.equal(pdf.getPageCount(), 1);
  }
  for (const bytes of ['P4\n8 1\n', 'P4\n99999 1\nX', 'P4\n8 1\nXX', 'P5\n8 1\nX', 'P4\n8 1\n\0']) assert.throws(() => readMonoPbm(Buffer.from(bytes)));
});

test('Sumatra recebe um PDF limpo por argumentos literais e só retorna recibo após sucesso do processo', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'gb-sumatra-'));
  try {
    const file = path.join(directory, 'label-clean.pdf'), bytes = monoPbmPdf(Buffer.from('P4\n8 1\nX'));
    await writeFile(file, bytes);
    const printer = 'USB " $(literal)', job = { id: 'a'.repeat(32), printer, sha256: digest('PDF autorizado') };
    let called = 0;
    const receipt = await submitSumatra('SumatraPDF.exe', printer, file, job, (async (exe, args, options) => {
      called++; assert.equal(exe, 'SumatraPDF.exe'); assert.deepEqual(args, ['-print-to', printer, '-print-settings', 'fit,simplex,1x', '-silent', file]);
      assert.equal(options.shell, undefined); assert.equal(options.windowsHide, true); return { stdout: '', stderr: '' };
    }) as any);
    assert.equal(called, 1); assert.equal(receipt.renderedSha256, digest(bytes)); assert.equal(receipt.sourceSha256, job.sha256);
    assert.equal(receipt.exitCode, 0); assert.equal(receipt.engine, 'sumatra'); assert.equal(receipt.jobId, undefined);
    await assert.rejects(() => submitSumatra('SumatraPDF.exe', printer, file, job, (async () => { throw Object.assign(new Error('Exit 1'), { code: 1 }); }) as any), /Exit 1/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('limpeza real mantém barras, orientação e tamanho em PDF de 1 bit sem retícula de fundo', { skip: !hasGs }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'gb-sumatra-clean-'));
  try {
    const source = path.join(directory, 'original.pdf'), pdf = await PDFDocument.create(), page = pdf.addPage([288, 432]);
    page.drawRectangle({ x: 0, y: 0, width: 288, height: 432, color: rgb(.995, .995, .995) });
    page.drawRectangle({ x: 20, y: 20, width: 40, height: 40, color: rgb(.15, .15, .15) });
    for (let i = 0; i < 20; i++) page.drawRectangle({ x: 100 + i * 4, y: 20, width: 2, height: 50, color: rgb(0, 0, 0) });
    await writeFile(source, await pdf.save());
    const prepared = await prepareSumatraPdf('gs', source, path.join(directory, 'raster'), execute);
    const cleanBytes = await readFile(prepared), clean = await PDFDocument.load(cleanBytes), size = clean.getPage(0).getSize();
    assert.equal(clean.getPageCount(), 1); assert.ok(Math.abs(size.width - 288) < .25); assert.ok(Math.abs(size.height - 432) < .25);
    const object = clean.getPage(0).node.Resources()!.lookup(PDFName.of('XObject')) as any;
    const image = object.lookup(PDFName.of('Label')) as PDFRawStream;
    assert.equal(image.dict.get(PDFName.of('BitsPerComponent'))!.toString(), '1');
    assert.equal(image.dict.get(PDFName.of('Interpolate'))!.toString(), 'false');
    const original = readMonoPbm(await readFile(path.join(directory, 'raster/page-001.pbm')));
    assert.deepEqual(inflateSync(image.contents), original.data, 'O PDF preserva o raster tratado sem JPEG ou interpolação');
    // Render the final PDF a second time with no threshold: ensure the PDF container
    // introduces neither inverted pixels, vertical mirroring nor background dots.
    const output = path.join(directory, 'roundtrip-%03d.pbm');
    await execute('gs', ['-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=pbmraw', '-r300', '-sOutputFile=' + output, '-f', prepared], { timeout: 20000 });
    const roundtrip = readMonoPbm(await readFile(path.join(directory, 'roundtrip-001.pbm')));
    assert.equal(roundtrip.width, original.width); assert.equal(roundtrip.height, original.height);
    const pixel = (x: number, y: number) => Boolean(roundtrip.data[y * Math.ceil(roundtrip.width / 8) + (x >> 3)] & (128 >> (x % 8)));
    let dots = 0;
    for (let y = 20; y < 1000; y++) for (let x = 20; x < roundtrip.width - 20; x++) if (pixel(x, y)) dots++;
    assert.equal(dots, 0, 'O fundo quase branco fica branco mesmo após reabrir o PDF');
    const point = (x: number, y: number) => pixel(Math.round(x * 300 / 72), roundtrip.height - Math.round(y * 300 / 72));
    assert.equal(point(40, 40), true);
    for (let i = 0; i < 20; i++) { assert.equal(point(101 + i * 4, 40), true); assert.equal(point(103 + i * 4, 40), false); }
    assert.deepEqual(roundtrip.data, original.data);
    pdf.addPage([288, 432]); await writeFile(source, await pdf.save());
    await assert.rejects(() => prepareSumatraPdf('gs', source, path.join(directory, 'multi'), execute), /exatamente uma pagina/);
    const blank = await PDFDocument.create(); blank.addPage([288, 432]); await writeFile(source, await blank.save());
    await assert.rejects(() => prepareSumatraPdf('gs', source, path.join(directory, 'blank'), execute), /ficou em branco/);
    const args = cleanRenderArguments(source, path.join(directory, 'page-%03d.pbm'));
    assert.ok(!args.some(value => /printer|mswinpr2/i.test(value))); assert.ok(args.includes('-r300'));
    assert.throws(() => cleanRenderArguments('relative.pdf', output));
  } finally { await rm(directory, { recursive: true, force: true }); }
});
