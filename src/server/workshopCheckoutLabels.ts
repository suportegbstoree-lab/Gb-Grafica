import { createHash } from 'node:crypto';
import { OperationsError } from '../lib/operations.js';
import type { CheckoutQuantityItem, LabelCheckout } from '../lib/workshopCheckout.js';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const text = (value: unknown) => typeof value === 'string' ? value.normalize('NFKC').trim().replace(/\s+/g, ' ').slice(0, 2000) : '';
/** A duplicate import of the same label does not multiply the order's quantities. */
export function labelCheckoutManifest(label: any): LabelCheckout {
  const products = (Array.isArray(label?.products) ? label.products : []).map((product: any) => ({
    sku: text(product.sku), description: text(product.description), variation: text(product.variation),
    quantity: Number.isSafeInteger(product.quantity) && product.quantity > 0 && product.quantity <= 10000 ? product.quantity : null,
  })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if (products.length > 300) throw new OperationsError('Esta etiqueta tem produtos demais para a conferência.', 409);
  const manifest = hash(JSON.stringify([products, text(label?.issue), text(label?.warning)]));
  const reviewAll = Boolean(label?.issue || label?.warning);
  const items: CheckoutQuantityItem[] = products.length ? products.map((product, index) => ({
    id: hash(JSON.stringify([product.sku, product.description, product.variation, index])),
    groupKey: hash(JSON.stringify([product.sku, product.description, product.variation])),
    ...(product.sku ? { sku: product.sku.slice(0, 160) } : {}),
    title: [product.description || product.sku || 'Produto da etiqueta', product.variation, product.description && product.sku ? 'SKU ' + product.sku : ''].filter(Boolean).join(' · ').slice(0, 500),
    quantity: reviewAll ? null : product.quantity,
  })) : [{ id: hash('unidentified'), title: 'Produtos não identificados na etiqueta — confira o PDF original', quantity: null }];
  const reviewed = items.every(item => item.quantity !== null);
  return { manifest, items, reviewed, units: reviewed ? labelCheckoutUnits(items) : [] };
}
export function labelCheckoutUnits(items: CheckoutQuantityItem[]) {
  if (items.some(item => !Number.isSafeInteger(item.quantity) || item.quantity! < 1 || item.quantity! > 1000) ||
      items.reduce((sum, item) => sum + item.quantity!, 0) > 1000)
    throw new OperationsError('Confira as quantidades: use de 1 a 1.000 unidades, com no máximo 1.000 no pedido.');
  return items.flatMap(item => Array.from({ length: item.quantity! }, (_, index) => ({ id: hash(JSON.stringify([item.id, index])), title: item.title, ...(item.groupKey ? { groupKey: item.groupKey } : {}) })));
}
