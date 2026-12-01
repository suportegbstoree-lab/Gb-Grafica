import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import { monoRenderArguments, windowsPrinterProfile, windowsSubmitMono, verifyMonoBitmap, renderMonoLabel, THERMAL_PAGE_SETUP, ghostscriptPath, supportedGhostscriptVersion, printEngine } from '../../tools/print-agent/agent.mjs';
const execute = promisify(execFile);

const profile = { width: 812, height: 1218, dpiX: 203, dpiY: 203, offsetX: 0, offsetY: 0 };
test('renderizacao usa BMP de 1 bit no DPI real sem abrir a impressora ou interpolar caminhos', () => {
  const file = path.resolve('/tmp/etiqueta (1).pdf'), output = path.resolve('/tmp/page-%03d.bmp');
  const args = monoRenderArguments(file, output, profile);
  assert.equal(args.at(-1), file); assert.equal(args[args.indexOf('-f') + 1], file);
  assert.ok(args.includes('-sDEVICE=bmpmono')); assert.ok(args.includes('-sOutputFile=' + output));
  assert.ok(!args.some(arg => arg.includes('mswinpr2') || arg.includes('%printer%')));
  assert.ok(args.includes('-r203x203')); assert.ok(args.includes('-g812x1218'));
  assert.ok(args.includes('-dSAFER')); assert.ok(args.includes('-dTextAlphaBits=1')); assert.ok(args.includes('-dGraphicsAlphaBits=1'));
  assert.equal(args[args.indexOf('-c') + 1], THERMAL_PAGE_SETUP); assert.match(THERMAL_PAGE_SETUP, /settransfer/);
  assert.throws(() => monoRenderArguments('relative.pdf', output, profile)); assert.throws(() => monoRenderArguments(file, output, { ...profile, width: -1 }));
});
test('perfil e envio nativo usam o nome literal e exigem ID da fila, destino e documento correspondentes', async () => {
  const printer = 'USB " $(literal)', job = { id: 'a'.repeat(32), printer };
  const result = await windowsPrinterProfile(printer, (async (_exe, args, options) => {
    assert.ok(args.includes('-File')); assert.equal(args.at(-1), 'profile'); assert.ok(!args.join(' ').includes(printer));
    assert.equal(options.env.GB_PRINT_PRINTER, printer); return { stdout: JSON.stringify(profile) };
  }) as any); assert.deepEqual(result, profile);
  const receipt = { version: 1, jobId: 42, printer, document: 'GB-' + job.id, pages: 1, queueStatus: 0 };
  const run = async (_exe, args, options) => { assert.equal(args.at(-1), 'print'); assert.equal(options.env.GB_PRINT_DOCUMENT, receipt.document); assert.equal(options.env.GB_PRINT_BITMAP, path.resolve('/tmp/page-001.bmp')); return { stdout: JSON.stringify(receipt) }; };
  assert.deepEqual(await windowsSubmitMono(printer, path.resolve('/tmp/page-001.bmp'), job, profile, run as any), receipt);
  for (const patch of [{ jobId: 0 }, { document: 'another' }, { printer: 'Outra USB' }, { pages: 0 }, { queueStatus: 0x40 }]) {
    await assert.rejects(() => windowsSubmitMono(printer, path.resolve('/tmp/page-001.bmp'), job, profile, (async () => ({ stdout: JSON.stringify({ ...receipt, ...patch }) })) as any), /nao confirmou/);
  }
  await assert.rejects(() => windowsPrinterProfile(printer, (async () => ({ stdout: JSON.stringify({ ...profile, dpiX: 0 }) })) as any), /invalidos/);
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
    const source = path.join(directory, 'source.pdf'), output = path.join(directory, 'page-%03d.bmp');
    await writeFile(source, await pdf.save());
    const args = monoRenderArguments(source, output, profile);
    await execute('gs', args, { timeout: 20000 });
    for (const number of [1, 2]) {
      const image = verifyMonoBitmap(await readFile(path.join(directory, `page-${String(number).padStart(3, '0')}.bmp`)), profile);
      assert.equal(image.width, 812); assert.equal(image.height, 1218);
      // A large near-white area must have zero isolated black dots, on both pages.
      let stray = 0;
      for (let y = 20; y < 500; y++) for (let x = 20; x < image.width - 20; x++) if (image.blackAt(x, y)) stray++;
      assert.equal(stray, 0, 'O fundo quase branco sai branco, sem dithering');
      const point = (x: number, y: number) => image.blackAt(Math.round(x * 203 / 72), image.height - Math.round(y * 203 / 72));
      assert.equal(point(40, 40), true, 'Cinza escuro sai preto sólido');
      for (let i = 0; i < 20; i++) {
        assert.equal(point(101 + i * 4, 40), true, 'Barra de código preservada');
        assert.equal(point(103 + i * 4, 40), false, 'Espaço entre barras preservado');
      }
    }
    await assert.rejects(() => renderMonoLabel('gs', source, path.join(directory, 'two-pages'), profile, execute), /exatamente uma pagina/);
    const blank = await PDFDocument.create(); blank.addPage([288, 432]); const blankFile = path.join(directory, 'blank.pdf'); await writeFile(blankFile, await blank.save());
    await assert.rejects(() => renderMonoLabel('gs', blankFile, path.join(directory, 'blank'), profile, execute), /ficou em branco/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
