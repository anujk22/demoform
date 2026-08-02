import { useEffect, useRef, useState } from 'react';
import { Check, Clock3, Database, LoaderCircle, RotateCcw, TriangleAlert } from 'lucide-react';
import { useNavigate, useParams } from '../router';
import { api } from '../api';
import { Badge, Button, ErrorBanner, Header } from '../components/ui';
import { useAppStore } from '../store';
import type { JobStage, SceneJobStatus } from '../types';

const labels: Record<JobStage, string> = {
  queued: 'Queued',
  script_done: 'Script ready',
  voiceover_done: 'Voiceover ready',
  visuals_done: 'Visual ready',
  evaluating: 'Evaluating',
  retrying: 'Retrying route',
  segment_rendered: 'Segment rendered',
  complete: 'Complete',
  failed: 'Needs attention',
};

export function GeneratingPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const manifest = useAppStore((state) => state.manifest);
  const status = useAppStore((state) => state.status);
  const setStatus = useAppStore((state) => state.setStatus);
  const setManifest = useAppStore((state) => state.setManifest);
  const [error, setError] = useState<string | null>(null);
  const stopped = useRef(false);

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
          setError(next.error ?? 'Generation stopped. Open the project status for details.');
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

  const scenes: SceneJobStatus[] = status?.scenes ?? manifest?.scenes.map((scene) => ({ scene_id: scene.scene_id, stage: 'queued', percent: 0 })) ?? [];

  return (
    <div className="min-h-screen bg-[var(--bg)]">
      <Header backTo={`/projects/${id}/review`} title={manifest?.title ?? 'Generating demo'} center={<span className="font-mono text-xs text-[var(--muted)]">{status?.percent ?? 0}%</span>} />
      {error && <ErrorBanner message={error} />}
      <main className="mx-auto max-w-5xl px-5 py-12 md:px-8 md:py-16">
        <div className="mx-auto max-w-2xl text-center">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-xl border border-[var(--primary)]/40 bg-[var(--primary-soft)] text-[var(--primary)]"><LoaderCircle size={22} className="animate-spin" /></div>
          <h1 className="mt-5 text-2xl font-semibold tracking-[-0.025em] text-[var(--ink)]">Assembling your scene graph</h1>
          <p className="mt-2 text-sm text-[var(--muted)]">{status?.current_message ?? 'Waiting for the worker to claim this job.'}</p>
          <div className="mt-6 h-2 overflow-hidden rounded-full bg-[var(--panel)]">
            <div className="progress-live h-full rounded-full transition-[width] duration-500" style={{ width: `${status?.percent ?? 2}%` }} />
          </div>
          {status?.generation_cap && <p className="mt-3 text-xs text-[var(--muted)]">Generation actions: {status.generation_cap.used} of {status.generation_cap.limit}</p>}
        </div>

        <section aria-label="Scene generation status" className="mt-12 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
          {scenes.map((scene, index) => {
            const isDone = scene.stage === 'complete';
            const failed = scene.stage === 'failed';
            return (
              <div key={scene.scene_id} className="grid grid-cols-[40px_1fr_auto] items-center gap-3 border-b border-[var(--border)] px-4 py-4 last:border-b-0">
                <div className={`grid h-8 w-8 place-items-center rounded-lg ${isDone ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : failed ? 'bg-[var(--error-soft)] text-[var(--error)]' : 'bg-[var(--panel)] text-[var(--muted)]'}`}>
                  {isDone ? <Check size={15} /> : failed ? <TriangleAlert size={15} /> : scene.stage === 'queued' ? <Clock3 size={14} /> : <LoaderCircle size={14} className="animate-spin" />}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium text-[var(--ink)]">{manifest?.scenes[index]?.title ?? `Scene ${index + 1}`}</span>
                    {scene.generation_mode === 'cached' && <Badge tone="warning"><Database size={10} /> Cached reuse</Badge>}
                    {scene.generation_mode === 'fixture' && <Badge tone="warning">Fixture</Badge>}
                  </div>
                  <p className="mt-1 truncate text-xs text-[var(--muted)]">{scene.detail ?? labels[scene.stage]}{scene.provider ? ` / ${scene.provider}` : ''}</p>
                </div>
                <span className="font-mono text-xs text-[var(--muted)]">{scene.percent}%</span>
              </div>
            );
          })}
        </section>
        {error && <div className="mt-6 text-center"><Button onClick={() => window.location.reload()}><RotateCcw size={14} /> Retry status check</Button></div>}
      </main>
    </div>
  );
}
