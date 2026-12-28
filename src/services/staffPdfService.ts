import { labelBaseBindingsClient } from "./staffLabelBaseBindings";
import type { LabelCategoryApi, LabelCategoryDirectory, LabelArchiveHeader, ImportedLabel } from "../lib/staffLabelImport";
import type { StaffPdfCompoundMarker } from "../lib/staffPdfCompound";
import type { ProductPdfTemplate } from "../lib/pdfTemplate";
import { staffPdfBatchApi } from "./staffPdfBatchService";
import type { StaffPdfBatchApi } from "../lib/staffPdfBatch";
import type { StaffBarcodeSize } from "../lib/staffPdfBarcode";
import { ref, uploadBytesResumable } from "firebase/storage";
import { auth, storage } from "../firebase";
import { uploadStaffPdfBase } from "./staffPdfBaseUpload";
import { excludeLabelPages } from "./staffLabelExclusion";
import { workshopProductionApi } from './workshopProductionService';
import { manualOrdersClient } from './staffManualOrders';
import type { StaffManualOrdersApi } from '../lib/workshopManualOrders';
import type { WorkshopProductionApi } from '../lib/workshopProduction';
import { workshopCheckoutApi } from './workshopCheckoutService';
import type { CheckoutApi } from '../lib/workshopCheckout';
import {
  STAFF_DOCUMENT_MAX_BYTES,
  staffDocumentPath,
} from "../lib/staffDocument";
import {
  staffPdfSourceName,
  type StaffPdfBase,
  type StaffPdfLayout,
  type StaffPdfLayoutView,
  type StaffPdfJob,
} from "../lib/staffPdf";
import type { StaffDocumentView } from "./staffDocumentService";
import {
  firstInitial,
  matchingAlphabetName,
  readAlphabetFiles,
  validDecorativePngHeader,
  type DecorativeInitial,
} from "../lib/decorativeInitial";
export interface StaffPdfLibrary {
  bases: StaffPdfBase[];
  layouts: StaffPdfLayoutView[];
  truncated: boolean;
  pendingUploads?: Array<{ id: string; name: string }>;
  barcodeDefault?: StaffBarcodeSize;
  compoundMarker?: StaffPdfCompoundMarker;
  packingMarker?: StaffPdfCompoundMarker;
}
export interface StaffPdfApi {
  manualOrders?: StaffManualOrdersApi;
  generateFree?(manifest: import('../lib/freePdf').FreePdfManifest, pdf: Blob, requestId: string): Promise<StaffDocumentView>;
  checkout?: CheckoutApi;
  production?: WorkshopProductionApi;
  labelCategories?: LabelCategoryApi;
  batches?: StaffPdfBatchApi;
  list(): Promise<StaffPdfLibrary>;
  saveCompoundMarker(marker: StaffPdfCompoundMarker): Promise<void>;
  savePackingMarker(marker: StaffPdfCompoundMarker): Promise<void>;
  saveBarcodeDefault(size: StaffBarcodeSize): Promise<StaffBarcodeSize>;
  baseFile(id: string): Promise<Blob>;
  prepareProductCopy(
    productId: string,
    base: Pick<StaffPdfBase, "id" | "revision">,
  ): Promise<{
    template: ProductPdfTemplate;
    assets: Array<{ path: string; url: string }>;
    sourceUrl?: string;
  }>;
  uploadBase(
    file: File,
    requestId: string,
    replacement?: Pick<StaffPdfBase, "id" | "name" | "sourceName" | "revision" | "category">,
    category?: string,
  ): Promise<string>;
  renameBase(base: Pick<StaffPdfBase, "id" | "name" | "revision">, name: string): Promise<void>;
  deleteBase(id: string): Promise<void>;
  saveLayout(
    name: string,
    layout: StaffPdfLayout,
    revision?: string,
    id?: string,
  ): Promise<void>;
  deleteLayout(id: string, revision: string): Promise<void>;
  importLayouts(
    templates: unknown,
  ): Promise<{ created: number; skipped: number }>;
  initial(id: string, text: string): Promise<DecorativeInitial | undefined>;
  uploadAlphabet(
    base: Pick<StaffPdfBase, "id" | "name" | "sourceName"> &
      Partial<Pick<StaffPdfBase, "revision">>,
    files: File[],
    progress?: (completed: number, total: number) => void,
    mold?: Pick<StaffPdfLayoutView, "id" | "name" | "previousNames">,
  ): Promise<void>;
  generate(
    job: StaffPdfJob,
    pdf: Blob,
    requestId: string,
  ): Promise<StaffDocumentView>;
}
export { staffPdfRequest, readStaffPdf } from "./staffPdfRequest";
import { staffPdfRequest, readStaffPdf } from "./staffPdfRequest";

export function labelCategoryClient(
  request: (path: string, body: unknown) => Promise<any>,
  onExcluded?: () => Promise<void>,
): LabelCategoryApi {
  async function call(action: string, body: object) {
    const path = "/label-categories/archive/" + action;
    try {
      return await request(path, body);
    } catch (error) {
      if ((error as { status?: number }).status !== 429) throw error;
      await new Promise((resolve) => setTimeout(resolve, 61_000));
      return request(path, body);
    }
  }
  return {
    retention: {
      read:()=>request("/label-categories/retention/read",{}),
      save:(retentionDays,expectedVersion)=>request("/label-categories/retention/save",{retentionDays,expectedVersion}),
    },
    async matchBarcodes(codes) {
      const matches = {};
      const unique = [...new Set(codes)];
      for(let start=0;start<unique.length;start+=120) {
        const group = unique.slice(start,start+120);
        const batches = Array.from({length:Math.ceil(group.length/30)},(_,i)=>group.slice(i*30,i*30+30));
        Object.assign(matches,...await Promise.all(batches.map(codes=>request("/label-categories/match-barcodes",{codes}))));
      }
      return matches;
    },
    baseBindings: labelBaseBindingsClient(request),
    archive: {
      lifecycle:(ref,expectedVersion,change)=>call("lifecycle",{...ref,expectedVersion,...change}),
      history:()=>call("history",{}),
      indexTracking: (ref,pages)=>call("tracking",{...ref,pages}),
      completeTracking: ref=>call("tracking-complete",ref),
      async list() {
        const headers: LabelArchiveHeader[] = [];
        for (;;) {
          const next: LabelArchiveHeader[] = await call("list", { after: headers.at(-1)?.id });
          headers.push(...next);
          if (next.length < 100) return headers;
        }
      },
      async read(ref) {
        const pages: ImportedLabel[] = [];
        let after = 0;
        for (;;) {
          const data = await call("read", { ...ref, after });
          pages.push(...data.pages);
          if (data.after === null) return pages;
          after = data.after;
        }
      },
      begin: (id, name, total) => call("begin", { id, name, total }),
      upload: (ref, pages) => call("upload/pages", { ...ref, pages }),
      part: (ref, number, part, data) => call("upload/part", { ...ref, number, part, data }),
      identify: (ref, number, products) => call("identify", { ...ref, number, products }),
      reparse: (ref, pages) => call("reparse", { ...ref, pages }),
      confirm: (ref) => call("confirm", ref),
      links: (ref, numbers) => call("links", { ...ref, numbers }),
      exclude: async (ref, numbers) => {
        const result = await excludeLabelPages(body => request("/label-categories/archive/exclude", body), ref, numbers);
        // The browser may finish this after releasing the UI. The durable receipt is retried by the live panel too.
        if (onExcluded) void Promise.resolve().then(onExcluded).catch(() => undefined);
        return result;
      },
      async export(ref, kind) {
        let version: number | undefined;
        for (;;) {
          const reply = await call("export", { ...ref, kind, version });
          if (reply.url) return { url: reply.url, count: reply.count };
          version = reply.version;
        }
      },
      async remove(ref, number) {
        while (!(await call("remove", { ...ref, number })).done) {
          /* next group of labels */
        }
      },
    },
    rename: (id, expectedName, name) => request("/label-categories/rename", { id, expectedName, name }),
    remove: (id, expectedName) => request("/label-categories/remove", { id, expectedName }),
    async lookup(keys) {
      const result: LabelCategoryDirectory = { categories: [], assignments: {} };
      for (let start = 0; start === 0 || start < keys.length; start += 300) {
        const reply = await request("/label-categories/lookup", {
          keys: keys.slice(start, start + 300),
          includeCategories: start === 0,
        });
        if (start === 0) result.categories = reply.categories;
        Object.assign(result.assignments, reply.assignments);
      }
      return result;
    },
    create: (name) => request("/label-categories/create", { name }),
    assign: (key, categoryId) => request("/label-categories/assign", { key, categoryId }),
  };
}

export const staffPdfApi: StaffPdfApi = {
  manualOrders: manualOrdersClient(),
  checkout: workshopCheckoutApi,
  production: workshopProductionApi,
  labelCategories: labelCategoryClient(staffPdfRequest, () => workshopProductionApi.reconcile()),
  saveCompoundMarker: (marker) => staffPdfRequest("/compound-marker", { marker }),
  savePackingMarker: (marker) => staffPdfRequest("/packing-marker", { marker }),
  batches: staffPdfBatchApi,
  list: () => staffPdfRequest(""),
  saveBarcodeDefault: async (size) =>
    (await staffPdfRequest("/barcode-default", { size })).barcodeDefault,
  baseFile: async (id) =>
    readStaffPdf(
      (await staffPdfRequest(`/bases/${encodeURIComponent(id)}/file`)).url,
    ),
  prepareProductCopy: (productId, base) =>
    staffPdfRequest(`/bases/${encodeURIComponent(base.id)}/product-copy`, {
      productId,
      baseRevision: base.revision,
    }),
  uploadBase: async (file, requestId, replacement, category) => {
    if (!auth.currentUser) throw new Error("Entre novamente.");
    return uploadStaffPdfBase(file, requestId, replacement, category, staffPdfRequest);
  },
  renameBase: async (base, name) => {
    await staffPdfRequest(`/bases/${encodeURIComponent(base.id)}/rename`, {
      name,
      expectedName: base.name,
      baseRevision: base.revision,
    });
  },
  deleteBase: async (id) => {
    await staffPdfRequest(`/bases/${id}/delete`, {});
  },
  saveLayout: async (name, layout, revision, id) => {
    await staffPdfRequest("/layouts", { name, layout, revision, id });
  },
  deleteLayout: async (id, revision) => {
    await staffPdfRequest(`/layouts/${id}/delete`, { revision });
  },
  importLayouts: (templates) =>
    staffPdfRequest("/layouts/import", { templates }),
  initial: async (id, text) => {
    const letter = firstInitial(text);
    if (!letter) return undefined;
    const data = await staffPdfRequest(
      `/bases/${encodeURIComponent(id)}/initial?letter=${encodeURIComponent(letter)}`,
    );
    if (!data.url) return undefined;
    const response = await fetch(data.url, {
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(60000),
    });
    if (
      !response.ok ||
      response.headers.get("content-type")?.split(";")[0] !== "image/png" ||
      !response.body
    )
      throw new Error("Não foi possível carregar a inicial.");
    const parts: Uint8Array<ArrayBuffer>[] = [],
      reader = response.body.getReader();
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > STAFF_DOCUMENT_MAX_BYTES)
          throw new Error("Inicial maior que 50 MB.");
        parts.push(new Uint8Array(value));
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
    return {
      source: new Blob(parts, { type: "image/png" }),
      sizePercent: data.sizePercent,
    };
  },
  uploadAlphabet: async (base, files, progress, mold) => {
    const user = auth.currentUser;
    if (!user) throw new Error("Entre novamente.");
    const sourceName = staffPdfSourceName(base);
    const names = mold ? [mold.name, sourceName, ...(mold.previousNames ?? [])] : [sourceName];
    const parsed = readAlphabetFiles(files, names),
      letters: Record<string, { path: string }> = {};
    for (const { file } of parsed.letters) {
      const header = new Uint8Array(await file.slice(0, 33).arrayBuffer());
      if (!validDecorativePngHeader(header))
        throw new Error(
          `“${file.name}” tem cabeçalho PNG inválido ou excede as dimensões permitidas.`,
        );
    }
    const { uploadBatch } = await import("../lib/uploadBatch");
    const rollback = (path: string) =>
      staffPdfRequest(`/bases/${base.id}/alphabet-upload/delete`, { path });
    progress?.(0, parsed.letters.length);
    const uploaded = await uploadBatch(
      parsed.letters,
      async ({ file, letter }) => {
        const path = `staff-pdf-bases/${base.id}/letters/${crypto.randomUUID().replaceAll("-", "")}.png`;
        try {
          await uploadBytesResumable(ref(storage, path), file, {
            contentType: "image/png",
            customMetadata: { uploadedBy: user.uid },
          });
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          throw new Error(
            `Falha ao enviar “${file.name}” ao Storage. ${detail}`,
          );
        }
        letters[letter] = { path };
        return path;
      },
      { concurrency: 3, rollback, progress },
    );
    try {
      await staffPdfRequest(`/bases/${base.id}/alphabet`, {
        folderName: parsed.folderName,
        ...(base.revision ? { baseRevision: base.revision } : {}),
        ...(!matchingAlphabetName(sourceName, parsed.folderName) && mold
          ? { layoutId: mold.id }
          : {}),
        letters,
      });
    } catch (e) {
      await Promise.allSettled(uploaded.map(rollback));
      throw e;
    }
  },
  generateFree: async (freePdf, pdf, requestId) => uploadGeneratedPdf({ freePdf }, pdf, requestId),
  generate: async (staffJob, pdf, requestId) => uploadGeneratedPdf({ staffJob }, pdf, requestId),
};
async function uploadGeneratedPdf(mode: object, pdf: Blob, requestId: string): Promise<StaffDocumentView> {
    const user = auth.currentUser;
    if (!user) throw new Error("Entre novamente.");
    if (
      pdf.type !== "application/pdf" ||
      pdf.size < 8 ||
      pdf.size > STAFF_DOCUMENT_MAX_BYTES
    )
      throw new Error("O PDF gerado excede o limite permitido.");
    const created = await staffPdfRequest("", { ...mode, requestId }, true);
    if (created.document.status === "ready") return created.document;
    if (created.path !== staffDocumentPath(user.uid, created.document.id, true))
      throw new Error("Destino inválido.");
    if (!created.uploadExists)
      await uploadBytesResumable(ref(storage, created.path), pdf, {
        contentType: "application/pdf",
        customMetadata: {
          ownerId: user.uid,
          documentId: created.document.id,
          kind: "staff-document",
        },
      });
    return (await staffPdfRequest(`/${created.document.id}/finalize`, {}, true))
      .document;
}
