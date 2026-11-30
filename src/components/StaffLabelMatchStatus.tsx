import type { LabelOrderMatch } from "../lib/staffLabelTracking";

export default function StaffLabelMatchStatus({match,barcode}:{match?:LabelOrderMatch;barcode:string}) {
  if(!barcode.trim()) return <span className="text-xs text-gray-400">Sem rastreio para vincular</span>;
  if(!match) return <span className="text-xs text-gray-400">Etiqueta a consultar</span>;
  if(!match.labels.length) return <span className="text-xs text-amber-300">{match.incomplete?"Consulta de etiquetas incompleta":"Nenhuma etiqueta localizada"}</span>;
  return <span className={"text-xs "+(match.labels.length===1?"text-green-300":"text-amber-300")}>
    {match.labels.length===1 ? "Etiqueta vinculada" : `${match.labels.length} etiquetas correspondentes`}
    {match.labels.map(ref=><span key={ref.importId+ref.revision+ref.number} className="block break-words">
      {ref.name} · página {ref.number}
    </span>)}
  </span>;
}
