import type { Firestore } from 'firebase-admin/firestore';
import { OperationsError } from '../lib/operations.js';
import { labelBarcode, type LabelMatches } from '../lib/staffLabelTracking.js';
import type { LabelProduct } from '../lib/staffLabelImport.js';
import { PRODUCTION_EVENTS } from '../lib/workshopProduction.js';
import { MANUAL_DESIGN_SIGNAL } from '../lib/workshopManualMetrics.js';

type ActiveIndex = { codes: string[]; matches: LabelMatches; products: Map<string, LabelProduct[]>; withoutTracking: number };
const cache = new WeakMap<Firestore, { revision: unknown; at: number; promise: Promise<ActiveIndex> }>();

/** Current active archive pages are authoritative, not labels copied into an old production record. */
export async function readActiveLabelIndex(db: Firestore): Promise<ActiveIndex> {
  const revision = (await db.collection(PRODUCTION_EVENTS).doc(MANUAL_DESIGN_SIGNAL).get()).data()?.labelsRevision;
  const old = cache.get(db);
  if (revision !== undefined && old?.revision === revision && Date.now() - old.at < 15000) return old.promise;
  const promise = (async () => {
    const headers = await db.collection('_staffLabelImports').where('state', '==', 'ready').select('revision', 'closedAt', 'name').get();
    const open = headers.docs.filter(doc => !doc.data().closedAt);
    if (open.length > 500) throw new OperationsError('Há mais de 500 arquivos de etiquetas ativos. Encerre arquivos anteriores.', 409);
    const matches: LabelMatches = Object.create(null);
    const products = new Map<string, LabelProduct[]>();
    let withoutTracking = 0, total = 0;
    for (let start = 0; start < open.length; start += 8) {
      const group = open.slice(start, start + 8);
      const results = await Promise.all(group.map(doc => doc.ref.collection('versions').doc(doc.data().revision).collection('pages').where('state', '==', 'ready').select('excluded', 'label', 'number').get()));
      results.forEach((pages, i) => {
        const header = group[i], { revision, name } = header.data();
        for (const page of pages.docs) {
          const data = page.data();
          if (data.excluded) continue;
          if (++total > 50000) throw new OperationsError('Encerre arquivos antigos para atualizar a produção.', 409);
          const code = labelBarcode(data.label?.tracking?.barcode ?? '');
          if (!code) { withoutTracking++; continue; }
          const number = Number(data.number ?? page.id);
          if (!Number.isSafeInteger(number) || number < 1) continue;
          (matches[code] ??= []).push({ importId: header.id, revision, number, name: name ?? 'Etiqueta importada' });
          if (!data.label?.issue && Array.isArray(data.label?.products)) {
            const items = data.label.products.filter((p: any) => typeof p?.sku === 'string' && typeof p?.description === 'string' && typeof p?.variation === 'string');
            products.set(code, [...(products.get(code) ?? []), ...items]);
          }
        }
      });
    }
    return { codes: Object.keys(matches), matches, products, withoutTracking };
  })();
  cache.set(db, { revision, at: Date.now(), promise });
  try { return await promise; } catch (error) { if (cache.get(db)?.promise === promise) cache.delete(db); throw error; }
}
