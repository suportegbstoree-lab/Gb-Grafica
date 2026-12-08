import type { PDFFont } from 'pdf-lib';
import { workbookReportDate, type StaffWorkbookReport } from '../lib/staffWorkbookConversion';

function linesFor(text: string, font: PDFFont, size: number, width: number) {
  const lines: string[] = []; let line = '';
  for (const word of text.normalize('NFC').replace(/[\x00-\x1f\x7f]/g, ' ').split(/\s+/).filter(Boolean)) {
    const next = line ? line + ' ' + word : word;
    if (font.widthOfTextAtSize(next, size) <= width) { line = next; continue; }
    if (line) { lines.push(line); line = ''; }
    for (const character of word) {
      if (font.widthOfTextAtSize(line + character, size) > width && line) { lines.push(line); line = ''; }
      line += character;
    }
  }
  if (line || !lines.length) lines.push(line);

  return lines;
}

/** A4, selectable text, repeated table headings, and totals from the immutable conversion snapshot. */
export async function staffWorkbookReportPdf(report: StaffWorkbookReport): Promise<Blob> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const pdf = await PDFDocument.create(), regular = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const pink = rgb(.72, .10, .36), ink = rgb(.13, .14, .18), muted = rgb(.38, .40, .45), light = rgb(.95, .95, .97);
  const pageWidth = 595.28, pageHeight = 841.89, margin = 42, width = pageWidth - 2 * margin, amountX = pageWidth - margin - 12;
  pdf.setTitle('RELATÓRIO ' + report.name); pdf.setSubject('Quantidade por categoria de base PDF'); pdf.setCreator('Oficina de PDFs');
  pdf.setCreationDate(new Date(report.createdAt)); pdf.setModificationDate(new Date(report.createdAt));
  let page = pdf.addPage([pageWidth, pageHeight]), y = pageHeight - margin;
  function text(value: string, x: number, position: number, size = 10, strong = false, color = ink) {
    page.drawText(value, { x, y: position, size, font: strong ? bold : regular, color });
  }
  function heading() {
    text('RELATÓRIO DO LOTE', margin, y, 10, true, pink); y -= 27;
    for (const line of linesFor(report.name, bold, 18, width)) { text(line, margin, y, 18, true); y -= 23; }
    text('Data ' + workbookReportDate(report.createdAt), margin, y - 2, 10, false, muted); y -= 28;
    page.drawRectangle({ x: margin, y: y - 26, width, height: 26, color: pink });
    text('Categoria', margin + 12, y - 17, 10, true, rgb(1, 1, 1));
    text('Quantidade', amountX - bold.widthOfTextAtSize('Quantidade', 10), y - 17, 10, true, rgb(1, 1, 1)); y -= 26;
  }
  function nextPage() { page = pdf.addPage([pageWidth, pageHeight]); y = pageHeight - margin; heading(); }
  heading();
  for (const [index, row] of report.categories.entries()) {
    const lines = linesFor(row.category, regular, 11, width - 130), height = Math.max(30, lines.length * 15 + 14);
    if (y - height < 64) nextPage();
    if (index % 2 === 0) page.drawRectangle({ x: margin, y: y - height, width, height, color: light });
    for (const [lineIndex, line] of lines.entries()) text(line, margin + 12, y - 20 - lineIndex * 15, 11);
    const quantity = String(row.quantity); text(quantity, amountX - bold.widthOfTextAtSize(quantity, 11), y - 20, 11, true);
    page.drawLine({ start: { x: margin, y: y - height }, end: { x: pageWidth - margin, y: y - height }, thickness: .4, color: rgb(.84, .85, .88) });
    y -= height;
  }
  const summary = [
    `Com base correspondente: ${report.matched} unidade(s).`,
    `Sem base identificada: ${report.unmatched} unidade(s). Todas as linhas permanecem no CSV para revisão.`,
    ...(report.incomplete ? ['Biblioteca incompleta: contagens provisórias.'] : []),
    'Contagem conforme a quantidade do XLSX. Categorias sem unidades correspondentes aparecem com zero.',
  ].map(value => linesFor(value, regular, 10, width));
  const summaryHeight = 25 + summary.reduce((sum, lines) => sum + lines.length * 14 + 7, 0);
  if (y - summaryHeight < 64) nextPage();
  y -= 25;
  for (const lines of summary) {
    for (const line of lines) { text(line, margin, y, 10, false, muted); y -= 14; }
    y -= 7;
  }
  const pages = pdf.getPages();
  pages.forEach((sheet, index) => sheet.drawText(`Página ${index + 1} de ${pages.length}`, { x: margin, y: 30, size: 9, font: regular, color: muted }));
  return new Blob([new Uint8Array(await pdf.save())], { type: 'application/pdf' });
}
