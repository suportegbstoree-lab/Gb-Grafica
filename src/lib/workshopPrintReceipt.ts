export interface WindowsSpoolReceipt {
  version: 1; jobId: number; printer: string; document: string; pages: 1; queueStatus: number;
}
export interface SumatraPrintReceipt {
  version: 1; engine: 'sumatra'; taskId: string; printer: string; sourceSha256: string; renderedSha256: string; exitCode: 0; pages: 1;
}
/** Successful Sumatra command, deliberately distinct from a Windows spooler receipt. */
export function sumatraPrintReceipt(input: unknown, job: { id: string; printer: string; sha256: string }): SumatraPrintReceipt | undefined {
  const value = input as SumatraPrintReceipt;
  if (!value || value.version !== 1 || value.engine !== 'sumatra' || value.taskId !== job.id || value.printer !== job.printer ||
    value.sourceSha256 !== job.sha256 || !/^[a-f0-9]{64}$/.test(value.renderedSha256) || value.exitCode !== 0 || value.pages !== 1) return;
  return { version: 1, engine: 'sumatra', taskId: value.taskId, printer: value.printer, sourceSha256: value.sourceSha256, renderedSha256: value.renderedSha256, exitCode: 0, pages: 1 };
}
/** Submission acknowledgement, not a claim that a physical sheet left the printer. */
export function windowsSpoolReceipt(input: unknown, job: { id: string; printer: string }): WindowsSpoolReceipt | undefined {
  const value = input as WindowsSpoolReceipt;
  if (!value || value.version !== 1 || !Number.isSafeInteger(value.jobId) || value.jobId < 1 || value.jobId > 2147483647 ||
    value.printer !== job.printer || value.document !== 'GB-' + job.id || value.pages !== 1 ||
    !Number.isSafeInteger(value.queueStatus) || value.queueStatus < 0 || value.queueStatus > 0xffffffff || (value.queueStatus & 0xf67)) return;
  return { version: 1, jobId: value.jobId, printer: value.printer, document: value.document, pages: 1, queueStatus: value.queueStatus };
}
