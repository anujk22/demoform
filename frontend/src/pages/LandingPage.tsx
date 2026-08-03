import { ArrowRight, Play } from 'lucide-react';
import { Link, useNavigate } from '../router';
import { Button, Logo } from '../components/ui';
import { Atmosphere } from '../components/atmosphere';
import { ProvenanceTrace } from '../components/trace';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

const seededProjectId = import.meta.env.VITE_SEEDED_PROJECT_ID ?? (import.meta.env.VITE_USE_FIXTURES === 'true' ? 'fixtureProject00000001' : null);

/** The cut the hero strip describes. Real shape of a Demoform project. */
const strip = [
  { n: '01', kind: 'Intro card', at: '0:00', generated: true, span: 6 },
  { n: '02', kind: 'Product footage', at: '0:06', generated: false, span: 12 },
  { n: '03', kind: 'Product footage', at: '0:18', generated: false, span: 13 },
  { n: '04', kind: 'Generated b-roll', at: '0:31', generated: true, span: 7 },
  { n: '05', kind: 'Product footage', at: '0:38', generated: false, span: 12 },
  { n: '06', kind: 'Outro card', at: '0:50', generated: true, span: 10 },
];

/** The record behind scene 02's voiceover, as the drawer would show it. */
const record = [
  ['Provider', 'elevenlabs'],
  ['Model', 'eleven_multilingual_v2'],
  ['Attempts', '1'],
  ['Cost', '0.0041 USD'],
  ['Output SHA-256', 'f8c48dca31139d97…'],
];

const traceFacts = {
  provider: 'elevenlabs',
  model: 'eleven_multilingual_v2',
  attempts: 1,
  costUsd: 0.0041,
  outputSha256: 'f8c48dca31139d97',
};

export function LandingPage() {
  const navigate = useNavigate();
  useDocumentTitle(null);

  return (
    <div className="min-h-screen overflow-x-hidden bg-[var(--bg)]">
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-[var(--border)] bg-[var(--bg)]/80 px-5 backdrop-blur-xl md:px-8">
        <Logo />
        <Link to="/new" className="label transition-colors hover:text-[var(--ink)]">Create a demo →</Link>
      </header>

      <main>
        {/* Hero. The room is lit by the two channels the product works in. */}
        <section className="relative isolate overflow-hidden border-b border-[var(--border)] px-5 pb-16 pt-20 md:px-8 md:pb-24 md:pt-28">
          <Atmosphere className="-z-10" />
          <div className="mx-auto max-w-[1500px]">
            <p className="meta mb-12 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--border)] pb-3 text-[var(--faint)] md:justify-end">
              <span>SCENE-BASED DEMO PRODUCTION</span>
              <span className="hidden text-[var(--border-strong)] md:inline">/</span>
              <span>1920×1080 · 30 FPS · H.264 AAC</span>
            </p>
            <h1 className="display max-w-[15ch] text-[clamp(3.2rem,9.5vw,8.5rem)] text-[var(--ink)]">
              Your product,<br />on the&nbsp;<span className="text-[var(--signal)]">record</span>
            </h1>
            <div className="mt-12 flex flex-col gap-x-16 gap-y-8 lg:flex-row lg:items-end lg:justify-between">
              <p className="max-w-[46ch] flex-1 text-[15px] leading-7 text-[var(--muted)]">
                Demoform cuts a screen recording into scenes, writes and voices the narration, and builds the visuals around your real footage. Every generated frame keeps the run that made it.
              </p>
              <div className="flex flex-wrap items-center gap-2.5">
                <Button variant="primary" className="h-11 px-5 text-[14px]" onClick={() => navigate('/new')}>
                  Start a new project <ArrowRight size={16} />
                </Button>
                <Button
                  className="h-11 px-5 text-[14px]"
                  disabled={!seededProjectId}
                  onClick={() => seededProjectId && navigate(`/projects/${seededProjectId}`)}
                >
                  <Play size={14} fill="currentColor" /> {seededProjectId ? 'Open the demo project' : 'Demo project pending'}
                </Button>
              </div>
            </div>

            {/* The cut itself, running under the headline. Teaches the colour
                rule before a word explains it. */}
            <Filmstrip />
          </div>
        </section>

        {/* The real editor, edge to edge, mounted like a frame on a strip. */}
        <figure className="border-b border-[var(--border)] bg-[var(--surface)]">
          <div className="sprocket h-4 border-b border-[var(--border)]" aria-hidden="true" />
          <img
            src="/editor-still.jpg"
            width={2040}
            height={634}
            alt="Demoform's editor lanes: numbered scene cards on a visual track above their voiceover scripts, each card showing its active version and provider."
            className="iris-in block w-full min-w-[880px] max-w-none"
          />
          <div className="sprocket h-4 border-t border-[var(--border)]" aria-hidden="true" />
        </figure>

        <section aria-label="How a cut is structured" className="border-b border-[var(--border)]">
          <div className="mx-auto max-w-[1500px] px-5 py-16 md:px-8 md:py-20">
            <div className="reveal flex flex-wrap items-baseline justify-between gap-x-8 gap-y-3">
              <h2 className="display max-w-[16ch] text-[clamp(2rem,4vw,3.4rem)] text-[var(--ink)]">
                A cut you can take apart
              </h2>
              <p className="max-w-[42ch] text-[14px] leading-6 text-[var(--muted)]">
                Scenes are immutable versions, not a flattened render. Correct one and only that segment is rebuilt.
              </p>
            </div>

            <ol className="mt-12 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-6">
              {strip.map((scene, index) => (
                <li
                  key={scene.n}
                  className="reveal group rounded border border-[var(--border)] bg-[var(--surface)] p-3 transition-colors hover:border-[var(--border-strong)]"
                  style={{ animationDelay: `${index * 40}ms` }}
                >
                  <div className="flex items-baseline justify-between">
                    <span className="slate text-[26px] text-[var(--border-strong)] transition-colors group-hover:text-[var(--faint)]">{scene.n}</span>
                    <span className="meta text-[var(--faint)]">{scene.at}</span>
                  </div>
                  <div className={`mt-4 h-10 rounded-sm ${scene.generated
                    ? 'bg-gradient-to-br from-[var(--signal)] to-[var(--signal-soft)]'
                    : 'media-void shadow-[inset_0_0_0_1px_var(--source-soft),inset_0_0_20px_-4px_var(--source)]'}`} />
                  <p className={`mt-2.5 text-[12px] ${scene.generated ? 'text-[var(--signal-ink)]' : 'text-[var(--source-ink)]'}`}>{scene.kind}</p>
                </li>
              ))}
            </ol>
            <Legend className="mt-5" />
          </div>
        </section>

        {/* Provenance. The claim that separates this from a prompt box. */}
        <section className="border-b border-[var(--border)]">
          <div className="mx-auto grid max-w-[1500px] items-center gap-10 px-5 py-16 md:px-8 md:py-20 lg:grid-cols-2 lg:gap-16">
            <div className="reveal">
              <h2 className="display max-w-[13ch] text-[clamp(2rem,4vw,3.4rem)] text-[var(--ink)]">
                Every asset says where it came from
              </h2>
              <p className="mt-6 max-w-[52ch] text-[14px] leading-7 text-[var(--muted)]">
                Each generated version stores the Genblaze run that produced it: provider, model, attempt count, cost, and the hash of the exact bytes. Demoform reads that record, it never rewrites it. Reusing a cached result does not mint a new one.
              </p>
            </div>
            <div className="reveal space-y-3">
            <ProvenanceTrace facts={traceFacts} />
            <dl className="rounded border border-[var(--border)] bg-[var(--surface)]">
              <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-2.5">
                <span className="label">Provenance</span>
                <span className="meta text-[var(--faint)]">scene 02 · voiceover · v1</span>
              </div>
              {record.map(([term, value]) => (
                <div key={term} className="flex items-baseline justify-between gap-4 border-b border-[var(--border)] px-4 py-2.5 last:border-b-0">
                  <dt className="text-[12px] text-[var(--muted)]">{term}</dt>
                  <dd className="meta text-[var(--ink)]">{value}</dd>
                </div>
              ))}
            </dl>
            </div>
          </div>
        </section>

        <section className="relative isolate overflow-hidden px-5 py-20 md:px-8 md:py-28">
          <Atmosphere className="-z-10 opacity-40" />
          <div className="mx-auto flex max-w-[1500px] flex-col items-start justify-between gap-8 sm:flex-row sm:items-center">
            <h2 className="display max-w-[18ch] text-[clamp(1.9rem,3.4vw,3rem)] text-[var(--ink)]">
              Bring a recording. Leave with a demo.
            </h2>
            <Button variant="primary" className="h-11 shrink-0 px-5 text-[14px]" onClick={() => navigate('/new')}>
              Start a new project <ArrowRight size={16} />
            </Button>
          </div>
        </section>
      </main>
    </div>
  );
}

/** Duration-proportional strip with a playhead running its length, on loop. */
function Filmstrip() {
  return (
    <div className="mt-16 overflow-hidden rounded border border-[var(--border)] bg-[var(--bg-deep)]">
      <div className="flex items-center justify-between border-b border-[var(--border)] px-3 py-1.5">
        <span className="label">Timeline</span>
        <span className="meta text-[var(--faint)]">6 scenes · 1:00</span>
      </div>
      <div className="relative">
        <div className="sprocket h-3 opacity-70" aria-hidden="true" />
        <div className="flex gap-px px-px">
          {strip.map((scene, index) => (
            <div
              key={scene.n}
              className="scene-rise relative h-16 overflow-hidden sm:h-20"
              style={{ flex: `${scene.span} 1 0`, animationDelay: `${240 + index * 70}ms` }}
            >
              <div className={`h-full ${scene.generated
                ? 'bg-gradient-to-b from-[var(--signal-soft)] to-[var(--bg-deep)]'
                : 'media-void shadow-[inset_0_-24px_28px_-24px_var(--source)]'}`} />
              <span className={`meta absolute left-1.5 top-1.5 ${scene.generated ? 'text-[var(--signal-ink)]' : 'text-[var(--source-ink)]'}`}>{scene.n}</span>
              <span className="absolute inset-x-0 bottom-0 h-[3px]" style={{ background: scene.generated ? 'var(--signal)' : 'var(--source)' }} />
            </div>
          ))}
        </div>
        <div className="sprocket h-3 opacity-70" aria-hidden="true" />
        <span
          aria-hidden="true"
          className="strip-scan pointer-events-none absolute inset-y-0 w-px bg-[var(--ink)] shadow-[0_0_12px_2px_var(--signal)]"
        />
      </div>
      <div className="flex items-center justify-between gap-4 border-t border-[var(--border)] px-3 py-2">
        <Legend />
        <span className="meta text-[var(--faint)]">60s of source</span>
      </div>
    </div>
  );
}

function Legend({ className = '' }: { className?: string }) {
  return (
    <p className={`flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[11px] text-[var(--faint)] ${className}`}>
      <span className="flex items-center gap-1.5">
        <span className="h-2 w-2 rounded-[1px] bg-[var(--source)]" /> your recording
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-2 w-2 rounded-[1px] bg-[var(--signal)]" /> generated by Demoform
      </span>
    </p>
  );
}
