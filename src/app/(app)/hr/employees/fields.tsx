import type { ReactNode } from 'react';

/** A labelled form field. */
export function Field({ label, htmlFor, hint, children, className = '' }: { label: string; htmlFor: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <label className="label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {hint && <p className="mt-1 text-xs text-ink-3">{hint}</p>}
    </div>
  );
}

/** Rupee input as text, so people can type 1,50,000. */
export function RupeeInput({
  id,
  name,
  defaultValue,
  required = false,
  placeholder = '0',
  onInput,
}: {
  id: string;
  name: string;
  defaultValue?: string;
  required?: boolean;
  placeholder?: string;
  onInput?: () => void;
}) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-slate-500" aria-hidden>
        ₹
      </span>
      <input
        id={id}
        name={name}
        inputMode="decimal"
        autoComplete="off"
        className="input pl-7 tabular-nums"
        required={required}
        defaultValue={defaultValue}
        placeholder={placeholder}
        onInput={onInput}
      />
    </div>
  );
}
