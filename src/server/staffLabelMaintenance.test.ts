import test from "node:test";
import assert from "node:assert/strict";
import { memoryFirestore } from "../../test/helpers/memoryFirestore";
import { maintenanceWithLabelRetention } from "./staffLabelMaintenance";

test("a manutenção conserva a quantidade, ordem e resultados das tarefas existentes", async () => {
  const { db } = memoryFirestore();
  const error = new Error("Falha em uma tarefa já existente");
  const result = await maintenanceWithLabelRetention({ db, bucket: {} as any }, [
    Promise.resolve({ existing: "first" }),
    Promise.reject(error),
    Promise.resolve(42),
    "extra job",
  ]);
  assert.deepEqual(result, [
    { status: "fulfilled", value: { existing: "first" } },
    { status: "rejected", reason: error },
    { status: "fulfilled", value: 42 },
    { status: "fulfilled", value: "extra job" },
  ]);
});

test("a manutenção executa a retenção sem inserir seu retorno nos índices das outras tarefas", async () => {
  const id = "a".repeat(64), revision = "b".repeat(32);
  const { db, docs } = memoryFirestore([
    ["_staffLabelImports/" + id, {
      id, revision, name: "semana.pdf", total: 1, count: 1, state: "ready",
      importedAt: Date.now() - 40 * 86400000,
      closedAt: Date.now() - 31 * 86400000,
      cleanupClosedAt: Date.now() - 31 * 86400000,
    }],
    [`_staffLabelImports/${id}/versions/${revision}/pages/1`, { number: 1, state: "ready" }],
  ]);
  let deleted = 0;
  const result = await maintenanceWithLabelRetention({
    db, bucket: { file: () => ({ delete: async () => { deleted++; } }) } as any,
  }, [Promise.resolve("keep this result")]);
  assert.deepEqual(result, [{ status: "fulfilled", value: "keep this result" }]);
  assert.equal(deleted, 1);
  assert.ok(!docs.has("_staffLabelImports/" + id));
  assert.equal([...docs.keys()].filter(path => path.startsWith("_staffLabelImportHistory/")).length, 1);
});

test("uma falha da retenção só é propagada depois que as tarefas existentes terminam", async () => {
  const error = new Error("Configuração indisponível");
  const db = { collection: () => ({ doc: () => ({ get: async () => { throw error; } }) }) } as any;
  let finished = false;
  const pending = new Promise(resolve => setTimeout(() => { finished = true; resolve("done"); }, 5));
  await assert.rejects(() => maintenanceWithLabelRetention({ db, bucket: {} as any }, [pending]), error);
  assert.ok(finished);
});
