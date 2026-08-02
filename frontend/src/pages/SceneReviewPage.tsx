import { useEffect, useMemo, useState } from 'react';
import { Film, RefreshCw, WandSparkles } from 'lucide-react';
import { useNavigate, useParams } from '../router';
import { api } from '../api';
import { Badge, Button, EmptyState, ErrorBanner, Field, Header, TextInput } from '../components/ui';
import { useAppStore } from '../store';
import { activeScenes, formatTime, type FrameSample, type Scene } from '../types';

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
    });
  }, [id]);

  const scenes = useMemo(() => manifest ? activeScenes(manifest) : [], [manifest]);

  const updateScene = (sceneId: string, change: (scene: Scene) => Scene) => {
    updateManifest((current) => ({
      ...current,
      scenes: current.scenes.map((scene) => scene.scene_id === sceneId ? change(scene) : scene),
    }));
  };

  const saveAndGenerate = async () => {
    if (!manifest) return;
    const invalid = scenes.find((scene) => scene.target_duration_s < 3 || scene.target_duration_s > 20);
    if (invalid) { setError(`${invalid.title} must be between 3 and 20 seconds.`); return; }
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
    return <EmptyState icon={<Film />} title="Scene plan unavailable" detail="Return to the project and run analysis before reviewing scenes." />;
  }

  return (
    <div className="min-h-screen bg-[var(--bg)]">
      <Header
        backTo="/new"
        title="Review scenes"
        center={manifest && <span className="font-mono text-xs text-[var(--muted)]">{scenes.length} scenes / {formatTime(scenes.reduce((sum, scene) => sum + scene.target_duration_s, 0))}</span>}
        actions={<Button variant="primary" loading={busy} disabled={!manifest} onClick={saveAndGenerate}>Generate demo</Button>}
      />
      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
      {manifest && (
        <main className="mx-auto max-w-7xl px-4 py-8 md:px-6">
          {manifest.source?.development_fixture && (
            <div className="mb-6 rounded-lg border border-[var(--warning)]/30 bg-[var(--warning-soft)] px-4 py-3 text-sm text-[var(--warning)]">
              Development fixture active. This scene plan does not represent provider output.
            </div>
          )}
          <div className="mb-7 flex flex-col justify-between gap-5 md:flex-row md:items-end">
            <div className="max-w-2xl">
              <h1 className="text-2xl font-semibold tracking-[-0.025em] text-[var(--ink)]">Approve the structure before generation</h1>
              <p className="mt-2 text-sm leading-6 text-[var(--muted)]">Adjust footage boundaries, titles, scripts, and backgrounds now. Source boundaries cannot change after generation starts.</p>
            </div>
            <div className="relative">
              <Button onClick={() => setShowSteering((value) => !value)}><RefreshCw size={14} /> Regenerate scene plan</Button>
              {showSteering && (
                <div className="absolute right-0 top-12 z-20 w-[min(24rem,calc(100vw-2rem))] rounded-xl border border-[var(--border-strong)] bg-[var(--panel)] p-4 shadow-2xl">
                  <Field label="Steering note" hint="Optional">
                    <textarea className="control min-h-20 resize-none text-sm" value={steering} onChange={(event) => setSteering(event.target.value)} placeholder="Shorten the opening and spend more time on export." />
                  </Field>
                  <div className="mt-3 flex justify-end gap-2">
                    <Button variant="ghost" onClick={() => setShowSteering(false)}>Cancel</Button>
                    <Button variant="primary" loading={busy} onClick={regeneratePlan}>Regenerate plan</Button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <section aria-label="Sampled footage filmstrip" className="scrollbar-thin mb-8 overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
            {framesError && !manifest.source?.development_fixture ? (
              <div className="flex min-h-24 items-center justify-center px-4 text-sm text-[var(--error)]">{framesError}</div>
            ) : frames.length === 0 ? (
              <div className="flex min-h-24 items-center justify-center px-4 text-sm text-[var(--muted)]">Loading sampled frames from B2...</div>
            ) : (
            <div className="relative min-w-[900px]">
              <div className="flex gap-1">
              {frames.map((frame, index) => {
                const time = frame.t_s;
                const owning = scenes.find((scene) => scene.kind === 'footage' && scene.recording_in_s !== undefined && scene.recording_out_s !== undefined && time >= scene.recording_in_s && time <= scene.recording_out_s);
                return (
                  <div key={index} className={`relative h-20 flex-1 overflow-hidden rounded border ${owning ? 'border-[var(--primary)]/60' : 'border-[var(--border)]'} checker`}>
                    {frame.url ? <img src={frame.url} alt={`Sampled frame at ${formatTime(time)}`} className="h-full w-full object-cover" /> : <div className="absolute inset-2 rounded bg-[var(--panel)]/70" aria-label="Development fixture frame" />}
                    <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[9px] text-white/80">{formatTime(time)}</span>
                    {owning && <span className="absolute right-1 top-1 rounded bg-[var(--primary)] px-1.5 py-0.5 text-[9px] font-medium text-white">{owning.scene_id}</span>}
                  </div>
                );
              })}
              </div>
              <div className="pointer-events-none absolute inset-x-0 bottom-0 top-0" aria-label="Draggable scene boundaries">
                {scenes.filter((scene) => scene.kind === 'footage').flatMap((scene) => ([
                  <input key={`${scene.scene_id}-in`} className="boundary-range absolute inset-0 h-full w-full" type="range" min={0} max={manifest.source?.duration_s ?? 600} step={0.5} value={scene.recording_in_s ?? 0} aria-label={`Drag ${scene.title} in point`} onChange={(event) => {
                    const value = snap(Math.min(Number(event.target.value), (scene.recording_out_s ?? 20) - 3));
                    updateScene(scene.scene_id, (current) => ({ ...current, recording_in_s: value, trim: { in_s: value, out_s: current.recording_out_s ?? value + 3 }, target_duration_s: (current.recording_out_s ?? value + 3) - value }));
                  }} />,
                  <input key={`${scene.scene_id}-out`} className="boundary-range absolute inset-0 h-full w-full" type="range" min={0} max={manifest.source?.duration_s ?? 600} step={0.5} value={scene.recording_out_s ?? 3} aria-label={`Drag ${scene.title} out point`} onChange={(event) => {
                    const value = snap(Math.max(Number(event.target.value), (scene.recording_in_s ?? 0) + 3));
                    updateScene(scene.scene_id, (current) => ({ ...current, recording_out_s: value, trim: { in_s: current.recording_in_s ?? 0, out_s: value }, target_duration_s: Math.min(20, value - (current.recording_in_s ?? 0)) }));
                  }} />,
                ]))}
              </div>
            </div>
            )}
          </section>

          <section className="space-y-3" aria-label="Proposed scenes">
            {scenes.map((scene, index) => (
              <article key={scene.scene_id} className="grid gap-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 lg:grid-cols-[48px_1fr_1.35fr]">
                <div className="flex items-start gap-2 lg:block">
                  <span className="font-mono text-xs text-[var(--faint)]">{String(index + 1).padStart(2, '0')}</span>
                  <div className="mt-2 hidden h-8 w-8 place-items-center rounded-lg bg-[var(--panel)] text-[var(--muted)] lg:grid"><WandSparkles size={14} /></div>
                </div>
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <Badge tone={scene.kind === 'footage' ? 'neutral' : 'accent'}>{scene.kind}</Badge>
                    <span className="font-mono text-xs text-[var(--muted)]">{scene.target_duration_s.toFixed(1)}s</span>
                  </div>
                  <TextInput maxLength={120} value={scene.title} aria-label={`Title for scene ${index + 1}`} onChange={(event) => updateScene(scene.scene_id, (current) => ({ ...current, title: event.target.value }))} />
                  {scene.kind === 'footage' && scene.recording_in_s !== undefined && scene.recording_out_s !== undefined && (
                    <div className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-3">
                      <div className="mb-3 flex justify-between font-mono text-[10px] text-[var(--muted)]">
                        <span>In {formatTime(scene.recording_in_s)}</span><span>Out {formatTime(scene.recording_out_s)}</span>
                      </div>
                      <div className="space-y-3">
                        <input
                          className="range"
                          type="range"
                          min={0}
                          max={Math.max(3, (manifest.source?.duration_s ?? 600) - 3)}
                          step={0.5}
                          value={scene.recording_in_s}
                          aria-label={`In point for ${scene.title}`}
                          onChange={(event) => {
                            const value = snap(Math.min(Number(event.target.value), (scene.recording_out_s ?? 20) - 3));
                            updateScene(scene.scene_id, (current) => ({ ...current, recording_in_s: value, trim: { in_s: value, out_s: current.recording_out_s ?? value + 3 }, target_duration_s: (current.recording_out_s ?? value + 3) - value }));
                          }}
                        />
                        <input
                          className="range"
                          type="range"
                          min={3}
                          max={manifest.source?.duration_s ?? 600}
                          step={0.5}
                          value={scene.recording_out_s}
                          aria-label={`Out point for ${scene.title}`}
                          onChange={(event) => {
                            const value = snap(Math.max(Number(event.target.value), (scene.recording_in_s ?? 0) + 3));
                            updateScene(scene.scene_id, (current) => ({ ...current, recording_out_s: value, trim: { in_s: current.recording_in_s ?? 0, out_s: value }, target_duration_s: Math.min(20, value - (current.recording_in_s ?? 0)) }));
                          }}
                        />
                      </div>
                    </div>
                  )}
                  {scene.kind === 'footage' && scene.background && (
                    <label className="flex items-center justify-between gap-3 text-xs text-[var(--muted)]">
                      Generated environment
                      <input type="checkbox" checked={scene.background.enabled} onChange={(event) => updateScene(scene.scene_id, (current) => ({ ...current, background: current.background ? { ...current.background, enabled: event.target.checked } : null }))} className="h-4 w-4 accent-[var(--primary)]" />
                    </label>
                  )}
                </div>
                <Field label="Narration">
                  <textarea className="control min-h-32 resize-y text-sm leading-6" value={scene.script} onChange={(event) => updateScene(scene.scene_id, (current) => ({ ...current, script: event.target.value }))} maxLength={2000} />
                </Field>
              </article>
            ))}
          </section>
          <div className="mt-8 flex items-center justify-between border-t border-[var(--border)] pt-6">
            <p className="max-w-xl text-xs leading-5 text-[var(--muted)]">Generation freezes source boundaries and creates immutable asset versions. You can still trim the chosen range in the editor.</p>
            <Button variant="primary" loading={busy} onClick={saveAndGenerate}>Generate demo</Button>
          </div>
        </main>
      )}
    </div>
  );
}
