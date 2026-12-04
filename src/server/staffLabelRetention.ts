import { touchManualDesigns } from './workshopManualSignals.js';
import express from "express";
import { FieldValue, type Firestore } from "firebase-admin/firestore";
import type { LabelBucket } from "./staffLabelArchive.js";
import type { WorkActor } from "./workRouter.js";
import { OperationsError } from "../lib/operations.js";
import { DEFAULT_LABEL_RETENTION_DAYS, LABEL_RETENTION_DAY, labelRetentionDays } from "../lib/staffLabelRetention.js";
import { purgeLabelArchiveStep } from "./staffLabelRemoval.js";

const settings=(db:Firestore)=>db.collection("_staffLabelSettings").doc("retention");
function policy(data:FirebaseFirestore.DocumentData|undefined) {
  return {retentionDays:labelRetentionDays(data?.retentionDays)?data!.retentionDays:DEFAULT_LABEL_RETENTION_DAYS,
    version:Number.isSafeInteger(data?.version)&&data!.version>=0?data!.version:0};
}
export function staffLabelRetentionRouter(database:()=>Firestore,now=()=>Date.now()) {
  const router=express.Router();
  router.post("/read",(req,res,next)=>{
    const actor=res.locals.user as WorkActor;
    void settings(database()).get().then(doc=>res.json({...policy(doc.data()),
      canManage:Boolean(actor.admin||actor.permissions?.includes("documents.templates.manage")),
    })).catch(next);
  });
  router.post("/save",(req,res,next)=>{
    void (async()=>{
      const actor=res.locals.user as WorkActor;
      if(!actor.admin&&!actor.permissions?.includes("documents.templates.manage"))
        throw new OperationsError("Sua função não permite alterar a retenção das etiquetas.",403);
      const {retentionDays,expectedVersion}=req.body??{};
      if(!labelRetentionDays(retentionDays)||!Number.isSafeInteger(expectedVersion)||expectedVersion<0)
        throw new OperationsError("Informe uma retenção de 1 a 3650 dias.");
      const ref=settings(database());
      const saved=await database().runTransaction(async tx=>{
        const current=policy((await tx.get(ref)).data());
        if(current.version!==expectedVersion)
          throw new OperationsError("Outra pessoa alterou a retenção. Atualize antes de salvar.",409);
        const next={retentionDays,version:current.version+1};
        tx.set(ref,{...next,updatedAt:now()});
        return next;
      });
      res.json({...saved,canManage:true});
    })().catch(next);
  });
  return router;
}

export async function changeLabelLifecycle(db:Firestore,body:any,now=Date.now()) {
  if(!/^[a-f0-9]{64}$/.test(body.id??"")||!/^[a-f0-9]{32}$/.test(body.revision??"")||
    !Number.isSafeInteger(body.expectedVersion)||body.expectedVersion<0||
    (body.closed===undefined&&body.protected===undefined)||
    (body.closed!==undefined&&typeof body.closed!=="boolean")||
    (body.protected!==undefined&&typeof body.protected!=="boolean"))
    throw new OperationsError("Configuração da semana inválida.");
  const ref=db.collection("_staffLabelImports").doc(body.id);
  await db.runTransaction(async tx=>{
    const header=(await tx.get(ref)).data();
    if(!header||header.revision!==body.revision||header.state!=="ready"||
      (header.lifecycleVersion??0)!==body.expectedVersion)
      throw new OperationsError("A semana mudou ou já entrou em limpeza. Atualize a lista.",409);
    const closed=body.closed??(typeof header.closedAt==="number"),protectedFile=body.protected??header.protected??false;
    const closedAt=closed?(header.closedAt??now):undefined;
    touchManualDesigns(db, tx, true);
    tx.update(ref,{
      closedAt:closedAt??FieldValue.delete(),protected:protectedFile,
      cleanupClosedAt:closed&&!protectedFile?closedAt:FieldValue.delete(),
      lifecycleVersion:(header.lifecycleVersion??0)+1,
    });
  });
}

/** Explicitly closed, unprotected files only. Partial work resumes within a bounded daily budget. */
export async function cleanupStaffLabelImports(
  services:{db:Firestore;bucket:LabelBucket},now=Date.now(),limits={maxSteps:64,maxMillis:20000},
) {
  const {db,bucket}=services;
  const current=policy((await settings(db).get()).data());
  const cutoff=now-current.retentionDays*LABEL_RETENTION_DAY;
  const [pending,due]=await Promise.all([
    db.collection("_staffLabelImports").where("state","==","deleting").limit(10).get(),
    db.collection("_staffLabelImports").where("cleanupClosedAt","<=",cutoff).orderBy("cleanupClosedAt").limit(10).get(),
  ]);
  const candidates=[...new Map([...pending.docs,...due.docs].map(doc=>[doc.id,doc])).values()];
  const started=Date.now();
  const result={retentionDays:current.retentionDays,claimed:0,removed:0,steps:0,failed:0,deferred:false};
  for(const candidate of candidates) {
    if(result.steps>=limits.maxSteps||Date.now()-started>=limits.maxMillis){result.deferred=true;break;}
    try {
      const claimed=await db.runTransaction(async tx=>{
        const [parent,config]=await Promise.all([tx.get(candidate.ref),tx.get(settings(db))]);
        const header=parent.data(),latest=policy(config.data());
        if(!header) return;
        if(header.state==="deleting") return {ref:{id:candidate.id,revision:header.revision},fresh:false};
        if(header.state!=="ready"||header.protected||typeof header.closedAt!=="number"||
          header.closedAt+latest.retentionDays*LABEL_RETENTION_DAY>now) return;
        tx.update(candidate.ref,{state:"deleting",removalReason:"retention",removalStartedAt:now});
        return {ref:{id:candidate.id,revision:header.revision},fresh:true};
      });
      if(!claimed) continue;
      if(claimed.fresh)result.claimed++;
      while(result.steps<limits.maxSteps&&Date.now()-started<limits.maxMillis) {
        result.steps++;
        if((await purgeLabelArchiveStep(db,bucket,claimed.ref,now)).done){result.removed++;break;}
      }
      if(result.steps>=limits.maxSteps||Date.now()-started>=limits.maxMillis)result.deferred=true;
    }catch{result.failed++;}
  }
  return result;
}
