import React from "react";
import type { LabelCategoryApi } from "../lib/staffLabelImport";
import { labelBarcode, type LabelMatches } from "../lib/staffLabelTracking";
import { findStaffLabelMatches } from "./staffLabelMatches";

export function useStaffLabelMatches(
  api:LabelCategoryApi|undefined, scope:string|undefined, codes:string[], enabled:boolean,
  onResult:(matches:LabelMatches,checkedAt:number,incomplete:boolean)=>Promise<void>,
) {
  const [working,setWorking]=React.useState("");
  const [error,setError]=React.useState("");
  const [revision,retry]=React.useReducer(value=>value+1,0);
  React.useEffect(() => {
    const refresh = () => retry();
    window.addEventListener('gb:workshop-label-matches-refresh', refresh);
    return () => window.removeEventListener('gb:workshop-label-matches-refresh', refresh);
  }, []);
  const result=React.useRef(onResult);result.current=onResult;
  const signature=JSON.stringify([...new Set(codes.map(labelBarcode).filter(Boolean))].sort());
  React.useEffect(()=>{
    if(!api || !enabled || signature==="[]") {setWorking("");setError("");return;}
    const controller=new AbortController();
    const timer=setTimeout(()=>{
      setWorking("Preparando correspondências das etiquetas…");setError("");
      void findStaffLabelMatches(api,JSON.parse(signature),controller.signal,message=>{
        if(!controller.signal.aborted) setWorking(message);
      }).then(async ({matches,failed})=>{
        controller.signal.throwIfAborted();
        await result.current(matches,Date.now(),failed>0);
        if(!controller.signal.aborted && failed)
          setError(`${failed} etiqueta(s) não puderam ser consultadas. As correspondências podem estar incompletas. Tente atualizar.`);
      }).catch(failure=>{
        if(!controller.signal.aborted) setError(failure?.message||"Não foi possível consultar as etiquetas.");
      }).finally(()=>{if(!controller.signal.aborted)setWorking("");});
    },200);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[api,scope,signature,enabled,revision]);
  return {working,error,retry};
}
