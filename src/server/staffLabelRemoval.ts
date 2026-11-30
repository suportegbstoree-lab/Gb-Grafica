import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";
import type { LabelArchiveRef } from "../lib/staffLabelImport.js";
import type { LabelBucket } from "./staffLabelArchive.js";
import { labelTrackingIndex } from "./staffLabelTracking.js";
import { OperationsError } from "../lib/operations.js";

export async function deleteLabelObject(file:ReturnType<LabelBucket["file"]>) {
  try { await file.delete({ignoreNotFound:true}); }
  catch(error) { if(Number((error as any)?.code)!==404) throw error; }
}

/** A bounded, retryable step shared by manual removal and the daily maintenance worker. */
export async function purgeLabelArchiveStep(db:Firestore,bucket:LabelBucket,ref:LabelArchiveRef,now=Date.now()) {
  const parent=db.collection("_staffLabelImports").doc(ref.id);
  const header=(await parent.get()).data();
  if(!header) return {done:true};
  if(header.revision!==ref.revision || header.state!=="deleting")
    throw new OperationsError("A importação mudou. Atualize a lista para continuar.",409);
  const root=parent.collection("versions").doc(ref.revision);
  const pages=await root.collection("pages").limit(16).get();
  const removals=await Promise.allSettled(pages.docs.map(async page=>{
    await deleteLabelObject(bucket.file(`staff-label-imports/${ref.id}/${ref.revision}/${page.get("number")}.pdf`));
    await labelTrackingIndex(db,ref,page.get("number")).delete();
    await db.recursiveDelete(page.ref);
  }));
  const failure=removals.find((result):result is PromiseRejectedResult=>result.status==="rejected");
  if(failure)throw failure.reason;
  if(pages.size===16) return {done:false};
  const exports=await root.collection("exports").limit(1).get();
  if(exports.size) {
    const manifest=exports.docs[0];
    const files=await manifest.ref.collection("files").limit(16).get();
    for(const file of files.docs) {
      await deleteLabelObject(bucket.file(file.get("path")));
      await file.ref.delete();
    }
    if(files.size<16) await db.recursiveDelete(manifest.ref);
    return {done:false};
  }
  await db.runTransaction(async tx=>{
    const latest=(await tx.get(parent)).data();
    if(!latest || latest.revision!==ref.revision || latest.state!=="deleting") return;
    const key=createHash("sha256").update(JSON.stringify([ref.id,ref.revision])).digest("hex");
    tx.set(db.collection("_staffLabelImportHistory").doc(key),{
      importId:ref.id,revision:ref.revision,name:latest.name,total:latest.total,importedAt:latest.importedAt,
      ...(typeof latest.closedAt==="number"?{closedAt:latest.closedAt}:{}),
      removedAt:now,reason:latest.removalReason==="retention"?"retention":"manual",
    });
    tx.delete(parent);
  });
  // Remove the empty version document too; product/category/base directories live elsewhere.
  await root.delete();
  return {done:true};
}
