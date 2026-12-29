import { pruneFreePdfAssets, type FreePdfProject } from './freePdf.js';
import { STAFF_PDF_MAX_PAGES } from './staffPdf.js';
import { assertManualMinimumPages } from './workshopManualOrders.js';

/** Split a single shipping label's art into independent physical units. Old
 * projects used consecutive cover/back pairs, with extra pages at the end. */
export function splitManualWorkstations(project: FreePdfProject, units: number): FreePdfProject[] {
  assertManualMinimumPages(units, project.pages.length);
  const { manualUnitPages, ...base } = project;
  const counts = manualUnitPages?.length === units && manualUnitPages.every(count => Number.isSafeInteger(count) && count >= 2) &&
    manualUnitPages.reduce((sum, count) => sum + count, 0) === project.pages.length
    ? manualUnitPages : Array.from({ length: units }, (_, index) => index === units - 1 ? project.pages.length - index * 2 : 2);
  let offset = 0;
  return counts.map(count => {
    const pages = project.pages.slice(offset, offset += count);
    return pruneFreePdfAssets({ ...base, pages });
  });
}

/** Only join stations that belong to the SAME label. Preserve per-unit
 * boundaries in saved projects/queue exports; each unit must have two pages. */
export function joinManualWorkstations(units: readonly FreePdfProject[]): FreePdfProject {
  if (!units.length || units.some(unit => unit.pages.length < 2)) throw new Error('Cada pedido precisa de capa e contracapa.');
  const pageCount = units.reduce((sum, unit) => sum + unit.pages.length, 0);
  if (pageCount > STAFF_PDF_MAX_PAGES) throw new Error(`O pedido exige mais de ${STAFF_PDF_MAX_PAGES} páginas. Remova apenas páginas extras.`);
  const { manualUnitPages: _old, ...first } = units[0];
  const assets: FreePdfProject['assets'] = {}, sources: FreePdfProject['sources'] = {};
  const ids = new Set<string>();
  const unique = (id: string) => { const next = ids.has(id) ? crypto.randomUUID() : id; ids.add(next); return next; };
  const pages = units.flatMap(unit => {
    const assetIds = new Map<string, string>(), sourceIds = new Map<string, string>();
    for (const [id, asset] of Object.entries(unit.assets)) {
      const next = assets[id] && assets[id] !== asset ? crypto.randomUUID() : id;
      assets[next] = next === id ? asset : { ...asset, id: next }; assetIds.set(id, next);
    }
    for (const [id, source] of Object.entries(unit.sources)) {
      const next = sources[id] && sources[id] !== source ? crypto.randomUUID() : id;
      sources[next] = next === id ? source : { ...source, id: next }; sourceIds.set(id, next);
    }
    return unit.pages.map(page => ({ ...page, id: unique(page.id), ...(page.sourceId ? { sourceId: sourceIds.get(page.sourceId)! } : {}), layers: page.layers.map(layer => {
      const id = unique(layer.id);
      if (layer.type === 'text') return { ...layer, id, line: { ...layer.line, id } };
      if (layer.type === 'image') return { ...layer, id, assetId: assetIds.get(layer.assetId)! };
      return { ...layer, id };
    }) }));
  });
  return { ...first, pages, manualUnitPages: units.map(unit => unit.pages.length), assets, sources };
}
