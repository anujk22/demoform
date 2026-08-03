import { useId } from 'react';

export interface TraceFacts {
  provider?: string;
  model?: string;
  /** Total provider calls: the first plus any retries. */
  attempts?: number;
  costUsd?: number | null;
  outputSha256?: string;
  isFixture?: boolean;
}

const short = (value?: string, length = 10) => value
  ? value.length > length ? `${value.slice(0, length)}…` : value
  : '—';

/**
 * The chain that produced one asset, drawn rather than tabulated: the run
 * opens, a step calls a provider (looping back on itself once per retry), and
 * the bytes land under a hash. The step is warm because it is machine work; the
 * hash is cold because it is the verifiable fact.
 */
export function ProvenanceTrace({ facts, className = '' }: { facts: TraceFacts; className?: string }) {
  /* useId yields colons, which are not legal in an SVG url(#…) reference. */
  const gradientId = `trace${useId().replace(/:/g, '')}`;
  const attempts = facts.attempts ?? 1;
  const retried = attempts > 1;
  const label = `Run produced one asset through ${attempts} provider ${attempts === 1 ? 'call' : 'calls'} to ${facts.provider ?? 'a provider'}, stored under hash ${facts.outputSha256 ?? 'unknown'}.`;

  return (
    <figure className={`overflow-hidden rounded border border-[var(--border)] bg-[var(--bg-deep)] ${className}`}>
      <svg viewBox="0 0 320 92" role="img" aria-label={label} className="block w-full">
        <defs>
          <linearGradient id={gradientId} x1="0" x2="1">
            <stop offset="0%" stopColor="var(--signal)" />
            <stop offset="100%" stopColor="var(--source)" />
          </linearGradient>
        </defs>

        {/* The spine, drawn once on mount. */}
        <line
          x1="26" y1="52" x2="294" y2="52"
          stroke={`url(#${gradientId})`} strokeWidth="1.25"
          className="trace-draw" style={{ ['--trace-len' as string]: 268 }}
        />

        {/* Retry loop: one arc per extra provider call. */}
        {retried && (
          <g>
            <path
              d="M148 46 C 148 24, 172 24, 172 46"
              fill="none" stroke="var(--warning)" strokeWidth="1.25" strokeDasharray="3 2.5"
            />
            <text x="160" y="20" textAnchor="middle" className="fill-[var(--warning)] text-[7px] font-medium">
              {attempts - 1} retry
            </text>
          </g>
        )}

        <Node x={26} tone="var(--border-strong)" title="RUN" value={facts.isFixture ? 'fixture' : 'genblaze'} anchor="start" />
        <Node x={160} tone="var(--signal)" title={short(facts.provider ?? 'provider', 24).toUpperCase()} value={short(facts.model ?? 'model not recorded', 30)} anchor="middle" filled />
        <Node x={294} tone="var(--source)" title="SHA-256" value={short(facts.outputSha256)} anchor="end" filled />

        <text x="26" y="84" className="fill-[var(--faint)] text-[7px]">
          {facts.costUsd !== null && facts.costUsd !== undefined ? `${facts.costUsd.toFixed(4)} USD` : 'cost not reported'}
        </text>
        <text x="294" y="84" textAnchor="end" className="fill-[var(--faint)] text-[7px]">immutable</text>
      </svg>
    </figure>
  );
}

function Node({ x, tone, title, value, anchor, filled }: {
  x: number; tone: string; title: string; value: string; anchor: 'start' | 'middle' | 'end'; filled?: boolean;
}) {
  return (
    <g>
      <circle cx={x} cy="52" r="4.5" fill={filled ? tone : 'var(--bg-deep)'} stroke={tone} strokeWidth="1.25" />
      <text x={x} y="40" textAnchor={anchor} className="fill-[var(--ink)] text-[7.5px] font-semibold tracking-[0.09em]">{title}</text>
      <text x={x} y="66" textAnchor={anchor} className="fill-[var(--muted)] text-[7px]">{value}</text>
    </g>
  );
}
