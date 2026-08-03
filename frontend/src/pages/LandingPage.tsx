import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Pause, Play, RefreshCw, SkipBack } from 'lucide-react';
import { Link, useNavigate } from '../router';
import { Button, Logo } from '../components/ui';
import { Projector } from '../components/projector';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

const seededProjectId = import.meta.env.VITE_SEEDED_PROJECT_ID ?? (import.meta.env.VITE_USE_FIXTURES === 'true' ? 'fixtureProject00000001' : null);

interface Cut {
  n: string;
  title: string;
  kind: 'footage' | 'generated';
  role: string;
  dur: number;
  line: string;
  provider: string;
  model: string;
  attempts: number;
  cost: number;
  sha: string;
  /** Margin annotation on the sheet below: the claim this row proves. */
  note?: string;
}

/**
 * The reel the landing page opens with. A sample cut, shaped exactly like a
 * real Demoform project, so the page can be the instrument instead of a
 * picture of one. Every figure below is labelled as a sample where it shows.
 */
const REEL: Cut[] = [
  {
    n: '01', title: 'Meet Ripple', kind: 'generated', role: 'Intro card', dur: 6,
    line: 'Demoform opens the cut with a card it wrote, voiced, and rendered.',
    provider: 'replicate', model: 'flux-1.1-pro', attempts: 1, cost: 0.0038, sha: 'a41f7c02e9b6',
    note: 'Nothing here is a template. The card is generated against your own direction.',
  },
  {
    n: '02', title: 'Your work at a glance', kind: 'footage', role: 'Product footage', dur: 12,
    line: 'Your recording runs untouched. Demoform never redraws your product.',
    provider: '—', model: 'source recording', attempts: 0, cost: 0, sha: '7d0b93ae1c44',
    note: 'Recorded material is left unmarked, and Demoform never regenerates over it.',
  },
  {
    n: '03', title: 'Follow every decision', kind: 'footage', role: 'Product footage', dur: 13,
    line: 'Narration is written to what is actually on screen at this second.',
    provider: 'elevenlabs', model: 'eleven_multilingual_v2', attempts: 2, cost: 0.0041, sha: 'f8c48dca3113',
    note: 'The voiceover retried once. The record keeps both calls, not just the one that landed.',
  },
  {
    n: '04', title: 'Momentum without meetings', kind: 'generated', role: 'Generated b-roll', dur: 7,
    line: 'Where you have no footage, Demoform shoots the b-roll for you.',
    provider: 'replicate', model: 'kling-v1.6-standard', attempts: 1, cost: 0.0620, sha: '2b5e10cf87a9',
    note: 'Generated b-roll is stamped, always, so a reviewer can tell it apart at a glance.',
  },
  {
    n: '05', title: 'Share the result', kind: 'footage', role: 'Product footage', dur: 12,
    line: 'Correct one line and only this segment is rebuilt. The rest never moves.',
    provider: 'elevenlabs', model: 'eleven_multilingual_v2', attempts: 1, cost: 0.0033, sha: '9c1af6be2d70',
    note: 'Scenes are immutable versions, not a flattened render.',
  },
  {
    n: '06', title: 'Ripple, end card', kind: 'generated', role: 'Outro card', dur: 10,
    line: 'The finished cut exports at 1920×1080, H.264 and AAC, with its whole record.',
    provider: 'replicate', model: 'flux-1.1-pro', attempts: 1, cost: 0.0038, sha: 'd35908fe4b21',
    note: 'Every asset carries the Genblaze run that made it into Backblaze B2.',
  },
];

const TOTAL = REEL.reduce((sum, cut) => sum + cut.dur, 0);

const timecode = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds));
  const frames = Math.floor((Math.max(0, seconds) % 1) * 30);
  return `${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}:${String(frames).padStart(2, '0')}`;
};

function locate(time: number) {
  let cursor = 0;
  for (const [index, cut] of REEL.entries()) {
    if (time < cursor + cut.dur || index === REEL.length - 1) {
      return { cut, index, local: Math.min(cut.dur, Math.max(0, time - cursor)), start: cursor };
    }
    cursor += cut.dur;
  }
  return { cut: REEL[0]!, index: 0, local: 0, start: 0 };
}

export function LandingPage() {
  const navigate = useNavigate();
  useDocumentTitle(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last = performance.now();
    const step = (now: number) => {
      const delta = (now - last) / 1000;
      last = now;
      setTime((value) => (value + delta) % TOTAL);
      frame = requestAnimationFrame(step);
    };
    const onVisibility = () => {
      cancelAnimationFrame(frame);
      if (!document.hidden) { last = performance.now(); frame = requestAnimationFrame(step); }
    };
    document.addEventListener('visibilitychange', onVisibility);
    frame = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(frame); document.removeEventListener('visibilitychange', onVisibility); };
  }, [playing]);

  const seek = useCallback((value: number) => { setTime(Math.min(TOTAL, Math.max(0, value))); }, []);
  const { cut, index, local, start } = locate(time);

  return (
    <div className="min-h-screen overflow-x-hidden bg-[var(--paper)]">
      {/* ── The instrument. No headline, no mockup: a loaded cut, running. ── */}
      <section aria-label="Demoform cutting room" className="flex min-h-[100svh] flex-col">
        <header className="flex h-11 shrink-0 items-center justify-between gap-4 border-b border-[var(--ink)] px-4 md:px-6">
          <Logo />
          <span className="meta hidden text-[var(--ink-faint)] md:inline">REEL 01 · 1920×1080 · 30 FPS · H.264 AAC</span>
          <Link to="/new" className="label transition-colors hover:text-[var(--mark-ink)]">Load a recording →</Link>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_330px]">
          <div className="flex min-h-0 min-w-0 flex-col">
            <Monitor cut={cut} index={index} local={local} time={time} playing={playing} />
            <Transport
              time={time}
              playing={playing}
              index={index}
              onSeek={seek}
              onToggle={() => setPlaying((value) => !value)}
            />
          </div>
          <ProductionRecord cut={cut} index={index} local={local} start={start} onSeek={seek} />
        </div>
      </section>

      <EditDecisionList onSeek={(value) => { seek(value); setPlaying(false); }} activeIndex={index} />
      <RenderPass />

      <section className="border-t border-[var(--ink)] px-4 py-14 md:px-6 md:py-20">
        <div className="mx-auto flex max-w-[1400px] flex-col items-start justify-between gap-6 sm:flex-row sm:items-end">
          <div>
            <p className="label mb-3">End of reel</p>
            <h2 className="display max-w-[16ch] text-[clamp(1.7rem,3.2vw,2.6rem)] uppercase text-[var(--ink)]">
              Bring a recording. Leave with a demo.
            </h2>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" className="h-10 px-5" onClick={() => navigate('/new')}>
              Load a recording <ArrowRight size={15} />
            </Button>
            <Button
              className="h-10 px-5"
              disabled={!seededProjectId}
              onClick={() => seededProjectId && navigate(`/projects/${seededProjectId}`)}
            >
              {seededProjectId ? 'Open the demo project' : 'Demo project pending'}
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}

/* ── Monitor ─────────────────────────────────────────────────────────── */

function Monitor({ cut, index, local, time, playing }: { cut: Cut; index: number; local: number; time: number; playing: boolean }) {
  const generated = cut.kind === 'generated';
  return (
    <div className="on-plate relative min-h-[300px] flex-1 overflow-hidden bg-[var(--plate-deep)]">
      <Projector kind={cut.kind} seed={index + 1} progress={local / cut.dur} playing={playing} />

      {/* Slate. Reads as a burned-in overlay on the program, not as a card. */}
      <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-4 md:p-6">
        <div className="flex items-start justify-between gap-6">
          <div className="flex items-start gap-3">
            <span className="slate text-[clamp(2.6rem,6vw,4.4rem)] text-[var(--plate-ink)]/85">{cut.n}</span>
            <span
              className="mt-1 px-1.5 py-0.5 font-[Archivo,Inter,sans-serif] text-[10.5px] font-bold uppercase tracking-[0.12em]"
              style={generated
                ? { background: 'var(--mark)', color: '#fff' }
                : { background: 'transparent', color: 'var(--source-lit)', boxShadow: 'inset 0 0 0 1px var(--source-lit)' }}
            >
              {generated ? 'Generated' : 'Your recording'}
            </span>
          </div>
          <span className="meta text-right text-[13px] text-[var(--plate-soft)]">
            {timecode(time)}
            <span className="block text-[var(--plate-faint)]">of {timecode(TOTAL)}</span>
          </span>
        </div>

        <div className="max-w-[54ch]">
          <p className="label" style={{ color: generated ? 'var(--mark-lit)' : 'var(--source-lit)' }}>{cut.role}</p>
          <h1 className="display mt-2 text-[clamp(1.5rem,3.4vw,2.7rem)] uppercase text-[var(--plate-ink)]">{cut.title}</h1>
          <p key={cut.n} className="row-in mt-3 max-w-[46ch] text-[13px] leading-6 text-[var(--plate-soft)] md:text-[14px]">{cut.line}</p>
        </div>
      </div>

      {/* Register marks. The gate the frame is held in. */}
      <span aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-8 w-px -translate-y-1/2 bg-[var(--plate-rule)]" />
      <span aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 h-8 w-px -translate-y-1/2 bg-[var(--plate-rule)]" />
    </div>
  );
}

/* ── Transport ───────────────────────────────────────────────────────── */

function Transport({ time, playing, index, onSeek, onToggle }: {
  time: number; playing: boolean; index: number; onSeek: (value: number) => void; onToggle: () => void;
}) {
  const played = (time / TOTAL) * 100;
  return (
    <div className="shrink-0 border-t border-[var(--ink)] bg-[var(--paper)] px-3 py-2.5 md:px-4">
      <div className="flex items-stretch gap-3">
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            onClick={onToggle}
            aria-label={playing ? 'Pause the reel' : 'Play the reel'}
            className="grid h-10 w-10 place-items-center bg-[var(--ink)] text-[var(--paper)] shadow-[inset_0_-3px_0_var(--mark)] transition-transform active:translate-y-px"
          >
            {playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
          </button>
          <button
            onClick={() => onSeek(0)}
            aria-label="Return to the head of the reel"
            className="grid h-10 w-10 place-items-center text-[var(--ink-soft)] shadow-[inset_0_-1px_0_var(--rule-strong)] transition-colors hover:bg-[var(--paper-sunk)] hover:text-[var(--ink)]"
          >
            <SkipBack size={15} />
          </button>
        </div>

        {/* Duration-proportional blocks. The range input stays the real
            control, laid transparently over them, so keyboard seeking works. */}
        <div className="relative min-w-0 flex-1">
          <div className="absolute inset-0 flex gap-px overflow-hidden bg-[var(--plate-deep)]">
            {REEL.map((cut, position) => (
              <div key={cut.n} className="relative min-w-0 bg-[var(--plate)]" style={{ flex: `${cut.dur} 1 0` }}>
                <span className={`meta absolute left-1.5 top-1 ${position === index ? 'text-[var(--plate-ink)]' : 'text-[var(--plate-faint)]'}`}>{cut.n}</span>
                <span
                  className="absolute inset-x-0 bottom-0 h-[3px]"
                  style={{ background: cut.kind === 'generated' ? 'var(--mark)' : 'var(--source-lit)' }}
                />
              </div>
            ))}
          </div>
          <div className="pointer-events-none absolute inset-y-0 left-0 bg-white/[0.09]" style={{ width: `${played}%` }} />
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px -translate-x-1/2 bg-[var(--plate-ink)]" style={{ left: `${played}%` }}>
            <span className="absolute -left-[3.5px] top-0 h-2 w-2 bg-[var(--plate-ink)]" style={{ clipPath: 'polygon(0 0, 100% 0, 50% 100%)' }} />
          </span>
          <input
            aria-label="Reel position"
            className="absolute inset-0 h-full w-full cursor-pointer appearance-none bg-transparent opacity-0"
            type="range" min={0} max={TOTAL} step={0.1}
            value={time}
            onChange={(event) => onSeek(Number(event.target.value))}
          />
        </div>

        <div className="hidden shrink-0 flex-col justify-center pl-1 text-right sm:flex">
          <span className="label">Scene</span>
          <span className="meta text-[13px] text-[var(--ink)]">{REEL[index]!.n} / {REEL.length}</span>
        </div>
      </div>
    </div>
  );
}

/* ── Production record ───────────────────────────────────────────────── */

function ProductionRecord({ cut, index, local, start, onSeek }: { cut: Cut; index: number; local: number; start: number; onSeek: (value: number) => void }) {
  const generated = cut.kind === 'generated';
  const rows: Array<[string, string, 'plain' | 'mark' | 'chop']> = [
    ['Scene', `${cut.n} · ${cut.role}`, 'plain'],
    ['Source', generated ? 'machine generated' : 'your recording', generated ? 'mark' : 'plain'],
    ['In / Out', `${timecode(start)} → ${timecode(start + cut.dur)}`, 'plain'],
    ['Provider', cut.provider, generated || cut.attempts > 0 ? 'mark' : 'plain'],
    ['Model', cut.model, generated || cut.attempts > 0 ? 'mark' : 'plain'],
    ['Provider calls', cut.attempts === 0 ? 'none' : `${cut.attempts}${cut.attempts > 1 ? ` · ${cut.attempts - 1} retried` : ''}`, cut.attempts > 1 ? 'mark' : 'plain'],
    ['Cost', cut.attempts === 0 ? '0.0000 USD' : `${cut.cost.toFixed(4)} USD`, 'plain'],
    ['Output SHA-256', `${cut.sha}…`, 'chop'],
    ['Stored', 'Backblaze B2 · immutable', 'chop'],
  ];

  return (
    <aside aria-label="Production record for the scene now playing" className="flex min-h-0 flex-col border-t border-[var(--ink)] bg-[var(--paper-raised)] lg:border-l lg:border-t-0">
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--rule)] px-3">
        <span className="label">Production record</span>
        <span className="meta text-[var(--ink-faint)]">+{local.toFixed(1)}s</span>
      </div>

      <dl key={cut.n} className="ruled row-in shrink-0 px-3">
        {rows.map(([term, value, tone]) => (
          <div key={term} className="flex items-baseline justify-between gap-3 py-2">
            <dt className="label">{term}</dt>
            <dd
              className="meta max-w-[62%] break-words text-right"
              style={{ color: tone === 'mark' ? 'var(--mark-ink)' : tone === 'chop' ? 'var(--chop)' : 'var(--ink)' }}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>

      {/* Reel contents, so the rail is a way into the cut and not a readout. */}
      <div className="min-h-0 flex-1 overflow-y-auto border-t border-[var(--ink)]">
        <p className="label px-3 py-2">Reel contents</p>
        <ol className="ruled border-t border-[var(--rule)]">
          {REEL.map((entry, position) => (
            <li key={entry.n}>
              <button
                onClick={() => onSeek(REEL.slice(0, position).reduce((sum, item) => sum + item.dur, 0))}
                className={`flex w-full items-baseline gap-2.5 px-3 py-2 text-left transition-colors hover:bg-[var(--paper-sunk)] ${position === index ? 'bg-[var(--paper-sunk)]' : ''}`}
              >
                <span className="slate w-6 shrink-0 text-[17px] text-[var(--ink-faint)]">{entry.n}</span>
                <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--ink)]">{entry.title}</span>
                <span
                  className="h-2.5 w-2.5 shrink-0"
                  style={{ background: entry.kind === 'generated' ? 'var(--mark)' : 'var(--ink)' }}
                  aria-label={entry.kind === 'generated' ? 'generated' : 'your recording'}
                />
              </button>
            </li>
          ))}
        </ol>
      </div>

      <div className="shrink-0 border-t border-[var(--ink)] p-3">
        <p className="text-[12px] leading-5 text-[var(--ink-soft)]">
          <span className="text-[var(--mark-ink)]">Vermilion</span> is machine work.
          Unmarked is your own footage. <span className="text-[var(--chop)]">Blue</span> is a fact you can verify.
        </p>
        <p className="meta mt-2 text-[var(--ink-faint)]">Sample reel. Your project shows its real records.</p>
      </div>
    </aside>
  );
}

/* ── Edit decision list ──────────────────────────────────────────────── */

/** The cut as a sheet. Product claims live in the margin, against the row
 *  that proves them, instead of in a column of marketing paragraphs. */
function EditDecisionList({ onSeek, activeIndex }: { onSeek: (value: number) => void; activeIndex: number }) {
  let cursor = 0;
  const rows = REEL.map((cut) => {
    const at = cursor;
    cursor += cut.dur;
    return { cut, at };
  });

  return (
    <section aria-label="Edit decision list" className="border-t border-[var(--ink)] px-4 py-12 md:px-6 md:py-16">
      <div className="mx-auto max-w-[1400px]">
        <div className="mb-6 flex flex-wrap items-baseline justify-between gap-x-8 gap-y-2 border-b border-[var(--ink)] pb-2">
          <h2 className="display text-[clamp(1.3rem,2.4vw,1.9rem)] uppercase text-[var(--ink)]">Edit decision list</h2>
          <span className="meta text-[var(--ink-faint)]">{REEL.length} EVENTS · {timecode(TOTAL)} · REV 4</span>
        </div>

        <div className="ruled">
          {rows.map(({ cut, at }, index) => (
            <div
              key={cut.n}
              className={`reveal grid grid-cols-[auto_1fr] items-start gap-x-4 gap-y-2 py-3 transition-colors md:grid-cols-[3.2rem_9rem_1fr_minmax(0,26rem)] ${index === activeIndex ? 'bg-[var(--paper-sunk)]' : ''}`}
            >
              <button
                onClick={() => onSeek(at)}
                className="slate text-left text-[26px] text-[var(--ink-faint)] transition-colors hover:text-[var(--ink)] md:text-[30px]"
                aria-label={`Play scene ${cut.n}, ${cut.title}`}
              >
                {cut.n}
              </button>
              <span className="meta pt-1 text-[var(--ink-soft)]">
                {timecode(at)}
                <span className="text-[var(--ink-faint)]"> · {cut.dur.toFixed(1)}s</span>
              </span>
              <div className="col-span-2 md:col-span-1">
                <p className="text-[14px] font-medium text-[var(--ink)]">{cut.title}</p>
                <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]">
                  <span
                    className="px-1 font-[Archivo,Inter,sans-serif] text-[10.5px] font-bold uppercase tracking-[0.1em]"
                    style={cut.kind === 'generated'
                      ? { background: 'var(--mark-wash)', color: 'var(--mark-ink)', boxShadow: 'inset 0 0 0 1px var(--mark)' }
                      : { color: 'var(--ink-soft)', boxShadow: 'inset 0 0 0 1px var(--rule-strong)' }}
                  >
                    {cut.role}
                  </span>
                  <span className="meta text-[var(--chop)]">sha {cut.sha}…</span>
                </p>
              </div>
              {cut.note && (
                <p className="col-span-2 border-l-2 border-[var(--mark)] pl-3 text-[13px] leading-6 text-[var(--ink-soft)] md:col-span-1">
                  {cut.note}
                </p>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ── Render pass ─────────────────────────────────────────────────────── */

const PASS = [
  { key: 'route', label: 'Route the note to one track', detail: 'voiceover · scene 03' },
  { key: 'call', label: 'Call the provider', detail: 'elevenlabs · eleven_multilingual_v2' },
  { key: 'eval', label: 'Evaluate the output', detail: 'score 84 / 100 · accepted' },
  { key: 'store', label: 'Store the bytes and the run', detail: 'Backblaze B2 · object lock' },
] as const;

/**
 * Selective regeneration, run rather than described. Pressing the key walks a
 * scene through the same four steps the backend performs and mints a new
 * immutable version beside the old one — the claim the product is built on.
 */
function RenderPass() {
  const [step, setStep] = useState(-1);
  const timers = useRef<Array<ReturnType<typeof setTimeout>>>([]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const run = () => {
    timers.current.forEach(clearTimeout);
    setStep(0);
    timers.current = PASS.map((_, index) => setTimeout(() => setStep(index + 1), (index + 1) * 620));
  };

  const done = step > PASS.length - 1;

  return (
    <section aria-label="Selective regeneration" className="border-t border-[var(--ink)] bg-[var(--paper-sunk)] px-4 py-12 md:px-6 md:py-16">
      <div className="mx-auto grid max-w-[1400px] gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:gap-14">
        <div>
          <p className="label mb-3">Correction pass</p>
          <h2 className="display max-w-[18ch] text-[clamp(1.5rem,2.8vw,2.3rem)] uppercase text-[var(--ink)]">
            Change one line. Rebuild one segment.
          </h2>
          <p className="mt-4 max-w-[52ch] text-[14px] leading-7 text-[var(--ink-soft)]">
            A note on the timeline is routed to a single track of a single scene. Demoform regenerates that track only, keeps the version you had, and writes a new record for the one it just made. Nothing else in the cut is touched.
          </p>
          <Button variant="primary" className="mt-6 h-10 px-5" onClick={run}>
            <RefreshCw size={15} className={step > -1 && !done ? 'animate-spin' : ''} />
            {step === -1 ? 'Run the pass on scene 03' : done ? 'Run it again' : 'Running'}
          </Button>
        </div>

        <div className="sheet self-start">
          <div className="flex h-9 items-center justify-between border-b border-[var(--rule)] px-3">
            <span className="label">Scene 03 · voiceover</span>
            <span className="meta text-[var(--ink-faint)]">{done ? 'v2 active' : 'v1 active'}</span>
          </div>
          <ol className="ruled px-3">
            {PASS.map((pass, index) => {
              const state = step > index ? 'done' : step === index ? 'live' : 'waiting';
              return (
                <li key={pass.key} className="flex items-start gap-3 py-2.5">
                  <span
                    className={`mt-0.5 h-3 w-3 shrink-0 ${state === 'done' ? 'bg-[var(--mark)]' : state === 'live' ? 'live-pulse bg-[var(--mark-lit)]' : 'bg-transparent shadow-[inset_0_0_0_1px_var(--rule-strong)]'}`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className={`block text-[13px] ${state === 'waiting' ? 'text-[var(--ink-faint)]' : 'text-[var(--ink)]'}`}>{pass.label}</span>
                    <span className="meta block text-[var(--ink-faint)]">{pass.detail}</span>
                  </span>
                </li>
              );
            })}
          </ol>
          <div className="flex items-center justify-between gap-3 border-t border-[var(--ink)] px-3 py-2.5">
            {done ? (
              <>
                <span className="meta text-[var(--chop)]">sha 5e2c0ba7f19d…</span>
                <span className="stamp-down px-2 py-0.5 font-[Archivo,Inter,sans-serif] text-[10.5px] font-bold uppercase tracking-[0.14em] text-[var(--chop)] shadow-[inset_0_0_0_1.5px_var(--chop)]">
                  Recorded
                </span>
              </>
            ) : (
              <>
                <span className="meta text-[var(--ink-faint)]">sha f8c48dca3113…</span>
                <span className="meta text-[var(--ink-faint)]">v1 kept either way</span>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
