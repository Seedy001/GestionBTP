import type { LucideIcon } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

const VARIANTS = {
  primary: 'bg-ink text-white active:bg-ink-soft disabled:bg-line disabled:text-muted',
  secondary:
    'bg-paper text-ink border-2 border-ink active:bg-surface disabled:border-line disabled:text-muted',
  danger: 'bg-danger text-white active:opacity-90 disabled:bg-line disabled:text-muted',
} as const;

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof VARIANTS;
  icon?: LucideIcon;
}

/** Bouton large (56 px de haut, au-delà des 48 px requis) : utilisable avec des gants ou en marchant. */
export function Button({
  variant = 'primary',
  icon: IconComponent,
  children,
  className = '',
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      className={`flex min-h-14 w-full items-center justify-center gap-2 rounded-xl px-5 text-lg font-bold ${VARIANTS[variant]} ${className}`}
    >
      {IconComponent && (
        <IconComponent aria-hidden="true" className="size-6 shrink-0" strokeWidth={2.5} />
      )}
      {children}
    </button>
  );
}

export function PageTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-4 flex items-end justify-between gap-3">
      <h1 className="text-2xl font-extrabold tracking-tight">{children}</h1>
      {aside && <div className="text-base font-semibold text-muted">{aside}</div>}
    </div>
  );
}

/** État vide utile : dit ce qui manque et ce qu'il faut faire. */
export function EmptyState({
  icon: IconComponent,
  title,
  children,
}: {
  icon: LucideIcon;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="rounded-2xl border-2 border-dashed border-line bg-paper px-5 py-10 text-center">
      <IconComponent aria-hidden="true" className="mx-auto size-12 text-muted" strokeWidth={1.75} />
      <h2 className="mt-4 text-xl font-bold">{title}</h2>
      <p className="mt-2 text-base text-muted">{children}</p>
    </div>
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-2xl border-2 border-line bg-paper p-4 ${className}`}>{children}</div>
  );
}

interface ConfirmDialogProps {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Confirmation avant une action importante. */
export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <div className="fixed inset-0 z-20 flex items-end justify-center bg-ink/60 p-4 sm:items-center">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-body"
        className="w-full max-w-md rounded-2xl bg-paper p-5"
      >
        <h2 id="confirm-title" className="text-xl font-bold">
          {title}
        </h2>
        <div id="confirm-body" className="mt-2 space-y-2 text-base text-ink-soft">
          {children}
        </div>
        <div className="mt-5 grid gap-3">
          <Button variant="danger" onClick={onConfirm}>
            {confirmLabel}
          </Button>
          <Button variant="secondary" onClick={onCancel} autoFocus>
            {cancelLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
