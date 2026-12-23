import React from 'react';
import { Eye, EyeOff } from 'lucide-react';

export default function PasswordInput({ value, onChange, id, autoComplete, disabled, minLength, describedBy }: {
  value: string; onChange: (value: string) => void; id: string;
  autoComplete: 'new-password' | 'current-password'; disabled?: boolean; minLength?: number; describedBy?: string;
}) {
  const [visible, setVisible] = React.useState(false);
  return <div className="relative">
    <input id={id} className="ui-field w-full !pr-12" type={visible ? 'text' : 'password'} autoComplete={autoComplete}
      aria-describedby={describedBy} required maxLength={4096} minLength={minLength} value={value} onChange={e => onChange(e.target.value)} disabled={disabled} />
    <button type="button" aria-label={visible ? 'Ocultar senha' : 'Mostrar senha'} aria-pressed={visible} onClick={() => setVisible(value => !value)}
      disabled={disabled} className="absolute right-1 top-1/2 flex size-10 -translate-y-1/2 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100 focus-visible:outline">
      {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
    </button>
  </div>;
}
