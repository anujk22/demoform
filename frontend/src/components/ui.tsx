import type { ButtonHTMLAttributes, InputHTMLAttributes, PropsWithChildren, ReactNode } from 'react';
import { AlertCircle, ArrowLeft, LoaderCircle, X } from 'lucide-react';
import { Link } from '../router';

/**
 * The mark states the product's one rule: a frame split between the recording
 * you brought (cold) and what Demoform made (warm).
 */
export function Logo({ className = '' }: { className?: string }) {
  return (
    <Link to="/" className={`group inline-flex items-center gap-2.5 text-[var(--ink)] ${className}`}>
      <svg viewBox="0 0 24 24" aria-hidden="true" className="h-[21px] w-[21px] shrink-0">
        <clipPath id="logo-frame"><rect x="1.5" y="3.5" width="21" height="17" rx="3" /></clipPath>
        <g clipPath="url(#logo-frame)">
          <rect x="1.5" y="3.5" width="21" height="17" fill="var(--source)" />
          <path d="M13 3.5 L22.5 3.5 L22.5 20.5 L8 20.5 Z" fill="var(--signal)" />
        </g>
        <rect x="1.5" y="3.5" width="21" height="17" rx="3" fill="none" stroke="var(--bg)" strokeWidth="1.5" />
        <g fill="var(--bg)">
          <rect x="3.6" y="5.6" width="2.6" height="2.2" rx="0.7" />
          <rect x="3.6" y="16.2" width="2.6" height="2.2" rx="0.7" />
          <rect x="17.8" y="5.6" width="2.6" height="2.2" rx="0.7" />
          <rect x="17.8" y="16.2" width="2.6" height="2.2" rx="0.7" />
        </g>
      </svg>
      <span className="display text-[15px] tracking-[0.045em] transition-colors group-hover:text-[var(--signal-ink)]">Demoform</span>
    </Link>
  );
}

/**
 * Application chrome. One 48px bar on every route so the product reads as a
 * single window rather than a set of pages.
 */
export function Header({
  backTo,
  title,
  subtitle,
  center,
  actions,
}: {
  backTo?: string;
  title?: string;
  subtitle?: ReactNode;
  center?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center gap-3 border-b border-[var(--border)] bg-[var(--bg)]/85 px-3 backdrop-blur-xl md:px-4">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {backTo ? (
          <Link to={backTo} aria-label="Go back" className="grid h-7 w-7 shrink-0 place-items-center rounded text-[var(--muted)] transition-colors hover:bg-[var(--panel)] hover:text-[var(--ink)]">
            <ArrowLeft size={15} />
          </Link>
        ) : <Logo />}
        {title && (
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="truncate text-[13px] font-medium text-[var(--ink)]">{title}</span>
            {subtitle}
          </div>
        )}
      </div>
      {center && <div className="hidden shrink-0 lg:block">{center}</div>}
      <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5">{actions}</div>
    </header>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({
  variant = 'secondary',
  size = 'md',
  loading,
  className = '',
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: 'sm' | 'md'; loading?: boolean }) {
  const variants: Record<ButtonVariant, string> = {
    primary: 'border-[var(--signal)] bg-[var(--signal)] text-white shadow-[0_0_22px_-8px_var(--signal)] hover:border-[var(--signal-hot)] hover:bg-[var(--signal-hot)] hover:shadow-[0_0_28px_-6px_var(--signal-hot)]',
    secondary: 'border-[var(--border)] bg-[var(--panel)] text-[var(--ink)] hover:border-[var(--border-strong)] hover:bg-[var(--panel-hover)]',
    ghost: 'border-transparent bg-transparent text-[var(--muted)] hover:bg-[var(--panel)] hover:text-[var(--ink)]',
    danger: 'border-[var(--error)]/45 bg-[var(--error-soft)] text-[oklch(0.86_0.08_25)] hover:border-[var(--error)] hover:bg-[var(--error)] hover:text-white',
  };
  const sizes = { sm: 'h-7 gap-1.5 px-2.5 text-[12px]', md: 'h-8 gap-2 px-3 text-[13px]' };
  return (
    <button
      {...props}
      disabled={props.disabled || loading}
      className={`inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded border font-medium transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-45 ${sizes[size]} ${variants[variant]} ${className}`}
    >
      {loading && <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />}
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
      className={`grid h-7 w-7 shrink-0 place-items-center rounded border border-transparent text-[var(--muted)] transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] hover:border-[var(--border)] hover:bg-[var(--panel)] hover:text-[var(--ink)] active:scale-90 disabled:pointer-events-none disabled:opacity-40 ${className}`}
    >
      {children}
    </button>
  );
}

/**
 * The one panel primitive. Surfaces separate by a border and a step in surface
 * value, never by nested cards or shadow.
 */
export function Panel({ title, aside, className = '', bodyClassName = 'p-4', children }: PropsWithChildren<{
  title?: ReactNode;
  aside?: ReactNode;
  className?: string;
  bodyClassName?: string;
}>) {
  return (
    <section className={`rounded border border-[var(--border)] bg-[var(--surface)] ${className}`}>
      {title && (
        <div className="flex h-9 items-center justify-between gap-3 border-b border-[var(--border)] px-4">
          <h2 className="label">{title}</h2>
          {aside}
        </div>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

export function Field({ label, hint, children }: PropsWithChildren<{ label: string; hint?: ReactNode }>) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-baseline justify-between gap-3">
        <span className="label">{label}</span>
        {hint && <span className="text-[11px] text-[var(--faint)]">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`control ${props.className ?? ''}`} />;
}

type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'error';

/** Status marker. Squared, never a pill, and always carrying a word. */
export function Badge({ tone = 'neutral', className = '', children }: PropsWithChildren<{ tone?: BadgeTone; className?: string }>) {
  const tones: Record<BadgeTone, string> = {
    neutral: 'border-[var(--border)] bg-[var(--panel)] text-[var(--muted)]',
    accent: 'border-[var(--signal)]/45 bg-[var(--signal-soft)] text-[var(--signal-ink)]',
    success: 'border-[var(--source)]/35 bg-[var(--source-soft)] text-[var(--source-ink)]',
    warning: 'border-[var(--warning)]/35 bg-[var(--warning-soft)] text-[var(--warning)]',
    error: 'border-[var(--error)]/45 bg-[var(--error-soft)] text-[oklch(0.86_0.08_25)]',
  };
  return (
    <span className={`inline-flex h-5 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[3px] border px-1.5 text-[11px] font-medium ${tones[tone]} ${className}`}>
      {children}
    </span>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded bg-[var(--panel)] ${className}`} />;
}

export function ErrorBanner({ message, onDismiss, action }: { message: string; onDismiss?: () => void; action?: ReactNode }) {
  return (
    <div role="alert" className="flex shrink-0 items-start gap-2.5 border-b border-[var(--error)]/30 bg-[var(--error-soft)] px-4 py-2.5 text-[13px] leading-5 text-[var(--ink)]">
      <AlertCircle size={15} className="mt-0.5 shrink-0 text-[var(--error)]" />
      <p className="flex-1">{message}</p>
      {action}
      {onDismiss && <IconButton label="Dismiss error" onClick={onDismiss} className="-my-0.5"><X size={14} /></IconButton>}
    </div>
  );
}

/**
 * Strip for conditions the user must understand but cannot act on right now,
 * such as fixture data or a frozen scene plan.
 */
export function Notice({ tone = 'warning', title, children }: PropsWithChildren<{ tone?: 'warning' | 'neutral'; title: string }>) {
  const tones = {
    warning: 'border-[var(--warning)]/30 bg-[var(--warning-soft)] text-[var(--warning)]',
    neutral: 'border-[var(--border)] bg-[var(--surface)] text-[var(--muted)]',
  };
  return (
    <div className={`flex shrink-0 flex-wrap items-baseline gap-x-2 gap-y-1 border-b px-4 py-2 text-[12px] leading-5 ${tones[tone]}`}>
      <span className="font-display text-[11px] font-bold uppercase tracking-[0.11em]">{title}</span>
      <span className="opacity-85">{children}</span>
    </div>
  );
}

export function EmptyState({ icon, title, detail, action }: { icon: ReactNode; title: string; detail: string; action?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center px-6 py-24 text-center">
      <div className="media-void mb-5 grid h-12 w-12 place-items-center rounded border border-[var(--border)] text-[var(--faint)]">{icon}</div>
      <h2 className="display text-[19px] text-[var(--ink)]">{title}</h2>
      <p className="mt-2 text-[13px] leading-6 text-[var(--muted)]">{detail}</p>
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}
