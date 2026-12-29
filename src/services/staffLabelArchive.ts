import type {
  LabelArchiveApi,
  LabelArchiveRef,
  LabelImport,
  LabelTransferPage,
  ImportedLabel,
} from "../lib/staffLabelImport";
import { readSavedLabelPage } from "./staffLabelImport";
import { readStaffPdf } from "./staffPdfRequest";

export interface LabelReprocessReport {
  confirmed: number;
  pending: number;
  skipped: number;
  failed: number[];
}

/** Repair metadata from the already persisted individual PDFs; keep the PDFs untouched. */
export async function reprocessLabelPages(
  api: LabelArchiveApi,
  ref: LabelArchiveRef,
  pages: ImportedLabel[],
  signal: AbortSignal,
  progress: (done: number, total: number) => void,
): Promise<LabelReprocessReport> {
  const report: LabelReprocessReport = { confirmed: 0, pending: 0, skipped: 0, failed: [] };
  let done = 0;
  for (let start = 0; start < pages.length; start += 12) {
    signal.throwIfAborted();
    const selection = pages.slice(start, start + 12);
    let urls: string[];
    try {
      urls = await api.links(ref, selection.map(page => page.number!));
      signal.throwIfAborted();
      if (!Array.isArray(urls) || urls.length !== selection.length) throw new Error("Etiquetas não localizadas.");
    } catch {
      signal.throwIfAborted();
      report.failed.push(...selection.map(page => page.number!));
      progress(done += selection.length, pages.length);
      continue;
    }
    const updates: Parameters<LabelArchiveApi["reparse"]>[1] = [];
    // Limit parallel PDF.js workers and network downloads; avoid loading a large
    // concatenated archive or waiting serially for every label.
    for (let offset = 0; offset < selection.length; offset += 4) {
      signal.throwIfAborted();
      const results = await Promise.all(selection.slice(offset, offset + 4).map(async (old, i) => {
        try {
          const url = urls[offset + i];
          if (!url?.trim()) throw new Error("Etiqueta não localizada.");
          const blob = await readStaffPdf(url, signal);
          signal.throwIfAborted();
          const label = await readSavedLabelPage(blob);
          signal.throwIfAborted();
          return { number: old.number!, expectedVersion: old.parserVersion ?? 0, label };
        } catch {
          signal.throwIfAborted();
          report.failed.push(old.number!);
          return undefined;
        }
      }));
      for (const result of results) if (result) updates.push(result);
    }
    signal.throwIfAborted();
    if (updates.length) {
      try {
        const result = await api.reparse(ref, updates);
        signal.throwIfAborted();
        const statuses = new Map(result.pages.map(page => [page.number, page.status]));
        for (const update of updates) {
          const status = statuses.get(update.number);
          if (status === "confirmed" || status === "pending" || status === "skipped") report[status]++;
          else report.failed.push(update.number);
        }
      } catch {
        signal.throwIfAborted();
        report.failed.push(...updates.map(update => update.number));
      }
    }
    progress(done += selection.length, pages.length);
  }
  return report;
}

async function dataUrl(blob: Blob) {
  const reader = new FileReader();
  return new Promise<string>((resolve, reject) => {
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
async function encode(bytes: Uint8Array) {
  return (await dataUrl(new Blob([new Uint8Array(bytes)]))).split(",")[1];
}

export async function uploadLabelPages(
  api: LabelArchiveApi,
  file: File,
  item: LabelImport,
  progress: (n: number, total: number) => void,
) {
  const header = await api.begin(item.id, item.name, item.pages.length);
  const ref = { id: header.id, revision: header.revision };
  if (header.state === "ready") return;
  const existing = new Set((await api.read(ref)).map((page) => page.number));
  const { PDFDocument } = await import("pdf-lib");
  const source = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
  let group: LabelTransferPage[] = [];
  let size = 0,
    sent = existing.size;
  async function flush() {
    if (!group.length) return;
    await api.upload(ref, group);
    sent += group.length;
    progress(sent, item.pages.length);
    group = [];
    size = 0;
  }
  for (const [i, label] of item.pages.entries()) {
    const number = i + 1;
    if (existing.has(number)) continue;
    const pdf = await PDFDocument.create({ updateMetadata: false });
    const [page] = await pdf.copyPages(source, [i]);
    pdf.addPage(page);
    const bytes = await pdf.save();
    if (bytes.length > 50 * 1024 * 1024) throw new Error("A página " + number + " excede 50 MB.");
    const entry: LabelTransferPage = { number, label };
    if (bytes.length > 1536 * 1024) {
      await flush();
      const step = 512 * 1024;
      entry.parts = Math.ceil(bytes.length / step);
      for (let j = 0; j < entry.parts; j++)
        await api.part(ref, number, j + 1, await encode(bytes.subarray(j * step, (j + 1) * step)));
    } else entry.data = await encode(bytes);
    const length = JSON.stringify(entry).length;
    if (group.length >= 20 || size + length > 2400 * 1024) await flush();
    group.push(entry);
    size += length;
  }
  await flush();
}

/** Read the private, persisted PDFs for the in-panel viewer. */
export async function labelPdfFile(
  api: LabelArchiveApi,
  ref: LabelArchiveRef,
  numbers: number[],
  signal: AbortSignal,
  kind?: "active" | "excluded",
): Promise<Blob> {
  const { readStaffPdf } = await import("./staffPdfRequest");
  if (kind) {
    signal.throwIfAborted();
    const result = await api.export(ref, kind);
    signal.throwIfAborted();
    return readStaffPdf(result.url, signal, Infinity);
  }
  if (!numbers.length) throw new Error("Selecione ao menos uma etiqueta.");
  const { PDFDocument } = await import("pdf-lib");
  const combined = numbers.length > 1 ? await PDFDocument.create({ updateMetadata: false }) : undefined;
  for (let start = 0; start < numbers.length; start += 12) {
    signal.throwIfAborted();
    const selection = numbers.slice(start, start + 12);
    const urls = await api.links(ref, selection);
    signal.throwIfAborted();
    if (
      !Array.isArray(urls) ||
      urls.length !== selection.length ||
      urls.some((url) => typeof url !== "string" || !url.trim())
    )
      throw new Error("Não foi possível localizar o PDF das etiquetas. Atualize a importação.");
    for (const url of urls) {
      signal.throwIfAborted();
      let blob: Blob;
      try {
        blob = await readStaffPdf(url, signal);
      } catch {
        signal.throwIfAborted();
        throw new Error("Não foi possível baixar a etiqueta salva. Tente novamente.");
      }
      signal.throwIfAborted();
      let source;
      try {
        source = await PDFDocument.load(await blob.arrayBuffer(), { updateMetadata: false });
      } catch {
        throw new Error("O arquivo salvo da etiqueta não é um PDF válido.");
      }
      if (source.getPageCount() !== 1)
        throw new Error("O PDF salvo deve conter uma etiqueta por página.");
      if (!combined) return blob;
      const [page] = await combined.copyPages(source, [0]);
      combined.addPage(page);
    }
  }
  signal.throwIfAborted();
  return new Blob([new Uint8Array(await combined!.save())], { type: "application/pdf" });
}
