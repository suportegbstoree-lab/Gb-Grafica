import type { Firestore, Transaction } from 'firebase-admin/firestore';
import { createHash } from 'node:crypto';
import { UNCATEGORIZED_PDFS } from '../lib/staffPdfCategory.js';
import type { StaffPdfBase } from '../lib/staffPdf.js';
import { isTemplatePath } from '../lib/pdfTemplate.js';
import type { WorksheetLibrary } from '../lib/workshopWorksheet.js';
const libraryId = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 32);
export function catalogPdfBase(productId: string, t: any): StaffPdfBase {
  return {
    id: `catalog_${productId}_${t.id}`,
    name: t.name,
    initialLetters: Object.keys(t.alphabet?.letters || {}),
    initialFolderName: t.alphabet?.folderName,
    initialSizePercent: t.alphabet?.sizePercent,
    pageCount: t.pages.length,
    pages: [],
    source: "catalog",
    category: "Produtos",
    productId,
    templateId: t.id,
    revision: libraryId(
      JSON.stringify([t.path, t.name, t.pages, t.alphabet || null]),
    ),
  };
}

export async function readWorksheetLibrary(db: Firestore, tx?: Transaction, includeBindings = true): Promise<WorksheetLibrary> {
  const baseQuery = db.collection('_staffPdfBases').where('status', '==', 'ready').limit(501);
  const layoutQuery = db.collection('_staffPdfLayouts').where('enabled', '==', true).limit(1001);
  const productQuery = db.collection('anuncios').limit(501);
  const bindingQuery = includeBindings ? db.collection("_staffLabelBaseBindings").select("identity", "baseId") : undefined;
  const [bases, layouts, products, bindings] = await Promise.all([
    tx ? tx.get(baseQuery) : baseQuery.get(),
    tx ? tx.get(layoutQuery) : layoutQuery.get(),
    tx ? tx.get(productQuery) : productQuery.get(),
    bindingQuery ? (tx ? tx.get(bindingQuery) : bindingQuery.get()) : undefined,
  ]);
      const internal = bases.docs.slice(0, 500).map((d) => {
        const b = d.data();
        return {
          id: d.id,
          name: b.displayName ?? b.name,
          ...(b.displayName && b.displayName !== b.name
            ? { sourceName: b.name }
            : {}),
          initialLetters: Object.keys(b.alphabet?.letters || {}),
          initialFolderName:
            b.alphabet?.sourceFolderName ?? b.alphabet?.folderName,
          initialSizePercent: b.alphabet?.sizePercent,
          category: b.category || UNCATEGORIZED_PDFS,
          pageCount: b.pageCount,
          pages: b.pages,
          revision: b.revision,
          source: "internal",
        };
      });
      const catalog = products.docs
        .slice(0, 500)
        .flatMap((d) =>
          (d.data().modelosPdf || [])
            .filter((t: any) => isTemplatePath(t.path, d.id))
            .map((t: any) => catalogPdfBase(d.id, t)),
        );
  return {
        ...(bindings ? { bindings: Object.fromEntries(bindings.docs.flatMap(doc => {
          const { identity, baseId } = doc.data();
          return typeof identity === 'string' && (typeof baseId === 'string' && baseId || baseId === null) ? [[identity, baseId]] : [];
        })) } : {}),
        bases: [...internal, ...catalog] as StaffPdfBase[],
        layouts: layouts.docs.slice(0, 1000).map((d) => ({
          id: d.id,
          name: d.data().name,
          revision: d.data().revision,
          ...(d.data().previousNames ? { previousNames: d.data().previousNames } : {}),
          layout: d.data().layout,
        })),
        truncated:
          bases.size > 500 || layouts.size > 1000 || products.size > 500,
  };
}
