import React from 'react';
import { staffPdfOutputName } from '../lib/staffPdf';
import { workbookReportDate, type StaffWorkbookReport } from '../lib/staffWorkbookConversion';
import { staffWorkbookReportPdf } from '../services/staffWorkbookReportPdf';
import { downloadPersonalization } from '../services/personalizationExport';

export default function StaffPdfWorkbookReport({ report, disabled, onName }: { report: StaffWorkbookReport; disabled: boolean; onName(name: string): void }) {
  const [working, setWorking] = React.useState(false), [error, setError] = React.useState('');
  const running = React.useRef(false);
  async function download() {
    if (running.current || disabled) return;
    running.current = true; setWorking(true); setError('');
    try { downloadPersonalization(await staffWorkbookReportPdf(report), `relatorio-${staffPdfOutputName(report.name) || 'lote'}.pdf`); }
    catch (error) { setError((error as Error).message || 'Não foi possível gerar o relatório. Tente novamente.'); }
    finally { running.current = false; setWorking(false); }
  }
  return <section aria-label="Relatório do lote XLSX" className="space-y-3 rounded-2xl border border-gray-800 p-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="min-w-0 break-words text-lg font-bold">Relatório · {report.name}</h3>
      <button type="button" disabled={disabled || working || !report.name.trim()} className="rounded-lg border border-gray-700 px-4 py-2 text-sm disabled:opacity-40" onClick={() => void download()}>Baixar relatório PDF</button></div>
    {working && <p role="status" className="text-sm text-pink-200">Gerando relatório PDF…</p>}{error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    <p className="text-sm text-gray-400">{workbookReportDate(report.createdAt)} · {report.matched} unidade(s) com base identificada · {report.unmatched} unidade(s) sem base identificada. Todas as linhas estão no CSV.</p>
    {report.incomplete && <p role="status" className="text-sm text-amber-200">Biblioteca de bases incompleta. As contagens são provisórias; o CSV mantém todas as linhas.</p>}
    <details><summary className="cursor-pointer text-sm font-semibold">Conferir categorias e nome do lote</summary>
      <label className="mt-3 grid gap-1 text-sm">Nome do lote no relatório<input className="min-w-0 w-full rounded-lg border border-gray-700 bg-black p-2" maxLength={120} disabled={disabled || working} value={report.name} onChange={event => onName(event.target.value)} /></label>
      <p className="my-3 text-xs text-gray-400">Contagem das unidades com base identificada, conforme a quantidade do XLSX. Todas as linhas permanecem no CSV para revisão. Somente etiquetas cujo rastreio não consta na planilha ficam em Pedidos manuais. Ter ou não uma base identificada não muda essa separação. O relatório registra o momento da conversão.</p>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th scope="col" className="p-2">Categoria</th><th scope="col" className="p-2 text-right">Quantidade</th></tr></thead><tbody>{report.categories.map(row => <tr className="border-t border-gray-800" key={row.category}><th scope="row" className="p-2 font-normal">{row.category}</th><td className="p-2 text-right tabular-nums">{row.quantity}</td></tr>)}</tbody></table></div>
    </details>
  </section>;
}
