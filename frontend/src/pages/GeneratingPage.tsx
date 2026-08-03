import { useEffect, useRef, useState } from 'react';
import { Check, Clock3, Database, LoaderCircle, RotateCcw, TriangleAlert } from 'lucide-react';
import { useNavigate, useParams } from '../router';
import { api } from '../api';
import { Badge, Button, ErrorBanner, Header, Notice } from '../components/ui';
import { RuntimeChip } from '../components/runtime';
import { Atmosphere } from '../components/atmosphere';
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

export function GeneratingPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const manifest = useAppStore((state) => state.manifest);
  const status = useAppStore((state) => state.status);
  const setStatus = useAppStore((state) => state.setStatus);
  const setManifest = useAppStore((state) => state.setManifest);
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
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
    <div className="flex min-h-screen flex-col bg-[var(--bg)]">
      <Header
        backTo={`/projects/${id}`}
        title={manifest?.title ?? 'Generating'}
        subtitle={<span className="meta text-[var(--faint)]">{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')} elapsed</span>}
        center={<RuntimeChip runtime={runtime} />}
      />
      {error && <ErrorBanner message={error} action={<Button size="sm" onClick={() => window.location.reload()}><RotateCcw size={13} /> Retry</Button>} />}
      {runtime.label === 'FIXTURE' && (
        <Notice title="Fixture data">Stages advance against deterministic fixtures. No provider is called and nothing is billed.</Notice>
      )}

      {/* The render bay. The room brightens with the job, so the machine's
          progress is felt before it is read. */}
      <section className="relative isolate flex-1 overflow-hidden">
        <Atmosphere className="-z-10" energy={0.35 + (percent / 100) * 1.1} />

        <main className="mx-auto max-w-4xl px-4 py-12 md:py-16">
          <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
            <div>
              <p className="label mb-3">{error ? 'Run halted' : 'Assembling the cut'}</p>
              <h1 className="display text-[clamp(2rem,4.4vw,3.1rem)] text-[var(--ink)]">
                {error ? 'Generation stopped' : 'Building the scene graph'}
              </h1>
              <p className="mt-3 max-w-[54ch] text-[13px] leading-6 text-[var(--muted)]">
                {status?.current_message ?? 'Waiting for a worker to claim this job.'}
              </p>
            </div>
            <p className={`slate text-[clamp(4rem,10vw,7rem)] tabular-nums ${error ? 'text-[var(--error)]' : 'text-[var(--signal)]'}`}>
              {percent}<span className="text-[0.4em] text-[var(--faint)]">%</span>
            </p>
          </div>

          {/* The cut itself, filling scene by scene. Same strip language as the
              timeline everywhere else in the product. */}
          <div className="mt-8 overflow-hidden rounded border border-[var(--border)] bg-[var(--bg-deep)]">
            <div className="sprocket h-3" aria-hidden="true" />
            <div className="flex gap-px px-px">
              {scenes.map((scene, index) => {
                const isDone = scene.stage === 'complete';
                const isFailed = scene.stage === 'failed';
                const active = !isDone && !isFailed && scene.stage !== 'queued';
                return (
                  <div key={scene.scene_id} className="media-void relative h-14 flex-1 overflow-hidden">
                    <div
                      className={`absolute inset-x-0 bottom-0 transition-[height] duration-700 ease-[var(--ease-out)] ${isFailed ? 'bg-[var(--error-soft)]' : 'bg-gradient-to-t from-[var(--signal)] to-[var(--signal-soft)]'} ${active ? 'live-pulse' : ''}`}
                      style={{ height: `${isFailed ? 100 : scene.percent}%` }}
                    />
                    <span className={`meta absolute left-1.5 top-1.5 ${isDone ? 'text-[var(--ink)]' : 'text-[var(--faint)]'}`}>
                      {String(index + 1).padStart(2, '0')}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="sprocket h-3" aria-hidden="true" />
            <div className={`relative h-0.5 overflow-hidden bg-[var(--panel)] ${percent === 0 && !error ? 'progress-indeterminate' : ''}`}>
              <div className="h-full bg-[var(--signal)] transition-[width] duration-700 ease-[var(--ease-out)]" style={{ width: `${percent}%` }} />
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-[12px] text-[var(--muted)]">
            <span><span className="text-[var(--ink)]">{done}</span> of {scenes.length} scenes complete</span>
            {status?.generation_cap && <span>Generation actions used: {status.generation_cap.used} of {status.generation_cap.limit}</span>}
          </div>

          <div className="mt-10 border-t border-[var(--border)]">
            {scenes.map((scene, index) => (
              <SceneRow key={scene.scene_id} scene={scene} index={index} title={manifest?.scenes[index]?.title} />
            ))}
          </div>

          <p className="mt-5 max-w-[70ch] text-[12px] leading-5 text-[var(--faint)]">
            {failed
              ? 'Scenes that finished keep their versions. Reopen the project to inspect them, or retry the scenes that stopped.'
              : 'Every finished scene writes an immutable version with its own provenance record. Leaving this page does not cancel the run.'}
          </p>
        </main>
      </section>
    </div>
  );
}

function SceneRow({ scene, index, title }: { scene: SceneJobStatus; index: number; title?: string }) {
  const isDone = scene.stage === 'complete';
  const failed = scene.stage === 'failed';
  const active = !isDone && !failed && scene.stage !== 'queued';
  const stageIndex = stageOrder.indexOf(scene.stage);

  return (
    <div className="grid grid-cols-[26px_1fr_auto] items-center gap-3 border-b border-[var(--border)] py-3">
      <div className={`grid h-6 w-6 place-items-center rounded ${isDone ? 'bg-[var(--source-soft)] text-[var(--source)]' : failed ? 'bg-[var(--error-soft)] text-[var(--error)]' : active ? 'bg-[var(--signal-soft)] text-[var(--signal-ink)]' : 'bg-[var(--panel)] text-[var(--faint)]'}`}>
        {isDone ? <Check size={13} /> : failed ? <TriangleAlert size={13} /> : active ? <LoaderCircle size={12} className="animate-spin" /> : <Clock3 size={12} />}
      </div>
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="meta text-[var(--faint)]">{String(index + 1).padStart(2, '0')}</span>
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
                className={`h-[3px] w-3.5 rounded-[1px] transition-colors duration-500 ${failed ? 'bg-[var(--error-soft)]'
                  : position <= stageIndex ? (isDone ? 'bg-[var(--source)]' : 'bg-[var(--signal)]')
                  : 'bg-[var(--panel)]'}`}
              />
            ))}
          </span>
          <p className="min-w-0 truncate text-[12px] text-[var(--muted)]">
            {scene.detail ?? stageLabels[scene.stage]}
            {scene.provider && <span className="text-[var(--faint)]"> · {scene.provider}</span>}
          </p>
        </div>
      </div>
      <span className={`meta ${isDone ? 'text-[var(--source)]' : failed ? 'text-[var(--error)]' : 'text-[var(--muted)]'}`}>
        {failed ? 'Failed' : `${scene.percent}%`}
      </span>
    </div>
  );
}
