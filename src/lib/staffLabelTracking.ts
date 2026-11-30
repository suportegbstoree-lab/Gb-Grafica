export const LABEL_TRACKING_VERSION = 1;
export interface LabelTracking {
  version: typeof LABEL_TRACKING_VERSION;
  barcode?: string;
  issue?: "missing" | "ambiguous";
}
export interface LabelReference {
  importId: string;
  revision: string;
  number: number;
  name: string;
}
export interface LabelOrderMatch {
  incomplete?: true;
  barcode: string;
  labels: LabelReference[];
  checkedAt: number;
}
export type LabelMatches = Record<string, LabelReference[]>;

/** Preserve zeros, separators and internal spaces. Match full codes, never SKU or prefixes. */
export function labelBarcode(value: string) {
  const code = value.trim();
  return /^[\x20-\x7e]{1,80}$/.test(code) ? code.toUpperCase() : "";
}

type Fragment = { str: string; transform: number[]; width: number };
export function readLabelTracking(fragments: Fragment[]): LabelTracking {
  const lines = new Map<string, {x:number;text:string;width:number;scale:number}[]>();
  for (const word of fragments) {
    const [a,b,,,x,y] = word.transform;
    const scale = Math.hypot(a,b);
    if (!word.str.trim() || !scale) continue;
    const dx=a/scale, dy=b/scale;
    const key = Math.round(Math.atan2(b,a)*100) + ":" + Math.round((x*dy-y*dx)/2);
    const line=lines.get(key) ?? [];
    line.push({x:x*dx+y*dy,text:word.str.trim(),width:word.width,scale});
    lines.set(key,line);
  }
  const text=[...lines.values()].map(line=>line.sort((a,b)=>a.x-b.x).map((word,i)=>
    (i && word.x-(line[i-1].x+line[i-1].width)>Math.max(1,word.scale*0.25)?" ":"")+word.text,
  ).join(""));
  const codes=new Set<string>();
  const anchor=/(?:c[oó]digo\s+(?:de\s+)?(?:rastreamento|rastreio|barras)|n[uú]mero\s+(?:de\s+)?rastreio|tracking(?:\s+(?:number|code))?)\s*[:#-]?\s*([A-Z0-9][A-Z0-9._\/-]{2,79})(?=\s|$)/iu;
  for (const line of [...text,fragments.map(word=>word.str).join(" ")])
    for(const match of line.matchAll(new RegExp(anchor.source,"giu")))
      if(/\d/.test(match[1])) codes.add(labelBarcode(match[1]));
  // The supplied shipping labels repeat their full BR code outside the declaration table.
  if (!codes.size) for (const line of text)
    for (const match of line.matchAll(/\bBR\d{9,14}[A-Z0-9]\b/giu)) codes.add(labelBarcode(match[0]));
  codes.delete("");
  return codes.size === 1
    ? { version:LABEL_TRACKING_VERSION,barcode:[...codes][0] }
    : { version:LABEL_TRACKING_VERSION,issue:codes.size ? "ambiguous" : "missing" };
}

export function validLabelOrderMatch(value: unknown): value is LabelOrderMatch {
  const match=value as LabelOrderMatch;
  return Boolean(match && typeof match.barcode==="string" && labelBarcode(match.barcode)===match.barcode &&
    (match.incomplete===undefined || match.incomplete===true) &&
    match.barcode && Number.isFinite(match.checkedAt) && Array.isArray(match.labels) && match.labels.length<=500 &&
    match.labels.every(ref=>ref && typeof ref.importId==="string" && /^[a-f0-9]{64}$/.test(ref.importId) &&
      typeof ref.revision==="string" && /^[a-f0-9]{32}$/.test(ref.revision) &&
      Number.isSafeInteger(ref.number) && ref.number>=1 && ref.number<=100000 &&
      typeof ref.name==="string" && ref.name.length<=255));
}
