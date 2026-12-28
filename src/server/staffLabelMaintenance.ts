import { cleanupStaffLabelImports } from "./staffLabelRetention.js";
import { cleanupPackingPrintCopies } from "./workshopPackingLabel.js";
import type { StaffDocumentDeps } from "./staffDocuments.js";
import { logEvent } from "./observability.js";

/** Run label retention alongside the existing jobs, preserving their order and result shape. */
export async function maintenanceWithLabelRetention(
  services: Parameters<typeof cleanupStaffLabelImports>[0],
  jobs: readonly unknown[],
): Promise<PromiseSettledResult<any>[]> {
  const settled = await Promise.allSettled([...jobs, cleanupStaffLabelImports(services),
    cleanupPackingPrintCopies(services.bucket as ReturnType<StaffDocumentDeps["services"]>["bucket"])]);
  const copies = settled.pop()!;
  if (copies.status === "rejected") logEvent("warn", "packing_print_copies_cleanup_failed", {});
  else {
    const result = copies.value as Awaited<ReturnType<typeof cleanupPackingPrintCopies>>;
    if (result.removed || result.failed) logEvent(result.failed ? "warn" : "info", "packing_print_copies_cleanup_completed", result);
  }
  const labels = settled.pop()!;
  if (labels.status === "rejected") throw labels.reason;
  const result = labels.value as Awaited<ReturnType<typeof cleanupStaffLabelImports>>;
  logEvent(result.failed || result.deferred ? "warn" : "info", "label_imports_cleanup_completed", result);
  return settled;
}
