import type { Firestore, Transaction } from 'firebase-admin/firestore';
import { assertManualMinimumPages, manualLabelUnitCount, type ManualLabelLink } from '../lib/workshopManualOrders.js';
import { OperationsError } from '../lib/operations.js';

/** Recheck the source in the same transaction that publishes the work. */
export async function checkManualLabel(db: Firestore, link: ManualLabelLink, tx?: Transaction, pageCount?: number) {
  const headerRef = db.collection('_staffLabelImports').doc(link.importId);
  const pageRef = headerRef.collection('versions').doc(link.revision).collection('pages').doc(String(link.number));
  const [header, page] = await Promise.all(tx ? [tx.get(headerRef), tx.get(pageRef)] : [headerRef.get(), pageRef.get()]);
  const h = header.data(), p = page.data();
  if (h?.state !== 'ready' || h.closedAt || h.revision !== link.revision || p?.state !== 'ready' ||
    p.excluded || p.label?.tracking?.barcode !== link.barcode)
    throw new OperationsError('A etiqueta foi excluída, expirou ou mudou. Atualize os pedidos manuais antes de continuar.', 409);
  const count = manualLabelUnitCount(p.label);
  if (count === null) throw new OperationsError('Quantidade da etiqueta indisponível. Releia a quantidade do PDF antes de editar.', 409);
  if (link.unitCount !== undefined && link.unitCount !== count)
    throw new OperationsError('A quantidade da etiqueta mudou. Abra novamente a edição do pedido manual.', 409);
  if (pageCount !== undefined) {
    try { assertManualMinimumPages(count, pageCount); }
    catch (error) { throw new OperationsError((error as Error).message, 409); }
  }
  return count;
}
