import { manualLabelUnitCount } from "../lib/workshopManualOrders";
import WorkshopWorksheetImport from './WorkshopWorksheetImport';
import { ADMIN_ICON_ACTION, ADMIN_DELETE_ACTION } from './AdminActionButton';
import { Edit2, Trash2, Eye, Printer } from 'lucide-react';
import StaffLabelBaseLinks from "./StaffLabelBaseLinks";
import StaffLabelRetentionControls from "./StaffLabelRetentionControls";
import { staffPdfApi, type StaffPdfApi } from "../services/staffPdfService";
import React from "react";
import { Upload } from "lucide-react";
import {
  identifyProduct,
  incompleteLabelReading,
  LABEL_PARSER_VERSION,
  missingLabelCategories,
  type LabelArchiveHeader,
  type LabelCategory,
  type LabelCategoryApi,
  type LabelCategoryDirectory,
  type LabelImport,
  type LabelExclusionResult,
  type ImportedLabel,
  type ImportedProduct,
} from "../lib/staffLabelImport";
import ConfirmDialog from "./ConfirmDialog";
import StaffLabelViewer from "./StaffLabelViewer";
import { downloadPersonalization } from "../services/personalizationExport";
import { labelPdfFile, reprocessLabelPages, uploadLabelPages } from "../services/staffLabelArchive";
import { LabelExclusionError } from "../services/staffLabelExclusion";
import { listLabelImports, readLabelImport, forgetLocalLabelImport } from "../services/staffLabelImport";

const button =
  "ui-button border border-gray-700 hover:border-pink-400 focus-visible:outline-pink-400 disabled:opacity-50";
const input = "ui-field min-w-0 border border-gray-700 bg-black";
const emptyDirectory: LabelCategoryDirectory = { categories: [], assignments: {} };
function productName(p: ImportedProduct) {
  return [p.description, p.variation, p.sku && "SKU " + p.sku].filter(Boolean).join(" · ");
}
function pendingProducts(pages: ImportedLabel[], assignments: Record<string, string>) {
  const products = new Map<string, { product: ImportedProduct; pages: number[] }>();
  for (const [i, page] of pages.entries()) {
    for (const p of new Map(page.products.map((p) => [p.key, p])).values()) {
      if (assignments[p.key]) continue;
      const group = products.get(p.key) ?? { product: p, pages: [] };
      group.pages.push(page.number ?? i + 1);
      products.set(p.key, group);
    }
  }
  return [...products.values()];
}
const allKeys = (records: LabelImport[]) => [
  ...new Set(records.flatMap((r) => r.pages.flatMap((p) => p.products.map((item) => item.key)))),
];

function IdentifyLabel({
  openPage,
  page,
  issue,
  products,
  busy,
  save,
}: {
  openPage?: () => void;
  page: number;
  issue: string;
  products: ImportedProduct[];
  busy: boolean;
  save: (products: ImportedProduct[]) => Promise<void>;
}) {
  const newRow = () => ({ id: crypto.randomUUID(), sku: "", description: "", variation: "", quantity: undefined as number | undefined });
  const [rows, setRows] = React.useState(() =>
    products.length
      ? products.map(product => ({ ...product, id: crypto.randomUUID() }))
      : [newRow()],
  );
  return (
    <details className="rounded-lg border border-amber-800 p-3">
      <summary className="cursor-pointer">Página {page} · Identificar produtos manualmente</summary>
      <p className="my-2 text-sm text-amber-200">{issue} Confira todos os itens antes de confirmar.</p>
      {openPage && (
        <button type="button" className={button} onClick={openPage}>
          Conferir página no PDF
        </button>
      )}
      <form
        className="mt-3 space-y-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy || rows.some((row) => !(row.sku.trim() || row.description.trim()))) return;
          await save(
            await Promise.all(
              rows.map((row) =>
                identifyProduct({
                  sku: row.sku.trim(),
                  description: row.description.trim(),
                  variation: row.variation.trim(),
                  quantity: row.quantity,
                }),
              ),
            ),
          );
        }}
      >
        {rows.map((row) => (
          <fieldset key={row.id} disabled={busy} className="flex flex-wrap items-end gap-2">
            {(["sku", "description", "variation"] as const).map((field, i) => (
              <label className="grid text-xs" key={field}>
                {["SKU", "Descrição", "Variação"][i]}
                <input
                  className={input}
                  maxLength={250}
                  value={row[field]}
                  onChange={(e) => {
                    const value = e.target.value;
                    setRows((previous) =>
                      previous.map((item) => (item.id === row.id ? { ...item, [field]: value } : item)),
                    );
                  }}
                />
              </label>
            ))}
            {rows.length > 1 && (
              <button
                type="button"
                className={button}
                onClick={() => setRows((old) => old.filter((item) => item.id !== row.id))}
              >
                Remover item
              </button>
            )}
          </fieldset>
        ))}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={button}
            disabled={busy}
            onClick={() => setRows((old) => [...old, newRow()])}
          >
            Adicionar outro produto
          </button>
          <button
            className={button}
            disabled={busy || rows.some((row) => !(row.sku.trim() || row.description.trim()))}
          >
            Confirmar produtos da etiqueta
          </button>
        </div>
      </form>
    </details>
  );
}

export default function StaffLabelCategories({ api, owner, worksheetOwner=owner, library=staffPdfApi }: {
  api: LabelCategoryApi;
  owner?: string;
  worksheetOwner?: string;
  library?: Pick<StaffPdfApi,"list" | "manualOrders">;
}) {
  const [headers, setHeaders] = React.useState<LabelArchiveHeader[]>([]);
  const [legacy, setLegacy] = React.useState<LabelImport[]>([]);
  const [current, setCurrent] = React.useState<LabelImport>();
  const [editing, setEditing] = React.useState<LabelCategory>();
  const [editName, setEditName] = React.useState("");
  type Removal =
    | { kind: "category"; category: LabelCategory }
    | { kind: "file"; header: LabelArchiveHeader }
    | { kind: "page"; header: LabelArchiveHeader; numbers: number[] };
  const [viewer, setViewer] = React.useState<{
    header: LabelArchiveHeader;
    numbers: number[];
    print: boolean;
    kind?: "active" | "excluded";
  }>();
  const [removal, setRemoval] = React.useState<Removal>();
  const [directory, setDirectory] = React.useState<LabelCategoryDirectory>(emptyDirectory);
  const [onlineReady, setOnlineReady] = React.useState(false);
  const [loaded, setLoaded] = React.useState(false);
  const [working, setWorking] = React.useState("");
  const [message, setMessage] = React.useState("");
  const [error, setError] = React.useState("");
  const [newName, setNewName] = React.useState("");
  const [creating, setCreating] = React.useState(false);
  const [choices, setChoices] = React.useState<Record<string, string>>({});
  const [showDetails, setShowDetails] = React.useState(false);
  const active = React.useRef(false);
  const mutationVersion = React.useRef(0);
  const mounted = React.useRef(true);
  const pendingBox = React.useRef<HTMLHeadingElement>(null);
  const categoryBox = React.useRef<HTMLDetailsElement>(null);
  const repairAttempts = React.useRef(new Set<string>());
  const repairController = React.useRef<AbortController | undefined>(undefined);
  const header = headers.find((h) => h.id === current?.id);
  const records = [
    ...headers.map((h) => ({ id: h.id, name: h.name, count: h.count, confirmed: h.confirmed })),
    ...legacy
      .filter((l) => !headers.some((h) => h.id === l.id))
      .map((l) => ({ id: l.id, name: l.name, count: l.pages.length, confirmed: false })),
  ];
  const activePages = current?.pages.filter((p) => !p.excluded) ?? [];
  const rereadable = (h: LabelArchiveHeader) => h.state === "ready" && !h.closedAt && h.count > (h.excludedCount ?? 0);
  const rereadCount = headers.filter(rereadable).reduce((sum, h) => sum + h.count - (h.excludedCount ?? 0), 0);
  const excludedPages = current?.pages.filter((p) => p.excluded) ?? [];
  const assignments = directory.assignments;
  const missing = current ? missingLabelCategories(current.pages, assignments) : 0;
  const unread = activePages.filter(incompleteLabelReading);
  const pending = React.useMemo(() => pendingProducts(activePages, assignments), [current, assignments]);
  const names = new Map(directory.categories.map((c) => [c.id, c.name]));
  const busy = Boolean(working) || !loaded;

  const completed = header?.state === "ready" && header.confirmed && !missing && !unread.length;
  async function load(preferred?: string, live = () => mounted.current) {
    const [remote, local] = await Promise.all([
      api.archive.list(),
      owner ? listLabelImports(owner).catch(() => []) : [],
    ]);
    remote.sort((a, b) => b.importedAt - a.importedAt);
    const available = [...remote, ...local];
    const selected = available.find((r) => r.id === preferred) ?? available[0];
    const h = remote.find((r) => r.id === selected?.id);
    const record: LabelImport | undefined = h
      ? {
          id: h.id,
          name: h.name,
          importedAt: h.importedAt,
          pages: await api.archive.read({ id: h.id, revision: h.revision }),
        }
      : local.find((r) => r.id === selected?.id);
    const fresh = await api.lookup(record ? allKeys([record]) : []);
    if (!live()) return;
    setHeaders(remote);
    setLegacy(local);
    setCurrent(record);
    setDirectory(fresh);
    setOnlineReady(true);
    setChoices({});
  }
  React.useEffect(() => {
    let live = true;
    mounted.current = true;
    mutationVersion.current++;
    setLoaded(false);
    setCurrent(undefined);
    setLegacy([]);
    setHeaders([]);
    setDirectory(emptyDirectory);
    setOnlineReady(false);
    repairAttempts.current.clear();
    void load(undefined, () => live)
      .catch(() => {
        if (live) setError("Não foi possível carregar as etiquetas da equipe. Tente atualizar.");
      })
      .finally(() => {
        if (live) setLoaded(true);
      });
    return () => {
      live = false;
      mounted.current = false;
      repairController.current?.abort();
    };
  }, [api, owner]);

  async function run(title: string, action: () => Promise<void>) {
    if (active.current || !loaded) return;
    active.current = true;
    mutationVersion.current++;
    setWorking(title);
    setMessage("");
    setError("");
    try {
      await action();
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : "A operação não foi concluída.");
    } finally {
      active.current = false;
      if (mounted.current) setWorking("");
    }
  }
  function reprocess(pages: ImportedLabel[]) {
    if (!header) return;
    return run("Reprocessando leitura das etiquetas salvas…", async () => {
      const controller = new AbortController();
      repairController.current = controller;
      try {
        const result = await reprocessLabelPages(
          api.archive, { id: header.id, revision: header.revision }, pages, controller.signal,
          (done, total) => setWorking(`Reprocessando leitura · ${done} de ${total} etiquetas…`),
        );
        controller.signal.throwIfAborted();
        await load(header.id);
        if (result.failed.length)
          setError(`Não foi possível reler ${result.failed.length} etiqueta(s). Tente novamente.`);
        else setMessage(`Leitura atualizada a partir dos PDFs salvos. ${result.confirmed} quantidade(s) confirmada(s) · ${result.pending} pendente(s)${result.skipped ? ` · ${result.skipped} alterada(s) durante a leitura` : ""}.`);
      } finally {
        if (repairController.current === controller) repairController.current = undefined;
      }
    });
  }
  function reprocessAll() {
    const selected = current?.id;
    return run("Localizando todos os PDFs ativos…", async () => {
      const controller = new AbortController();
      const { signal } = controller;
      repairController.current = controller;
      try {
        const targets = (await api.archive.list()).filter(rereadable);
        signal.throwIfAborted();
        // Read fresh metadata for each file so we don't reread excluded pages or
        // rely on the currently selected PDF. Keep metadata requests bounded.
        const records: { header: LabelArchiveHeader; pages: ImportedLabel[] }[] = [];
        let failedFiles = 0, failed = 0;
        for (let start = 0; start < targets.length; start += 4) {
          signal.throwIfAborted();
          setWorking(`Localizando etiquetas · PDF ${Math.min(start + 4, targets.length)} de ${targets.length}…`);
          const group = await Promise.all(targets.slice(start, start + 4).map(async header => {
            try {
              const pages = await api.archive.read({ id: header.id, revision: header.revision });
              signal.throwIfAborted();
              return { header, pages: pages.filter(page => !page.excluded) };
            } catch {
              signal.throwIfAborted();
              failedFiles++;
              failed += header.count - (header.excludedCount ?? 0);
              return undefined;
            }
          }));
          for (const record of group) if (record) records.push(record);
        }
        const total = records.reduce((sum, record) => sum + record.pages.length, 0);
        let processed = 0, confirmed = 0, pending = 0, skipped = 0;
        for (const [index, record] of records.entries()) {
          signal.throwIfAborted();
          setWorking(`Relendo quantidades · ${processed} de ${total} etiquetas · PDF ${index + 1} de ${records.length}…`);
          const result = await reprocessLabelPages(api.archive,
            { id: record.header.id, revision: record.header.revision }, record.pages, signal,
            done => setWorking(`Relendo quantidades · ${processed + done} de ${total} etiquetas · PDF ${index + 1} de ${records.length}…`));
          processed += record.pages.length;
          confirmed += result.confirmed;
          pending += result.pending;
          skipped += result.skipped;
          failed += result.failed.length;
        }
        signal.throwIfAborted();
        // Refresh once after the whole operation, preserving the selected file.
        await load(selected);
        signal.throwIfAborted();
        setMessage(`Releitura concluída · ${confirmed} quantidade(s) confirmada(s) · ${pending} pendente(s) · ${records.length} PDF(s)${skipped ? ` · ${skipped} etiqueta(s) alterada(s) durante a leitura` : ""}.`);
        if (failed) setError(`Não foi possível reler ${failed} etiqueta(s)${failedFiles ? ` (incluindo ${failedFiles} PDF(s) indisponível(is))` : ""}. As demais foram processadas. Tente novamente.`);
      } finally {
        if (repairController.current === controller) repairController.current = undefined;
      }
    });
  }
  React.useEffect(() => {
    if (!loaded || working || active.current || header?.state !== "ready") return;
    const attemptKey = (page: ImportedLabel) => JSON.stringify([header.id, header.revision, page.number]);
    const old = unread.filter(page =>
      (page.parserVersion ?? 0) < LABEL_PARSER_VERSION && !repairAttempts.current.has(attemptKey(page)),
    );
    if (!old.length) return;
    old.forEach(page => repairAttempts.current.add(attemptKey(page)));
    void reprocess(old);
  }, [loaded, working, current, header?.revision]);
  function importFiles(files: File[]) {
    return run("Lendo etiquetas…", async () => {
      const known = new Set(headers.map((h) => h.id));
      const failed: string[] = [];
      let first = "",
        added = 0;
      for (const [i, file] of files.entries()) {
        if (!mounted.current) return;
        setWorking(`Lendo PDF ${i + 1} de ${files.length}…`);
        try {
          const parsed = await readLabelImport(file);
          const previous = legacy.find((r) => r.id === parsed.id);
          const item = previous ?? parsed;
          first ||= item.id;
          await uploadLabelPages(api.archive, file, item, (n, total) =>
            setWorking(`Salvando ${file.name} · ${n} de ${total} etiquetas…`),
          );
          const uploaded = await api.archive.begin(item.id, item.name, item.pages.length);
          if (uploaded.count > (uploaded.excludedCount ?? 0)) {
            setWorking("Preparando PDF completo…");
            await api.archive.export({ id: uploaded.id, revision: uploaded.revision }, "active");
          }
          if (previous && owner) {
            const h = await api.archive.begin(item.id, item.name, item.pages.length);
            const ref = { id: h.id, revision: h.revision };
            const shared = await api.archive.read(ref);
            for (const page of shared) {
              const local = previous.pages[page.number! - 1];
              if (page.issue && local && !local.issue && local.products.length) {
                await api.archive.identify(ref, page.number!, local.products);
                Object.assign(page, { issue: undefined, products: local.products });
              }
            }
            if (previous.completed) {
              const directory = await api.lookup(allKeys([{ ...previous, pages: shared }]));
              if (!missingLabelCategories(shared, directory.assignments) && !shared.some(incompleteLabelReading))
                await api.archive.confirm(ref);
            }
            await forgetLocalLabelImport(owner, item.id);
          }
          if (!known.has(item.id)) added++;
          known.add(item.id);
        } catch (e) {
          failed.push(file.name + " — " + (e instanceof Error ? e.message : "Falha no envio."));
        }
      }
      if (!mounted.current) return;
      await load(first || current?.id);
      setShowDetails(false);
      if (failed.length)
        setError("Confira os arquivos e selecione-os novamente para retomar. " + failed.join(" · "));
      else setMessage(`${added} PDF(s) novo(s). Etiquetas disponíveis para a equipe.`);
    });
  }
  function newCategory() {
    return run("Criando categoria…", async () => {
      const cat = await api.create(newName);
      setDirectory((old) => ({
        ...old,
        categories: [...old.categories.filter((c) => c.id !== cat.id), cat],
      }));
      setMessage(`Categoria “${cat.name}” disponível para toda a equipe.`);
      setCreating(false);
      setNewName("");
    });
  }
  function assign(key: string, categoryId: string) {
    return run("Confirmando categoria…", async () => {
      try {
        await api.assign(key, categoryId);
      } catch (e) {
        if ((e as { status?: number }).status === 409) await load(current?.id);
        throw e;
      }
      setDirectory((old) => ({ ...old, assignments: { ...old.assignments, [key]: categoryId } }));
      setMessage(
        `Categoria “${names.get(categoryId)}” salva para este produto e para as próximas importações da equipe.`,
      );
    });
  }
  function complete() {
    if (!header) return;
    return run("Concluindo importação…", async () => {
      await api.archive.confirm({ id: header.id, revision: header.revision });
      await load(header.id);
      setMessage("Importação concluída. Todas as etiquetas deste PDF estão categorizadas.");
    });
  }
  function showPages(numbers: number[], print = false, kind?: "active" | "excluded") {
    if (header) {
      setError("");
      setViewer({ header, numbers, print, kind });
    }
  }
  function download(kind: "active" | "excluded") {
    if (!header) return;
    void run("Preparando download…", async () => {
      const blob = await labelPdfFile(
        api.archive,
        { id: header.id, revision: header.revision },
        [],
        new AbortController().signal,
        kind,
      );
      downloadPersonalization(
        blob,
        header.name.replace(/\.pdf$/i, "") +
          " - " +
          (kind === "active" ? "completo" : "excluídos") +
          ".pdf",
      );
    });
  }
  function remove() {
    if (!removal) return;
    const action = removal;
    let reconcile = false;
    let version = 0;
    const operation = run("Salvando exclusão…", async () => {
      version = mutationVersion.current;
      if (action.kind === "category") await api.remove(action.category.id, action.category.name);
      else if (action.kind === "page") {
        const { id, revision } = action.header;
        const ref = { id, revision };
        const before = current;
        const beforeHeader = headers.find(h => h.id === id && h.revision === revision);
        if (!before || before.id !== id || !beforeHeader)
          throw new Error("Atualize a importação antes de excluir a etiqueta.");
        function apply(result: LabelExclusionResult) {
          if (!mounted.current) return;
          const excluded = new Set(result.numbers);
          setCurrent(previous => previous?.id === id ? {
            ...previous, pages: previous.pages.map(page => excluded.has(page.number!) ? { ...page, excluded: true } : page),
          } : previous);
          setHeaders(previous => previous.map(h => h.id === id && h.revision === revision ? {
            ...h, count: result.count, excludedCount: result.excludedCount,
            selectionVersion: result.selectionVersion, confirmed: result.confirmed,
          } : h));
        }
        const selected = new Set(action.numbers);
        const fresh = before.pages.filter(page => selected.has(page.number!) && !page.excluded).length;
        const optimistic: LabelExclusionResult = {
          ...ref, numbers: action.numbers, count: beforeHeader.count,
          excludedCount: (beforeHeader.excludedCount ?? 0) + fresh,
          selectionVersion: (beforeHeader.selectionVersion ?? 0) + (fresh ? 1 : 0),
          confirmed: fresh ? false : beforeHeader.confirmed,
        };
        setRemoval(undefined);
        apply(optimistic);
        try {
          const saved = await api.archive.exclude(ref, action.numbers);
          apply(saved);
          reconcile = saved.selectionVersion !== optimistic.selectionVersion || saved.count !== optimistic.count ||
            saved.excludedCount !== optimistic.excludedCount;
        } catch (failure) {
          if (mounted.current) {
            setCurrent(previous => previous?.id === id ? { ...previous, pages: before.pages } : previous);
            setHeaders(previous => previous.map(h => h.id === id && h.revision === revision ? beforeHeader : h));
            if (failure instanceof LabelExclusionError && failure.applied) apply(failure.applied);
          }
          reconcile = true;
          throw failure;
        }
        setMessage("Etiquetas excluídas. Os PDFs consolidados são atualizados ao visualizar, baixar ou imprimir.");
        return;
      } else {
        const { id, revision } = action.header;
        await api.archive.remove({ id, revision });
      }
      setRemoval(undefined);
      await load(current?.id);
      setMessage(
        action.kind === "category"
          ? "Categoria excluída. Produtos vinculados precisam de uma nova categoria."
          : "Etiquetas do arquivo excluídas.",
      );
    });
    // Concurrent edits and uncertain responses are reconciled after the action has released the UI.
    void operation.then(() => {
      if (!reconcile || action.kind !== "page") return;
      const live = () => mounted.current && !active.current && mutationVersion.current === version;
      void load(action.header.id, live).catch(() => {
        if (live()) setError("Não foi possível atualizar todas as etiquetas. Use Atualizar importações e categorias para conferir o estado salvo.");
      });
    });
  }
  return (
    <section aria-label="Importação de etiquetas" className="space-y-4">
      <h3 className="text-lg font-bold">Importar etiquetas</h3>
      {library.manualOrders?.importSharedWorksheet && <WorkshopWorksheetImport api={library} owner={worksheetOwner} disabled={busy} />}
      <label
        className={
          button +
          " inline-flex cursor-pointer flex-wrap items-center gap-2 has-[:focus-visible]:outline"
        }
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (!busy && e.dataTransfer.files.length) void importFiles(Array.from(e.dataTransfer.files));
        }}
      >
        <Upload size={16} aria-hidden="true" /> Selecionar PDFs de etiquetas{" "}
        <span className="text-xs text-gray-400">ou arraste os arquivos aqui</span>
        <input
          aria-label="PDFs de etiquetas"
          className="sr-only"
          type="file"
          multiple
          accept="application/pdf,.pdf"
          disabled={busy}
          onChange={(e) => {
            const files = Array.from<File>(e.currentTarget.files ?? []);
            e.currentTarget.value = "";
            if (files.length) void importFiles(files);
          }}
        />
      </label>
      {(working || message) && (
        <p role="status" className="text-sm">
          {working || message}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
      {loaded && (
        <button
          className={button}
          disabled={busy}
          onClick={() =>
            void run("Atualizando…", async () => {
              await load(current?.id);
            })
          }
        >
          Atualizar importações e categorias
        </button>
      )}
      {rereadCount > 0 && (
        <button
          type="button"
          className={button}
          disabled={busy}
          title="Relê todas as etiquetas dos PDFs ativos salvos, sem alterar os vínculos ou reimportar os arquivos."
          onClick={() => void reprocessAll()}
        >
          Reler quantidades de todas as etiquetas ({rereadCount})
        </button>
      )}
      {current && (
        <>
          <label className="grid gap-1 text-sm">
            PDF em revisão
            <select
              className={input}
              disabled={busy}
              value={current.id}
              onChange={(e) => {
                const id = e.target.value;
                void run("Carregando etiquetas…", () => load(id));
                setShowDetails(false);
              }}
            >
              {records.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} · {r.count} etiqueta(s)
                  {r.confirmed && (r.id !== current.id || completed) && " · Concluído"}
                </option>
              ))}
            </select>
          </label>
          {!header && (
            <p className="text-sm text-amber-200">
              Esta revisão foi salva neste navegador. Selecione o PDF original uma vez para enviar as
              etiquetas e compartilhar com a equipe.
            </p>
          )}
          {header?.state === "uploading" && (
            <p className="text-sm text-amber-200">
              Envio incompleto · {header.count} de {header.total} etiquetas salvas. Selecione o mesmo PDF
              para continuar de onde parou.
            </p>
          )}
          {header?.state === "deleting" && (
            <p className="text-sm text-amber-200">
              Exclusão em andamento. Use “Excluir etiquetas do arquivo” para retomar.
            </p>
          )}
          {header?.state === "ready" && !activePages.length && (
            <p role="status" className="text-sm text-amber-200">
              Todas as etiquetas deste arquivo estão no PDF de excluídos.
            </p>
          )}
          {header?.state === "ready" &&
            !completed &&
            onlineReady &&
            !missing &&
            !unread.length &&
            activePages.length > 0 && (
              <p className="text-sm text-green-300">
                Todas as etiquetas têm categoria. Você já pode concluir este PDF.
              </p>
            )}
          {header?.state === "ready" && !completed && onlineReady && missing > 0 && (
            <section aria-label="Classificação das etiquetas" className="admin-task-highlight flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1"><h4>Classificar etiquetas</h4>
                <p className="text-sm text-gray-300"><strong>{missing} de {activePages.length} etiqueta(s)</strong> precisam de categoria.</p>
              </div>
              <button type="button" className="admin-primary-action" onClick={() => {
                if (!directory.categories.length && categoryBox.current) {
                  categoryBox.current.open = true;
                  categoryBox.current.querySelector('input')?.focus();
                } else { pendingBox.current?.focus(); pendingBox.current?.scrollIntoView({ block: 'start' }); }
              }}>
                {directory.categories.length ? 'Classificar etiquetas' : 'Criar primeira categoria'}
              </button>
            </section>
          )}
          {header?.state === "ready" && !completed && onlineReady && (
            <section className="space-y-2">
              {!!unread.length && (
                <div className="space-y-2 rounded-lg border border-amber-800 p-3">
                  <h5 className="font-semibold">
                    Leitura incompleta em {unread.length} de {activePages.length} etiqueta(s)
                  </h5>
                  <p className="text-sm text-amber-200">
                    Alguns produtos não foram identificados. Tente ler novamente ou confira as páginas no PDF.
                  </p>
                  <button className={button} disabled={busy} onClick={() => void reprocess(unread)}>
                    Reprocessar leitura
                  </button>
                </div>
              )}
              {!!missing && (
                <h5 tabIndex={-1} ref={pendingBox} className="admin-task-target text-lg font-bold">
                  Escolha a categoria de cada produto
                </h5>
              )}
              {pending.map(({ product, pages }) => {
                const choice = choices[product.key];
                return (
                  <article key={product.key} className="space-y-2 rounded-lg border border-gray-700 p-3">
                    <div className="flex items-start justify-between gap-3"><div className="min-w-0">
                    <strong className="break-words">{productName(product)}</strong>
                    <p className="text-xs text-gray-300">
                      Presente em {pages.length} etiqueta(s) deste PDF.
                    </p>
                    </div><button aria-label="Excluir" title="Excluir"
                      type="button"
                      className={ADMIN_DELETE_ACTION}
                      disabled={busy}
                      onClick={() => {
                        setError("");
                        setRemoval({ kind: "page", header: header!, numbers: pages });
                      }}
                    ><Trash2 size={16} aria-hidden="true" /></button></div>
                    {!!directory.categories.length && (
                      <>
                        <label className="grid w-fit max-w-full gap-1 text-sm">
                          Categoria do produto
                          <select
                            className={input}
                            disabled={busy}
                            value={choice ?? ""}
                            onChange={(e) => {
                              const value = e.target.value;
                              setChoices((old) => ({ ...old, [product.key]: value }));
                            }}
                          >
                            <option value="">Escolha a categoria</option>
                            {[...directory.categories]
                              .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
                              .map((c) => (
                                <option value={c.id} key={c.id}>
                                  {c.name}
                                </option>
                              ))}
                          </select>
                        </label>
                        {choice && <p className="text-sm text-pink-200">A categoria será usada nas {pages.length} etiqueta(s) e nas próximas importações deste produto, para toda a equipe.</p>}
                        <button
                          className="admin-primary-action"
                          disabled={busy || !choice}
                          onClick={() => void assign(product.key, choice)}
                        >
                          Confirmar categoria
                        </button>
                      </>
                    )}
                  </article>
                );
              })}
              {activePages.map(
                (page, i) =>
                  incompleteLabelReading(page) && (
                    <div key={current.id + ":" + (page.number ?? i) + ":" + (page.parserVersion ?? 0)}>
                      <IdentifyLabel
                        openPage={header ? () => showPages([page.number!]) : undefined}
                        page={page.number ?? i + 1}
                        issue={page.issue || "Nenhum produto foi identificado nesta página."}
                        products={page.products}
                        busy={busy}
                        save={(products) =>
                          run("Salvando identificação…", async () => {
                            await api.archive.identify(
                              { id: header.id, revision: header.revision },
                              page.number!,
                              products,
                            );
                            await load(current.id);
                          })
                        }
                      />
                      <button aria-label="Excluir etiqueta" title="Excluir etiqueta"
                        type="button"
                        className={ADMIN_DELETE_ACTION}
                        disabled={busy}
                        onClick={() => {
                          setError("");
                          setRemoval({ kind: "page", header: header!, numbers: [page.number!] });
                        }}
                      ><Trash2 size={16} aria-hidden="true" /></button>
                    </div>
                  ),
              )}
            </section>
          )}
          {header?.state==="ready" && onlineReady && (
            <StaffLabelBaseLinks pages={current.pages} api={api.baseBindings} library={library}/>
          )}
          {onlineReady && (
            <details
              key={current.id}
              open={showDetails}
              onToggle={(e) => setShowDetails(e.currentTarget.open)}
            >
              <summary className="cursor-pointer text-sm">
                Conferir etiquetas ({activePages.length})
              </summary>
              {showDetails && (
                <ul className="mt-2 max-h-64 space-y-2 overflow-auto text-sm">
                  {activePages.map((p, i) => (
                    <li key={p.number ?? i} className="border-b border-gray-800 pb-2">
                      <b>Página {p.number ?? i + 1}</b>
                      {header?.state === "ready" && (
                        <div className="my-1 flex flex-wrap gap-2">
                          <button aria-label="Visualizar" title="Visualizar"
                            className={ADMIN_ICON_ACTION}
                            disabled={busy}
                            onClick={() => showPages([p.number!])}
                          ><Eye size={16} aria-hidden="true" /></button>
                          <button aria-label="Imprimir" title="Imprimir"
                            className={ADMIN_ICON_ACTION}
                            disabled={busy}
                            onClick={() => showPages([p.number!], true)}
                          ><Printer size={16} aria-hidden="true" /></button>
                          <button aria-label="Excluir etiqueta" title="Excluir etiqueta"
                            className={ADMIN_DELETE_ACTION}
                            disabled={busy}
                            onClick={() => {
                              setError("");
                              setRemoval({ kind: "page", header, numbers: [p.number!] });
                            }}
                          ><Trash2 size={16} aria-hidden="true" /></button>
                        </div>
                      )}
                      {header?.state === "ready" && !incompleteLabelReading(p) && <button className={button} disabled={busy} onClick={() => void reprocess([p])}>Reler quantidade do PDF</button>}
                      {incompleteLabelReading(p) && <p className="text-amber-200">Identificação pendente</p>}
                      {!incompleteLabelReading(p) && (manualLabelUnitCount(p) === null
                        ? <p className="text-amber-200">Quantidade do PDF não confirmada</p>
                        : <p className="text-green-300">Quantidade do PDF: {manualLabelUnitCount(p)} unidade(s)</p>)}
                      {p.products.map((product, j) => (
                            <div key={j} className="break-words">
                              {productName(product)} ·{" "}
                              {names.get(assignments[product.key])
                                ? names.get(assignments[product.key]) + " · vínculo da equipe"
                                : "Sem categoria"}
                            </div>
                          ))}
                    </li>
                  ))}
                </ul>
              )}
            </details>
          )}
          {completed ? (
            <p className="text-sm text-green-300">
              Importação concluída · {activePages.length} etiqueta(s).
            </p>
          ) : (
            <button
              className="admin-primary-action"
              disabled={
                busy || header?.state !== "ready" || !onlineReady || missing > 0 || unread.length > 0 || !activePages.length
              }
              onClick={() => void complete()}
            >
              Concluir importação
            </button>
          )}
          {header && (
            <>
              <div className="grid gap-3 md:grid-cols-2">
                {(["active", "excluded"] as const).map((kind) => {
                  const pages = kind === "active" ? activePages : excludedPages;
                  const title =
                    kind === "active" ? "PDF completo sem os excluídos" : "PDF de etiquetas excluídas";
                  return (
                    <section
                      key={kind}
                      aria-label={title}
                      className="space-y-3 rounded-xl border border-gray-700 p-4"
                    >
                      <h5 className="font-semibold">{title}</h5>
                      <p className="text-sm text-gray-400">{pages.length} etiqueta(s)</p>
                      <div className="flex flex-wrap gap-2">
                        <button aria-label="Visualizar" title="Visualizar"
                          className={ADMIN_ICON_ACTION}
                          disabled={busy || header.state !== "ready" || !pages.length}
                          onClick={() =>
                            showPages(
                              pages.map((p) => p.number!),
                              false,
                              kind,
                            )
                          }
                        ><Eye size={16} aria-hidden="true" /></button>
                        <button
                          className={button}
                          disabled={busy || header.state !== "ready" || !pages.length}
                          onClick={() => download(kind)}
                        >
                          Baixar PDF
                        </button>
                        <button
                          className={ADMIN_ICON_ACTION}
                          aria-label={
                            kind === "active" ? "Imprimir PDF completo" : "Imprimir PDF de excluídos"
                          }
                          disabled={busy || header.state !== "ready" || !pages.length}
                          onClick={() =>
                            showPages(
                              pages.map((p) => p.number!),
                              true,
                              kind,
                            )
                          }
                        ><Printer size={16} aria-hidden="true" /></button>
                      </div>
                    </section>
                  );
                })}
              </div>
              <button
                className={button}
                disabled={busy}
                onClick={() => {
                  setError("");
                  setRemoval({ kind: "file", header });
                }}
              >
                Excluir etiquetas do arquivo
              </button>
            </>
          )}
        </>
      )}
      {onlineReady && (
        <details ref={categoryBox} className="rounded-xl border border-gray-800 p-4" open={creating || !directory.categories.length ? true : undefined}>
          <summary className="cursor-pointer font-semibold">Gerenciar categorias ({directory.categories.length})</summary>
          <div className="mt-4 space-y-3">
          {!directory.categories.length && (
            <p className="text-sm text-amber-200">
              Crie a primeira categoria para classificar as etiquetas.
            </p>
          )}
          {!directory.categories.length || creating ? (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void newCategory();
              }}
            >
              <label className="grid gap-1 text-sm">
                Nome da categoria
                <input
                  className={input}
                  value={newName}
                  maxLength={100}
                  disabled={busy}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Ex.: Caderneta saúde"
                />
              </label>
              <button className={button} disabled={busy || !newName.trim()}>
                Criar categoria
              </button>
              {creating && (
                <button type="button" className={button} onClick={() => setCreating(false)}>
                  Cancelar
                </button>
              )}
            </form>
          ) : (
            <button type="button" className={button} disabled={busy} onClick={() => setCreating(true)}>
              Criar categoria
            </button>
          )}
          {directory.categories.length > 0 && (
            <>
              <ul className="mt-2 space-y-2">
                {[...directory.categories]
                  .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
                  .map((c) => (
                    <li key={c.id} className="flex min-w-0 items-center justify-between gap-3 rounded-lg border border-gray-800 p-3">
                      {editing?.id === c.id ? (
                        <form
                          className="flex w-full min-w-0 flex-wrap items-center gap-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void run("Salvando categoria…", async () => {
                              await api.rename(c.id, editing.name, editName);
                              await load(current?.id);
                              setEditing(undefined);
                            });
                          }}
                        >
                          <input
                            autoFocus
                            aria-label="Novo nome da categoria"
                            className={input}
                            value={editName}
                            maxLength={100}
                            onChange={(e) => setEditName(e.target.value)}
                          />
                          <button className={button} disabled={busy || !editName.trim()}>
                            Salvar nome
                          </button>
                          <button className={button} type="button" onClick={() => setEditing(undefined)}>
                            Cancelar
                          </button>
                        </form>
                      ) : (
                        <>
                          <span className="min-w-0 break-words font-medium">{c.name}</span>
                          <div className="flex shrink-0 gap-1">
                            <button
                              className={ADMIN_ICON_ACTION}
                              disabled={busy}
                              type="button" title="Editar categoria" aria-label={"Editar categoria " + c.name}
                              onClick={() => {
                                setEditing(c);
                                setEditName(c.name);
                              }}
                            ><Edit2 size={16} aria-hidden="true" /></button>
                            <button
                              className={ADMIN_DELETE_ACTION}
                              disabled={busy}
                              type="button" title="Excluir categoria" aria-label={"Excluir categoria " + c.name}
                              onClick={() => {
                                setError("");
                                setRemoval({ kind: "category", category: c });
                              }}
                            ><Trash2 size={16} aria-hidden="true" /></button>
                          </div>
                        </>
                      )}
                    </li>
                  ))}
              </ul>
            </>
          )}
          </div>
        </details>
      )}
      <StaffLabelRetentionControls api={api} headers={headers} header={header} busy={busy}
        onChange={()=>load(current?.id)}/>
      {viewer && (
        <StaffLabelViewer
          api={api.archive}
          header={viewer.header}
          numbers={viewer.numbers}
          printOnOpen={viewer.print}
          kind={viewer.kind}
          onClose={() => setViewer(undefined)}
        />
      )}
      {removal && (
        <ConfirmDialog
          danger
          busy={busy}
          title={
            removal.kind === "category"
              ? "Excluir categoria?"
              : removal.kind === "page"
                ? "Excluir esta etiqueta?"
                : "Excluir etiquetas do arquivo?"
          }
          message={
            error ||
            (removal.kind === "category"
              ? `Os produtos de “${removal.category.name}” precisarão de uma nova categoria. Os PDFs serão preservados.`
              : removal.kind === "page"
                ? removal.numbers.length +
                  " etiqueta(s) inteira(s) serão canceladas, incluindo todos os produtos dessas etiquetas. Elas irão para o PDF de excluídos e sairão do PDF completo para toda a equipe."
                : `Todas as etiquetas de “${removal.header.name}” serão excluídas para toda a equipe.`)
          }
          confirmLabel="Confirmar exclusão"
          onCancel={() => setRemoval(undefined)}
          onConfirm={remove}
        />
      )}
    </section>
  );
}
