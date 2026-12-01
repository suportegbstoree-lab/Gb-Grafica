import type { Firestore, Transaction } from 'firebase-admin/firestore';
import type { ManualLabelLink } from '../lib/workshopManualOrders.js';
import { OperationsError } from '../lib/operations.js';

/** Recheck the source in the same transaction that publishes the work. */
export async function checkManualLabel(db: Firestore, link: ManualLabelLink, tx?: Transaction) {
  const headerRef = db.collection('_staffLabelImports').doc(link.importId);
  const pageRef = headerRef.collection('versions').doc(link.revision).collection('pages').doc(String(link.number));
  const [header, page] = await Promise.all(tx ? [tx.get(headerRef), tx.get(pageRef)] : [headerRef.get(), pageRef.get()]);
  const h = header.data(), p = page.data();
  if (h?.state !== 'ready' || h.revision !== link.revision || p?.state !== 'ready' ||
    p.excluded || p.label?.tracking?.barcode !== link.barcode)
    throw new OperationsError('A etiqueta foi excluída, expirou ou mudou. Atualize os pedidos manuais antes de continuar.', 409);
}
