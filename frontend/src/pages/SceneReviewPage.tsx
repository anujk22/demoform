import { useEffect, useMemo, useState } from 'react';
import { Film, RefreshCw } from 'lucide-react';
import { useNavigate, useParams } from '../router';
import { api } from '../api';
import { Badge, Button, EmptyState, ErrorBanner, Field, Header, Notice, Panel, Skeleton, TextInput } from '../components/ui';
import { RuntimeChip } from '../components/runtime';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useEscape } from '../hooks/useEscape';
import { useRuntime } from '../hooks/useRuntime';
import { useAppStore } from '../store';
import { activeScenes, formatTime, sceneKindLabel, type FrameSample, type Scene } from '../types';

const snap = (value: number) => Math.round(value * 2) / 2;

export function SceneReviewPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const manifest = useAppStore((state) => state.manifest);
  const setManifest = useAppStore((state) => state.setManifest);
  const updateManifest = useAppStore((state) => state.updateManifest);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [steering, setSteering] = useState('');
  const [showSteering, setShowSteering] = useState(false);
  const [frames, setFrames] = useState<FrameSample[]>([]);
  const [framesError, setFramesError] = useState<string | null>(null);
  const [framesLoading, setFramesLoading] = useState(true);
  const runtime = useRuntime(manifest?.source?.development_fixture === true);
  useDocumentTitle(manifest ? `Review scenes · ${manifest.title}` : 'Review scenes');
  useEscape(() => setShowSteering(false), showSteering);

  useEffect(() => {
    if (manifest?.project_id === id) return;
    setBusy(true);
    api.manifest(id).then(setManifest).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : 'Project could not be loaded.');
    }).finally(() => setBusy(false));
  }, [id, manifest?.project_id, setManifest]);

  useEffect(() => {
    api.frames(id).then(setFrames).catch((cause: unknown) => {
      setFramesError(cause instanceof Error ? cause.message : 'Sampled frames could not be loaded.');
    }).finally(() => setFramesLoading(false));
  }, [id]);

  const scenes = useMemo(() => manifest ? activeScenes(manifest) : [], [manifest]);
  const totalDuration = scenes.reduce((sum, scene) => sum + scene.target_duration_s, 0);

  const updateScene = (sceneId: string, change: (scene: Scene) => Scene) => {
    updateManifest((current) => ({
      ...current,
      scenes: current.scenes.map((scene) => scene.scene_id === sceneId ? change(scene) : scene),
    }));
  };

  /**
   * Moves one footage boundary, keeping the scene at least 3s and at most 20s
   * and holding trim and target duration in step with the source range.
   */
  const setBoundary = (scene: Scene, edge: 'in' | 'out', raw: number) => {
    updateScene(scene.scene_id, (current) => {
      const from = current.recording_in_s ?? 0;
      const to = current.recording_out_s ?? from + 3;
      if (edge === 'in') {
        const in_s = snap(Math.min(raw, to - 3));
        return { ...current, recording_in_s: in_s, trim: { in_s, out_s: to }, target_duration_s: to - in_s };
      }
      const out_s = snap(Math.max(raw, from + 3));
      return { ...current, recording_out_s: out_s, trim: { in_s: from, out_s }, target_duration_s: Math.min(20, out_s - from) };
    });
  };

  const saveAndGenerate = async () => {
    if (!manifest) return;
    const invalid = scenes.find((scene) => scene.target_duration_s < 3 || scene.target_duration_s > 20);
    if (invalid) { setError(`"${invalid.title}" is ${invalid.target_duration_s.toFixed(1)}s. Every scene must run between 3 and 20 seconds.`); return; }
    setBusy(true);
    setError(null);
    try {
      const saved = await api.saveScenes(id, manifest);
      setManifest(saved);
      await api.generate(id);
      navigate(`/projects/${id}/generating`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Generation could not start.');
    } finally {
      setBusy(false);
    }
  };

  const regeneratePlan = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await api.analyze(id, steering.trim() || undefined);
      setManifest(next);
      setShowSteering(false);
      setSteering('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The scene plan could not be regenerated.');
    } finally {
      setBusy(false);
    }
  };

  if (!manifest && !busy) {
    return (
      <div className="min-h-screen bg-[var(--bg)]">
        <Header backTo="/new" />
        <EmptyState icon={<Film size={18} />} title="No scene plan yet" detail="Upload a recording and run analysis before reviewing scenes." />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg)]">
      <Header
        backTo="/new"
        title="Review scenes"
        subtitle={manifest && <span className="meta text-[var(--faint)]">{scenes.length} scenes · {formatTime(totalDuration)}</span>}
        center={<RuntimeChip runtime={runtime} />}
        actions={<Button variant="primary" loading={busy} disabled={!manifest} onClick={saveAndGenerate}>Generate demo</Button>}
      />
      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
      {runtime.label === 'FIXTURE' && (
        <Notice title="Fixture data">This scene plan is a deterministic development fixture and does not represent provider output.</Notice>
      )}

      {manifest && (
        <main className="mx-auto max-w-6xl px-4 py-8 md:px-6">
          <div className="mb-8 flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div className="max-w-[62ch]">
              <p className="label mb-3">Step 2 of 3 · approve the structure</p>
              <h1 className="display text-[clamp(1.8rem,4vw,2.7rem)] text-[var(--ink)]">Approve the structure before generation</h1>
              <p className="mt-3 text-[13px] leading-6 text-[var(--muted)]">
                Set boundaries, titles, and narration now. Generation freezes the source range for every footage scene, though you can still trim inside it later.
              </p>
            </div>
            <div className="relative shrink-0">
              <Button onClick={() => setShowSteering((value) => !value)} aria-expanded={showSteering}><RefreshCw size={13} /> Regenerate plan</Button>
              {showSteering && (
                <div className="overlay-in absolute right-0 top-10 z-30 w-[min(23rem,calc(100vw-2rem))] rounded border border-[var(--border-strong)] bg-[var(--panel)] p-3.5">
                  <Field label="Steering note" hint="Optional">
                    <textarea autoFocus className="control min-h-20 resize-none" value={steering} onChange={(event) => setSteering(event.target.value)} placeholder="Shorten the opening and spend more time on export." />
                  </Field>
                  <p className="mt-2 text-[12px] leading-5 text-[var(--muted)]">Regenerating replaces every scene in this plan. Edits above are discarded.</p>
                  <div className="mt-3 flex justify-end gap-2">
                    <Button variant="ghost" onClick={() => setShowSteering(false)}>Cancel</Button>
                    <Button variant="primary" loading={busy} onClick={regeneratePlan}>Regenerate</Button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <Panel
            title="Sampled footage"
            aside={<span className="meta text-[var(--faint)]">{manifest.source ? `${formatTime(manifest.source.duration_s)} source` : 'No source'}</span>}
            bodyClassName="p-3"
            className="mb-8"
          >
            {framesLoading ? (
              <div className="flex gap-1" aria-busy="true">
                {Array.from({ length: 12 }, (_, index) => <Skeleton key={index} className="h-16 flex-1" />)}
              </div>
            ) : framesError && runtime.label !== 'FIXTURE' ? (
              <p className="px-1 py-6 text-center text-[13px] text-[var(--error)]">{framesError}</p>
            ) : frames.length === 0 ? (
              <p className="px-1 py-6 text-center text-[13px] text-[var(--muted)]">No frames were sampled from this recording.</p>
            ) : (
              <div className="scrollbar-thin overflow-x-auto">
                <div className="relative min-w-[760px]">
                  <div className="flex gap-1">
                    {frames.map((frame, index) => {
                      const owning = scenes.find((scene) => scene.kind === 'footage' && scene.recording_in_s !== undefined && scene.recording_out_s !== undefined && frame.t_s >= scene.recording_in_s && frame.t_s <= scene.recording_out_s);
                      return (
                        <div key={index} className={`media-void relative h-16 flex-1 overflow-hidden rounded-sm border ${owning ? 'border-[var(--primary)]/60' : 'border-[var(--border)]'}`}>
                          {frame.url && <img src={frame.url} alt={`Frame at ${formatTime(frame.t_s)}`} className="h-full w-full object-cover" />}
                          <span className="meta absolute bottom-0.5 left-0.5 rounded-sm bg-black/75 px-1 text-[var(--muted)]">{formatTime(frame.t_s)}</span>
                        </div>
                      );
                    })}
                  </div>
                  <div className="pointer-events-none absolute inset-0" aria-label="Scene boundaries">
                    {scenes.filter((scene) => scene.kind === 'footage').flatMap((scene) => (['in', 'out'] as const).map((edge) => (
                      <input
                        key={`${scene.scene_id}-${edge}`}
                        className="boundary-range absolute inset-0 h-full w-full"
                        type="range" min={0} max={manifest.source?.duration_s ?? 600} step={0.5}
                        value={(edge === 'in' ? scene.recording_in_s : scene.recording_out_s) ?? 0}
                        aria-label={`Drag the ${edge} point of ${scene.title}`}
                        onChange={(event) => setBoundary(scene, edge, Number(event.target.value))}
                      />
                    )))}
                  </div>
                </div>
                <p className="mt-2.5 text-[12px] text-[var(--faint)]">Drag a handle to move a footage boundary. Handles snap to 0.5 seconds.</p>
              </div>
            )}
          </Panel>

          <div className="space-y-2" role="list" aria-label="Proposed scenes">
            {scenes.map((scene, index) => (
              <article
                key={scene.scene_id}
                role="listitem"
                className="scene-rise grid gap-4 rounded border border-[var(--border)] bg-[var(--surface)] p-4 transition-colors hover:border-[var(--border-strong)] lg:grid-cols-[1fr_1.2fr]"
                style={{ animationDelay: `${Math.min(index, 8) * 45}ms` }}
              >
                <div className="space-y-3">
                  <div className="flex items-center gap-3">
                    <span className="slate text-[30px] leading-none text-[var(--border-strong)]">{String(index + 1).padStart(2, '0')}</span>
                    <Badge tone={scene.kind === 'footage' ? 'success' : 'accent'}>{sceneKindLabel[scene.kind]}</Badge>
                    <span className="meta ml-auto text-[var(--muted)]">{scene.target_duration_s.toFixed(1)}s</span>
                  </div>
                  <TextInput maxLength={120} value={scene.title} aria-label={`Title of scene ${index + 1}`} onChange={(event) => updateScene(scene.scene_id, (current) => ({ ...current, title: event.target.value }))} />
                  {scene.kind === 'footage' && scene.recording_in_s !== undefined && scene.recording_out_s !== undefined && (
                    <div className="rounded border border-[var(--border)] bg-[var(--bg)] p-3">
                      <div className="mb-3 flex justify-between">
                        <span className="meta text-[var(--muted)]">In {formatTime(scene.recording_in_s)}</span>
                        <span className="meta text-[var(--muted)]">Out {formatTime(scene.recording_out_s)}</span>
                      </div>
                      <div className="space-y-3">
                        <input
                          className="range range-source" type="range" min={0} max={Math.max(3, (manifest.source?.duration_s ?? 600) - 3)} step={0.5}
                          value={scene.recording_in_s} aria-label={`In point of ${scene.title}`}
                          onChange={(event) => setBoundary(scene, 'in', Number(event.target.value))}
                        />
                        <input
                          className="range range-source" type="range" min={3} max={manifest.source?.duration_s ?? 600} step={0.5}
                          value={scene.recording_out_s} aria-label={`Out point of ${scene.title}`}
                          onChange={(event) => setBoundary(scene, 'out', Number(event.target.value))}
                        />
                      </div>
                    </div>
                  )}
                  {scene.kind === 'footage' && scene.background && (
                    <label className="flex items-center justify-between gap-3 text-[12px] text-[var(--muted)]">
                      Generate an environment behind this footage
                      <input type="checkbox" checked={scene.background.enabled} onChange={(event) => updateScene(scene.scene_id, (current) => ({ ...current, background: current.background ? { ...current.background, enabled: event.target.checked } : null }))} />
                    </label>
                  )}
                </div>
                <Field label="Narration">
                  <textarea className="control min-h-[124px] resize-y leading-6" value={scene.script} onChange={(event) => updateScene(scene.scene_id, (current) => ({ ...current, script: event.target.value }))} maxLength={2000} />
                </Field>
              </article>
            ))}
          </div>

          <div className="mt-6 flex flex-col items-start justify-between gap-4 border-t border-[var(--border)] pt-5 sm:flex-row sm:items-center">
            <p className="max-w-[62ch] text-[12px] leading-5 text-[var(--muted)]">
              Generating writes an immutable version for every scene, each with its own provenance record.
            </p>
            <Button variant="primary" loading={busy} onClick={saveAndGenerate}>Generate demo</Button>
          </div>
        </main>
      )}
    </div>
  );
}
