import { createHash } from "node:crypto";
import type { Firestore, Transaction } from "firebase-admin/firestore";
import { OperationsError } from "../lib/operations.js";
import { labelBarcode, LABEL_TRACKING_VERSION, type LabelTracking, type LabelMatches, type LabelReference } from "../lib/staffLabelTracking.js";
import type { LabelArchiveRef, LabelProduct } from "../lib/staffLabelImport.js";

export function sanitizeLabelTracking(input: any): LabelTracking | undefined {
  if (input === undefined) return;
  if (input?.version !== LABEL_TRACKING_VERSION) throw new OperationsError("Leitura do rastreio inválida.");
  if (typeof input.barcode === "string" && labelBarcode(input.barcode))
    return {version:LABEL_TRACKING_VERSION,barcode:labelBarcode(input.barcode)};
  if (input.issue === "missing" || input.issue === "ambiguous")
    return {version:LABEL_TRACKING_VERSION,issue:input.issue};
  throw new OperationsError("Leitura do rastreio inválida.");
}
export function labelTrackingIndex(db: Firestore, ref: LabelArchiveRef, number:number) {
  const id=createHash("sha256").update(JSON.stringify([ref.id,ref.revision,number])).digest("hex");
  return db.collection("_staffLabelBarcodeIndex").doc(id);
}
export function writeLabelTracking(tx:Transaction, db:Firestore, ref:LabelArchiveRef, number:number, tracking?:LabelTracking) {
  const index=labelTrackingIndex(db,ref,number);
  if (tracking?.barcode) tx.set(index,{
    barcode:tracking.barcode,importId:ref.id,revision:ref.revision,number,
  });
  else tx.delete(index);
}

/** Only full, active codes match. Stored references are checked against the current archive. */
export async function matchLabelBarcodes(db:Firestore, input:unknown, openOnly = false, products?: Map<string, LabelProduct[]>, labels?: Map<LabelReference, unknown>):Promise<LabelMatches> {
  if (!Array.isArray(input) || input.length>30 || input.some(code=>typeof code!=="string" || !labelBarcode(code)))
    throw new OperationsError("Consulta de rastreios inválida.");
  const codes=[...new Set<string>(input.map(labelBarcode))];
  const result:LabelMatches=Object.fromEntries(codes.map(code=>[code,[]]));
  if (!codes.length) return result;
  const entries=await db.collection("_staffLabelBarcodeIndex").where("barcode","in",codes).limit(501).get();
  if (entries.size>500) throw new OperationsError("Há muitas etiquetas com os mesmos rastreios. Confira as importações duplicadas.",409);
  const headers=new Map<string,Promise<any>>();
  const found=await Promise.all(entries.docs.map(async entry=>{
    const index=entry.data();
    const parent=db.collection("_staffLabelImports").doc(index.importId);
    if (!headers.has(index.importId)) headers.set(index.importId,parent.get().then(doc=>doc.data()));
    const [header,page]=await Promise.all([
      headers.get(index.importId),
      parent.collection("versions").doc(index.revision).collection("pages").doc(String(index.number)).get(),
    ]);
    const value=page.data();
    if (header?.state!=="ready" || (openOnly && header.closedAt) || header.revision!==index.revision || value?.state!=="ready" ||
      value.excluded || value.label?.tracking?.barcode!==index.barcode) return;
    // Optional caller-side recovery for XLSX imported before the variation field existed.
    if (products && !value.label?.issue && Array.isArray(value.label?.products)) {
      const items = value.label.products.filter((p: any) => typeof p?.sku === 'string' && typeof p?.description === 'string' && typeof p?.variation === 'string');
      products.set(index.barcode, [...(products.get(index.barcode) ?? []), ...items]);
    }
    const ref = {importId:index.importId,revision:index.revision,number:index.number,name:header.name} as LabelReference;
    labels?.set(ref, value.label);
    return {barcode:index.barcode,ref};
  }));
  for (const item of found) if(item) result[item.barcode].push(item.ref);
  for (const refs of Object.values(result)) refs.sort((a,b)=>a.importId.localeCompare(b.importId)||a.number-b.number);
  return result;
}
