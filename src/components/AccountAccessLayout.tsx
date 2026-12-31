import type { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';
import { StoreThemeControl } from './StoreTheme';

/** Same branding and controls as the storefront and transactional emails. */
export default function AccountAccessLayout({ children }: { children: ReactNode }) {
  return <main className="store-shell min-h-screen bg-gray-50 font-sans text-gray-900">
    <div className="h-2 bg-[#d14d8c]" />
    <div className="mx-auto flex max-w-lg flex-wrap items-center justify-between gap-2 px-4 pt-5 sm:pt-8">
      <Link to="/" className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-pink-600"><ArrowLeft size={16} aria-hidden="true" /> Voltar para a loja</Link>
      <StoreThemeControl />
    </div>
    <div className="mx-auto max-w-lg px-4 pb-8 pt-3 sm:pt-6">
      <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        <img src="/email/gb-grafica-banner.png" alt="GB Gráfica" className="block h-auto w-full bg-black" width={1199} height={310} referrerPolicy="no-referrer" />
        <div className="space-y-5 p-5 sm:p-8">{children}</div>
      </section>
      <p className="mt-5 text-center text-xs text-gray-600">Precisa de ajuda? <a className="font-semibold text-pink-600 underline" href="mailto:suporte@gblgrafica.com.br">suporte@gblgrafica.com.br</a></p>
    </div>
  </main>;
}
