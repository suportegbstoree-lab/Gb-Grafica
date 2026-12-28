import React from "react";
import { MessageSquarePlus, Pencil, Trash2 } from "lucide-react";
import AdminActionButton from "./AdminActionButton";
import EditorModal from "./EditorModal";
import StaffPdfMarketplaceSelect from "./StaffPdfMarketplaceSelect";
import type { StaffPdfMarketplace } from "../lib/staffPdfMarketplace";
import type { LabelOrderMatch } from "../lib/staffLabelTracking";
import StaffLabelMatchStatus from "./StaffLabelMatchStatus";

export default function StaffPdfImportTable({
  name,
  headers,
  rows,
  barcodeColumn,
  nameColumn,
  quantityColumn,
  onRevise,
  onDeleteRows,
  onDownload,
  onClose,
  onObserve,
  onMarketplace,
  initiallyEditing = false,
  title = "Planilha dos pedidos importados",
  showLabelMatches = false,
  editableColumns,
  onQueue, queueDisabled, queueStatus, downloadDisabled,
}: {
  name: string;
  onQueue?: () => Promise<void>;
  queueDisabled?: boolean;
  downloadDisabled?: boolean;
  queueStatus?: string;
  headers: string[];
  rows: { index: number; cells: string[]; marketplace?: StaffPdfMarketplace; marketplaceLocked?: boolean; modelStatus?: { text: string; warning?: boolean }; labelMatch?:LabelOrderMatch }[];
  showLabelMatches?:boolean;
  editableColumns?: readonly number[];
  barcodeColumn: number;
  nameColumn: number;
  quantityColumn: number;
  onRevise: (
    index: number,
    cells: string[] | null,
    pastedColumn?: number,
  ) => Promise<void>;
  onDeleteRows?: (indices: number[]) => Promise<void>;
  onDownload: () => void;
  onClose: () => void;
  onObserve?: (index: number, note: string) => Promise<void>;
  onMarketplace?: (index: number, channel: StaffPdfMarketplace) => Promise<void>;
  initiallyEditing?: boolean;
  title?: string;
}) {
  const [page, setPage] = React.useState(0);
  const [columnPage, setColumnPage] = React.useState(0);
  const [editing, setEditing] = React.useState<{
    index: number;
    cells: string[];
  }>(initiallyEditing && rows[0] ? { index: rows[0].index, cells: [...rows[0].cells] } : undefined);
  const [observing, setObserving] = React.useState<{ index: number; note: string }>();
  const [removing, setRemoving] = React.useState<number>();
  const [selection, setSelection] = React.useState<Set<number>>(() => new Set());
  const [confirmBulk, setConfirmBulk] = React.useState(false);
  const [notice, setNotice] = React.useState("");
  const [applying, setApplying] = React.useState(false);
  const applyingRef = React.useRef(false);
  const scrollArea = React.useRef<HTMLDivElement>(null);
  const counts = React.useMemo(() => {
    const map = new Map<string, number>();
    for (const { cells } of rows) {
      const code = cells[barcodeColumn]?.trim();
      if (code) map.set(code, (map.get(code) || 0) + 1);
    }
    return map;
  }, [rows, barcodeColumn]);
  const repeated = rows.filter(
    ({ cells }) => (counts.get(cells[barcodeColumn]?.trim()) || 0) > 1,
  ).length;
  const pages = Math.max(1, Math.ceil(rows.length / 50));
  const currentPage = Math.min(page, pages - 1);
  const selectable = rows.filter(row => !row.marketplaceLocked);
  const selected = selectable.filter(row => selection.has(row.index)).map(row => row.index);
  const pageRows = rows.slice(currentPage * 50, (currentPage + 1) * 50).filter(row => !row.marketplaceLocked);
  const pageSelected = pageRows.length > 0 && pageRows.every(row => selection.has(row.index));
  const selectionDisabled = applying || !!editing || !!observing || removing !== undefined || confirmBulk;
  function toggleRows(indices: number[], checked: boolean) {
    setSelection(old => {
      const next = new Set(old);
      for (const index of indices) if (checked) next.add(index); else next.delete(index);
      return next;
    });
  }
  async function deleteSelected() {
    if (!selected.length || !onDeleteRows || applyingRef.current) return;
    applyingRef.current = true; setApplying(true); setNotice("");
    try {
      await onDeleteRows(selected);
      setSelection(new Set()); setConfirmBulk(false);
      setPage(Math.min(currentPage, Math.max(0, Math.ceil((rows.length - selected.length) / 50) - 1)));
      setNotice(`${selected.length} linha(s) excluída(s).`);
    } catch (error) {
      setNotice((error as Error).message);
      setConfirmBulk(false);
    } finally {
      applyingRef.current = false; setApplying(false);
    }
  }
  React.useEffect(() => { if (scrollArea.current) scrollArea.current.scrollTop = 0; }, [currentPage]);
  const columnPages = Math.max(1, Math.ceil(headers.length / 16));
  const columns = headers.slice(columnPage * 16, (columnPage + 1) * 16);
  const button =
    "ui-button border border-gray-700 disabled:opacity-40";
  async function copy(value: string, header: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice(`Valor de ${header} copiado.`);
    } catch {
      setNotice("O navegador bloqueou a cópia da célula.");
    }
  }
  async function apply(
    index: number,
    cells: string[] | null,
    pasteName = false,
  ) {
    if (applyingRef.current || observing) return;
    applyingRef.current = true;
    setApplying(true);
    setNotice("");
    try {
      if (pasteName && cells) {
        let text: string;
        try {
          text = (await navigator.clipboard.readText())
            .trim()
            .replace(/\r\n?/g, "\n");
        } catch {
          throw new Error(
            "O navegador bloqueou a leitura da área de transferência. Permita o acesso ou use Editar linha.",
          );
        }
        if (!text) throw new Error("A área de transferência está vazia.");
        if (text.length > 500 || /[\x00-\x08\x0b-\x1f\x7f]/.test(text))
          throw new Error(
            "O nome copiado precisa ter até 500 caracteres de texto.",
          );
        cells = [...cells];
        cells[nameColumn] = text;
      }
      await onRevise(index, cells, pasteName ? nameColumn : undefined);
      setEditing(undefined);
      setRemoving(undefined);
      if (!cells) toggleRows([index], false);
      if (!cells)
        setPage(
          Math.min(
            currentPage,
            Math.max(0, Math.ceil((rows.length - 1) / 50) - 1),
          ),
        );
      setNotice(
        pasteName
          ? "Nome colado e salvo."
          : cells
            ? "Linha atualizada."
            : "Linha excluída.",
      );
    } catch (error) {
      setNotice((error as Error).message);
    } finally {
      applyingRef.current = false;
      setApplying(false);
    }
  }
  async function saveObservation() {
    if (!observing?.note.trim() || !onObserve || applyingRef.current) return;
    applyingRef.current = true;
    setApplying(true);
    try {
      await onObserve(observing.index, observing.note.trim());
      setObserving(undefined);
      setNotice("Pedido movido para Pedidos em Observação.");
    } catch (error) {
      setNotice((error as Error).message);
    } finally {
      applyingRef.current = false;
      setApplying(false);
    }
  }
  return (
    <EditorModal
      workspace
      title={title}
      busy={applying}
      onClose={onClose}
      closeLabel="Fechar planilha importada"
      doneLabel="Fechar"
      footerText=""
      footerActions={<>
        <button
          type="button"
          className={button}
          disabled={downloadDisabled || applying || !!editing || !!observing || removing !== undefined || confirmBulk}
          onClick={() => {
            try {
              onDownload();
            } catch (error) {
              setNotice((error as Error).message);
            }
          }}
        >
          Baixar CSV revisado
        </button>
        {onQueue && <button type="button" className="admin-primary-action"
          disabled={queueDisabled || selectionDisabled} onClick={async () => {
            if (applyingRef.current) return;
            applyingRef.current = true; setApplying(true); setNotice("");
            try { await onQueue(); } catch (error) { setNotice((error as Error).message); }
            finally { applyingRef.current = false; setApplying(false); }
          }}>Enviar todos os pedidos válidos à fila</button>}
      </>}
    >
      <div className="staff-import-review flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      <div className="flex shrink-0 flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
        <p className="min-w-0 break-all font-medium">{name}</p>
        <p className="text-gray-300">
          {rows.length} registro(s) · {repeated} com código repetido.
          {repeated > 0 &&
            " Os destaques identificam entregas com mais de um item."}
        </p>
      </div>
      {queueStatus && <p role="status" className="shrink-0 text-sm text-amber-200">{queueStatus}</p>}
      {onDeleteRows && <div className="flex shrink-0 flex-wrap items-center justify-center gap-2 text-sm" role="group" aria-label="Excluir linhas selecionadas">
        <label className="flex items-center gap-2"><input type="checkbox" aria-label="Selecionar linhas desta página" checked={pageSelected} disabled={selectionDisabled || !pageRows.length} onChange={event => toggleRows(pageRows.map(row => row.index), event.target.checked)} />Selecionar página</label>
        <span aria-live="polite">{selected.length} selecionada(s)</span>
        {confirmBulk ? <>
          <button type="button" className={button + ' border-red-500 text-red-200'} disabled={applying || !selected.length} onClick={() => void deleteSelected()}>Confirmar exclusão de {selected.length} linha(s)</button>
          <button type="button" className={button} disabled={applying} onClick={() => setConfirmBulk(false)}>Cancelar exclusão</button>
        </> : <>
          <button type="button" className={button + ' text-red-200'} disabled={selectionDisabled || !selected.length} onClick={() => setConfirmBulk(true)}>Excluir selecionadas</button>
          {selected.length > 0 && <button type="button" className={button} disabled={selectionDisabled} onClick={() => setSelection(new Set())}>Limpar seleção</button>}
        </>}
      </div>}
      <p role="status" className={notice ? "shrink-0 break-words text-sm text-gray-300" : "sr-only"}>
        {notice}
      </p>
      <div ref={scrollArea} data-import-review-scroll className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain rounded-lg border border-gray-700">
        <table role="table" className="staff-import-review-table w-full text-left text-sm" data-many-columns={columns.length > 10 || undefined}>
          <colgroup>
            <col className={onDeleteRows ? "staff-import-review-line-col staff-import-review-line-selectable" : "staff-import-review-line-col"} />
            {columns.map((_, index) => (
              <col key={index} className={columnPage * 16 + index === quantityColumn ? "staff-import-review-quantity-col" : columnPage * 16 + index === barcodeColumn ? "staff-import-review-barcode-col" : undefined} />
            ))}
            <col className="staff-import-review-delivery-col" />
            {showLabelMatches && <col className="staff-import-review-label-col" />}
          </colgroup>
          <thead role="rowgroup" className="bg-[#17191f]">
            <tr role="row">
              <th role="columnheader" scope="col" className="p-2">
                Linha
              </th>
              {columns.map((header, index) => (
                <th role="columnheader" scope="col" key={index} className="p-2">
                  {header}
                </th>
              ))}
              <th role="columnheader" scope="col" className="p-2">
                Entrega
              </th>
              {showLabelMatches && <th role="columnheader" scope="col" className="p-2">Etiqueta</th>}
            </tr>
          </thead>
            {rows
              .slice(currentPage * 50, (currentPage + 1) * 50)
              .map(({ index, cells, marketplace, marketplaceLocked, labelMatch, modelStatus }) => {
                const count = counts.get(cells[barcodeColumn]?.trim()) || 0;
                const draft = editing?.index === index ? editing : undefined;
                return (
                  <tbody
                    role="rowgroup"
                    data-testid="import-review-order"
                    key={index}
                    className={count > 1 ? "bg-pink-500/15" : ""}
                  >
                  <tr role="row" data-import-review-values>
                    <th role="rowheader" scope="row" data-review-label="Linha" className="font-normal">
                      <span className="inline-flex items-center gap-2">
                        {onDeleteRows && <input type="checkbox" aria-label={`Selecionar linha ${index + 1}`} checked={!marketplaceLocked && selection.has(index)} disabled={selectionDisabled || marketplaceLocked} onChange={event => toggleRows([index], event.target.checked)} />}
                        {index + 1}
                      </span>
                    </th>
                    {columns.map((header, column) => {
                      const position = columnPage * 16 + column;
                      const value = cells[position] ?? "";
                      return (
                        <td role="cell"
                          key={column}
                          data-review-label={header}
                          className="whitespace-pre-wrap"
                        >
                          {draft && position !== quantityColumn && (!editableColumns || editableColumns.includes(position)) ? (
                            <textarea
                              rows={2}
                              disabled={applying}
                              aria-label={`${header}, linha ${index + 1}`}
                              className="ui-field w-full border border-gray-700 bg-black"
                              value={draft.cells[position] ?? ""}
                              onChange={(e) => {
                                const next = draft.cells.slice();
                                next[position] = e.target.value;
                                setEditing({ index, cells: next });
                              }}
                            />
                          ) : position === nameColumn ? (
                            value.trim() ? (
                              value
                            ) : (
                              <button
                                type="button"
                                title="Colar nome da área de transferência"
                                aria-label={`Colar nome na linha ${index + 1}`}
                                disabled={
                                  applying ||
                                  !!editing || !!observing ||
                                  removing !== undefined || confirmBulk
                                }
                                className="cursor-pointer text-amber-300 hover:underline disabled:opacity-40"
                                onClick={() => void apply(index, cells, true)}
                              >
                                Em branco
                              </button>
                            )
                          ) : value ? (
                            <button
                              type="button"
                              title={`Copiar ${header}`}
                              disabled={applying}
                              className="max-w-full cursor-copy whitespace-pre-wrap break-words text-left hover:underline"
                              onClick={() => void copy(value, header)}
                            >
                              {value}
                            </button>
                          ) : (
                            <span className="text-amber-300">Em branco</span>
                          )}
                        </td>
                      );
                    })}
                    <td role="cell" data-review-label="Entrega">
                      {count > 1 ? (
                        <span className="font-semibold text-pink-300">
                          Código repetido · {count} itens
                        </span>
                      ) : (
                        ""
                      )}
                    </td>
                    {showLabelMatches && <td role="cell" data-review-label="Etiqueta">
                      <StaffLabelMatchStatus barcode={cells[barcodeColumn]??""} match={labelMatch}/>
                    </td>}
                  </tr>
                  <tr role="row" data-import-review-actions>
                    <td role="cell" colSpan={columns.length + 2 + Number(showLabelMatches)}>
                      {modelStatus && <p className={`mb-1 text-center text-xs ${modelStatus.warning ? "text-amber-300" : "text-gray-400"}`}>{modelStatus.text}</p>}
                      <div role="group" aria-label={`Ações da linha ${index + 1}`} className="staff-import-review-actions flex flex-wrap items-center justify-center gap-2">
                      {observing?.index === index ? (
                        <div className="grid w-full min-w-0 gap-2">
                          <textarea autoFocus aria-label="Observação do pedido" maxLength={2000} rows={3}
                            className="ui-field w-full min-w-0 border border-gray-700 bg-black"
                            value={observing.note} disabled={applying}
                            onChange={event => setObserving({ index, note: event.target.value })} />
                          <div className="flex flex-wrap items-center justify-center gap-2">
                            <button type="button" className={button} disabled={applying || !observing.note.trim()} onClick={() => void saveObservation()}>Salvar observação</button>
                            <button type="button" className={button} disabled={applying} onClick={() => setObserving(undefined)}>Cancelar</button>
                          </div>
                        </div>
                      ) : draft ? (
                        <>
                          <button
                            type="button"
                            className={button}
                            disabled={applying}
                            onClick={() => void apply(index, draft.cells)}
                          >
                            Salvar linha
                          </button>
                          <button
                            type="button"
                            className={button}
                            disabled={applying}
                            onClick={() => setEditing(undefined)}
                          >
                            Cancelar
                          </button>
                        </>
                      ) : removing === index ? (
                        <>
                          <button
                            type="button"
                            className={button}
                            disabled={applying}
                            onClick={() => void apply(index, null)}
                          >
                            Confirmar exclusão
                          </button>
                          <button
                            type="button"
                            className={button}
                            disabled={applying}
                            onClick={() => setRemoving(undefined)}
                          >
                            Cancelar
                          </button>
                        </>
                      ) : (
                        <>
                          <AdminActionButton icon={Pencil} label="Editar linha"
                            disabled={applying || !!editing || !!observing || removing !== undefined || confirmBulk}
                            onClick={() => {
                              setNotice("");
                              setEditing({ index, cells: cells.slice() });
                            }} />
                          <AdminActionButton icon={Trash2} danger label="Excluir linha"
                            disabled={applying || !!editing || !!observing || removing !== undefined || confirmBulk}
                            onClick={() => {
                              setNotice("");
                              setRemoving(index);
                            }} />
                          {onMarketplace && (
                            <StaffPdfMarketplaceSelect label={"Origem da linha " + (index + 1)}
                              value={marketplace} disabled={applying || marketplaceLocked || !!editing || !!observing || removing !== undefined || confirmBulk}
                              onChange={channel => void onMarketplace(index, channel)} />
                          )}
                          {onObserve && <AdminActionButton icon={MessageSquarePlus} label="Adicionar observação"
                            disabled={applying || !!editing || !!observing || removing !== undefined || confirmBulk}
                            onClick={() => { setNotice(""); setObserving({ index, note: "" }); }} />}
                        </>
                      )}
                      </div>
                    </td>
                  </tr>
                  </tbody>
                );
              })}
        </table>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <button
          type="button"
          className={button}
          disabled={
            applying || !currentPage || !!editing || !!observing || removing !== undefined
          }
          aria-label="Linhas anteriores"
          onClick={() => setPage(currentPage - 1)}
        >
          <span className="hidden sm:inline">Linhas anteriores</span><span className="sm:hidden">Anterior</span>
        </button>
        <span className="text-sm">
          Página {currentPage + 1} de {pages}
        </span>
        <button
          type="button"
          className={button}
          disabled={
            applying ||
            currentPage + 1 >= pages ||
            !!editing || !!observing ||
            removing !== undefined || confirmBulk
          }
          aria-label="Próximas linhas"
          onClick={() => setPage(currentPage + 1)}
        >
          <span className="hidden sm:inline">Próximas linhas</span><span className="sm:hidden">Próxima</span>
        </button>
        {columnPages > 1 && (
          <>
            <button
              type="button"
              className={button}
              disabled={applying || !!observing || !columnPage}
              onClick={() => setColumnPage(columnPage - 1)}
            >
              Colunas anteriores
            </button>
            <span className="text-sm">
              Colunas {columnPage * 16 + 1} a{" "}
              {Math.min(headers.length, (columnPage + 1) * 16)}
            </span>
            <button
              type="button"
              className={button}
              disabled={applying || !!observing || columnPage + 1 >= columnPages}
              onClick={() => setColumnPage(columnPage + 1)}
            >
              Próximas colunas
            </button>
          </>
        )}
      </div>
      </div>
    </EditorModal>
  );
}
