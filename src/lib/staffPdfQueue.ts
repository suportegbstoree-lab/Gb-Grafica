import type { FreePdfManifest, FreePdfProject } from './freePdf.js';
import type { StaffPdfBase, StaffPdfJob, StaffPdfLine } from './staffPdf.js';
import type { StaffPdfCompoundMarker } from './staffPdfCompound.js';
import type { StaffPdfMarketplace } from './staffPdfMarketplace.js';
import type { StaffPdfCsvOrder } from '../components/StaffPdfCsvImport';

export interface PreparedManualPdf { pdf: Blob; project: FreePdfProject; manifest: FreePdfManifest; rendered?: boolean }
interface QueueCommon {
  id: string; requestId: string; original?: Blob; fitMargin: number; useBarcodeDefault?: boolean;
  batchId?: string; batchPlan?: { requestId: string; name?: string };
  csvRow?: StaffPdfCsvOrder['csvRow']; csvWarning?: string;
  status: 'queued' | 'processing' | 'ready' | 'error'; error?: string; reference?: string;
}
export interface TemplateQueueItem extends QueueCommon { kind?: 'template'; job: StaffPdfJob; base: StaffPdfBase }
export interface ManualQueueItem extends QueueCommon {
  kind: 'manual'; manual: PreparedManualPdf; csvRow?: never; csvWarning?: never;
  job: { kind: 'manual'; outputName: string; barcode: string; lines: StaffPdfLine[];
    marketplace?: StaffPdfMarketplace; compoundMarker?: StaffPdfCompoundMarker; marketplaceMarker?: StaffPdfCompoundMarker; allowEmptyText?: false };
}
export type StaffPdfQueueItem = TemplateQueueItem | ManualQueueItem;
export const isManualQueueItem = (item: StaffPdfQueueItem): item is ManualQueueItem => item.kind === 'manual';
export const isTemplateQueueItem = (item: StaffPdfQueueItem): item is TemplateQueueItem => item.kind !== 'manual';
