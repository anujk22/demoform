import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Runtime, RuntimeLabel } from '../hooks/useRuntime';
import { useEscape } from '../hooks/useEscape';
import { Panel } from './ui';

const tones: Record<RuntimeLabel, string> = {
  LIVE: 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)]',
  LOCAL: 'border-[var(--border-strong)] bg-[var(--panel)] text-[var(--muted)]',
  FIXTURE: 'border-[var(--warning)]/40 bg-[var(--warning-soft)] text-[var(--warning)]',
};

const summaries: Record<RuntimeLabel, string> = {
  LIVE: 'Provider calls run and results are stored in Backblaze B2.',
  LOCAL: 'Provider calls run, but assets stay on this machine.',
  FIXTURE: 'Deterministic stand-in assets. Nothing here came from a provider.',
};

/**
 * The runtime label, always visible in the application chrome, with the full
 * disclosure one click away. A reviewer should never have to guess whether what
 * they are looking at is real provider output.
 */
export function RuntimeChip({ runtime }: { runtime: Runtime }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEscape(() => setOpen(false), open);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label={`Runtime mode: ${runtime.label}. ${summaries[runtime.label]}`}
        className={`flex h-6 items-center gap-1.5 rounded-[3px] border px-1.5 text-[11px] font-semibold tracking-[0.06em] transition-colors ${tones[runtime.label]}`}
      >
        {runtime.label}
        <ChevronDown size={11} className={`transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="overlay-in absolute left-1/2 top-8 z-40 w-[292px] -translate-x-1/2 rounded border border-[var(--border-strong)] bg-[var(--panel)] p-3.5">
          <p className="text-[12px] leading-5 text-[var(--ink)]">{summaries[runtime.label]}</p>
          <RuntimeRows runtime={runtime} className="mt-3" />
        </div>
      )}
    </div>
  );
}

/** The same disclosure as a persistent inspector panel. */
export function RuntimePanel({ runtime }: { runtime: Runtime }) {
  return (
    <Panel
      title="Runtime"
      aside={<span className={`rounded-[3px] border px-1.5 text-[11px] font-semibold tracking-[0.06em] ${tones[runtime.label]}`}>{runtime.label}</span>}
      bodyClassName="space-y-2 p-4"
    >
      <p className="text-[12px] leading-5 text-[var(--muted)]">{summaries[runtime.label]}</p>
      <RuntimeRows runtime={runtime} />
    </Panel>
  );
}

function RuntimeRows({ runtime, className = '' }: { runtime: Runtime; className?: string }) {
  const rows: Array<[string, string]> = [
    ['Runtime mode', runtime.mode],
    ['Providers', runtime.providers],
    ['Storage', runtime.storage],
    ['Spend cap', runtime.spendCap],
    ['Retention', runtime.retention],
  ];
  return (
    <dl className={`space-y-2 border-t border-[var(--border)] pt-3 ${className}`}>
      {rows.map(([term, value]) => (
        <div key={term} className="flex items-baseline justify-between gap-3">
          <dt className="text-[11px] text-[var(--faint)]">{term}</dt>
          <dd className="max-w-[62%] text-right text-[11px] leading-4 text-[var(--ink)]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
