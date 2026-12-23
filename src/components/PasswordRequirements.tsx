import { Check, Circle } from 'lucide-react';
import { passwordRequirements } from '../lib/passwordPolicy';

export default function PasswordRequirements({ password, id }: { password: string; id?: string }) {
  const requirements = passwordRequirements(password);
  const count = requirements.filter(item => item.met).length;
  return <div id={id} className="space-y-2 rounded-xl border border-gray-200 bg-gray-50 p-3 text-xs">
    <div className="flex items-center justify-between gap-2">
      <strong className="text-gray-700">Requisitos da senha</strong>
      <span className={count === requirements.length ? 'text-green-700 font-semibold' : 'text-gray-600'} aria-live="polite">{count} de {requirements.length} atendidos</span>
    </div>
    <div className="grid grid-cols-5 gap-1" aria-hidden="true">
      {requirements.map((item, index) => <span key={item.id} className={`h-1 rounded-full ${index < count ? 'bg-green-600' : 'bg-gray-300'}`} />)}
    </div>
    <ul className="space-y-1">
      {requirements.map(item => <li key={item.id} className={`flex items-center gap-2 ${item.met ? 'text-green-700' : 'text-gray-600'}`}>
        {item.met ? <Check size={14} aria-hidden="true" className="shrink-0" /> : <Circle size={12} aria-hidden="true" className="shrink-0" />}
        <span className="sr-only">{item.met ? 'Atendido: ' : 'Pendente: '}</span>{item.label}
      </li>)}
    </ul>
  </div>;
}
