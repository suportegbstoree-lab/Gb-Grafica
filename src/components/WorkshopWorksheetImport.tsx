import React from 'react';
import StaffSpreadsheetCsv, { type StaffWorkbookDraft } from './StaffSpreadsheetCsv';
import type { StaffPdfApi, StaffPdfLibrary } from '../services/staffPdfService';
import { useStaffPdfDraft } from '../services/staffPdfLocalState';
import { worksheetOrders } from '../lib/workshopWorksheet';
import type { StaffWorkbookConversion } from '../lib/staffWorkbookConversion';

/** The source worksheet is kept locally for recovery; the normalized orders are shared by the team. */
export default function WorkshopWorksheetImport({ api, owner, disabled }: { api: Pick<StaffPdfApi, 'list' | 'manualOrders'>; owner?: string; disabled: boolean }) {
  const draft = useStaffPdfDraft<StaffWorkbookDraft | null>(owner, 'shared-workbook', null);
  // Matching is server-side; importing must work even when the library is unavailable or incomplete.
  const library: StaffPdfLibrary = { bases: [], layouts: [], truncated: true };
  const [progress, setProgress] = React.useState('');
  async function importWorkbook(conversion: StaffWorkbookConversion) {
    const orders = worksheetOrders(conversion);
    if (!orders.length) throw new Error('Nenhum pedido válido na planilha.');
    setProgress(`Importando 0 de ${orders.length} pedidos…`);
    try {
      await api.manualOrders!.importSharedWorksheet!(conversion.sourceId, orders, count => setProgress(`Importando ${count} de ${orders.length} pedidos…`));
      setProgress(`${orders.length} pedidos importados. Consulte Fazer planilha e Pedidos manuais na Oficina de PDFs.`);
      window.dispatchEvent(new Event('gb:manual-orders-updated'));
    } catch (error) {
      setProgress('');
      throw new Error((error as Error).message + ' A planilha foi mantida. Tente importar novamente; os rastreios já salvos não serão duplicados.');
    }
  }
  async function clearWorkbook(workbook: StaffWorkbookDraft) {
    const ids = [...new Set(Object.values(workbook.sourceIds ?? {}))];
    let removed = 0, skipped = 0;
    for (const id of ids) {
      if (!api.manualOrders?.clearImportDraft) throw new Error('Atualize o servidor antes de limpar os dados compartilhados.');
      const result = await api.manualOrders.clearImportDraft(id, []);
      removed += result.removed.length; skipped += result.skipped.length;
    }
    await draft.save(current => current?.id === workbook.id ? null : current);
    setProgress(`Importação limpa. ${removed} pedido(s) removido(s) da produção; ${skipped} preservado(s).`);
    window.dispatchEvent(new Event('gb:manual-orders-updated'));
  }
  return <div className="space-y-2">
    <StaffSpreadsheetCsv shared onConvert={importWorkbook} library={library} draft={draft.value} save={draft.save} onClear={clearWorkbook} disabled={disabled || !draft.ready} />
    {progress && <p role="status" className="text-sm text-pink-200">{progress}</p>}
    {draft.error && <p role="alert" className="text-sm text-red-300">{draft.error}</p>}
  </div>;
}
