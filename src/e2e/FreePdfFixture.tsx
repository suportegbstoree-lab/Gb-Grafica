import React from 'react';
import FreePdfEditor from '../components/FreePdfEditor';
import { useStaffPdfFixture } from './StaffPdfFixture';
import type { StaffPdfApi } from '../services/staffPdfService';
const fonts = [{ id: 'arial', nome: 'Arial', cssFamily: 'Arial, sans-serif', ativo: true }, { id: 'georgia', nome: 'Georgia', cssFamily: 'Georgia, serif', ativo: true }];
export default function FreePdfFixture() {
  const { api: library } = useStaffPdfFixture(false, true);
  const api = React.useMemo<StaffPdfApi>(() => ({ ...library, async generateFree(freePdf, pdf, requestId) {
    const post = async (path: string, body: object) => {
      const response = await fetch('/__e2e/documents' + path, { method: 'POST', headers: { 'content-type': 'application/json', Authorization: 'Bearer e2e-documents', 'X-E2E-Role': 'administrator' }, body: JSON.stringify(body) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error); return data;
    };
    const created = await post('', { freePdf, requestId });
    if (created.document.status === 'ready') return created.document;
    if (!created.uploadExists) await fetch('/__e2e/staff-upload/' + created.document.id, { method: 'POST', headers: { 'content-type': 'application/pdf' }, body: pdf });
    return (await post('/' + created.document.id + '/finalize', {})).document;
  } }), [library]);
  const owner = new URLSearchParams(location.search).get('owner') || 'free-pdf-fixture';
  return <main className="admin-controls min-h-screen bg-[#0b0b0d] p-4 text-white sm:p-6"><FreePdfEditor api={api} fonts={fonts} owner={owner} /></main>;
}
