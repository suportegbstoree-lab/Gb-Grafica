import React from "react";
import { PDFDocument } from "pdf-lib";
import { Upload } from "lucide-react";
import type { LabelArchiveApi, LabelArchiveHeader, ImportedLabel } from "../lib/staffLabelImport";
import { labelPdfFile } from "../services/staffLabelArchive";
import UploadInput from "./UploadInput";
import {
  DEFAULT_STAFF_PDF_COMPOUND_MARKER, DEFAULT_STAFF_PDF_PACKING_MARKER, normalizeStaffPdfCompoundMarker, type StaffPdfCompoundMarker,
} from "../lib/staffPdfCompound";
import { compareStaffPdfNames, type StaffPdfBase } from "../lib/staffPdf";
import { UNCATEGORIZED_PDFS } from "../lib/staffPdfCategory";
import { drawStaffPdfMarker } from "../lib/staffPdfMarkerRender";
import { addStaffPdfSourcePage, drawStaffPdfCompoundMarker } from "../services/staffPdfRender";
import type { StaffPdfApi } from "../services/staffPdfService";
import EditorModal from "./EditorModal";
import StaffPdfPreview from "./StaffPdfPreview";
import { StaffPdfTextColor } from "./StaffPdfTextControls";

const input = "ui-field mt-1 block w-full border border-gray-700 bg-black";
export default function StaffPdfCompoundMarkerEditor({
  value, bases, readBase, labelArchive, onClose, onSave, packing = false,
}: {
  value?: StaffPdfCompoundMarker;
  packing?: boolean;
  bases: StaffPdfBase[];
  readBase: StaffPdfApi["baseFile"];
  labelArchive?: LabelArchiveApi;
  onClose: () => void;
  onSave: (value: StaffPdfCompoundMarker) => Promise<void>;
}) {
  const defaults = packing ? DEFAULT_STAFF_PDF_PACKING_MARKER : DEFAULT_STAFF_PDF_COMPOUND_MARKER;
  const [sample, setSample] = React.useState<File>();
  const [archiveHeaders, setArchiveHeaders] = React.useState<LabelArchiveHeader[]>([]);
  const [archiveKey, setArchiveKey] = React.useState("");
  const [pageList, setPageList] = React.useState<{ key: string; pages: ImportedLabel[] }>();
  const [archivePage, setArchivePage] = React.useState<number>();
  const [archiveLoading, setArchiveLoading] = React.useState(false);
  const [pagesLoading, setPagesLoading] = React.useState(false);
  const [archiveError, setArchiveError] = React.useState("");
  const [pageError, setPageError] = React.useState("");
  const archiveId = (row: LabelArchiveHeader) => JSON.stringify([row.id, row.revision]);
  const selectedArchive = archiveHeaders.find(row => archiveId(row) === archiveKey);
  const pages = pageList?.key === archiveKey ? pageList.pages : [];
  React.useEffect(() => {
    if (!packing || !labelArchive) return;
    let active = true;
    setArchiveLoading(true); setArchiveError("");
    void labelArchive.list().then(headers => {
      if (active) setArchiveHeaders(headers.filter(row => row.state === "ready" && row.count > 0).sort((a, b) => b.importedAt - a.importedAt || compareStaffPdfNames(a.name, b.name)));
    }).catch(error => { if (active) setArchiveError((error as Error).message || "Não foi possível carregar as etiquetas salvas."); })
      .finally(() => { if (active) setArchiveLoading(false); });
    return () => { active = false; };
  }, [packing, labelArchive]);
  React.useEffect(() => {
    if (!labelArchive || !selectedArchive) return;
    let active = true;
    setPagesLoading(true); setPageError("");
    void labelArchive.read({ id: selectedArchive.id, revision: selectedArchive.revision }).then(saved => {
      if (!active) return;
      const available = saved.filter(page => !page.excluded && Number.isSafeInteger(page.number) && page.number! > 0).sort((a, b) => a.number! - b.number!);
      setPageList({ key: archiveKey, pages: available }); setArchivePage(available[0]?.number);
    }).catch(error => { if (active) setPageError((error as Error).message || "Não foi possível consultar as páginas da etiqueta."); })
      .finally(() => { if (active) setPagesLoading(false); });
    return () => { active = false; };
  }, [labelArchive, selectedArchive, archiveKey]);
  const [marker, setMarker] = React.useState(value ?? defaults);
  const sortedBases = React.useMemo(() => [...bases].sort((a, b) => compareStaffPdfNames(a.name, b.name)), [bases]);
  const [baseId, setBaseId] = React.useState("");
  const base = sortedBases.find(row => row.id === baseId) ?? sortedBases[0];
  const savedPage = selectedArchive && pages.some(page => page.number === archivePage) ? archivePage : undefined;
  const selectedId = packing ? (archiveKey && !savedPage ? undefined : "packing") : base?.id;
  const sourceKey = packing ? archiveKey ? `archive/${archiveKey}/${savedPage ?? ""}` : sample ? `sample/${sample.name}/${sample.size}/${sample.lastModified}` : "thermal-sample" : base ? `${base.id}/${base.revision}` : "";
  const source = React.useRef<{ key: string; pdf: PDFDocument }>(undefined);
  const [previewSettings, setPreviewSettings] = React.useState(marker);
  const [preview, setPreview] = React.useState<{ key: string; blob: Blob }>();
  const [previewError, setPreviewError] = React.useState("");
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [checking, setChecking] = React.useState(false);
  const update = (patch: Partial<StaffPdfCompoundMarker>) => setMarker(current => ({ ...current, ...patch }));
  React.useEffect(() => {
    if (!selectedId) return;
    let active = true;
    const controller = new AbortController();
    setChecking(true);
    setPreviewError("");
    async function render(id: string) {
      try {
        const settings = normalizeStaffPdfCompoundMarker(previewSettings);
        const document = await PDFDocument.create();
        const original = packing && !sample && !savedPage ? undefined : source.current?.key === sourceKey
          ? source.current.pdf
          : await PDFDocument.load(await (packing
            ? savedPage && selectedArchive && labelArchive
              ? await labelPdfFile(labelArchive, { id: selectedArchive.id, revision: selectedArchive.revision }, [savedPage], controller.signal)
              : sample!
            : await readBase(id)).arrayBuffer(), { updateMetadata: false });
        if (!active) return;
        if (original && !original.getPageCount()) throw new Error("O PDF precisa ter ao menos uma página.");
        if (original) source.current = { key: sourceKey, pdf: original };
        const page = original ? await addStaffPdfSourcePage(document, original.getPage(0)) : document.addPage([100 * 72 / 25.4, 150 * 72 / 25.4]);
        if (packing) await drawStaffPdfMarker(document, page, "Embalado por [funcionario] • [N°] Itens", settings);
        else await drawStaffPdfCompoundMarker(document, page, "BR264666798641W", settings, "tiktok");
        const bytes = await document.save();
        if (active) setPreview({
          key: sourceKey,
          blob: new Blob([new Uint8Array(bytes)], { type: "application/pdf" }),
        });
      } catch (failure) {
        if (active) setPreviewError((failure as Error).message);
      } finally {
        if (active) setChecking(false);
      }
    }
    void render(selectedId);
    return () => { active = false; controller.abort(); };
  }, [readBase, previewSettings, selectedId, sourceKey, packing, sample, savedPage, selectedArchive, labelArchive]);
  async function save() {
    setBusy(true);
    setError("");
    try { await onSave(normalizeStaffPdfCompoundMarker(marker)); onClose(); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }
  return (
    <EditorModal wide title={packing ? "Identificador de embalagem" : "Identificador visual"} busy={busy} onClose={onClose} closeLabel={packing ? "Fechar identificador de embalagem" : "Fechar identificador visual"} doneLabel="Voltar" footerText=""
      footerActions={<button type="button" disabled={busy}
        className="ui-button ui-button--primary disabled:opacity-40" onClick={() => void save()}>Salvar identificador</button>}>
      <p className="mb-3 text-sm text-gray-300">{packing ? "O nome cadastrado do funcionário e o total de itens são adicionados à etiqueta no checkout, antes da impressão. Ajuste a posição sem cobrir códigos de barras ou outros dados da etiqueta." : "O identificador fica na primeira página e mostra a origem do pedido quando informada. Se o rastreio se repetir no mesmo lote, ele também marca o pedido como composto. Use uma base de exemplo para conferir a posição."}</p>
      {error && <p role="alert" className="mb-3 text-red-300">{error}</p>}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
        <fieldset disabled={busy} className="min-w-0 space-y-3">
          <div className="grid grid-cols-2 gap-2">
            {([["x", "Posição horizontal (%)", 0, 100, 0.1], ["y", "Posição vertical (%)", 0, 100, 0.1], ["size", "Tamanho (pt)", 6, 36, 0.5]] as const).map(([key, label, min, max, step]) =>
              <label key={key}>{label}
                <input className={input} type="number" value={marker[key]} min={min} max={max} step={step}
                  onChange={event => update({ [key]: Number(event.target.value) })} />
              </label>)}
            <label>Orientação
              <select className={input} value={marker.angle} onChange={event => update({ angle: Number(event.target.value) as StaffPdfCompoundMarker["angle"] })}>
                <option value={0}>0°</option><option value={90}>90°</option><option value={180}>180°</option><option value={270}>270°</option>
              </select>
            </label>
            <label>Fonte
              <select className={input} value={marker.font} onChange={event => update({ font: event.target.value as StaffPdfCompoundMarker["font"] })}>
                <option value="courier">Courier (monoespaçada)</option><option value="helvetica">Helvetica</option>
              </select>
            </label>
            <div className="grid justify-items-start gap-1">Cor<StaffPdfTextColor label="Cor do identificador" value={marker.color} onChange={color => update({ color })} /></div>
          </div>
          {packing ? <div className="space-y-3">
            {labelArchive && <div className="space-y-2">
              <label className="block">Etiqueta salva para a prévia
                <select className={input} value={archiveKey} disabled={archiveLoading} onChange={event => {
                  setArchiveKey(event.target.value); setPageList(undefined); setArchivePage(undefined);
                  setSample(undefined); setPageError(""); setPagesLoading(false); setError(""); setPreviewSettings({ ...marker });
                }}>
                  <option value="">{archiveLoading ? "Carregando etiquetas…" : archiveHeaders.length ? "Selecione um arquivo de etiquetas" : "Nenhum arquivo de etiquetas disponível"}</option>
                  {archiveHeaders.map(row => <option key={archiveId(row)} value={archiveId(row)}>{row.name} · {row.count} etiqueta(s)</option>)}
                </select>
              </label>
              {archiveError && <p role="alert" className="text-xs text-amber-300">{archiveError}</p>}
              {archiveKey && <label className="block">Página da etiqueta
                <select className={input} value={savedPage ?? ""} disabled={pagesLoading || !pages.length} onChange={event => {
                  setArchivePage(Number(event.target.value)); setPreviewSettings({ ...marker });
                }}>
                  {!pages.length && <option value="">{pagesLoading ? "Carregando páginas…" : "Nenhuma página disponível"}</option>}
                  {pages.map(page => <option key={page.number} value={page.number}>Página {page.number}</option>)}
                </select>
              </label>}
              {pageError && <p role="alert" className="text-xs text-amber-300">{pageError}</p>}
            </div>}
            <div className="space-y-1">
              <p className="text-sm">Etiqueta PDF para a prévia (opcional)</p>
              <label className="inline-flex max-w-full flex-wrap items-center gap-2 rounded-lg border border-gray-700 px-4 py-3 text-sm has-[:disabled]:opacity-50">
                <Upload size={16} aria-hidden="true" />
                <span className="font-medium">Selecionar arquivo PDF</span>
                <span className="text-xs text-gray-400">ou arraste aqui</span>
                <UploadInput originalPdf showDropHint={false} aria-label="Etiqueta PDF para a prévia" accept=".pdf,application/pdf" disabled={busy} className="sr-only" onChange={event => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (!file) return;
                  if (file.size > 50 * 1024 * 1024 || !/\.pdf$/i.test(file.name)) { setError("Escolha um PDF de até 50 MB."); return; }
                  setError(""); setArchiveKey(""); setPageList(undefined); setArchivePage(undefined); setPageError(""); setPagesLoading(false);
                  setSample(file); setPreviewSettings({ ...marker });
                }} />
              </label>
              {sample && <div className="flex flex-wrap items-center gap-2 text-xs text-gray-400">
                <span className="break-all">{sample.name}</span>
                <button type="button" className="ui-button ui-button--secondary" onClick={() => { setSample(undefined); setPreviewSettings({ ...marker }); }}>Remover arquivo</button>
              </div>}
              {!sample && !archiveKey && <p className="text-xs text-gray-400">Sem arquivo: exemplo de etiqueta de 100 × 150 mm.</p>}
            </div>
          </div> : <label className="block">Base PDF para a prévia
            <select className={input} value={selectedId ?? ""} disabled={!sortedBases.length} onChange={event => {
              setBaseId(event.target.value);
              setPreviewSettings({ ...marker });
            }}>
              {!sortedBases.length && <option value="">Nenhuma base disponível</option>}
              {sortedBases.map(row => <option key={row.id} value={row.id}>
                {row.name} · {row.category || (row.source === "catalog" ? "Produtos" : UNCATEGORIZED_PDFS)}
              </option>)}
            </select>
          </label>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="ui-button ui-button--secondary disabled:opacity-40" disabled={!selectedId || checking}
              onClick={() => setPreviewSettings({ ...marker })}>Atualizar prévia</button>
            <button type="button" className="ui-button ui-button--secondary" onClick={() => {
              setMarker(defaults);
              setPreviewSettings({ ...defaults });
            }}>Restaurar padrão</button>
          </div>
        </fieldset>
        <div className="min-w-0 space-y-2">
          {!selectedId && <p className="rounded-lg bg-gray-900 p-4 text-sm text-gray-300">{packing ? (pagesLoading ? "Carregando páginas da etiqueta…" : "Selecione uma página disponível para a prévia.") : "Nenhuma base PDF cadastrada na biblioteca."}</p>}
          {selectedId && checking && <p role="status" className="text-sm text-gray-300">Carregando prévia…</p>}
          {selectedId && previewError && <p role="alert" className="text-sm text-red-300">{previewError}</p>}
          {selectedId && preview?.key === sourceKey && <StaffPdfPreview original={preview.blob} pageCount={1} lines={[]} fonts={[]} />}
        </div>
      </div>
    </EditorModal>
  );
}
