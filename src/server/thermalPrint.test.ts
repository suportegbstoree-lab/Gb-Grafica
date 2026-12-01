import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import { thermalPrintArguments, windowsPaper, THERMAL_PAGE_SETUP, ghostscriptPath, supportedGhostscriptVersion, printEngine } from '../../tools/print-agent/agent.mjs';
const execute = promisify(execFile);

test('saída térmica é 1 bit, sem suavização, sem shell, com uma cópia e caminho literal', () => {
  const printer = 'USB "nome" & $(literal)', file = path.resolve('/tmp/etiqueta (1).pdf');
  const args = thermalPrintArguments(printer, file, { width: 288, height: 432 });
  assert.equal(args.at(-1), file); assert.equal(args[args.indexOf('-f') + 1], file);
  assert.ok(args.includes('-sOutputFile=%printer%' + printer)); assert.ok(args.includes('-sDEVICE=mswinpr2'));
  assert.ok(args.includes('-dSAFER')); assert.ok(args.includes('-dTextAlphaBits=1')); assert.ok(args.includes('-dGraphicsAlphaBits=1'));
  assert.equal(args[args.indexOf('-c') + 1], THERMAL_PAGE_SETUP);
  assert.match(THERMAL_PAGE_SETUP, /\/NumCopies 1/); assert.match(THERMAL_PAGE_SETUP, /\/Duplex false/);
  assert.match(THERMAL_PAGE_SETUP, /\/BitsPerPixel 1/); assert.match(THERMAL_PAGE_SETUP, /settransfer/);
  assert.throws(() => thermalPrintArguments('USB\n', file, { width: 288, height: 432 })); assert.throws(() => thermalPrintArguments('USB', 'relative.pdf', { width: 288, height: 432 }));
  assert.throws(() => thermalPrintArguments('USB', file, undefined));
});
test('papel vem do driver do Windows e nome da impressora não é interpolado no PowerShell', async () => {
  const printer = 'USB " $(literal)';
  const paper = await windowsPaper(printer, (async (_exe, args, options) => {
    assert.ok(!args.at(-1).includes(printer)); assert.equal(options.env.GB_PRINT_PRINTER, printer);
    return { stdout: '{"width":400,"height":600,"landscape":false}' };
  }) as any);
  assert.deepEqual(paper, { width: 288, height: 432 });
  const landscape = await windowsPaper(printer, (async () => ({ stdout: '{"width":400,"height":600,"landscape":true}' })) as any);
  assert.deepEqual(landscape, { width: 432, height: 288 });
  await assert.rejects(() => windowsPaper(printer, (async () => ({ stdout: '{"width":0,"height":600,"landscape":false}' })) as any), /tamanho real/);
});
test('descoberta usa a instalação recente e a versão é validada antes de receber tarefas', async () => {
  const calls: any[] = [];
  const result = await ghostscriptPath(undefined, {
    readdir: async () => ['gs10.08.0', 'gs9.56.1', 'gs10.09.0', 'other'],
    access: async () => {}, execute: async (exe: string, args: string[]) => { calls.push({ exe, args }); return { stdout: exe.includes('gs10.09.0') ? '10.09.0\r\n' : '9.56.1' }; },
  } as any, { ProgramFiles: '/program-files' });
  assert.match(result, /gs10\.09\.0/); assert.deepEqual(calls[0].args, ['--version']);
  await assert.rejects(() => ghostscriptPath(undefined, { readdir: async () => [], access: async () => {}, execute } as any, {}), /Instale ou atualize/);
  for (const version of ['9.56.1', '10.01.2', '10.05.1', 'invalid', '10.08 injected']) assert.equal(supportedGhostscriptVersion(version), false);
  assert.equal(supportedGhostscriptVersion('10.08.0\r\n'), true);
  await assert.rejects(() => printEngine({ printEngine: 'arbitrary-command' }), /inválido/);
});
function bitmap(bytes: Buffer) {
  let offset = 0;
  const token = () => {
    while (/\s/.test(String.fromCharCode(bytes[offset]))) offset++;
    while (bytes[offset] === 35) { while (bytes[offset++] !== 10) {} while (/\s/.test(String.fromCharCode(bytes[offset]))) offset++; }
    const start = offset; while (offset < bytes.length && !/\s/.test(String.fromCharCode(bytes[offset]))) offset++;
    return bytes.subarray(start, offset).toString();
  };
  assert.equal(token(), 'P4'); const width = Number(token()), height = Number(token());
  if (bytes[offset] === 13) offset++; assert.equal(bytes[offset++], 10);
  const data = bytes.subarray(offset), stride = Math.ceil(width / 8);
  assert.equal(data.length, stride * height);
  return { width, height, black: (x: number, y: number) => Boolean(data[y * stride + (x >> 3)] & (128 >> (x % 8))) };
}
const hasGs = spawnSync('gs', ['--version']).status === 0;
test('renderizador real elimina retícula do fundo e mantém barras pretas em duas páginas a 203 DPI', { skip: !hasGs }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'gb-thermal-'));
  try {
    const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica);
    for (let index = 0; index < 2; index++) {
      const page = pdf.addPage([288, 432]);
      page.drawRectangle({ x: 0, y: 0, width: 288, height: 432, color: rgb(.995, .995, .995) });
      page.drawRectangle({ x: 20, y: 20, width: 40, height: 40, color: rgb(.15, .15, .15) });
      for (let i = 0; i < 20; i++) page.drawRectangle({ x: 100 + i * 4, y: 20, width: 2, height: 50, color: rgb(0, 0, 0) });
      page.drawText('BR000000000007X - Pagina ' + (index + 1), { x: 20, y: 200, size: 12, font });
    }
    const source = path.join(directory, 'source.pdf'), output = path.join(directory, 'page-%d.pbm');
    await writeFile(source, await pdf.save());
    const args = thermalPrintArguments('not-a-real-printer', source, { width: 288, height: 432 }).map(arg => arg === '-sDEVICE=mswinpr2' ? '-sDEVICE=pbmraw' : arg.startsWith('-sOutputFile=') ? '-sOutputFile=' + output : arg);
    args.splice(args.indexOf('-c'), 0, '-r203', '-g812x1218');
    await execute('gs', args, { timeout: 20000 });
    for (const number of [1, 2]) {
      const image = bitmap(await readFile(path.join(directory, `page-${number}.pbm`)));
      assert.equal(image.width, 812); assert.equal(image.height, 1218);
      // A large near-white area must have zero isolated black dots, on both pages.
      let stray = 0;
      for (let y = 20; y < 500; y++) for (let x = 20; x < image.width - 20; x++) if (image.black(x, y)) stray++;
      assert.equal(stray, 0, 'O fundo quase branco sai branco, sem dithering');
      const point = (x: number, y: number) => image.black(Math.round(x * 203 / 72), image.height - Math.round(y * 203 / 72));
      assert.equal(point(40, 40), true, 'Cinza escuro sai preto sólido');
      for (let i = 0; i < 20; i++) {
        assert.equal(point(101 + i * 4, 40), true, 'Barra de código preservada');
        assert.equal(point(103 + i * 4, 40), false, 'Espaço entre barras preservado');
      }
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});
