import React from "react";
import type { LabelArchiveHeader, LabelCategoryApi } from "../lib/staffLabelImport";
import { DEFAULT_LABEL_RETENTION_DAYS, MAX_LABEL_RETENTION_DAYS, labelExpiry, labelRetentionDays,
  type LabelRetentionPolicy, type LabelImportHistory } from "../lib/staffLabelRetention";
import ConfirmDialog from "./ConfirmDialog";

const button="rounded-lg border border-gray-700 px-3 py-2 text-sm hover:border-pink-400 disabled:opacity-50";
const date=(value:number)=>new Date(value).toLocaleDateString("pt-BR");
type Action = {kind:"policy";days:number;version:number;affected:number}
  | {kind:"lifecycle";header:LabelArchiveHeader;change:{closed?:boolean;protected?:boolean};message:string};

export default function StaffLabelRetentionControls({api,headers,header,busy,onChange}:{
  api:LabelCategoryApi;headers:LabelArchiveHeader[];header?:LabelArchiveHeader;busy:boolean;onChange:()=>Promise<void>;
}) {
  const [policy,setPolicy]=React.useState<LabelRetentionPolicy>();
  const [days,setDays]=React.useState(String(DEFAULT_LABEL_RETENTION_DAYS));
  const [working,setWorking]=React.useState(false);
  const [error,setError]=React.useState("");
  const [message,setMessage]=React.useState("");
  const [action,setAction]=React.useState<Action>();
  const [history,setHistory]=React.useState<LabelImportHistory[]>([]);
  const [historyLoading,setHistoryLoading]=React.useState(false);
  const mounted=React.useRef(true);
  async function refreshPolicy() {
    const fresh=await api.retention.read();
    if(mounted.current){setPolicy(fresh);setDays(String(fresh.retentionDays));}
  }
  React.useEffect(()=>{
    mounted.current=true;
    void refreshPolicy().catch(()=>{if(mounted.current)setError("Não foi possível carregar a retenção das etiquetas.");});
    return ()=>{mounted.current=false;};
  },[api]);
  async function loadHistory() {
    setHistoryLoading(true);
    try {
      const rows=await api.archive.history();
      if(mounted.current)setHistory(rows);
    }catch{if(mounted.current)setError("Não foi possível atualizar o histórico de limpeza.");}
    finally{if(mounted.current)setHistoryLoading(false);}
  }
  const blocked=busy||working;
  const expiry=header&&policy?labelExpiry(header.closedAt,policy.retentionDays):undefined;
  function lifecycle(change:{closed?:boolean;protected?:boolean}) {
    if(!header)return;
    let explanation="";
    if(change.closed===true)
      explanation=`A semana do arquivo “${header.name}”, com ${header.count} etiqueta(s), será encerrada. `+
        `A retenção começa agora e os PDFs poderão ser removidos após ${policy?.retentionDays??DEFAULT_LABEL_RETENTION_DAYS} dias. `+
        "Os vínculos dos produtos com categorias e bases serão mantidos.";
    else if(change.closed===false)
      explanation=`A semana de “${header.name}” será reaberta e sairá da limpeza automática. `+
        "Um novo prazo começará quando ela for encerrada novamente.";
    else if(change.protected===true)
      explanation=`“${header.name}” será protegido contra a limpeza automática, mesmo após o prazo de retenção.`;
    else explanation=`A proteção de “${header.name}” será retirada. `+
      (expiry!==undefined&&expiry<=Date.now()
        ? "Como o prazo já venceu, o arquivo poderá entrar na próxima limpeza automática."
        : "O arquivo seguirá o prazo contado desde o encerramento da semana.");
    setError("");setMessage("");setAction({kind:"lifecycle",header,change,message:explanation});
  }
  async function confirm() {
    if(!action||blocked)return;
    setWorking(true);setError("");setMessage("");
    try {
      if(action.kind==="policy") {
        const fresh=await api.retention.save(action.days,action.version);
        if(mounted.current){setPolicy(fresh);setDays(String(fresh.retentionDays));}
      } else {
        await api.archive.lifecycle({id:action.header.id,revision:action.header.revision},
          action.header.lifecycleVersion??0,action.change);
      }
      await onChange();
      if(mounted.current){setAction(undefined);setMessage("Retenção e situação da semana atualizadas.");}
    }catch(failure){
      if((failure as {status?:number}).status===409) {
        await Promise.allSettled([refreshPolicy(),onChange()]);
        if(mounted.current)setAction(undefined);
      }
      if(mounted.current)setError((failure as Error).message||"Não foi possível salvar a configuração.");
    }finally{if(mounted.current)setWorking(false);}
  }
  return <>
    <details className="rounded-xl border border-gray-700 p-4">
      <summary className="cursor-pointer text-sm font-semibold">
        Retenção e limpeza · {policy?.retentionDays??DEFAULT_LABEL_RETENTION_DAYS} dias
        {header?.protected?" · Arquivo protegido":header?.closedAt!==undefined?" · Semana encerrada":""}
      </summary>
      <div className="mt-4 space-y-4">
        <p className="text-sm text-gray-300">
          A limpeza diária remove os PDFs e rastreios dos arquivos encerrados após o prazo.
          Categorias e vínculos com bases permanecem para as próximas importações.
        </p>
        {policy?.canManage ? <form className="flex flex-wrap items-end gap-2" onSubmit={event=>{
          event.preventDefault();
          const next=Number(days);
          if(!labelRetentionDays(next)||!policy)return;
          const affected=headers.filter(file=>file.state==="ready"&&!file.protected&&
            file.closedAt!==undefined&&labelExpiry(file.closedAt,next)!<=Date.now()).length;
          setError("");setAction({kind:"policy",days:next,version:policy.version,affected});
        }}>
          <label className="grid gap-1 text-sm">Retenção das etiquetas (dias)
            <input type="number" min={1} max={MAX_LABEL_RETENTION_DAYS} step={1} required value={days}
              disabled={blocked} onChange={event=>setDays(event.target.value)}
              className="w-36 rounded-lg border border-gray-700 bg-black p-2"/>
          </label>
          <button className={button} disabled={blocked||!labelRetentionDays(Number(days))||Number(days)===policy.retentionDays}>Salvar retenção</button>
        </form> : <p className="text-sm text-gray-400">
          {policy?`Retenção atual: ${policy.retentionDays} dias. Apenas administradores e responsáveis por bases e moldes podem alterar.`:"Carregando retenção…"}
        </p>}
        <p className="text-xs text-gray-400">O prazo conta a partir de Encerrar semana e vale também para semanas já encerradas. Arquivos abertos ou protegidos são preservados.</p>
        {header&&<section aria-label="Situação da semana" className="space-y-2 rounded-lg border border-gray-800 p-3">
          <h5 className="break-words font-semibold">{header.name}</h5>
          <p className="text-sm">{header.state==="deleting"?"Remoção em andamento":header.closedAt!==undefined?"Semana encerrada":"Semana aberta"}
            {header.protected&&" · Arquivo protegido"}</p>
          {header.closedAt!==undefined&&<p className="text-xs text-gray-400">Encerrada em {date(header.closedAt)}.
            {expiry!==undefined&&!header.protected&&` Limpeza a partir de ${date(expiry)}.`}</p>}
          {header.state==="ready"&&<div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={blocked||!policy}
              onClick={()=>lifecycle({closed:header.closedAt===undefined})}>{header.closedAt===undefined?"Encerrar semana":"Reabrir semana"}</button>
            <button type="button" className={button} disabled={blocked} aria-pressed={!!header.protected}
              onClick={()=>lifecycle({protected:!header.protected})}>{header.protected?"Desativar proteção":"Manter este arquivo"}</button>
          </div>}
        </section>}
        <details onToggle={event=>{if(event.currentTarget.open)void loadHistory();}}>
          <summary className="cursor-pointer text-sm">Histórico de arquivos removidos</summary>
          <div className="mt-2 space-y-2">
            <p className="text-xs text-gray-400">Últimos 100 arquivos. Este histórico guarda apenas nome, datas e quantidade de etiquetas.</p>
            <button type="button" className={button} disabled={historyLoading} onClick={()=>void loadHistory()}>Atualizar histórico de limpeza</button>
            {historyLoading?<p className="text-sm">Carregando histórico…</p>:!history.length?<p className="text-sm text-gray-400">Nenhum arquivo removido.</p>:
              <ul className="max-h-64 space-y-2 overflow-auto text-sm">{history.map(file=><li key={file.importId+file.revision} className="rounded-lg border border-gray-800 p-3">
                <strong className="break-words">{file.name}</strong>
                <p>{file.total} etiqueta(s) · {file.reason==="retention"?"Limpeza automática":"Exclusão manual"} · {date(file.removedAt)}</p>
              </li>)}</ul>}
          </div>
        </details>
        {message&&<p role="status" className="text-sm text-green-300">{message}</p>}
        {error&&<p role="alert" className="text-sm text-red-300">{error}</p>}
      </div>
    </details>
    {action&&<ConfirmDialog busy={working} title={action.kind==="policy"?"Alterar retenção das etiquetas?":
      action.change.closed===true?"Encerrar semana?":action.change.closed===false?"Reabrir semana?":
      action.change.protected?"Manter este arquivo?":"Desativar proteção?"}
      message={error||(action.kind==="policy"?`A retenção geral será de ${action.days} dias após o encerramento. `+
        `${action.affected} arquivo(s) já ficam aptos à próxima limpeza com esse prazo. `+
        "Arquivos abertos e protegidos serão preservados. Exclusões já iniciadas continuam em andamento.":action.message)}
      confirmLabel={action.kind==="policy"?"Confirmar retenção":"Confirmar alteração"}
      onCancel={()=>setAction(undefined)} onConfirm={()=>void confirm()}/>}
  </>;
}
