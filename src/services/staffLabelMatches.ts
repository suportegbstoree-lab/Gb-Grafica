import type { LabelCategoryApi } from "../lib/staffLabelImport";
import { LABEL_TRACKING_VERSION, type LabelMatches } from "../lib/staffLabelTracking";
import { readSavedLabelPage } from "./staffLabelImport";
import { readStaffPdf } from "./staffPdfRequest";

/** Backfill old archives once, from their saved individual PDFs, preserving all manual product edits. */
export async function findStaffLabelMatches(
  api:LabelCategoryApi, codes:string[], signal:AbortSignal, progress:(message:string)=>void,
):Promise<{matches:LabelMatches;failed:number}> {
  let failed=0;
  const headers=await api.archive.list();
  for(const header of headers) {
    signal.throwIfAborted();
    if(header.state!=="ready" || header.trackingVersion===LABEL_TRACKING_VERSION) continue;
    const ref={id:header.id,revision:header.revision};
    const pages=(await api.archive.read(ref)).filter(page=>!page.excluded && !page.tracking);
    let incomplete=false;
    for(let start=0;start<pages.length;start+=12) {
      signal.throwIfAborted();
      const selection=pages.slice(start,start+12);
      progress(`Lendo rastreios de ${header.name} · ${start+1} de ${pages.length}…`);
      const urls=await api.archive.links(ref,selection.map(page=>page.number!));
      if(urls.length!==selection.length) throw new Error("Não foi possível localizar todas as etiquetas salvas.");
      const updates:Parameters<typeof api.archive.indexTracking>[1]=[];
      for(const [i,page] of selection.entries()) {
        try {
          signal.throwIfAborted();
          const blob=await readStaffPdf(urls[i],signal);
          const parsed=await readSavedLabelPage(blob);
          signal.throwIfAborted();
          if(!parsed.tracking) throw new Error("A leitura do rastreio não foi concluída.");
          updates.push({number:page.number!,tracking:parsed.tracking});
        } catch {
          signal.throwIfAborted();
          failed++;incomplete=true;
        }
      }
      signal.throwIfAborted();
      if(updates.length) await api.archive.indexTracking(ref,updates);
    }
    if(!incomplete) await api.archive.completeTracking(ref);
  }
  signal.throwIfAborted();
  progress("Buscando etiquetas pelos códigos de rastreio…");
  const matches=await api.matchBarcodes(codes);
  signal.throwIfAborted();
  return {matches,failed};
}
