import type { LabelArchiveRef, LabelExclusionResult } from "../lib/staffLabelImport";

export class LabelExclusionError extends Error {
  constructor(message: string, public applied?: LabelExclusionResult, public status?: number) {
    super(message);
    this.name = "LabelExclusionError";
  }
}

/** Metadata only. Never delay an interactive exclusion with the bulk-upload rate-limit retry. */
export async function excludeLabelPages(
  request: (body: object) => Promise<any>, ref: LabelArchiveRef, numbers: number[],
): Promise<LabelExclusionResult> {
  const selected = [...new Set(numbers)];
  if (!selected.length) throw new LabelExclusionError("Selecione ao menos uma etiqueta.");
  let applied: LabelExclusionResult | undefined;
  for (let start = 0; start < selected.length; start += 200) {
    const chunk = selected.slice(start, start + 200);
    try {
      const result = await request({ ...ref, numbers: chunk });
      if (result?.id !== ref.id || result.revision !== ref.revision ||
        !Array.isArray(result.numbers) || result.numbers.length !== chunk.length ||
        new Set(result.numbers).size !== chunk.length || result.numbers.some((n: number) => !chunk.includes(n)) ||
        !Number.isSafeInteger(result.count) || result.count < 0 ||
        !Number.isSafeInteger(result.excludedCount) || result.excludedCount < 0 || result.excludedCount > result.count ||
        !Number.isSafeInteger(result.selectionVersion) || result.selectionVersion < 0 || typeof result.confirmed !== "boolean")
        throw new Error("Não foi possível confirmar o resultado da exclusão. Atualize a importação.");
      applied = { ...result, numbers: [...(applied?.numbers ?? []), ...result.numbers] };
    } catch (failure) {
      const status = (failure as { status?: number })?.status;
      const message = status === 429
        ? "O limite temporário de operações foi atingido. Tente novamente em instantes."
        : (failure as Error)?.message || "Não foi possível confirmar a exclusão. Atualize ou tente novamente.";
      throw new LabelExclusionError(
        (applied ? `${applied.numbers.length} etiqueta(s) já foram excluídas. ` : "") + message,
        applied, status,
      );
    }
  }
  return applied!;
}
