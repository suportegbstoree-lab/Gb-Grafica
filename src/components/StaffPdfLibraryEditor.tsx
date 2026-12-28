import { useCompactLayout } from '../hooks/useCompactLayout';
import { ADMIN_ICON_ACTION, ADMIN_DELETE_ACTION } from './AdminActionButton';
import React from "react";
import { Edit2, FolderOpen, Search, TextCursorInput, Trash2 } from "lucide-react";
import EditorModal from "./EditorModal";
import ConfirmDialog from "./ConfirmDialog";
import StaffPdfBaseImport from "./StaffPdfBaseImport";
import StaffPdfAlphabetImport from "./StaffPdfAlphabetImport";
import StaffPdfPicker from "./StaffPdfPicker";
import { UNCATEGORIZED_PDFS } from "../lib/staffPdfCategory";
import {
  alphabetFolderName,
  DEFAULT_DECORATIVE_INITIAL_PERCENT,
} from "../lib/decorativeInitial";
import StaffPdfPreview from "./StaffPdfPreview";
import StaffPdfCompoundMarkerEditor from "./StaffPdfCompoundMarkerEditor";
import StaffPdfTextEditor from "./StaffPdfTextEditor";
import { useStaffPdfInitial } from "./useStaffPdfInitial";
import {
  baseForPdfLayout,
  compareStaffPdfNames,
  staffPdfInitialSize,
  staffPdfSourceName,
  defaultPdfLayout,
  normalizePdfLayout,
  parsePdfLayoutMap,
  newPdfLine,
  staffPdfLayoutLines,
  STAFF_PDF_MAX_LINES,
  STAFF_PDF_SYSTEM_FONT,
  matchPdfLayout,
  type StaffPdfBase,
  type StaffPdfLayout,
  type StaffPdfLayoutView,
  type StaffPdfLine,
  type PdfTextLayout,
} from "../lib/staffPdf";
import type { PersonalizationFont } from "../lib/textCustomization";
import type { StaffPdfApi, StaffPdfLibrary } from "../services/staffPdfService";
import { downloadPersonalization } from "../services/personalizationExport";
const searchKey = (value: string) =>
  value.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();
const iconButton = ADMIN_ICON_ACTION;
const deleteIconButton = ADMIN_DELETE_ACTION;
const input =
  "ui-field mt-1 block w-full min-w-0 border border-gray-700 bg-black";
export default function StaffPdfLibraryEditor({
  data,
  api,
  fonts,
  reload,
}: {
  data: StaffPdfLibrary;
  api: StaffPdfApi;
  fonts: PersonalizationFont[];
  reload: () => Promise<void>;
}) {
  const compact = useCompactLayout();
  const [mobileMoldPanel, setMobileMoldPanel] = React.useState<'settings' | 'preview'>('settings');
  const [markerEditor, setMarkerEditor] = React.useState<"compound" | "packing">();
  const [basePicker, setBasePicker] = React.useState(false);
  const baseImportInput = React.useRef<HTMLInputElement>(null);
  const baseImportButton = React.useRef<HTMLButtonElement>(null);
  const baseSelection = React.useRef<HTMLSelectElement>(null);
  const [operationBusy, setBusy] = React.useState(false),
    [error, setError] = React.useState(""),
    [message, setMessage] = React.useState(""),
    [query, setQuery] = React.useState(""),
    [baseQueries, setBaseQueries] = React.useState(() => new Map<string, string>()),
    [importBusy, setImportBusy] = React.useState(false),
    [alphabetUpload, setAlphabetUpload] = React.useState<{
      id: string;
      status: "Importando..." | "Em andamento..." | "Finalizado!" | "Erro!";
      completed: number;
      total: number;
      error?: string;
    }>(),
    [editBase, setEditBase] = React.useState<StaffPdfBase>(),
    [renaming, setRenaming] = React.useState<{ base: StaffPdfBase; name: string }>();
  const busy = operationBusy || importBusy;
  const [editing, setEditing] = React.useState<{
      name: string;
      layout: StaffPdfLayout;
      id?: string;
      revision?: string;
    } | null>(null),
    [baseId, setBaseId] = React.useState(""),
    [original, setOriginal] = React.useState<Blob | null>(null),
    [sample, setSample] = React.useState("Texto de exemplo"),
    [previewSelection, setPreviewSelection] = React.useState("sample"),
    [confirm, setConfirm] = React.useState<{
      kind: "base" | "layout";
      id: string;
      name: string;
      revision?: string;
    } | null>(null);
  const alive = React.useRef(true);
  const running = React.useRef(false);
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function run(fn: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      running.current = false;
      if (alive.current) setBusy(false);
    }
  }
  function importTemplates(file?: File) {
    if (!file) return;
    void run(async () => {
      if (!/\.json$/i.test(file.name) || file.size > 800000)
        throw new Error("Use um JSON de até 800 KB.");
      const raw = JSON.parse(await file.text());
      parsePdfLayoutMap(raw);
      if (new TextEncoder().encode(JSON.stringify(raw)).length > 240000)
        throw new Error("Divida este JSON em arquivos menores que 240 KB.");
      const result = await api.importLayouts(raw);
      await reload();
      setMessage(
        `${result.created} moldes importados; ${result.skipped} existentes preservados.`,
      );
    });
  }
  function drop(
    event: React.DragEvent<HTMLElement>,
    receive: (file: File) => void,
  ) {
    event.preventDefault();
    if (running.current) return;
    if (event.dataTransfer.files.length !== 1) {
      setError("Arraste um arquivo de cada vez.");
      return;
    }
    receive(event.dataTransfer.files[0]);
  }
  function associated(base: StaffPdfBase) {
    return data.layouts.filter((row) =>
      Boolean(matchPdfLayout(staffPdfSourceName(base), base.pageCount, [row], base.id)),
    );
  }
  function unusedName(base: StaffPdfBase) {
    const stem = base.name.replace(/\.pdf$/i, "").slice(0, 125);
    let name = `${stem}_template__${base.pageCount}p`;
    let index = 2;
    while (data.layouts.some((row) => row.name === name))
      name = `${`${stem} - ${base.category || UNCATEGORIZED_PDFS}`.slice(0, 160)} (${index++})`;
    return name;
  }
  const open = (row?: StaffPdfLayoutView, selectedBase?: StaffPdfBase) => {
    setMobileMoldPanel('settings');
    const linked = selectedBase || (row && baseForPdfLayout(row, data.bases));
    setEditing(
      row
        ? {
            ...structuredClone(row),
            layout: {
              ...row.layout,
              ...(linked
                ? { base_pdf_name: staffPdfSourceName(linked), base_id: linked.id }
                : {}),
            },
          }
        : {
            name: linked ? unusedName(linked) : "",
            layout: {
              ...defaultPdfLayout(),
              ...(linked
                ? { base_pdf_name: staffPdfSourceName(linked), base_id: linked.id }
                : {}),
            },
          },
    );
    setBaseId(linked ? linked.id : "");
    setPreviewSelection("sample");
    setOriginal(null);
    setError("");
    if (linked)
      void run(async () => setOriginal(await api.baseFile(linked.id)));
  };
  function edit(base: StaffPdfBase) {
    const rows = associated(base);
    if (rows.length > 1) setEditBase(base);
    else open(rows[0], base);
  }
  async function selectBase(id: string) {
    const linked = data.bases.find(item => item.id === id);
    if (id && !linked) { setError("A base ainda não está disponível. Atualize a biblioteca e tente novamente."); return; }
    setBaseId(id); setOriginal(null);
    setEditing(old => old && ({ ...old,
      name: old.name.trim() || (linked ? unusedName(linked) : ""),
      layout: { ...old.layout, base_pdf_name: linked ? staffPdfSourceName(linked) : undefined, base_id: id || undefined },
    }));
    if (id) await run(async () => setOriginal(await api.baseFile(id)));
  }
  function useUploadedBase(id: string) {
    const linked = data.bases.find(item => item.id === id);
    if (!linked) { setError("O envio terminou, mas a biblioteca precisa ser atualizada para associar esta base."); return; }
    if (editing) void selectBase(id).then(() => baseSelection.current?.focus({ preventScroll: true }));
    else open(undefined, linked);
  }
  const patch = (value: Partial<StaffPdfLayout>) =>
    setEditing((old) =>
      old ? { ...old, layout: { ...old.layout, ...value } } : old,
    );
  const linkedBaseIds = React.useMemo(() => new Set(data.bases.filter(base => base.source === "internal" &&
    data.layouts.some(row => matchPdfLayout(staffPdfSourceName(base), base.pageCount, [row], base.id)),
  ).map(base => base.id)), [data.bases, data.layouts]);
  function changeExtra(id: string, update: Partial<StaffPdfLine>) {
    const { text, kind, ...style } = update;
    setEditing((old) => old && ({
      ...old,
      layout: {
        ...old.layout,
        extra_lines: old.layout.extra_lines?.map((line) =>
          line.id === id ? { ...line, ...style } : line,
        ),
      },
    }));
  }
  function changePreviewBox(id: string, orientation: PdfTextLayout, update: { x: number; y: number; width?: number; height?: number }) {
    if (id === "sample") {
      const geometry = { pos_x: update.x, pos_y: update.y, ...(
        update.width === undefined ? {} : { max_width_pixels: update.width, max_height_pixels: update.height }
      ) };
      patch(orientation === "portrait" ? geometry : Object.fromEntries(
        Object.entries(geometry).map(([key, value]) => [`${key}_landscape`, value]),
      ) as Partial<StaffPdfLayout>);
    } else {
      const line = editing?.layout.extra_lines?.find((line) => line.id === id);
      if (line) changeExtra(id, { [orientation]: { ...line[orientation], ...update }, ...(update.width !== undefined ? { fitBox: true } : {}) });
    }
  }
  const extraLines = editing?.layout.extra_lines ?? [];
  const previewLines = editing ? staffPdfLayoutLines(editing.layout, fonts, sample).map((line, index) =>
    index ? { ...line, text: `Linha extra ${index}` } : { ...line, id: "sample", kind: undefined },
  ) : [];
  const base = data.bases.find((b) => b.id === baseId);
  const { initial, initialError } = useStaffPdfInitial(
    api,
    editing && original && base?.initialLetters?.length ? base.id : "",
    sample,
    staffPdfInitialSize(editing?.layout),
    base?.revision,
  );
  async function importAlphabet(base: StaffPdfBase, files: File[]) {
    await run(async () => {
      setAlphabetUpload({
        id: base.id,
        status: "Importando...",
        completed: 0,
        total: 0,
      });
      try {
        await api.uploadAlphabet(base, files, (completed, total) => {
          if (alive.current)
            setAlphabetUpload({
              id: base.id,
              status: "Em andamento...",
              completed,
              total,
            });
        });
        await reload();
        if (alive.current) {
          setAlphabetUpload(
            (previous) => previous && { ...previous, status: "Finalizado!" },
          );
          setMessage("Pasta de letras associada à base.");
        }
      } catch (error) {
        if (alive.current)
          setAlphabetUpload(
            (previous) =>
              previous && {
                ...previous,
                status: "Erro!",
                error: (error as Error).message,
              },
          );
        throw error;
      }
    });
  }
  function alphabetPicker(target: StaffPdfBase, iconOnly = false) {
    return (
      <>
        <label title="Importar pasta de letras" className={iconOnly ? `${iconButton} inline-flex` : "inline-flex items-center gap-2 rounded-lg border border-gray-700 p-2 text-sm"}>
          <FolderOpen size={16} aria-hidden="true" />
          {!iconOnly && "Importar pasta de letras"}
          <input
            type="file"
            multiple
            accept="image/png"
            aria-label="Importar pasta de letras"
            ref={(el) => {
              el?.setAttribute("webkitdirectory", "");
            }}
            disabled={busy}
            className="sr-only"
            onChange={(e) => {
              const files = Array.from(e.target.files || []) as File[];
              e.target.value = "";
              if (files.length) void importAlphabet(target, files);
            }}
          />
        </label>
        {alphabetUpload?.id === target.id && (
          <div role="status" className="min-w-36 text-xs text-gray-300">
            <p>{alphabetUpload.status}</p>
            {alphabetUpload.error && (
              <p className="mt-1 text-red-300">{alphabetUpload.error}</p>
            )}
            {alphabetUpload.status === "Em andamento..." && (
              <progress
                aria-label="Progresso da importação de letras"
                value={alphabetUpload.completed}
                max={alphabetUpload.total}
                className="block w-full accent-pink-500"
              />
            )}
          </div>
        )}
      </>
    );
  }
  const formatToolbar = previewLines.length > 0 ? (
    <StaffPdfTextEditor lines={previewLines} selected={previewSelection} fonts={fonts}
                  disabled={busy} editMainStyle allowTextEditing={false} onSelect={setPreviewSelection}
                  onChange={(id, update) => {
                    if (id !== "sample") changeExtra(id, update);
                    else patch({
                      ...(update.fontId !== undefined ? { font_name: update.fontId === STAFF_PDF_SYSTEM_FONT.id ? "" : update.fontId } : {}),
                      ...(update.fontSize !== undefined ? { font_size: update.fontSize } : {}),
                      ...(update.align !== undefined ? { align: update.align } : {}),
                      ...(update.color !== undefined ? { color: update.color } : {}),
                      ...(update.rotation !== undefined ? { text_rotation: update.rotation } : {}),
                      ...(update.effects !== undefined ? { main_effects: update.effects } : {}),
                    });
                  }}
                />
  ) : null;
  const saveMoldButton = editing && (<button
                disabled={busy}
                className="admin-primary-action disabled:opacity-40"
                onClick={() =>
                  void run(async () => {
                    const layout = normalizePdfLayout(editing.layout);
                    await api.saveLayout(
                      editing.name,
                      layout,
                      editing.revision,
                      editing.id,
                    );
                    await reload();
                    setEditing(null);
                    setMessage("Molde salvo.");
                  })
                }
              >
                Salvar molde
              </button>);
  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-bold">Bases e moldes da equipe</h3>
        <button type="button" disabled={busy} onClick={() => open()} className="admin-primary-action">Criar molde</button>
      </header>
      <div className="rounded-2xl border border-gray-800 p-5">
        <h3 className="font-bold">Bases PDF exclusivas da equipe</h3>
        <p className="mt-2 text-sm text-gray-400">
          Cadastre as artes usadas nos pedidos da equipe. Os arquivos não aparecem na loja.
        </p>
        <StaffPdfBaseImport
          api={api}
          bases={data.bases}
          disabled={busy}
          onBusy={setImportBusy}
          onImported={reload}
          inputRef={baseImportInput}
          onEditBase={useUploadedBase}
          onDismiss={() => requestAnimationFrame(() => baseImportButton.current?.focus({ preventScroll: true }))}
          editLabel={editing ? "Usar no molde atual" : "Criar molde desta base"}
        />
        <div className="mt-3">
          <StaffPdfAlphabetImport
            api={api}
            data={data}
            disabled={busy}
            onBusy={setImportBusy}
            onImported={reload}
          />
          <p className="mt-1 text-xs text-gray-400">
            Selecione a pasta-mãe que contém as pastas de letras.
          </p>
        </div>
        <div className="mt-4 space-y-2">
          {data.pendingUploads?.map((b) => (
            <div
              key={b.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-900 p-3"
            >
              <span className="break-words">
                {b.name} · Upload não concluído
              </span>
              <button
                disabled={busy}
                onClick={() =>
                  setConfirm({ kind: "base", id: b.id, name: b.name })
                }
              >
                Descartar envio interrompido
              </button>
            </div>
          ))}
          {[
            ...new Set(
              data.bases
                .filter((base) => base.source === "internal")
                .map((base) => base.category || UNCATEGORIZED_PDFS),
            ),
          ]
            .sort(compareStaffPdfNames)
            .map((category) => {
              const term = baseQueries.get(category) ?? "";
              const key = searchKey(term);
              const bases = data.bases.filter(
                (base) =>
                  base.source === "internal" &&
                  (base.category || UNCATEGORIZED_PDFS) === category &&
                  searchKey(base.name).includes(key),
              );
              return (
                <details
                  key={category}
                  className="rounded-lg border border-gray-800 p-3"
                >
                  <summary className="cursor-pointer font-semibold">
                    {category}
                  </summary>
                  <label className="mt-3 block text-sm">
                    Buscar base
                    <input
                      aria-label={`Buscar base em ${category}`}
                      className={input}
                      value={term}
                      onChange={(event) =>
                        setBaseQueries(new Map(baseQueries).set(category, event.target.value))
                      }
                    />
                  </label>
                  <div className="mt-3 max-h-96 space-y-2 overflow-y-auto">
                    {!bases.length && <p className="p-3 text-sm text-gray-400">Nenhuma base encontrada.</p>}
                    {bases.map((b) => (
                      <div
                        key={b.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-800 p-3"
                      >
                        <div className="min-w-0 flex-1 basis-52">
                          <p className="break-words font-medium">{b.name}</p>
                          <p className="text-xs text-gray-400">{b.pageCount} páginas</p>
                          {b.initialFolderName && (
                            <span className="block text-xs text-gray-300">
                              Pasta vinculada · {b.initialFolderName}
                            </span>
                          )}
                          {!!b.initialLetters?.length && (
                            <span className="block text-xs text-gray-400">
                              Letras cadastradas ·{" "}
                              {b.initialLetters.slice().sort().join(", ")}
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          <button type="button" disabled={busy} className={linkedBaseIds.has(b.id) ? iconButton : "rounded-lg border border-pink-400/50 px-3 py-2 text-sm font-semibold text-pink-200"}
                            title={linkedBaseIds.has(b.id) ? "Editar molde" : "Criar molde"} aria-label={linkedBaseIds.has(b.id) ? `Editar ${b.name}` : `Criar molde para ${b.name}`} onClick={() => edit(b)}>
                            {linkedBaseIds.has(b.id) ? <Edit2 size={16} aria-hidden="true" /> : "Criar molde"}
                          </button>
                          <button type="button" disabled={busy} className={iconButton}
                            title="Renomear base" aria-label={`Renomear ${b.name}`}
                            onClick={() => {
                              setError("");
                              setRenaming({ base: b, name: b.name });
                            }}>
                            <TextCursorInput size={16} aria-hidden="true" />
                          </button>
                          {alphabetPicker(b, true)}
                          <button type="button" disabled={busy} className={deleteIconButton}
                            title="Excluir base" aria-label={`Excluir base ${b.name}`}
                            onClick={() => setConfirm({ kind: "base", id: b.id, name: b.name })}>
                            <Trash2 size={16} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </details>
              );
            })}
        </div>
      </div>
      <div className="space-y-4 rounded-2xl border border-gray-800 p-5">
        <h3 className="font-bold">Moldes de personalização</h3>
        <p className="text-sm text-gray-400">
          Escolha onde os nomes e demais textos aparecem em cada arte.
        </p>
        <div className="flex flex-wrap gap-3">
          <details className="admin-help"><summary>Importar ou exportar moldes</summary><div className="admin-help-content">
          <label
            className="cursor-pointer rounded-lg border border-dashed border-gray-600 px-4 py-2"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => drop(e, importTemplates)}
          >
            Importar ou soltar JSON
            <input
              disabled={busy}
              type="file"
              accept="application/json,.json"
              className="sr-only"
              onChange={(e) => {
                importTemplates(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
          <button
            disabled={busy || !data.layouts.length}
            className="ui-button ui-button--secondary"
            onClick={() =>
              downloadPersonalization(
                new Blob(
                  [
                    JSON.stringify(
                      Object.fromEntries(
                        data.layouts.map((t) => [t.name, t.layout]),
                      ),
                      null,
                      2,
                    ),
                  ],
                  { type: "application/json" },
                ),
                "templates.json",
              )
            }
          >
            Exportar JSON
          </button>
          </div></details>
        </div>
        <label className="block text-sm">
          Buscar molde
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className={input}
          />
        </label>
        <div className="max-h-96 space-y-2 overflow-y-auto">
          {data.layouts
            .filter((t) =>
              t.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
            )
            .map((t) => (
              <div
                key={t.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-800 p-3"
              >
                <div className="min-w-0">
                  <p className="break-all font-medium">{t.name}</p>
                  <p className="text-xs text-gray-400">
                    {t.layout.font_name || "Fonte a definir"} ·{" "}
                    {t.layout.font_size}px
                  </p>
                </div>
                <div className="flex gap-1">
                  <button type="button" disabled={busy} className={iconButton} title="Editar molde"
                    aria-label={`Editar molde ${t.name}`} onClick={() => open(t)}>
                    <Edit2 size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button" disabled={busy} className={deleteIconButton} title="Excluir molde"
                    aria-label={`Excluir molde ${t.name}`}
                    onClick={() =>
                      setConfirm({
                        kind: "layout",
                        id: t.id,
                        name: t.name,
                        revision: t.revision,
                      })
                    }
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>
            ))}
        </div>
      </div>
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="text-green-300">
          {message}
        </p>
      )}
      <section className="flex flex-wrap gap-2 rounded-xl border border-gray-700 p-4">
        <button type="button" className="ui-button ui-button--secondary" disabled={busy}
          onClick={() => setMarkerEditor("compound")}>Identificador visual</button>
        <button type="button" className="ui-button ui-button--secondary" disabled={busy}
          onClick={() => setMarkerEditor("packing")}>Identificador de embalagem</button>
      </section>
      {markerEditor && <StaffPdfCompoundMarkerEditor packing={markerEditor === "packing"}
        value={markerEditor === "packing" ? data.packingMarker : data.compoundMarker} bases={data.bases} readBase={api.baseFile} labelArchive={api.labelCategories?.archive}
        onClose={() => setMarkerEditor(undefined)} onSave={async value => {
          if (markerEditor === "packing") await api.savePackingMarker(value);
          else await api.saveCompoundMarker(value);
          await reload();
          setMessage(markerEditor === "packing" ? "Identificador de embalagem atualizado." : "Identificador visual atualizado.");
        }} />}
      {editing && (
        <EditorModal
          wide
          workspace
          title="Editor de molde PDF"
          footerActions={saveMoldButton}
          busy={busy}
          onClose={() => setEditing(null)}
          closeLabel="Fechar editor de molde"
          doneLabel="Voltar"
          footerText="Salvar atualiza o molde dos produtos vinculados. Itens já na fila precisam ser abertos novamente."
        >
          {error && <p role="alert" className="mb-3 shrink-0 text-red-300">{error}</p>}
          {compact && <div role="tablist" aria-label="Editar molde no celular" className="mobile-workspace-tabs"><button type="button" role="tab" aria-selected={mobileMoldPanel === 'settings'} onClick={() => setMobileMoldPanel('settings')}>Ajustes</button><button type="button" role="tab" aria-selected={mobileMoldPanel === 'preview'} onClick={() => setMobileMoldPanel('preview')}>Prévia</button></div>}
          {!compact && <div className="mb-3 shrink-0">{formatToolbar}</div>}
          <div className="pdf-mold-workspace">
            <div data-pdf-mold-settings hidden={compact && mobileMoldPanel !== "settings"} className="min-w-0 space-y-4 pr-2">
              <label className="block">
                Nome do molde
                <input
                  aria-label="Nome do molde"
                  value={editing.name}
                  onChange={(e) =>
                    setEditing((old) => ({ ...old!, name: e.target.value }))
                  }
                  className={input}
                />
              </label>
              <label className="block">
                Base para associar e testar
                <select ref={baseSelection}
                  aria-label="Base para associar e testar"
                  value={baseId}
                  disabled={busy}
                  onChange={(e) => selectBase(e.target.value)}
                  className={input}
                >
                  <option value="">Selecione uma base</option>
                  {data.bases.slice().sort((a, b) => compareStaffPdfNames(a.name, b.name)).map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ·{" "}
                      {b.category ||
                        (b.source === "catalog"
                          ? "Produtos"
                          : UNCATEGORIZED_PDFS)}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="ui-button ui-button--secondary" disabled={busy} onClick={() => setBasePicker(true)}><Search size={16} className="mr-1 inline" aria-hidden="true" />Buscar base</button>
                <button ref={baseImportButton} type="button" className="ui-button ui-button--secondary" disabled={busy} onClick={() => baseImportInput.current?.click()}>Enviar nova base PDF</button>
                <button type="button" className="ui-button ui-button--secondary" disabled={busy} onClick={() => void run(reload)}>Atualizar bases</button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label>
                  Margem de ajuste (0 a 0,5)
                  <input
                    type="number"
                    min={0}
                    max={0.5}
                    step={0.01}
                    value={editing.layout.fit_margin}
                    onChange={(e) =>
                      patch({ fit_margin: Number(e.target.value) })
                    }
                    className={input}
                  />
                </label>
              </div>
              {(["portrait", "landscape"] as const).map((o) => (
                <fieldset
                  key={o}
                  className="rounded-xl border border-gray-700 p-3"
                >
                  <legend>
                    {o === "portrait"
                      ? "Retrato · página 1"
                      : "Paisagem · página 3 em PDFs de quatro páginas"}
                  </legend>
                  <div className="grid grid-cols-2 gap-3">
                    {(
                      [
                        "pos_x",
                        "pos_y",
                        "max_width_pixels",
                        "max_height_pixels",
                      ] as const
                    ).map((k) => {
                      const key = (
                        o === "portrait" ? k : `${k}_landscape`
                      ) as keyof StaffPdfLayout;
                      return (
                        <label key={key}>
                          {
                            {
                              pos_x: "X",
                              pos_y: "Y",
                              max_width_pixels: "Largura",
                              max_height_pixels: "Altura",
                            }[k]
                          }
                          <input
                            aria-label={`Molde ${key}`}
                            type="number"
                            min={k.startsWith("max_") ? 1 : 0}
                            max={60000}
                            value={Number(editing.layout[key])}
                            onChange={(e) =>
                              patch({ [key]: Number(e.target.value) })
                            }
                            className={input}
                          />
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              ))}
              <fieldset className="space-y-2 rounded-xl border border-gray-700 p-3">
                <legend>Linhas extras do molde</legend>
                {extraLines.map((line, index) => (
                  <div key={line.id} className="flex items-center justify-between gap-2">
                    <button type="button" className="rounded-lg px-2 py-1 text-sm aria-pressed:bg-blue-900"
                      aria-pressed={previewSelection === line.id}
                      onClick={() => setPreviewSelection(line.id)} disabled={busy}>
                      Linha extra {index + 1}
                    </button>
                    <button type="button" className={deleteIconButton} disabled={busy}
                      aria-label={`Excluir linha extra ${index + 1}`}
                      onClick={() => {
                        patch({ extra_lines: extraLines.filter(({ id }) => id !== line.id) });
                        if (previewSelection === line.id) setPreviewSelection("sample");
                      }}>
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  </div>
                ))}
                <button type="button" className="ui-button ui-button--secondary"
                  disabled={busy || extraLines.length + 1 >= STAFF_PDF_MAX_LINES}
                  onClick={() => {
                    const { text, kind, ...line } = newPdfLine(editing.layout, fonts, extraLines.length + 1);
                    patch({ extra_lines: [...extraLines, { ...line, fitBox: true }] });
                    setPreviewSelection(line.id);
                  }}>
                  Adicionar linha de texto extra
                </button>
                {extraLines.length > 0 && (
                  <p className="text-xs text-gray-400">Posicione as linhas na prévia. Elas começam vazias em cada pedido.</p>
                )}
              </fieldset>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={editing.layout.imagem_full_page}
                  onChange={(e) =>
                    patch({ imagem_full_page: e.target.checked })
                  }
                />
                Inicial em página inteira (compatibilidade do molde)
              </label>
              <label className="block">
                Tamanho da inicial no molde (% da página)
                <input
                  type="number"
                  min={5}
                  max={100}
                  step="any"
                  placeholder={String(
                    editing.layout.imagem_full_page
                      ? 100
                      : (base?.initialSizePercent ?? DEFAULT_DECORATIVE_INITIAL_PERCENT),
                  )}
                  value={editing.layout.initial_size_percent ?? ""}
                  onChange={(event) =>
                    patch({
                      initial_size_percent:
                        event.target.value === ""
                          ? undefined
                          : Number(event.target.value),
                    })
                  }
                  className={input}
                />
              </label>
              {base?.initialFolderName && (
                <p className="text-xs text-gray-300">
                  Pasta vinculada · {base.initialFolderName}
                </p>
              )}
              {base?.source === "internal" && (
                <div className="space-y-2 text-sm">
                  <p className="text-xs text-gray-300">
                    Pasta de letras da base “{alphabetFolderName(staffPdfSourceName(base))}”.
                    Use arquivos PNG como A.png e É.png.
                  </p>
                  {alphabetPicker(base)}
                </div>
              )}
              <label className="block">
                Texto de exemplo
                <input
                  value={sample}
                  onChange={(e) => setSample(e.target.value)}
                  className={input}
                />
              </label>
            </div>
            <div data-pdf-mold-preview hidden={compact && mobileMoldPanel !== "preview"} className="min-w-0">
              {initialError && (
                <p role="alert" className="mb-2 text-sm text-red-300">
                  {initialError}
                </p>
              )}
              {compact && formatToolbar}
              {original && base ? (
                <StaffPdfPreview
                  fill
                  original={original}
                  initial={initial}
                  pageCount={base.pageCount}
                  lines={previewLines}
                  fonts={fonts}
                  selected={previewSelection}
                  onSelect={setPreviewSelection}
                  fitMargin={editing.layout.fit_margin}
                  onMove={(id, x, y, orientation) => changePreviewBox(id, orientation, { x, y })}
                  onResize={(id, width, height, orientation, origin) => changePreviewBox(id, orientation, { ...origin, width, height })}
                />
              ) : (
                <p className="grid min-h-0 flex-1 place-items-center rounded-xl bg-gray-950 p-3 text-center text-sm text-gray-400">
                  Selecione um PDF para ajustar o molde sobre a página.
                </p>
              )}
            </div>
          </div>
        </EditorModal>
      )}
      {basePicker && <StaffPdfPicker title="Escolher base para o molde"
        options={data.bases.slice().sort((a, b) => compareStaffPdfNames(a.name, b.name)).map(item => ({ id: item.id, name: `${item.name} · ${item.category || UNCATEGORIZED_PDFS}` }))}
        selected={baseId} onChoose={selectBase} onClose={() => {
          setBasePicker(false);
          requestAnimationFrame(() => {
            const editor = baseSelection.current?.closest<HTMLElement>('[role="dialog"]');
            if (editor && !editor.contains(document.activeElement)) editor.focus({ preventScroll: true });
          });
        }} />}
      {editBase && (
        <StaffPdfPicker
          title={`Escolher molde de ${editBase.name}`}
          options={[
            ...associated(editBase),
            { id: "new", name: "Criar outro molde para esta base" },
          ]}
          selected=""
          onClose={() => setEditBase(undefined)}
          onChoose={(id) => {
            open(
              data.layouts.find((row) => row.id === id),
              editBase,
            );
            setEditBase(undefined);
          }}
        />
      )}
      {renaming && (
        <EditorModal
          title="Renomear base PDF"
          onClose={() => setRenaming(undefined)}
          busy={busy}
          closeLabel="Fechar renomeação"
          doneLabel="Cancelar"
          footerText="O molde e a pasta de letras continuam associados ao PDF."
          footerActions={
            <button type="submit" form="rename-staff-pdf" disabled={busy || !renaming.name.trim()}
              className="ui-button ui-button--primary disabled:opacity-40">
              Salvar nome
            </button>
          }
        >
          <form id="rename-staff-pdf" className="space-y-3" onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await api.renameBase(renaming.base, renaming.name);
              await reload();
              setRenaming(undefined);
              setMessage("Nome do PDF atualizado.");
            });
          }}>
            <label className="block">
              Nome do PDF
              <input required maxLength={180} value={renaming.name} disabled={busy} className={input}
                onChange={(event) => setRenaming({ ...renaming, name: event.target.value })} />
            </label>
            {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
          </form>
        </EditorModal>
      )}
      {confirm && (
        <ConfirmDialog
          title={`Excluir ${confirm.kind === "base" ? "base PDF" : "molde"}?`}
          message={`“${confirm.name}” deixará de estar disponível para novas edições. Documentos já gerados permanecem disponíveis até expirarem.`}
          confirmLabel="Excluir"
          danger
          busy={busy}
          onCancel={() => setConfirm(null)}
          onConfirm={() =>
            void run(async () => {
              if (confirm.kind === "base") await api.deleteBase(confirm.id);
              else await api.deleteLayout(confirm.id, confirm.revision!);
              await reload();
              setConfirm(null);
              setMessage("Exclusão concluída.");
            })
          }
        />
      )}
    </section>
  );
}
