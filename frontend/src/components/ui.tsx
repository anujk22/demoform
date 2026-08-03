import type { ButtonHTMLAttributes, InputHTMLAttributes, PropsWithChildren, ReactNode } from 'react';
import { AlertCircle, ArrowLeft, LoaderCircle, X } from 'lucide-react';
import { Link } from '../router';

/**
 * The mark is a register target: a black plate, the vermilion notch a machine
 * cuts into it, and the blue chop that says the result was recorded.
 */
export function Logo({ className = '' }: { className?: string }) {
  return (
    <Link to="/" className={`group inline-flex items-center gap-2.5 text-[var(--ink)] ${className}`}>
      <svg viewBox="0 0 22 22" aria-hidden="true" className="h-[19px] w-[19px] shrink-0">
        <rect x="0.5" y="0.5" width="21" height="21" fill="var(--plate)" />
        <path d="M11 0.5 H21.5 V11 Z" fill="var(--mark)" />
        <path d="M0.5 11 V21.5 H11 Z" fill="var(--source-lit)" />
        <circle cx="11" cy="11" r="2.6" fill="var(--chop-lit)" />
      </svg>
      <span className="display text-[14px] uppercase tracking-[0.16em] transition-colors group-hover:text-[var(--mark-ink)]">Demoform</span>
    </Link>
  );
}

/**
 * Application chrome. One bar on every route so the product reads as a single
 * window rather than a set of pages.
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
    <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center gap-3 border-b border-[var(--ink)] bg-[var(--paper)]/95 px-3 backdrop-blur-md md:px-4">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {backTo ? (
          <Link to={backTo} aria-label="Go back" className="grid h-7 w-7 shrink-0 place-items-center text-[var(--ink-soft)] transition-colors hover:bg-[var(--paper-sunk)] hover:text-[var(--ink)]">
            <ArrowLeft size={15} />
          </Link>
        ) : <Logo />}
        {title && (
          <div className="flex min-w-0 items-center gap-2.5 border-l border-[var(--rule)] pl-3">
            <span className="truncate text-[13px] font-medium text-[var(--ink)]">{title}</span>
            {subtitle}
          </div>
        )}
      </div>
      {center && <div className="hidden shrink-0 lg:block">{center}</div>}
      <div className="flex min-w-0 flex-1 items-center justify-end gap-2">{actions}</div>
    </header>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

/**
 * Keys, not pills. The primary action is a black press with a vermilion rule
 * under it; the secondary is a ruled slot on the bench with no fill at all.
 */
export function Button({
  variant = 'secondary',
  size = 'md',
  loading,
  className = '',
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: 'sm' | 'md'; loading?: boolean }) {
  const variants: Record<ButtonVariant, string> = {
    primary: 'bg-[var(--ink)] text-[var(--paper)] shadow-[inset_0_-3px_0_var(--mark)] hover:bg-black hover:shadow-[inset_0_-3px_0_var(--mark-lit)]',
    secondary: 'bg-transparent text-[var(--ink)] shadow-[inset_0_-1px_0_var(--rule-strong)] hover:bg-[var(--paper-sunk)] hover:shadow-[inset_0_-2px_0_var(--ink)]',
    ghost: 'bg-transparent text-[var(--ink-soft)] hover:bg-[var(--paper-sunk)] hover:text-[var(--ink)]',
    danger: 'bg-[var(--fail-wash)] text-[var(--fail)] shadow-[inset_0_-1px_0_var(--fail)] hover:bg-[var(--fail)] hover:text-white',
  };
  const sizes = { sm: 'h-7 gap-1.5 px-2.5 text-[12px]', md: 'h-8 gap-2 px-3.5 text-[13px]' };
  return (
    <button
      {...props}
      disabled={props.disabled || loading}
      className={`inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-none font-medium transition-[background-color,color,box-shadow,transform] duration-150 ease-[var(--ease-out)] active:translate-y-px disabled:pointer-events-none disabled:opacity-40 ${sizes[size]} ${variants[variant]} ${className}`}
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
      className={`grid h-7 w-7 shrink-0 place-items-center rounded-none text-[var(--ink-soft)] transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[var(--paper-sunk)] hover:text-[var(--ink)] active:translate-y-px disabled:pointer-events-none disabled:opacity-40 ${className}`}
    >
      {children}
    </button>
  );
}

/**
 * The one paper primitive: a sheet with a ruled header. Surfaces separate by a
 * rule and a step in paper value, never by a nested card or a drop shadow.
 */
export function Panel({ title, aside, className = '', bodyClassName = 'p-4', children }: PropsWithChildren<{
  title?: ReactNode;
  aside?: ReactNode;
  className?: string;
  bodyClassName?: string;
}>) {
  return (
    <section className={`sheet ${className}`}>
      {title && (
        <div className="flex h-8 items-center justify-between gap-3 border-b border-[var(--rule)] px-3">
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
        {hint && <span className="meta text-[var(--ink-faint)]">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`control ${props.className ?? ''}`} />;
}

type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'error';

/**
 * Status marker, set as a stamp. `accent` is machine work, `success` is a
 * verified record, and neither is ever a rounded pill.
 */
export function Badge({ tone = 'neutral', className = '', children }: PropsWithChildren<{ tone?: BadgeTone; className?: string }>) {
  const tones: Record<BadgeTone, string> = {
    neutral: 'bg-[var(--paper-sunk)] text-[var(--ink-soft)] shadow-[inset_0_0_0_1px_var(--rule)]',
    accent: 'bg-[var(--mark-wash)] text-[var(--mark-ink)] shadow-[inset_0_0_0_1px_var(--mark)]',
    success: 'bg-[var(--chop-wash)] text-[var(--chop)] shadow-[inset_0_0_0_1px_var(--chop)]',
    warning: 'bg-[var(--warn-wash)] text-[var(--warn)] shadow-[inset_0_0_0_1px_var(--warn)]',
    error: 'bg-[var(--fail-wash)] text-[var(--fail)] shadow-[inset_0_0_0_1px_var(--fail)]',
  };
  return (
    <span className={`inline-flex h-5 shrink-0 items-center gap-1.5 whitespace-nowrap px-1.5 font-[Archivo,Inter,sans-serif] text-[10.5px] font-bold uppercase tracking-[0.09em] ${tones[tone]} ${className}`}>
      {children}
    </span>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse bg-[var(--paper-sunk)] ${className}`} />;
}

export function ErrorBanner({ message, onDismiss, action }: { message: string; onDismiss?: () => void; action?: ReactNode }) {
  return (
    <div role="alert" className="flex shrink-0 items-start gap-2.5 border-b border-[var(--fail)] bg-[var(--fail-wash)] px-4 py-2.5 text-[13px] leading-5 text-[var(--ink)]">
      <AlertCircle size={15} className="mt-0.5 shrink-0 text-[var(--fail)]" />
      <p className="flex-1">{message}</p>
      {action}
      {onDismiss && <IconButton label="Dismiss error" onClick={onDismiss} className="-my-0.5"><X size={14} /></IconButton>}
    </div>
  );
}

/**
 * Strip for conditions the user must understand but cannot act on right now,
 * such as fixture data or a frozen scene plan. The title carries the unexposed
 * hatch, the same mark the stand-in material itself gets.
 */
export function Notice({ tone = 'warning', title, children }: PropsWithChildren<{ tone?: 'warning' | 'neutral'; title: string }>) {
  const tones = {
    warning: 'border-[var(--warn)] bg-[var(--warn-wash)]',
    neutral: 'border-[var(--rule)] bg-[var(--paper-sunk)]',
  };
  return (
    <div className={`flex shrink-0 flex-wrap items-baseline gap-x-2 gap-y-1 border-b px-4 py-2 text-[12px] leading-5 ${tones[tone]}`}>
      <span className="unexposed px-1.5 font-[Archivo,Inter,sans-serif] text-[10.5px] font-bold uppercase tracking-[0.12em] text-[var(--ink)]">{title}</span>
      <span className="text-[var(--ink-soft)]">{children}</span>
    </div>
  );
}

export function EmptyState({ icon, title, detail, action }: { icon: ReactNode; title: string; detail: string; action?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center px-6 py-24 text-center">
      <div className="gate mb-5 grid h-14 w-14 place-items-center text-[var(--plate-faint)]">{icon}</div>
      <h2 className="display text-[19px] uppercase tracking-[0.04em] text-[var(--ink)]">{title}</h2>
      <p className="mt-2 text-[13px] leading-6 text-[var(--ink-soft)]">{detail}</p>
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}
