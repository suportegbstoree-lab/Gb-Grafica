import { cleanupStaffLabelImports } from "./staffLabelRetention.js";
import { logEvent } from "./observability.js";

/** Run label retention alongside the existing jobs, preserving their order and result shape. */
export async function maintenanceWithLabelRetention(
  services: Parameters<typeof cleanupStaffLabelImports>[0],
  jobs: readonly unknown[],
): Promise<PromiseSettledResult<any>[]> {
  const settled = await Promise.allSettled([...jobs, cleanupStaffLabelImports(services)]);
  const labels = settled.pop()!;
  if (labels.status === "rejected") throw labels.reason;
  const result = labels.value as Awaited<ReturnType<typeof cleanupStaffLabelImports>>;
  logEvent(result.failed || result.deferred ? "warn" : "info", "label_imports_cleanup_completed", result);
  return settled;
}
