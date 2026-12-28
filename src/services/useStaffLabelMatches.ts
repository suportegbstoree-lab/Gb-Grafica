import React from "react";
import type { LabelCategoryApi } from "../lib/staffLabelImport";
import { labelBarcode, type LabelMatches } from "../lib/staffLabelTracking";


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
      void api.matchBarcodes(JSON.parse(signature)).then(async matches=>{
        controller.signal.throwIfAborted();
        await result.current(matches,Date.now(),false);
      }).catch(failure=>{
        if(!controller.signal.aborted) setError(failure?.message||"Não foi possível consultar as etiquetas.");
      }).finally(()=>{if(!controller.signal.aborted)setWorking("");});
    },200);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[api,scope,signature,enabled,revision]);
  return {working,error,retry};
}
