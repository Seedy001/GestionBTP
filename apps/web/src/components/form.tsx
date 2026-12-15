import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';
import { useId } from 'react';

export const inputClass =
  'mt-1 block min-h-14 w-full rounded-xl border-2 border-ink bg-paper px-4 text-lg font-semibold disabled:border-line disabled:text-muted';

interface FieldProps {
  label: string;
  hint?: ReactNode;
  error?: string | null;
}

/** Champ de saisie avec son libellé, son aide et son erreur, reliés pour les lecteurs d'écran. */
export function TextField({
  label,
  hint,
  error,
  ...rest
}: FieldProps & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="text-base font-bold">
        {label}
      </label>
      <input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={hint || error ? `${id}-help` : undefined}
        className={inputClass}
        {...rest}
      />
      {(hint || error) && (
        <p
          id={`${id}-help`}
          className={`mt-1 text-sm ${error ? 'font-semibold text-danger' : 'text-muted'}`}
        >
          {error ?? hint}
        </p>
      )}
    </div>
  );
}

export function SelectField({
  label,
  hint,
  error,
  children,
  ...rest
}: FieldProps & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="text-base font-bold">
        {label}
      </label>
      <select
        id={id}
        aria-describedby={hint || error ? `${id}-help` : undefined}
        className={inputClass}
        {...rest}
      >
        {children}
      </select>
      {(hint || error) && (
        <p
          id={`${id}-help`}
          className={`mt-1 text-sm ${error ? 'font-semibold text-danger' : 'text-muted'}`}
        >
          {error ?? hint}
        </p>
      )}
    </div>
  );
}

/** Case à cocher large (zone d'appui de 56 px). */
export function CheckRow({
  checked,
  onChange,
  children,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className="flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border-2 border-line bg-paper px-4 has-checked:border-ink has-focus-visible:outline-3 has-focus-visible:outline-ink">
      <input
        type="checkbox"
        className="size-6 shrink-0 accent-ink"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="text-base font-semibold">{children}</span>
    </label>
  );
}

export function Alert({
  tone = 'danger',
  children,
}: {
  tone?: 'danger' | 'warn' | 'ok';
  children: ReactNode;
}) {
  const styles = {
    danger: 'bg-danger-soft text-danger',
    warn: 'bg-warn-soft text-ink',
    ok: 'bg-ok-soft text-ink',
  } as const;
  return (
    <p
      role={tone === 'ok' ? 'status' : 'alert'}
      className={`rounded-xl p-3 text-base font-semibold ${styles[tone]}`}
    >
      {children}
    </p>
  );
}

/** Lit un montant saisi en FCFA : chiffres seulement (les espaces de milliers sont tolérés). */
export function parseAmount(value: string): number | null {
  const digits = value.replace(/[\s\u00a0\u202f.]/g, '');
  if (digits === '') return null;
  if (!/^\d+$/.test(digits)) return Number.NaN;
  return Number(digits);
}
