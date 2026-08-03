import { useEffect, useRef, useState } from 'react';
import { Check, Clock3, Database, LoaderCircle, RotateCcw, TriangleAlert } from 'lucide-react';
import { useNavigate, useParams } from '../router';
import { api } from '../api';
import { Badge, Button, ErrorBanner, Header, Notice } from '../components/ui';
import { RuntimeChip } from '../components/runtime';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useRuntime } from '../hooks/useRuntime';
import { useAppStore } from '../store';
import type { JobStage, SceneJobStatus } from '../types';

const stageLabels: Record<JobStage, string> = {
  queued: 'Queued',
  script_done: 'Script written',
  voiceover_done: 'Voiceover rendered',
  visuals_done: 'Visual rendered',
  evaluating: 'Evaluating output',
  retrying: 'Retrying with a new route',
  segment_rendered: 'Segment rendered',
  complete: 'Complete',
  failed: 'Needs attention',
};

/** Ordered so a scene reads as progress through named work, not a bare percentage. */
const stageOrder: JobStage[] = ['queued', 'script_done', 'voiceover_done', 'visuals_done', 'evaluating', 'segment_rendered', 'complete'];

/**
 * Frontend-only inspection hold. With `?inspect=hold` the page stops
 * redirecting when a run reports complete, so the finished state stays on
 * screen long enough to look at. It changes no request and no backend state,
 * and it says so on screen.
 */
const inspectionHold = () => new URLSearchParams(window.location.search).get('inspect') === 'hold';

export function GeneratingPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const manifest = useAppStore((state) => state.manifest);
  const status = useAppStore((state) => state.status);
  const setStatus = useAppStore((state) => state.setStatus);
  const setManifest = useAppStore((state) => state.setManifest);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [held, setHeld] = useState(false);
  const stopped = useRef(false);
  const runtime = useRuntime(manifest?.source?.development_fixture === true);
  useDocumentTitle(manifest ? `Generating · ${manifest.title}` : 'Generating');

  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    stopped.current = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const next = await api.status(id);
        if (stopped.current) return;
        setStatus(next);
        if (next.state === 'complete') {
          const completed = await api.manifest(id);
          setManifest(completed);
          if (inspectionHold()) { setHeld(true); return; }
          navigate(`/projects/${id}`, { replace: true });
          return;
        }
        if (next.state === 'failed') {
          setError(next.error ?? 'Generation stopped before finishing. The scene list below shows how far it got.');
          return;
        }
      } catch (cause) {
        if (!stopped.current) setError(cause instanceof Error ? cause.message : 'Could not read generation status.');
      }
      if (!stopped.current) timer = setTimeout(poll, 2000);
    };
    void poll();
    return () => { stopped.current = true; if (timer) clearTimeout(timer); };
  }, [id, navigate, setManifest, setStatus]);

  const scenes: SceneJobStatus[] = status?.scenes ?? manifest?.scenes.map((scene) => ({ scene_id: scene.scene_id, stage: 'queued' as const, percent: 0 })) ?? [];
  const percent = status?.percent ?? 0;
  const done = scenes.filter((scene) => scene.stage === 'complete').length;
  const failed = scenes.some((scene) => scene.stage === 'failed');

  return (
    <div className="flex min-h-screen flex-col bg-[var(--paper)]">
      <Header
        backTo={`/projects/${id}`}
        title={manifest?.title ?? 'Generating'}
        subtitle={<span className="meta text-[var(--ink-faint)]">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')} elapsed</span>}
        center={<RuntimeChip runtime={runtime} />}
      />
      {error && <ErrorBanner message={error} action={<Button size="sm" onClick={() => window.location.reload()}><RotateCcw size={13} /> Retry</Button>} />}
      {held && (
        <Notice tone="neutral" title="Inspection hold">
          The run reported complete. This view stops redirecting so the finished render bay can be inspected; no request was changed and no backend state was written.
          <button className="ml-1 underline underline-offset-2" onClick={() => navigate(`/projects/${id}`, { replace: true })}>Open the editor</button>
        </Notice>
      )}
      {runtime.label === 'FIXTURE' && (
        <Notice title="Fixture data">Stages advance against deterministic fixtures. No provider is called and nothing is billed.</Notice>
      )}

      {/* The render bay. The plate carries the work in progress; the sheet
          beside it prints the log, one named step per line. */}
      <main className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,32rem)]">
        <section aria-label="Render bay" className="on-plate relative flex min-h-[320px] flex-col justify-between bg-[var(--plate-deep)] p-5 md:p-8">
          <div className="flex items-start justify-between gap-6">
            <div>
              <p className="label" style={{ color: error ? 'var(--fail)' : 'var(--mark-lit)' }}>{error ? 'Run halted' : 'Rendering'}</p>
              <h1 className="display mt-3 max-w-[16ch] text-[clamp(1.5rem,3vw,2.5rem)] uppercase text-[var(--plate-ink)]">
                {error ? 'Generation stopped' : 'Building the scene graph'}
              </h1>
              <p className="mt-3 max-w-[46ch] text-[13px] leading-6 text-[var(--plate-soft)]">
                {status?.current_message ?? 'Waiting for a worker to claim this job.'}
              </p>
            </div>
            <p className="slate shrink-0 text-[clamp(3.5rem,9vw,6.5rem)]" style={{ color: error ? 'var(--fail)' : 'var(--mark-lit)' }}>
              {percent}<span className="text-[0.34em] text-[var(--plate-faint)]">%</span>
            </p>
          </div>

          {/* One column per scene, filling as its work lands. */}
          <div className="mt-8">
            <div className="flex gap-px">
              {scenes.map((scene, index) => {
                const isDone = scene.stage === 'complete';
                const isFailed = scene.stage === 'failed';
                const active = !isDone && !isFailed && scene.stage !== 'queued';
                return (
                  <div key={scene.scene_id} className="relative h-24 flex-1 overflow-hidden bg-[var(--plate)] md:h-32">
                    <div
                      className={`absolute inset-x-0 bottom-0 transition-[height] duration-700 ease-[var(--ease-out)] ${active ? 'live-pulse' : ''}`}
                      style={{
                        height: `${isFailed ? 100 : scene.percent}%`,
                        background: isFailed ? 'var(--fail)' : 'linear-gradient(to top, var(--mark), color-mix(in oklab, var(--mark) 35%, transparent))',
                      }}
                    />
                    <span className={`meta absolute left-1.5 top-1.5 ${isDone ? 'text-[var(--plate-ink)]' : 'text-[var(--plate-faint)]'}`}>
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    {isDone && <span className="absolute bottom-1.5 right-1.5 h-2 w-2 bg-[var(--chop-lit)]" title="Recorded" />}
                  </div>
                );
              })}
            </div>
            <div className={`relative mt-px h-1 overflow-hidden bg-[var(--plate)] ${percent === 0 && !error ? 'progress-indeterminate' : ''}`}>
              <div className="h-full bg-[var(--mark)] transition-[width] duration-700 ease-[var(--ease-out)]" style={{ width: `${percent}%` }} />
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-[12px] text-[var(--plate-soft)]">
              <span><span className="text-[var(--plate-ink)]">{done}</span> of {scenes.length} scenes complete</span>
              {status?.generation_cap && <span>Generation actions used: {status.generation_cap.used} of {status.generation_cap.limit}</span>}
            </div>
          </div>
        </section>

        <section aria-label="Render log" className="flex min-h-0 flex-col border-t border-[var(--ink)] bg-[var(--paper-raised)] lg:border-l lg:border-t-0">
          <div className="flex h-9 shrink-0 items-center justify-between border-b border-[var(--rule)] px-3">
            <span className="label">Render log</span>
            <span className="meta text-[var(--ink-faint)]">{scenes.length} scenes</span>
          </div>
          <div className="ruled min-h-0 flex-1 overflow-y-auto px-3">
            {scenes.map((scene, index) => (
              <SceneRow key={scene.scene_id} scene={scene} index={index} title={manifest?.scenes[index]?.title} />
            ))}
          </div>
          <p className="shrink-0 border-t border-[var(--ink)] p-3 text-[12px] leading-5 text-[var(--ink-soft)]">
            {failed
              ? 'Scenes that finished keep their versions. Reopen the project to inspect them, or retry the scenes that stopped.'
              : 'Every finished scene writes an immutable version with its own provenance record. Leaving this page does not cancel the run.'}
          </p>
        </section>
      </main>
    </div>
  );
}

function SceneRow({ scene, index, title }: { scene: SceneJobStatus; index: number; title?: string }) {
  const isDone = scene.stage === 'complete';
  const failed = scene.stage === 'failed';
  const active = !isDone && !failed && scene.stage !== 'queued';
  const stageIndex = stageOrder.indexOf(scene.stage);

  return (
    <div className="grid grid-cols-[22px_1fr_auto] items-center gap-3 py-2.5">
      <div className={`grid h-5 w-5 place-items-center ${isDone ? 'bg-[var(--chop-wash)] text-[var(--chop)]' : failed ? 'bg-[var(--fail-wash)] text-[var(--fail)]' : active ? 'bg-[var(--mark-wash)] text-[var(--mark-ink)]' : 'bg-[var(--paper-sunk)] text-[var(--ink-faint)]'}`}>
        {isDone ? <Check size={12} /> : failed ? <TriangleAlert size={12} /> : active ? <LoaderCircle size={11} className="animate-spin" /> : <Clock3 size={11} />}
      </div>
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="meta text-[var(--ink-faint)]">{String(index + 1).padStart(2, '0')}</span>
          <span className="truncate text-[13px] font-medium text-[var(--ink)]">{title ?? `Scene ${index + 1}`}</span>
          {scene.generation_mode === 'cached' && <Badge tone="neutral"><Database size={10} /> Cached</Badge>}
          {scene.generation_mode === 'fixture' && <Badge tone="warning">Fixture</Badge>}
        </div>
        <div className="mt-1.5 flex items-center gap-2">
          {/* One pip per named stage: the work reads as steps, not a number. */}
          <span className="flex gap-0.5" aria-hidden="true">
            {stageOrder.map((stage, position) => (
              <span
                key={stage}
                className={`h-[3px] w-3.5 transition-colors duration-500 ${failed ? 'bg-[var(--fail-wash)]'
                  : position <= stageIndex ? (isDone ? 'bg-[var(--chop)]' : 'bg-[var(--mark)]')
                  : 'bg-[var(--paper-sunk)]'}`}
              />
            ))}
          </span>
          <p className="min-w-0 truncate text-[12px] text-[var(--ink-soft)]">
            {scene.detail ?? stageLabels[scene.stage]}
            {scene.provider && <span className="text-[var(--mark-ink)]"> · {scene.provider}</span>}
          </p>
        </div>
      </div>
      <span className={`meta ${isDone ? 'text-[var(--chop)]' : failed ? 'text-[var(--fail)]' : 'text-[var(--ink-soft)]'}`}>
        {failed ? 'Failed' : `${scene.percent}%`}
      </span>
    </div>
  );
}
