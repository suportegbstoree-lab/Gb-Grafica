export interface WindowsSpoolReceipt {
  version: 1; jobId: number; printer: string; document: string; pages: 1; queueStatus: number;
}
/** Submission acknowledgement, not a claim that a physical sheet left the printer. */
export function windowsSpoolReceipt(input: unknown, job: { id: string; printer: string }): WindowsSpoolReceipt | undefined {
  const value = input as WindowsSpoolReceipt;
  if (!value || value.version !== 1 || !Number.isSafeInteger(value.jobId) || value.jobId < 1 || value.jobId > 2147483647 ||
    value.printer !== job.printer || value.document !== 'GB-' + job.id || value.pages !== 1 ||
    !Number.isSafeInteger(value.queueStatus) || value.queueStatus < 0 || value.queueStatus > 0xffffffff || (value.queueStatus & 0xf67)) return;
  return { version: 1, jobId: value.jobId, printer: value.printer, document: value.document, pages: 1, queueStatus: value.queueStatus };
}
