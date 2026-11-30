import test from "node:test";
import assert from "node:assert/strict";
import { excludeLabelPages, LabelExclusionError } from "./staffLabelExclusion";

const ref = { id: "a".repeat(64), revision: "b".repeat(32) };
const result = (numbers:number[], excludedCount=numbers.length, selectionVersion=1) => ({
  ...ref, numbers, excludedCount, selectionVersion, count: 450, confirmed: false,
});
test("a exclusão individual usa uma chamada e devolve o estado confirmado sem reconstruir PDFs", async () => {
  const calls:object[]=[];
  const saved=await excludeLabelPages(async body=>{calls.push(body);return result([1]);},ref,[1,1]);
  assert.deepEqual(calls,[{...ref,numbers:[1]}]);
  assert.equal(saved.excludedCount,1);
  assert.equal(saved.selectionVersion,1);
});
test("um erro 429 é devolvido imediatamente, sem a espera de um minuto usada por operações em lote", async () => {
  let calls=0;
  await assert.rejects(()=>excludeLabelPages(async()=>{
    calls++;throw Object.assign(new Error("rate limit"),{status:429});
  },ref,[1]),failure=>failure instanceof LabelExclusionError && failure.status===429 && /limite temporário/.test(failure.message));
  assert.equal(calls,1);
});
test("um lote parcialmente excluído informa quais etiquetas já foram persistidas para não restaurá-las", async () => {
  let calls=0;
  await assert.rejects(()=>excludeLabelPages(async body=>{
    if(++calls===2)throw new Error("Conexão interrompida");
    return result((body as any).numbers,200,1);
  },ref,Array.from({length:201},(_,i)=>i+1)),failure=>{
    assert.ok(failure instanceof LabelExclusionError);
    assert.equal(failure.applied!.numbers.length,200);
    assert.equal(failure.applied!.excludedCount,200);
    return true;
  });
  assert.equal(calls,2);
});
test("as respostas de todos os blocos são agregadas e uma resposta incompleta nunca confirma uma exclusão", async () => {
  let count=0;
  const saved=await excludeLabelPages(async body=>{
    count+=(body as any).numbers.length;
    return result((body as any).numbers,count,count===200?1:2);
  },ref,Array.from({length:201},(_,i)=>i+1));
  assert.equal(saved.numbers.length,201);
  assert.equal(saved.excludedCount,201);
  assert.equal(saved.selectionVersion,2);
  await assert.rejects(()=>excludeLabelPages(async()=>({ok:true}),ref,[1]),/confirmar o resultado/);
});
