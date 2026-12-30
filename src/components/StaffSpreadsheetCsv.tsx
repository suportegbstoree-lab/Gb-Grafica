import AdminHelp from './AdminHelp';
import ConfirmDialog from './ConfirmDialog';
import React from "react";
import StaffSpreadsheetPicker from "./StaffSpreadsheetPicker";
import {
  parseStaffXlsx,
  selectedColumnsCsv,
  excelColumn,
  type StaffWorkbook,
} from "../lib/spreadsheetCsv";
import {
  staffOrderColumn,
  staffPdfMarketplaceColumn,
  staffPdfBuyerNoteColumn,
  staffPdfVariationColumn,
  staffSheetColumn,
  STAFF_SHEET_FIELDS,
  type StaffSheetField,
} from "../lib/staffPdfCsv";
import { convertStaffWorkbook, type StaffWorkbookConversion } from "../lib/staffWorkbookConversion";
import type { StaffPdfLibrary } from "../services/staffPdfService";
import { downloadPersonalization } from "../services/personalizationExport";

const field =
  "ui-field mt-1 block w-full border border-gray-700 bg-black";
type Mapping = Record<Exclude<StaffSheetField, "notas_do_comprador" | "variacao">, string> & Partial<Record<StaffSheetField, string>>;
export interface StaffWorkbookDraft {
  id: string;
  book: StaffWorkbook;
  name: string;
  sheet: number;
  start: number;
  mapping: Mapping;
  originOverride?: string;
  sourceIds?: Record<number, string>;
}

export default function StaffSpreadsheetCsv({
  onConvert,
  library,
  draft,
  save,
  disabled,
  shared = false,
  onClear,
}: {
  onConvert: (conversion: StaffWorkbookConversion, review: boolean) => Promise<void>;
  library: StaffPdfLibrary;
  draft: StaffWorkbookDraft | null;
  save: (change: (previous: StaffWorkbookDraft | null) => StaffWorkbookDraft | null) => Promise<void>;
  disabled: boolean;
  shared?: boolean;
  onClear?: (draft: StaffWorkbookDraft) => Promise<void>;
}) {
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [confirmClear, setConfirmClear] = React.useState(false);
  const converting = React.useRef(false);
  const current = draft?.book.sheets[draft.sheet];
  const header = current?.rows[0] ?? [];
  const previousOrigin = draft?.mapping.origem ?? "";
  const previousColumn = staffSheetColumn(previousOrigin, current?.columns ?? 0, header);
  const originColumn = staffPdfMarketplaceColumn(header, previousColumn);
  const originMapping = draft?.originOverride ?? (
    previousColumn >= 0 && previousColumn === originColumn ? previousOrigin
      : originColumn >= 0 ? excelColumn(originColumn) : ""
  );

  const buyerNoteColumn = staffPdfBuyerNoteColumn(header);
  const buyerNoteMapping = draft?.mapping.notas_do_comprador ?? (buyerNoteColumn >= 0 ? excelColumn(buyerNoteColumn) : "");

  const variationColumn = staffPdfVariationColumn(header);
  const variationMapping = draft?.mapping.variacao ?? (variationColumn >= 0 ? excelColumn(variationColumn) : "");

  function sheetSettings(workbook: StaffWorkbook, index: number) {
    const header = workbook.sheets[index].rows[0] ?? [];
    return {
      sheet: index,
      start: 2,
      originOverride: undefined,
      mapping: Object.fromEntries(
        STAFF_SHEET_FIELDS.map(({ key, aliases }) => {
          const normalize = (value: string) =>
            value
              .normalize("NFD")
              .replace(/\p{M}/gu, "")
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "_")
              .replace(/^_|_$/g, "");
          const found = key === "origem" ? staffPdfMarketplaceColumn(header) : key === "notas_do_comprador" ? staffPdfBuyerNoteColumn(header) : header.findIndex((value) =>
            aliases.some((alias) => alias === normalize(value ?? "")),
          );
          return [key, found < 0 ? "" : excelColumn(found)];
        }),
      ) as Mapping,
    };
  }

  async function load(file?: File) {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      if (!/\.xlsx$/i.test(file.name) || file.size > 10 * 1024 * 1024)
        throw new Error("Selecione um XLSX de até 10 MB.");
      const result = parseStaffXlsx(new Uint8Array(await file.arrayBuffer()));
      await save(() => ({
        id: crypto.randomUUID(),
        book: result,
        name: file.name.replace(/\.xlsx$/i, ""),
        ...sheetSettings(result, 0),
      }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function convert(review: boolean) {
    if (!current || !draft || converting.current || disabled) return;
    converting.current = true; setBusy(true);
    const { name, start, mapping } = draft;
    try {
      if (!Number.isInteger(start) || start < 1 || start > current.rows.length)
        throw new Error("Primeira linha de pedidos inválida.");
      const header = current.rows[0] ?? [];
      const orderIndex = staffOrderColumn(header);
      const entries = STAFF_SHEET_FIELDS.map(({ key, label }) => {
        const column = key === "origem" ? originMapping : key === "notas_do_comprador" ? buyerNoteMapping : key === "variacao" ? variationMapping : mapping[key] ?? "";
        const index = staffSheetColumn(column, current.columns, header);
        if (
          (column.trim() || key === "modelo" || (shared && review && key === "barcode")) && index < 0
        )
          throw new Error(`Informe uma coluna válida para ${label}.`);
        return [key, index] as const;
      });
      const columns = Object.fromEntries(entries) as Record<
        StaffSheetField,
        number
      >;
      const mapped = [orderIndex, ...Object.entries(columns).filter(([key]) => key !== "notas_do_comprador").map(([, index]) => index)].filter(
        (index) => index >= 0,
      );
      if (new Set(mapped).size !== mapped.length)
        throw new Error("Use uma coluna diferente para cada campo.");
      const data = current.rows.slice(start - 1)
        .filter((row) => row.some((cell) => cell.trim()));
      if (!data.length)
        throw new Error("Nenhum pedido encontrado nas linhas selecionadas.");
      const sourceId = draft.sourceIds?.[draft.sheet] ?? crypto.randomUUID();
      if (!draft.sourceIds?.[draft.sheet]) await save(previous => previous?.id === draft.id ? { ...previous, sourceIds: { ...previous.sourceIds, [draft.sheet]: sourceId } } : previous);
      const conversion = convertStaffWorkbook({ rows: data, columns, orderColumn: orderIndex, firstRow: start, sourceId,
        name: `${name}-${current.name}`, workbookId: draft.id, sheet: draft.sheet, bases: library.bases, layouts: library.layouts, truncated: library.truncated });
      if (review || !shared) await onConvert(conversion, review);
      if (!review) {
        const rows = conversion.rows;
        const csv = selectedColumnsCsv(rows, conversion.rows[0].map((_, index) => index), ",");
        downloadPersonalization(new Blob([csv], { type: "text/csv;charset=utf-8" }), conversion.name);
      }
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally { converting.current = false; setBusy(false); }
  }

  return (
    <section className="space-y-4 rounded-2xl border border-gray-800 p-5">
      <h3 className="text-lg font-bold">{shared ? "Importar planilha XLSX" : "Converter XLSX para CSV"}</h3>
      <StaffSpreadsheetPicker format="XLSX" disabled={disabled || busy} onFile={(file) => void load(file)} />
      {draft && <button type="button" className="ui-button ui-button--secondary ml-2" disabled={disabled || busy}
        onClick={() => setConfirmClear(true)}>Limpar importação XLSX</button>}
      {confirmClear && draft && <ConfirmDialog title="Limpar importação XLSX"
        message="Remover o arquivo e os pedidos não iniciados desta importação, se houver? Etiquetas e pedidos já encaminhados ou concluídos serão preservados."
        danger busy={busy} confirmLabel="Limpar importação" onCancel={() => setConfirmClear(false)}
        onConfirm={() => { if (busy) return; setBusy(true); setError("");
          void (async () => { if (onClear) await onClear(draft); else await save(current => current?.id === draft.id ? null : current); setConfirmClear(false); })()
            .catch(error => { setError((error as Error).message); setConfirmClear(false); }).finally(() => setBusy(false));
        }} />}
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
      {busy && <p role="status">Preparando planilha…</p>}
      {current && draft && (
        <fieldset className="space-y-4" disabled={disabled || busy}>
          {shared && <p className="break-words text-sm font-medium">{draft.name}.xlsx · {Math.max(0, current.rows.length - draft.start + 1)} linhas</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              Aba
              <select
                aria-label="Aba da planilha"
                className={field}
                value={draft.sheet}
                onChange={(e) => {
                  const settings = sheetSettings(draft.book, Number(e.target.value));
                  void save((previous) => previous && { ...previous, ...settings });
                }}
              >
                {draft.book.sheets.map((item, i) => (
                  <option key={i} value={i}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Primeira linha de pedidos
              <input
                type="number"
                className={field}
                min={1}
                max={current.rows.length}
                value={draft.start}
                onChange={(e) => {
                  const start = Number(e.target.value);
                  void save((previous) => previous && { ...previous, start });
                }}
              />
            </label>
          </div>
          {(() => {
            const columns = <><div className="grid gap-3 sm:grid-cols-2">
            {STAFF_SHEET_FIELDS.map(({ key, label }) => (
              <label key={key} className="text-sm">
                {label}
                <input
                  className={field}
                  placeholder="Letra ou nome da coluna"
                  value={key === "origem" ? originMapping : key === "notas_do_comprador" ? buyerNoteMapping : key === "variacao" ? variationMapping : draft.mapping[key] ?? ""}
                  onChange={(e) => {
                    const value = e.target.value;
                    void save((previous) => previous && {
                      ...previous,
                      ...(key === "origem"
                        ? { originOverride: value }
                        : { mapping: { ...previous.mapping, [key]: value } }),
                    });
                  }}
                />
              </label>
            ))}
          </div>
          <AdminHelp title="Como conferir as colunas"><p>Use a letra da coluna ou o nome do cabeçalho. No UpSeller, escolha Plataformas para identificar TikTok e Shopee. A coluna Variação identifica o modelo do produto; no UpSeller costuma ficar ao lado do SKU. Informe a coluna dos nomes para personalização. Todas as linhas serão mantidas.</p></AdminHelp></>;
            return shared ? <details open={!draft.mapping.modelo || !draft.mapping.barcode} className="rounded-lg border border-gray-800 p-3"><summary className="cursor-pointer text-sm font-medium">Conferir colunas da planilha</summary><div className="mt-3 space-y-3">{columns}</div></details> : columns;
          })()}
          <div className="flex flex-wrap gap-3">
            <button
              className="admin-primary-action"
              onClick={() => void convert(true)}
            >
              {shared ? "Importar pedidos da planilha" : "Converter e revisar pedidos"}
            </button>
            {!shared && <button
              className="ui-button ui-button--secondary"
              onClick={() => void convert(false)}
            >
              Baixar CSV selecionado
            </button>}
          </div>
        </fieldset>
      )}
    </section>
  );
}
