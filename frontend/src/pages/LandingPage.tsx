import { ArrowRight, Check, MessageSquareText, Play, ShieldCheck, Sparkles } from 'lucide-react';
import { Link, useNavigate } from '../router';
import { Button, Header } from '../components/ui';

const seededProjectId = import.meta.env.VITE_SEEDED_PROJECT_ID ?? (import.meta.env.VITE_USE_FIXTURES === 'true' ? 'fixtureProject00000001' : null);

export function LandingPage() {
  const navigate = useNavigate();
  return (
    <div className="min-h-screen bg-[var(--bg)]">
      <Header actions={<Link to="/new" className="text-sm text-[var(--muted)] hover:text-[var(--ink)]">Create a demo</Link>} />
      <main>
        <section className="mx-auto grid min-h-[calc(100vh-3.5rem)] max-w-7xl items-center gap-14 px-5 py-16 md:px-10 lg:grid-cols-[0.92fr_1.08fr] lg:py-24">
          <div className="max-w-xl">
            <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--muted)]">
              <Sparkles size={13} className="text-[var(--primary)]" />
              Scene-based demo production
            </div>
            <h1 className="max-w-[13ch] text-balance text-[clamp(2.8rem,7vw,5.7rem)] font-semibold leading-[0.97] tracking-[-0.04em] text-[var(--ink)]">
              Your product footage, properly presented.
            </h1>
            <p className="mt-7 max-w-[58ch] text-pretty text-base leading-7 text-[var(--muted)] md:text-lg">
              Upload a screen recording. Demoform writes the cut, narrates it, and builds the visual world around your real product. Fix any scene with a timeline comment.
            </p>
            <div className="mt-9 flex flex-wrap gap-3">
              <Button variant="primary" className="min-h-11 px-5" onClick={() => navigate('/new')}>
                Start a new project <ArrowRight size={16} />
              </Button>
              <Button className="min-h-11 px-5" disabled={!seededProjectId} onClick={() => seededProjectId && navigate(`/projects/${seededProjectId}`)}>
                <Play size={15} fill="currentColor" /> {seededProjectId ? 'Open demo project' : 'Demo project pending'}
              </Button>
            </div>
            <div className="mt-10 flex flex-wrap gap-x-6 gap-y-2 text-sm text-[var(--muted)]">
              <span className="inline-flex items-center gap-2"><Check size={14} className="text-[var(--accent)]" /> Real product footage</span>
              <span className="inline-flex items-center gap-2"><Check size={14} className="text-[var(--accent)]" /> Scene-level regeneration</span>
              <span className="inline-flex items-center gap-2"><Check size={14} className="text-[var(--accent)]" /> Export-ready MP4</span>
            </div>
          </div>

          <div className="relative min-w-0 lg:pl-6">
            <div aria-hidden="true" className="absolute -inset-10 -z-10 bg-[radial-gradient(circle_at_center,var(--primary-soft),transparent_64%)] opacity-60" />
            <div className="overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] shadow-2xl shadow-black/60">
              <div className="flex h-11 items-center justify-between border-b border-[var(--border)] px-4">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-[var(--error)]" />
                  <span className="h-2 w-2 rounded-full bg-[var(--warning)]" />
                  <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
                </div>
                <span className="text-xs text-[var(--muted)]">Ripple launch cut</span>
                <span className="font-mono text-[10px] text-[var(--faint)]">01:14</span>
              </div>
              <div className="aspect-video p-5 md:p-7">
                <div className="checker relative h-full overflow-hidden rounded-lg border border-[var(--border)]">
                  <div className="absolute inset-[9%] overflow-hidden rounded-md border border-white/15 bg-[oklch(0.22_0.025_245)] shadow-2xl shadow-black/70">
                    <div className="flex h-8 items-center border-b border-white/10 px-3 text-[8px] text-white/60">Ripple / Product overview</div>
                    <div className="grid h-[calc(100%-2rem)] grid-cols-[24%_1fr]">
                      <div className="border-r border-white/10 p-3"><div className="h-2 w-14 rounded bg-white/20" /></div>
                      <div className="grid grid-cols-2 gap-3 p-3">
                        <div className="rounded bg-white/10 p-2"><div className="h-2 w-16 rounded bg-white/25" /></div>
                        <div className="rounded bg-[oklch(0.59_0.188_35.8)]/80 p-2"><div className="h-2 w-14 rounded bg-white/70" /></div>
                        <div className="col-span-2 rounded bg-white/10" />
                      </div>
                    </div>
                  </div>
                  <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/15 bg-black/70 px-3 py-1.5 text-[9px] text-white/75 backdrop-blur">
                    <Play size={9} fill="currentColor" /> 00:24 / 01:14
                  </div>
                </div>
              </div>
              <div className="border-t border-[var(--border)] p-3">
                <div className="mb-2 grid grid-cols-[56px_repeat(6,minmax(70px,1fr))] gap-1.5 text-[9px] text-[var(--faint)]">
                  <span>Visual</span>
                  {['Intro', 'Dashboard', 'Activity', 'B-roll', 'Export', 'Outro'].map((item, index) => (
                    <span key={item} className={`truncate rounded border px-2 py-3 ${index === 2 ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--ink)]' : 'border-[var(--border)] bg-[var(--panel)]'}`}>{item}</span>
                  ))}
                </div>
                <div className="grid grid-cols-[56px_1fr] gap-1.5 text-[9px] text-[var(--faint)]">
                  <span>Voice</span><span className="rounded border border-[var(--border)] bg-[var(--panel)] px-2 py-2">Narration assembled across 6 scenes</span>
                </div>
              </div>
            </div>
            <div className="absolute -bottom-7 -left-3 hidden w-64 rounded-xl border border-[var(--border-strong)] bg-[var(--panel)] p-3 shadow-2xl md:block">
              <div className="flex items-center gap-2 text-xs font-medium text-[var(--ink)]"><MessageSquareText size={14} className="text-[var(--primary)]" /> Timeline change applied</div>
              <p className="mt-1.5 text-[11px] leading-4 text-[var(--muted)]">Voiceover v2 is live. Only this scene was rendered again.</p>
            </div>
            <div className="absolute -right-2 -top-6 hidden rounded-xl border border-[var(--border-strong)] bg-[var(--panel)] px-3 py-2.5 shadow-xl md:flex md:items-center md:gap-2">
              <ShieldCheck size={15} className="text-[var(--accent)]" />
              <span className="text-[11px] text-[var(--muted)]">Provenance stored</span>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
