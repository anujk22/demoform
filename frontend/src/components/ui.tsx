import type { ButtonHTMLAttributes, InputHTMLAttributes, PropsWithChildren, ReactNode } from 'react';
import { AlertCircle, ArrowLeft, LoaderCircle, X } from 'lucide-react';
import { Link } from '../router';

export function Logo() {
  return (
    <Link to="/" className="inline-flex items-center gap-2.5 text-sm font-semibold tracking-[-0.01em] text-[var(--ink)]">
      <span className="grid h-7 w-7 place-items-center rounded-lg bg-[var(--ink)] text-xs font-bold text-[var(--bg)]">D</span>
      Demoform
    </Link>
  );
}

export function Header({
  backTo,
  title,
  center,
  actions,
}: {
  backTo?: string;
  title?: string;
  center?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="sticky top-0 z-30 flex min-h-14 items-center gap-4 border-b border-[var(--border)] bg-[color:var(--bg)]/95 px-4 backdrop-blur-md md:px-6">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {backTo ? (
          <Link to={backTo} aria-label="Go back" className="grid h-8 w-8 place-items-center rounded-md text-[var(--muted)] hover:bg-[var(--panel)] hover:text-[var(--ink)]">
            <ArrowLeft size={16} />
          </Link>
        ) : <Logo />}
        {title && <span className="truncate text-sm font-medium text-[var(--ink)]">{title}</span>}
      </div>
      {center && <div className="hidden shrink-0 md:block">{center}</div>}
      <div className="flex min-w-0 flex-1 items-center justify-end gap-2">{actions}</div>
    </header>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({
  variant = 'secondary',
  loading,
  className = '',
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; loading?: boolean }) {
  const variants: Record<ButtonVariant, string> = {
    primary: 'border-[var(--primary)] bg-[var(--primary)] text-white hover:border-[var(--primary-hover)] hover:bg-[var(--primary-hover)]',
    secondary: 'border-[var(--border)] bg-[var(--panel)] text-[var(--ink)] hover:border-[var(--border-strong)] hover:bg-[var(--panel-hover)]',
    ghost: 'border-transparent bg-transparent text-[var(--muted)] hover:bg-[var(--panel)] hover:text-[var(--ink)]',
    danger: 'border-[var(--error)] bg-[var(--error-soft)] text-[var(--ink)] hover:bg-[var(--error)]',
  };
  return (
    <button
      {...props}
      disabled={props.disabled || loading}
      className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border px-3.5 text-sm font-medium transition-colors disabled:opacity-50 ${variants[variant]} ${className}`}
    >
      {loading && <LoaderCircle size={15} className="animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}

export function IconButton({ label, children, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      {...props}
      aria-label={label}
      title={label}
      className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-transparent text-[var(--muted)] transition-colors hover:border-[var(--border)] hover:bg-[var(--panel)] hover:text-[var(--ink)] disabled:opacity-40 ${className}`}
    >
      {children}
    </button>
  );
}

export function Field({ label, hint, children }: PropsWithChildren<{ label: string; hint?: string }>) {
  return (
    <label className="block space-y-2">
      <span className="flex items-baseline justify-between gap-3 text-sm font-medium text-[var(--ink)]">
        {label}
        {hint && <span className="text-xs font-normal text-[var(--muted)]">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`control ${props.className ?? ''}`} />;
}

type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'error';

export function Badge({ tone = 'neutral', children }: PropsWithChildren<{ tone?: BadgeTone }>) {
  const tones: Record<BadgeTone, string> = {
    neutral: 'border-[var(--border)] bg-[var(--surface)] text-[var(--muted)]',
    accent: 'border-[var(--primary)]/40 bg-[var(--primary-soft)] text-[oklch(0.84_0.1_35.8)]',
    success: 'border-[var(--accent)]/35 bg-[var(--accent-soft)] text-[var(--accent)]',
    warning: 'border-[var(--warning)]/35 bg-[var(--warning-soft)] text-[var(--warning)]',
    error: 'border-[var(--error)]/40 bg-[var(--error-soft)] text-[oklch(0.82_0.1_25)]',
  };
  return <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium ${tones[tone]}`}>{children}</span>;
}

export function ErrorBanner({ message, onDismiss }: { message: string; onDismiss?: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-3 border-b border-[var(--error)]/30 bg-[var(--error-soft)] px-4 py-3 text-sm text-[var(--ink)]">
      <AlertCircle size={16} className="mt-0.5 shrink-0 text-[var(--error)]" />
      <p className="flex-1">{message}</p>
      {onDismiss && <IconButton label="Dismiss error" onClick={onDismiss} className="-m-2"><X size={15} /></IconButton>}
    </div>
  );
}

export function EmptyState({ icon, title, detail, action }: { icon: ReactNode; title: string; detail: string; action?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-6 py-16 text-center">
      <div className="mb-5 grid h-12 w-12 place-items-center rounded-xl border border-[var(--border)] bg-[var(--panel)] text-[var(--muted)]">{icon}</div>
      <h2 className="text-lg font-semibold text-[var(--ink)]">{title}</h2>
      <p className="mt-2 text-sm leading-6 text-[var(--muted)]">{detail}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
