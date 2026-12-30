import React from "react";
import type { LabelCategoryApi } from "../lib/staffLabelImport";
import { labelBarcode, type LabelMatches } from "../lib/staffLabelTracking";
import { findStaffLabelMatches } from "./staffLabelMatches";

type LookupScope = { api: LabelCategoryApi; scope: string | undefined };

export function useStaffLabelMatches(
  api:LabelCategoryApi|undefined, scope:string|undefined, codes:string[], enabled:boolean,
  onResult:(matches:LabelMatches,checkedAt:number,incomplete:boolean)=>Promise<void>,
) {
  const [working,setWorking]=React.useState("");
  const [error,setError]=React.useState("");
  const [revision,refreshIndex]=React.useReducer(value=>value+1,0);
  const recovery=React.useRef<LookupScope|undefined>(undefined);
  const incomplete=React.useRef<(LookupScope & {failed:number})|undefined>(undefined);
  const retry=React.useCallback(()=>{
    if(!api || !enabled) return;
    recovery.current={api,scope};
    refreshIndex();
  },[api,scope,enabled]);
  React.useEffect(() => {
    // Index writes during recovery may trigger live notifications. Do not abort that
    // recovery: it queries the current index after repairing the saved PDFs.
    const refresh = () => {if(!recovery.current) refreshIndex();};
    window.addEventListener('gb:workshop-label-matches-refresh', refresh);
    return () => window.removeEventListener('gb:workshop-label-matches-refresh', refresh);
  }, []);
  const result=React.useRef(onResult);result.current=onResult;
  const signature=JSON.stringify([...new Set(codes.map(labelBarcode).filter(Boolean))].sort());
  React.useEffect(()=>{
    if(incomplete.current && (incomplete.current.api!==api || incomplete.current.scope!==scope)) incomplete.current=undefined;
    if(!api || !enabled || signature==="[]") {recovery.current=undefined;setWorking("");setError("");return;}
    if(recovery.current && (recovery.current.api!==api || recovery.current.scope!==scope)) recovery.current=undefined;
    const request=recovery.current;
    const controller=new AbortController();
    const timer=setTimeout(()=>{
      setWorking("Preparando correspondências das etiquetas…");setError("");
      // Normal imports and real-time refreshes use only the index; the explicit
      // retry also repairs old archives without another upload or product edits.
      const lookup = request
        ? findStaffLabelMatches(api,JSON.parse(signature),controller.signal,message=>{if(!controller.signal.aborted)setWorking(message);})
        : api.matchBarcodes(JSON.parse(signature)).then(matches=>({matches,failed:incomplete.current?.failed??0}));
      void lookup.then(async ({matches,failed})=>{
        controller.signal.throwIfAborted();
        if(request) incomplete.current={api,scope,failed};
        await result.current(matches,Date.now(),failed>0);
        if(!controller.signal.aborted && failed) setError(`${failed} etiqueta(s) não puderam ser consultadas. As correspondências podem estar incompletas. Tente atualizar.`);
      }).catch(failure=>{
        if(!controller.signal.aborted) setError(failure?.message||"Não foi possível consultar as etiquetas.");
      }).finally(()=>{
        if(!controller.signal.aborted) {
          if(request && recovery.current===request) recovery.current=undefined;
          setWorking("");
        }
      });
    },200);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[api,scope,signature,enabled,revision]);
  return {working,error,retry};
}
