import test from "node:test";
import assert from "node:assert/strict";
import { memoryFirestore } from "../../test/helpers/memoryFirestore";
import { cleanupStaffLabelImports, changeLabelLifecycle } from "./staffLabelRetention";
import { labelTrackingIndex, matchLabelBarcodes } from "./staffLabelTracking";
import { LABEL_RETENTION_DAY as DAY, labelExpiry } from "../lib/staffLabelRetention";

const now=Date.parse("2026-11-27T12:00:00Z");
function fixture() {
  const memory=memoryFirestore(),objects=new Map<string,Buffer>(),failures=new Set<string>();
  const bucket={file:(path:string)=>({
    delete:async()=>{
      if(failures.delete(path))throw new Error("Falha temporária no Storage");
      objects.delete(path);
    },
  })} as any;
  return {...memory,objects,failures,services:{db:memory.db,bucket}};
}
async function seed(f:ReturnType<typeof fixture>,id:string,options:{closedAt?:number;protected?:boolean;confirmed?:boolean;count?:number;state?:string}={}) {
  const ref={id:id.repeat(64),revision:id.repeat(32)},prefix=`staff-label-imports/${ref.id}/${ref.revision}`;
  const count=options.count??2;
  const parent=f.services.db.collection("_staffLabelImports").doc(ref.id);
  const header={...ref,name:`Semana ${id}.pdf`,state:options.state??"ready",count,total:count,
    importedAt:now-100*DAY,confirmed:options.confirmed??true,protected:options.protected??false,
    ...(options.closedAt!==undefined?{closedAt:options.closedAt}:{}),
    ...(options.closedAt!==undefined&&!options.protected?{cleanupClosedAt:options.closedAt}:{}),
  };
  await parent.set(header);
  const root=parent.collection("versions").doc(ref.revision);
  await root.set({});
  for(let n=1;n<=count;n++) {
    await root.collection("pages").doc(String(n)).set({state:"ready",number:n,
      label:{products:[{sku:"SKU-PERMANENTE",description:"Planner",variation:"Rosa"}],tracking:{version:1,barcode:"BR123456789012A"}},
    });
    await labelTrackingIndex(f.services.db,ref,n).set({barcode:"BR123456789012A",importId:ref.id,revision:ref.revision,number:n});
    f.objects.set(`${prefix}/${n}.pdf`,Buffer.from(`pagina-${n}`));
  }
  const manifest=root.collection("exports").doc("active-0");
  for(const key of ["0","complete"]) {
    const path=`${prefix}/exports/active-0/${key}.pdf`;
    f.objects.set(path,Buffer.from(key));
    await manifest.collection("files").doc(key).set({path});
  }
  await manifest.set({ready:true});
  return {ref,parent,prefix};
}

test("o padrão de 30 dias limpa apenas arquivos encerrados e desprotegidos, mantendo histórico e vínculos",async()=>{
  const f=fixture();
  const keep=new Map([
    ["_staffLabelCategories/categoria",{name:"Cadernos"}],
    ["_staffLabelProductCategories/produto",{categoryId:"categoria"}],
    ["_staffLabelBaseBindings/produto",{baseId:"base",version:1}],
    ["_staffPdfBases/base",{name:"Planner.pdf"}],
  ]);
  for(const [path,data] of keep)f.docs.set(path,data);
  f.objects.set("staff-pdf-bases/base.pdf",Buffer.from("base permanente"));
  const due=await seed(f,"a",{closedAt:now-30*DAY,count:17});
  await seed(f,"b",{closedAt:now-29*DAY});
  await seed(f,"c",{closedAt:now-90*DAY,protected:true});
  await seed(f,"d",{confirmed:true}); // Categorized is not closed.
  const result=await cleanupStaffLabelImports(f.services,now);
  assert.equal(result.retentionDays,30);
  assert.equal(result.removed,1);
  assert.ok(!f.docs.has(due.parent.path));
  assert.ok(![...f.objects.keys()].some(path=>path.startsWith(due.prefix)));
  assert.ok(![...f.docs.keys()].some(path=>path.startsWith(due.parent.path+"/")));
  for(const [path,data] of keep)assert.deepEqual(f.docs.get(path),data);
  assert.equal(f.objects.get("staff-pdf-bases/base.pdf")!.toString(),"base permanente");
  for(const id of ["b","c","d"])assert.ok(f.docs.has("_staffLabelImports/"+id.repeat(64)));
  const history=[...f.docs].filter(([path])=>path.startsWith("_staffLabelImportHistory/"));
  assert.equal(history.length,1);
  assert.equal(history[0][1].reason,"retention");
  assert.equal(history[0][1].total,17);
  assert.ok(!JSON.stringify(history).includes("BR123"));
  assert.ok(!JSON.stringify(history).includes("SKU-PERMANENTE"));
  const matches=await matchLabelBarcodes(f.services.db,["BR123456789012A"]);
  assert.ok(matches.BR123456789012A.every(ref=>ref.importId!==due.ref.id));
});

test("encerrar começa um prazo novo, proteger impede limpeza e reabrir cancela o vencimento",async()=>{
  const f=fixture(),{ref,parent}=await seed(f,"a");
  await changeLabelLifecycle(f.services.db,{...ref,expectedVersion:0,closed:true},now);
  let header=f.docs.get(parent.path)!;
  assert.equal(header.closedAt,now);
  assert.equal(labelExpiry(header.closedAt as number,30),now+30*DAY);
  await assert.rejects(()=>changeLabelLifecycle(f.services.db,{...ref,expectedVersion:0,protected:true},now),/semana mudou/);
  await changeLabelLifecycle(f.services.db,{...ref,expectedVersion:1,protected:true},now);
  assert.equal(f.docs.get(parent.path)!.cleanupClosedAt,undefined);
  assert.equal((await cleanupStaffLabelImports(f.services,now+31*DAY)).removed,0);
  await changeLabelLifecycle(f.services.db,{...ref,expectedVersion:2,closed:false},now+31*DAY);
  assert.equal(f.docs.get(parent.path)!.closedAt,undefined);
  await changeLabelLifecycle(f.services.db,{...ref,expectedVersion:3,closed:true,protected:false},now+40*DAY);
  header=f.docs.get(parent.path)!;
  assert.equal(header.closedAt,now+40*DAY);
  assert.equal((await cleanupStaffLabelImports(f.services,now+41*DAY)).removed,0);
  await assert.rejects(()=>changeLabelLifecycle(f.services.db,{...ref,expectedVersion:4,protected:"sim"},now),/inválida/);
});

test("a retenção configurada vale para semanas já encerradas e a retirada da proteção mantém a data original",async()=>{
  const f=fixture(),{ref,parent}=await seed(f,"a",{closedAt:now-20*DAY,protected:true});
  await f.services.db.collection("_staffLabelSettings").doc("retention").set({retentionDays:10,version:1});
  await changeLabelLifecycle(f.services.db,{...ref,expectedVersion:0,protected:false},now);
  assert.equal(f.docs.get(parent.path)!.closedAt,now-20*DAY);
  const result=await cleanupStaffLabelImports(f.services,now);
  assert.equal(result.removed,1);
  assert.equal(result.retentionDays,10);
});

test("a limpeza interrompida retoma sem restaurar PDFs nem perder histórico e respeita o limite de trabalho",async()=>{
  const f=fixture(),{ref,parent,prefix}=await seed(f,"a",{closedAt:now-31*DAY,count:33});
  const first=await cleanupStaffLabelImports(f.services,now,{maxSteps:1,maxMillis:20000});
  assert.equal(first.removed,0);assert.equal(first.deferred,true);
  assert.equal(f.docs.get(parent.path)!.state,"deleting");
  await assert.rejects(()=>changeLabelLifecycle(f.services.db,{...ref,expectedVersion:0,protected:true},now),/já entrou em limpeza/);
  f.failures.add(`${prefix}/17.pdf`);
  assert.equal((await cleanupStaffLabelImports(f.services,now)).failed,1);
  assert.ok(f.docs.has(parent.path));
  assert.equal((await cleanupStaffLabelImports(f.services,now)).removed,1);
  assert.equal(f.objects.size,0);
  assert.equal([...f.docs.keys()].filter(path=>path.startsWith("_staffLabelBarcodeIndex/")).length,0);
  assert.equal([...f.docs.keys()].filter(path=>path.startsWith("_staffLabelImportHistory/")).length,1);
  assert.equal((await cleanupStaffLabelImports(f.services,now)).removed,0);
});

test("uma proteção ou ampliação do prazo antes da exclusão prevalece sobre a lista antiga de vencidos",async()=>{
  for(const change of ["protect","extend"] as const) {
    const f=fixture(),{parent}=await seed(f,"a",{closedAt:now-40*DAY});
    const original=(f.services.db as any).runTransaction.bind(f.services.db);
    let first=true;
    (f.services.db as any).runTransaction=(work:any)=>{
      if(first) {
        first=false;
        if(change==="protect")f.docs.set(parent.path,{...f.docs.get(parent.path)!,protected:true,lifecycleVersion:1});
        else f.docs.set("_staffLabelSettings/retention",{retentionDays:90,version:1});
      }
      return original(work);
    };
    const before=new Map(f.objects);
    const result=await cleanupStaffLabelImports(f.services,now);
    assert.equal(result.claimed,0);
    assert.equal(result.removed,0);
    assert.equal(f.docs.get(parent.path)!.state,"ready");
    assert.deepEqual(f.objects,before);
  }
});
