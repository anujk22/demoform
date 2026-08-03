import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Runtime, RuntimeLabel } from '../hooks/useRuntime';
import { useEscape } from '../hooks/useEscape';
import { Panel } from './ui';

/* LIVE is a blue chop, because it is the verifiable claim. FIXTURE is drawn
   unexposed: hatched and colourless, never mistakable for a real result. */
const tones: Record<RuntimeLabel, string> = {
  LIVE: 'bg-[var(--chop-wash)] text-[var(--chop)] shadow-[inset_0_0_0_1px_var(--chop)]',
  LOCAL: 'bg-[var(--paper-sunk)] text-[var(--ink-soft)] shadow-[inset_0_0_0_1px_var(--rule-strong)]',
  FIXTURE: 'unexposed bg-[var(--paper-sunk)] text-[var(--ink)] shadow-[inset_0_0_0_1px_var(--ink)]',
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
        className={`flex h-6 items-center gap-1.5 px-1.5 font-[Archivo,Inter,sans-serif] text-[10.5px] font-bold uppercase tracking-[0.12em] transition-[background-color] ${tones[runtime.label]}`}
      >
        {runtime.label}
        <ChevronDown size={11} className={`transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="overlay-in sheet absolute left-1/2 top-8 z-40 w-[292px] -translate-x-1/2 p-3.5">
          <p className="text-[12px] leading-5 text-[var(--ink)]">{summaries[runtime.label]}</p>
          <RuntimeRows runtime={runtime} className="mt-3" />
        </div>
      )}
    </div>
  );
}

/** The same disclosure as a persistent inspector sheet. */
export function RuntimePanel({ runtime }: { runtime: Runtime }) {
  return (
    <Panel
      title="Runtime"
      aside={<span className={`px-1.5 font-[Archivo,Inter,sans-serif] text-[10.5px] font-bold uppercase tracking-[0.12em] ${tones[runtime.label]}`}>{runtime.label}</span>}
      bodyClassName="space-y-2 p-3"
    >
      <p className="text-[12px] leading-5 text-[var(--ink-soft)]">{summaries[runtime.label]}</p>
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
    <dl className={`ruled border-t border-[var(--rule)] ${className}`}>
      {rows.map(([term, value]) => (
        <div key={term} className="flex items-baseline justify-between gap-3 py-1.5">
          <dt className="label">{term}</dt>
          <dd className="meta max-w-[62%] text-right leading-4 text-[var(--ink)]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
