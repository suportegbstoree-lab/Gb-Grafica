import React from 'react';
import type { CheckoutApi } from '../lib/workshopCheckout';
import type { LabelReference } from '../lib/staffLabelTracking';
import { readStaffPdf } from '../services/staffPdfRequest';
import { staffPdfPreviewPage } from '../services/pdfPreview';
import EditorModal from './EditorModal';
/** Read-only preview in the checkout; printing still goes through the verified agent flow. */
export default function CheckoutLabelPreview({ api, sessionId, label, onClose }: {
  api: CheckoutApi; sessionId: string; label: LabelReference; onClose: () => void;
}) {
  const [image, setImage] = React.useState(''), [error, setError] = React.useState('');
  React.useEffect(() => {
    const controller = new AbortController(); let objectUrl = '';
    void (async () => {
      const { url } = await api.preview(sessionId, label);
      const pdf = await readStaffPdf(url, controller.signal);
      const page = await staffPdfPreviewPage(pdf);
      if (!controller.signal.aborted) { objectUrl = URL.createObjectURL(page); setImage(objectUrl); }
    })().catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [api, sessionId, label]);
  return <EditorModal title="Etiqueta em conferência" wide closeLabel="Fechar etiqueta em conferência" doneLabel="Voltar à conferência" footerText={label.name + ' · Página ' + label.number} onClose={onClose}>
    {error ? <p role="alert" className="text-red-200">{error}</p> : image ? <img src={image} alt="Etiqueta do pedido em conferência" className="mx-auto max-w-full bg-white" /> : <p role="status">Carregando etiqueta…</p>}
  </EditorModal>;
}
