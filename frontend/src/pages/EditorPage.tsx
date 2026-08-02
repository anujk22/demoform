import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  Check,
  ChevronDown,
  CircleAlert,
  Download,
  Eye,
  FileClock,
  Film,
  Image as ImageIcon,
  Link2,
  MessageSquarePlus,
  Music2,
  Plus,
  RefreshCw,
  Scissors,
  Settings2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Link, useNavigate, useParams } from '../router';
import { api, type MutationResult } from '../api';
import { Badge, Button, EmptyState, ErrorBanner, Field, Header, IconButton } from '../components/ui';
import { useSignedUrl } from '../hooks/useSignedUrl';
import { useAppStore } from '../store';
import {
  activeScenes,
  activeVersion,
  formatTime,
  projectDuration,
  sceneDuration,
  type AssetVersion,
  type Manifest,
  type ProvenanceSummary,
  type Scene,
  type Track,
} from '../types';

const voices = ['Narrator A', 'Narrator B', 'Founder', 'Warm guide', 'Direct studio'];
const sceneWidth = (scene: Scene) => Math.max(160, sceneDuration(scene) * 18);

function versionLabel(version: AssetVersion) {
  const score = version.eval?.score;
  return `v${version.v} / ${version.provider}${score !== undefined ? ` / ${score}` : ''}`;
}

function sceneAtTime(scenes: Scene[], time: number): { scene: Scene; local: number } | null {
  let cursor = 0;
  for (const [index, scene] of scenes.entries()) {
    const duration = sceneDuration(scene);
    if (time < cursor + duration || index === scenes.length - 1) return { scene, local: Math.max(0, time - cursor) };
    cursor += duration;
  }
  const last = scenes.at(-1);
  return last ? { scene: last, local: sceneDuration(last) } : null;
}

export function EditorPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const manifest = useAppStore((state) => state.manifest);
  const setManifest = useAppStore((state) => state.setManifest);
  const pendingPlan = useAppStore((state) => state.pendingCommentPlan);
  const setPendingPlan = useAppStore((state) => state.setPendingCommentPlan);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [commentOpen, setCommentOpen] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [drawerVersion, setDrawerVersion] = useState<AssetVersion | null>(null);
  const [provenance, setProvenance] = useState<ProvenanceSummary | null>(null);
  const [regenerate, setRegenerate] = useState<{ scene: Scene; track: Track; steering: string; script?: string; voice?: string } | null>(null);
  const [trimScene, setTrimScene] = useState<Scene | null>(null);
  const [insertAt, setInsertAt] = useState<number | null>(null);
  const [insertFile, setInsertFile] = useState<File | null>(null);
  const [adjustNarration, setAdjustNarration] = useState(false);
  const [exportStarted, setExportStarted] = useState(false);
  const [narrationDiff, setNarrationDiff] = useState<Array<{ scene_id: string; before: string; after: string }>>([]);
  const [pendingInsertJobId, setPendingInsertJobId] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (manifest?.project_id === id) return;
    setBusy(true);
    api.manifest(id).then(setManifest).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : 'Project could not be loaded.');
    }).finally(() => setBusy(false));
  }, [id, manifest?.project_id, setManifest]);

  const scenes = useMemo(() => manifest ? activeScenes(manifest) : [], [manifest]);
  const duration = manifest ? projectDuration(manifest) : 0;
  const finalRender = manifest?.final_renders.at(-1);
  const { url: playbackUrl, error: playbackError } = useSignedUrl(finalRender?.b2_key);

  useEffect(() => {
    if (!drawerVersion) { setProvenance(null); return; }
    setProvenance(null);
    api.provenance(drawerVersion.provenance.manifest_b2_key).then(setProvenance).catch((cause: unknown) => {
      setError(cause instanceof Error ? cause.message : 'Provenance could not be opened.');
    });
  }, [drawerVersion]);

  const commitManifestAction = async (action: () => Promise<MutationResult>) => {
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      setManifest(result.manifest);
      if (result.job_id) navigate(`/projects/${id}/generating`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The project could not be updated.');
    } finally { setBusy(false); }
  };

  const activate = (scene: Scene, track: 'audio' | 'visual' | 'background', v: number) =>
    commitManifestAction(() => api.activateVersion(scene.scene_id, track, v));

  const submitRegenerate = async () => {
    if (!regenerate) return;
    setBusy(true);
    setError(null);
    try {
      await api.regenerate(regenerate.scene.scene_id, {
        track: regenerate.track,
        steering: regenerate.steering.trim() || undefined,
        voice: regenerate.voice,
        script: regenerate.script,
      });
      setRegenerate(null);
      navigate(`/projects/${id}/generating`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Regeneration could not start.');
      setBusy(false);
    }
  };

  const saveTrim = () => {
    if (!trimScene?.trim) return;
    void commitManifestAction(() => api.trim(trimScene.scene_id, trimScene.trim!.in_s, trimScene.trim!.out_s));
    setTrimScene(null);
  };

  const submitComment = async () => {
    const owner = sceneAtTime(scenes, currentTime);
    if (!owner || !commentText.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const plan = await api.comment(owner.scene.scene_id, owner.local, commentText.trim());
      setPendingPlan(plan);
      setCommentOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The comment could not be routed.');
    } finally { setBusy(false); }
  };

  const applyComment = async () => {
    if (!pendingPlan) return;
    setBusy(true);
    try {
      await api.applyComment(pendingPlan.comment_id);
      setPendingPlan(null);
      navigate(`/projects/${id}/generating`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The comment change could not start.');
      setBusy(false);
    }
  };

  const insertClip = async () => {
    if (insertAt === null || !insertFile) return;
    setBusy(true);
    setError(null);
    try {
      const afterSceneId = scenes[insertAt - 1]?.scene_id;
      if (!afterSceneId) throw new Error('Insert position no longer exists.');
      const result = await api.insertClip(id, insertFile, afterSceneId, adjustNarration);
      setManifest(result.manifest);
      setNarrationDiff(result.narration_diff);
      setPendingInsertJobId(result.job_id ?? null);
      setInsertAt(null);
      setInsertFile(null);
      setAdjustNarration(false);
      if (result.job_id && result.narration_diff.length === 0) navigate(`/projects/${id}/generating`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The clip could not be inserted.');
    } finally { setBusy(false); }
  };

  const applyNarrationDiff = async () => {
    setBusy(true);
    try {
      const result = await api.applyInsertNarration(id, narrationDiff);
      setManifest(result.manifest);
      setNarrationDiff([]);
      setPendingInsertJobId(null);
      navigate(`/projects/${id}/generating`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Narration regeneration could not start.');
      setBusy(false);
    }
  };

  const keepCurrentNarration = () => {
    setNarrationDiff([]);
    if (pendingInsertJobId) navigate(`/projects/${id}/generating`);
    setPendingInsertJobId(null);
  };

  const exportProject = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.exportProject(id);
      setExportStarted(true);
      navigate(`/projects/${id}/generating`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Export could not start.');
      setBusy(false);
    }
  };

  if (!manifest && !busy) {
    return <EmptyState icon={<Film />} title="Project unavailable" detail="The project manifest could not be loaded from storage." action={<Link to="/"><Button>Return home</Button></Link>} />;
  }

  return (
    <div className="min-h-screen bg-[var(--bg)]">
      <Header
        backTo="/"
        title={manifest?.title ?? 'Editor'}
        center={manifest && <div className="flex items-center gap-2"><Badge tone="success"><Check size={10} /> Saved revision {manifest.revision}</Badge>{manifest.source?.development_fixture && <Badge tone="warning">Development fixture</Badge>}</div>}
        actions={manifest && <>
          <Link to={`/p/${id}/watch`}><Button variant="ghost"><Eye size={15} /> <span className="hidden sm:inline">Share view</span></Button></Link>
          <Button variant="primary" loading={busy && exportStarted} onClick={exportProject}><Download size={15} /> Export</Button>
        </>}
      />
      {(error || playbackError) && <ErrorBanner message={error ?? playbackError ?? ''} onDismiss={() => setError(null)} />}
      {manifest && (
        <main className="pb-16">
          {manifest.source?.development_fixture && (
            <div className="border-b border-[var(--warning)]/25 bg-[var(--warning-soft)] px-4 py-2 text-center text-xs text-[var(--warning)]">
              Development fixture mode. No provider calls or provenance claims are represented as real.
            </div>
          )}
          <section className="mx-auto grid max-w-7xl gap-5 px-4 py-6 md:px-6 lg:grid-cols-[minmax(0,1fr)_280px]">
            <div className="min-w-0 overflow-hidden rounded-xl border border-[var(--border)] bg-black">
              <div className="relative aspect-video">
                {playbackUrl ? (
                  <video ref={videoRef} src={playbackUrl} controls className="h-full w-full" onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)} />
                ) : (
                  <div className="checker flex h-full items-center justify-center">
                    <div className="w-[74%] overflow-hidden rounded-lg border border-white/15 bg-[oklch(0.19_0.018_245)] shadow-2xl">
                      <div className="flex h-9 items-center border-b border-white/10 px-4 text-[10px] text-white/60">{manifest.title}</div>
                      <div className="grid aspect-video grid-cols-[22%_1fr]">
                        <div className="border-r border-white/10 p-4"><div className="h-2 w-16 rounded bg-white/20" /></div>
                        <div className="grid grid-cols-2 gap-3 p-4"><div className="rounded bg-white/10" /><div className="rounded bg-[var(--primary)]/70" /><div className="col-span-2 rounded bg-white/10" /></div>
                      </div>
                    </div>
                    <span className="absolute bottom-3 rounded-full border border-white/15 bg-black/70 px-3 py-1.5 text-xs text-white/70">{manifest.source?.development_fixture ? 'Fixture preview, media not loaded' : 'Signing preview from B2'}</span>
                  </div>
                )}
              </div>
              <TimelineSeek
                scenes={scenes}
                duration={duration}
                currentTime={currentTime}
                onChange={(value) => { setCurrentTime(value); if (videoRef.current) videoRef.current.currentTime = value; }}
                onComment={() => setCommentOpen(true)}
              />
            </div>
            <aside className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="flex items-center gap-2 text-sm font-medium text-[var(--ink)]"><Settings2 size={15} /> Cut settings</div>
              <div className="mt-5 space-y-5">
                <label className="flex items-center justify-between gap-4 text-sm text-[var(--muted)]">
                  Music
                  <input type="checkbox" checked={manifest.settings.music} className="h-4 w-4 accent-[var(--primary)]" onChange={(event) => void commitManifestAction(() => api.updateSettings(id, { music: event.target.checked }))} />
                </label>
                <Field label="Transitions">
                  <select className="control" value={manifest.settings.transition} onChange={(event) => void commitManifestAction(() => api.updateSettings(id, { transition: event.target.value as 'crossfade' | 'cut' }))}>
                    <option value="crossfade">0.3s crossfade</option>
                    <option value="cut">Hard cut</option>
                  </select>
                </Field>
                <div className="border-t border-[var(--border)] pt-4 text-xs leading-5 text-[var(--muted)]">
                  <p className="flex justify-between"><span>Output</span><span className="font-mono text-[var(--ink)]">1920x1080</span></p>
                  <p className="mt-2 flex justify-between"><span>Duration</span><span className="font-mono text-[var(--ink)]">{formatTime(duration)}</span></p>
                  <p className="mt-2 flex justify-between"><span>Scenes</span><span className="font-mono text-[var(--ink)]">{scenes.length}</span></p>
                </div>
              </div>
            </aside>
          </section>

          <section className="border-y border-[var(--border)] bg-[var(--surface)]" aria-label="Scene editor lanes">
            <div className="scrollbar-thin overflow-x-auto">
              <div className="min-w-max py-4">
                <Lane label="Visual" icon={<ImageIcon size={14} />}>
                  {scenes.map((scene, index) => (
                    <div key={scene.scene_id} className="flex items-stretch">
                      <VisualCard
                        scene={scene}
                        projectId={id}
                        width={sceneWidth(scene)}
                        disabled={busy}
                        onActivate={(v, track) => void activate(scene, track, v)}
                        onProvenance={setDrawerVersion}
                        onRegenerate={() => setRegenerate({ scene, track: 'visual', steering: '' })}
                        onBackground={(enabled) => void commitManifestAction(() => api.setBackground(scene.scene_id, enabled))}
                        onTrim={() => setTrimScene(structuredClone(scene))}
                        onDelete={() => void commitManifestAction(() => api.deleteScene(scene.scene_id))}
                      />
                      {index < scenes.length - 1 && <InsertButton onClick={() => setInsertAt(index + 1)} />}
                    </div>
                  ))}
                </Lane>
                <Lane label="Voiceover" icon={<AudioLines size={14} />}>
                  <div className="w-7 shrink-0" />
                  {scenes.map((scene, index) => (
                    <div key={scene.scene_id} className="flex items-stretch">
                      <VoiceCard
                        scene={scene}
                        width={sceneWidth(scene)}
                        disabled={busy}
                        onActivate={(v) => void activate(scene, 'audio', v)}
                        onProvenance={setDrawerVersion}
                        onRegenerate={(script, voice) => setRegenerate({ scene, track: 'audio', steering: '', script, voice })}
                      />
                      {index < scenes.length - 1 && <div className="w-7 shrink-0" />}
                    </div>
                  ))}
                  <div className="w-7 shrink-0" />
                </Lane>
                <Lane label="Music" icon={<Music2 size={14} />}>
                  <div className="w-7 shrink-0" />
                  <button
                    style={{ width: scenes.reduce((sum, scene) => sum + sceneWidth(scene), 0) + Math.max(0, scenes.length - 1) * 28 }}
                    className={`flex h-12 shrink-0 items-center justify-between rounded-lg border px-4 text-xs ${manifest.settings.music ? 'border-[var(--accent)]/30 bg-[var(--accent-soft)] text-[var(--accent)]' : 'border-[var(--border)] bg-[var(--panel)] text-[var(--muted)]'}`}
                    onClick={() => void commitManifestAction(() => api.updateSettings(id, { music: !manifest.settings.music }))}
                  >
                    <span>{manifest.settings.music ? 'Stock track enabled / voice ducking -18dB' : 'Music disabled'}</span>
                    <span className="font-mono">Full cut</span>
                  </button>
                  <div className="w-7 shrink-0" />
                </Lane>
              </div>
            </div>
          </section>
        </main>
      )}

      {commentOpen && (
        <Overlay title={`Comment at ${formatTime(currentTime)}`} onClose={() => setCommentOpen(false)}>
          <Field label="Requested change">
            <textarea autoFocus maxLength={1000} className="control min-h-24 resize-none" value={commentText} onChange={(event) => setCommentText(event.target.value)} placeholder="Make this voiceover more energetic." />
          </Field>
          <p className="mt-3 text-xs leading-5 text-[var(--muted)]">Demoform will identify the owning scene and show its regeneration plan before applying anything.</p>
          <div className="mt-5 flex justify-end gap-2"><Button variant="ghost" onClick={() => setCommentOpen(false)}>Cancel</Button><Button variant="primary" loading={busy} disabled={!commentText.trim()} onClick={submitComment}>Route comment</Button></div>
        </Overlay>
      )}

      {pendingPlan && (
        <Overlay title="Confirm scene change" onClose={() => setPendingPlan(null)}>
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
            <Badge tone="accent">{pendingPlan.track.replaceAll('_', ' ')}</Badge>
            <p className="mt-3 text-sm font-medium leading-6 text-[var(--ink)]">{pendingPlan.confirmation}</p>
            {pendingPlan.revised_script && <p className="mt-3 rounded-md bg-[var(--panel)] p-3 text-xs leading-5 text-[var(--muted)]">{pendingPlan.revised_script}</p>}
          </div>
          <div className="mt-5 flex justify-end gap-2"><Button variant="ghost" onClick={() => setPendingPlan(null)}>Cancel</Button><Button variant="primary" loading={busy} onClick={applyComment}>Apply change</Button></div>
        </Overlay>
      )}

      {regenerate && (
        <Overlay title={`Regenerate ${regenerate.track === 'audio' ? 'voiceover' : 'visual'}`} onClose={() => setRegenerate(null)}>
          {regenerate.track === 'audio' && (
            <div className="mb-4 space-y-4">
              <Field label="Script">
                <textarea maxLength={2000} className="control min-h-24 resize-y" value={regenerate.script ?? regenerate.scene.script} onChange={(event) => setRegenerate({ ...regenerate, script: event.target.value })} />
              </Field>
              <Field label="Voice style">
                <select className="control" value={regenerate.voice ?? activeVersion(regenerate.scene.audio)?.voice ?? voices[0]} onChange={(event) => setRegenerate({ ...regenerate, voice: event.target.value })}>
                  {voices.map((voice) => <option key={voice}>{voice}</option>)}
                </select>
              </Field>
            </div>
          )}
          <Field label="Steering note" hint="Optional">
            <input autoFocus className="control" value={regenerate.steering} onChange={(event) => setRegenerate({ ...regenerate, steering: event.target.value })} placeholder={regenerate.track === 'audio' ? 'More energy, slightly faster.' : 'Use a calmer background with more negative space.'} />
          </Field>
          <p className="mt-3 text-xs leading-5 text-[var(--muted)]">The existing version stays available. This action creates a new immutable version and rerenders only the affected segment.</p>
          <div className="mt-5 flex justify-end gap-2"><Button variant="ghost" onClick={() => setRegenerate(null)}>Cancel</Button><Button variant="primary" loading={busy} onClick={submitRegenerate}>Regenerate scene</Button></div>
        </Overlay>
      )}

      {trimScene?.trim && (
        <Overlay title={`Trim ${trimScene.title}`} onClose={() => setTrimScene(null)}>
          <div className="grid grid-cols-2 gap-4">
            <Field label="In point"><input className="control font-mono" type="number" min={trimScene.recording_in_s ?? 0} max={(trimScene.trim.out_s ?? 3) - 0.5} step={0.5} value={trimScene.trim.in_s} onChange={(event) => setTrimScene({ ...trimScene, trim: { ...trimScene.trim!, in_s: Number(event.target.value) } })} /></Field>
            <Field label="Out point"><input className="control font-mono" type="number" min={trimScene.trim.in_s + 0.5} max={trimScene.recording_out_s ?? trimScene.trim.out_s} step={0.5} value={trimScene.trim.out_s} onChange={(event) => setTrimScene({ ...trimScene, trim: { ...trimScene.trim!, out_s: Number(event.target.value) } })} /></Field>
          </div>
          <p className="mt-3 text-xs text-[var(--muted)]">Trim handles snap to 0.5 seconds and stay inside the approved source range.</p>
          <div className="mt-5 flex justify-end gap-2"><Button variant="ghost" onClick={() => setTrimScene(null)}>Cancel</Button><Button variant="primary" loading={busy} onClick={saveTrim}>Save trim</Button></div>
        </Overlay>
      )}

      {insertAt !== null && (
        <Overlay title="Insert your clip" onClose={() => setInsertAt(null)}>
          <Field label="Video file" hint="MP4, WebM, or MOV">
            <input className="control file:mr-3 file:rounded-md file:border-0 file:bg-[var(--panel)] file:px-3 file:py-1.5 file:text-[var(--ink)]" type="file" accept="video/mp4,video/webm,video/quicktime,.mov" onChange={(event) => setInsertFile(event.target.files?.[0] ?? null)} />
          </Field>
          <label className="mt-4 flex items-start gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-sm text-[var(--ink)]">
            <input type="checkbox" checked={adjustNarration} onChange={(event) => setAdjustNarration(event.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--primary)]" />
            <span>Adjust neighboring narration to flow around this clip<span className="mt-1 block text-xs leading-5 text-[var(--muted)]">You will review the proposed script diff before voiceover regeneration.</span></span>
          </label>
          <div className="mt-5 flex justify-end gap-2"><Button variant="ghost" onClick={() => setInsertAt(null)}>Cancel</Button><Button variant="primary" loading={busy} disabled={!insertFile} onClick={insertClip}><Upload size={14} /> Insert clip</Button></div>
        </Overlay>
      )}

      {narrationDiff.length > 0 && (
        <Overlay title="Review narration adjustment" onClose={keepCurrentNarration}>
          <div className="scrollbar-thin max-h-[55vh] space-y-4 overflow-y-auto">
            {narrationDiff.map((diff) => {
              const scene = manifest?.scenes.find((item) => item.scene_id === diff.scene_id);
              return <div key={diff.scene_id} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3"><p className="mb-3 text-xs font-medium text-[var(--ink)]">{scene?.title ?? 'Neighboring scene'}</p><div className="grid gap-2 sm:grid-cols-2"><div><span className="text-[10px] text-[var(--faint)]">Before</span><p className="mt-1 text-xs leading-5 text-[var(--muted)]">{diff.before}</p></div><div><span className="text-[10px] text-[var(--accent)]">Proposed</span><p className="mt-1 text-xs leading-5 text-[var(--ink)]">{diff.after}</p></div></div></div>;
            })}
          </div>
          <p className="mt-3 text-xs text-[var(--muted)]">Cancel keeps the inserted clip and leaves neighboring narration unchanged.</p>
          <div className="mt-5 flex justify-end gap-2"><Button variant="ghost" onClick={keepCurrentNarration}>Keep current narration</Button><Button variant="primary" loading={busy} onClick={applyNarrationDiff}>Apply and regenerate</Button></div>
        </Overlay>
      )}

      {drawerVersion && (
        <ProvenanceDrawer version={drawerVersion} provenance={provenance} onClose={() => setDrawerVersion(null)} />
      )}
    </div>
  );
}

function TimelineSeek({ scenes, duration, currentTime, onChange, onComment }: { scenes: Scene[]; duration: number; currentTime: number; onChange: (value: number) => void; onComment: () => void }) {
  let cursor = 0;
  const comments = scenes.flatMap((scene) => {
    const items = scene.comments.map((comment) => ({ comment, globalTime: cursor + comment.t_local_s }));
    cursor += sceneDuration(scene);
    return items;
  });
  cursor = 0;
  return (
    <div className="border-t border-white/10 bg-[var(--surface)] px-4 py-3">
      <div className="relative h-5">
        {scenes.slice(0, -1).map((scene) => {
          cursor += sceneDuration(scene);
          return <span key={scene.scene_id} className="absolute top-0 h-2 w-px bg-white/35" style={{ left: `${(cursor / duration) * 100}%` }} />;
        })}
        {comments.map(({ comment, globalTime }) => <span key={comment.comment_id} title={comment.text} className={`absolute top-0 h-2 w-2 -translate-x-1/2 rounded-full ${comment.status === 'resolved' ? 'bg-[var(--accent)]' : 'bg-[var(--warning)]'}`} style={{ left: `${Math.min(100, (globalTime / duration) * 100)}%` }} />)}
        <input aria-label="Video position" className="range absolute bottom-0 left-0" type="range" min={0} max={duration || 1} step={0.1} value={Math.min(currentTime, duration)} onChange={(event) => onChange(Number(event.target.value))} />
      </div>
      <div className="mt-2 flex items-center justify-between gap-3">
        <span className="font-mono text-xs text-[var(--muted)]">{formatTime(currentTime)} / {formatTime(duration)}</span>
        <Button variant="ghost" className="min-h-8 px-2.5 text-xs" onClick={onComment}><MessageSquarePlus size={13} /> Comment here</Button>
      </div>
    </div>
  );
}

function Lane({ label, icon, children }: { label: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex border-b border-[var(--border)] px-4 py-2 last:border-b-0">
      <div className="sticky left-0 z-10 flex w-24 shrink-0 items-center gap-2 bg-[var(--surface)] text-xs font-medium text-[var(--muted)]">{icon}{label}</div>
      <div className="flex gap-0.5">{children}</div>
    </div>
  );
}

function InsertButton({ onClick }: { onClick: () => void }) {
  return <button aria-label="Insert clip here" title="Insert clip" onClick={onClick} className="group grid w-7 shrink-0 place-items-center text-[var(--faint)] hover:text-[var(--primary)]"><span className="grid h-5 w-5 place-items-center rounded-full border border-[var(--border)] bg-[var(--surface)] transition-colors group-hover:border-[var(--primary)]"><Plus size={11} /></span></button>;
}

function VersionSelect({ asset, onChange }: { asset: Scene['audio'] | Scene['visual'] | NonNullable<Scene['background']>; onChange: (version: number) => void }) {
  return (
    <label className="relative block">
      <span className="sr-only">Active version</span>
      <select className="h-7 w-full appearance-none truncate rounded-md border border-[var(--border)] bg-[var(--surface)] pl-2 pr-6 text-[10px] text-[var(--muted)]" value={asset.active_version ?? ''} onChange={(event) => onChange(Number(event.target.value))} disabled={!asset.versions.length}>
        {!asset.versions.length && <option value="">Source footage</option>}
        {asset.versions.map((version) => <option key={version.v} value={version.v}>{versionLabel(version)}</option>)}
      </select>
      <ChevronDown size={10} className="pointer-events-none absolute right-2 top-2 text-[var(--faint)]" />
    </label>
  );
}

function VisualCard({ scene, projectId, width, disabled, onActivate, onProvenance, onRegenerate, onBackground, onTrim, onDelete }: {
  scene: Scene; projectId: string; width: number; disabled: boolean;
  onActivate: (v: number, track: 'visual' | 'background') => void;
  onProvenance: (version: AssetVersion) => void;
  onRegenerate: () => void; onBackground: (enabled: boolean) => void; onTrim: () => void; onDelete: () => void;
}) {
  const asset = scene.kind === 'footage' && scene.background ? scene.background : scene.visual;
  const current = activeVersion(asset);
  const thumbnailKey = current ? `projects/${projectId}/thumbs/${scene.scene_id}_v${current.v}.jpg` : null;
  const { url: thumbnailUrl } = useSignedUrl(thumbnailKey);
  const canDelete = scene.kind === 'broll' || scene.visual_source === 'user_upload';
  return (
    <article style={{ width }} className="group flex h-40 shrink-0 flex-col overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--panel)] hover:border-[var(--border-strong)]">
      <div className="checker relative h-20 shrink-0 overflow-hidden">
        {thumbnailUrl ? <img src={thumbnailUrl} alt="" className="absolute inset-0 h-full w-full object-cover" /> : <div className={`absolute inset-2 rounded ${scene.kind === 'footage' ? 'bg-[oklch(0.25_0.025_245)]' : scene.kind === 'broll' ? 'bg-[oklch(0.25_0.05_158)]' : 'bg-[var(--primary-soft)]'}`} />}
        <Badge tone={scene.kind === 'footage' ? 'neutral' : 'accent'}><span className="capitalize">{scene.kind}</span></Badge>
        {current?.status === 'accepted_low_confidence' && <span className="absolute right-1.5 top-1.5" title="Accepted with a low evaluation score"><CircleAlert size={15} className="text-[var(--warning)]" /></span>}
        <div className="absolute bottom-1.5 right-1.5 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">
          {current && <IconButton label="Open provenance" className="h-7 w-7 bg-black/70 text-white" onClick={() => onProvenance(current)}><FileClock size={12} /></IconButton>}
          {scene.trim && <IconButton label="Trim scene" className="h-7 w-7 bg-black/70 text-white" onClick={onTrim}><Scissors size={12} /></IconButton>}
          {canDelete && <IconButton label="Delete scene" className="h-7 w-7 bg-black/70 text-white hover:text-[var(--error)]" onClick={onDelete}><Trash2 size={12} /></IconButton>}
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col p-2.5">
        <div className="flex items-center justify-between gap-2"><h3 className="truncate text-xs font-medium text-[var(--ink)]">{scene.title}</h3><span className="font-mono text-[9px] text-[var(--faint)]">{sceneDuration(scene).toFixed(1)}s</span></div>
        <div className="mt-auto grid grid-cols-[1fr_auto] gap-1.5">
          <VersionSelect asset={asset} onChange={(v) => onActivate(v, scene.kind === 'footage' ? 'background' : 'visual')} />
          <IconButton disabled={disabled} label="Regenerate visual" className="h-7 w-7 border border-[var(--border)]" onClick={onRegenerate}><RefreshCw size={11} /></IconButton>
        </div>
        {scene.background && <label className="mt-1.5 flex items-center justify-between text-[9px] text-[var(--muted)]">Environment<input type="checkbox" disabled={disabled} checked={scene.background.enabled} onChange={(event) => onBackground(event.target.checked)} className="h-3 w-3 accent-[var(--primary)]" /></label>}
      </div>
    </article>
  );
}

function VoiceCard({ scene, width, disabled, onActivate, onProvenance, onRegenerate }: {
  scene: Scene; width: number; disabled: boolean; onActivate: (v: number) => void; onProvenance: (version: AssetVersion) => void; onRegenerate: (script: string, voice: string) => void;
}) {
  const [script, setScript] = useState(scene.script);
  const current = activeVersion(scene.audio);
  const dirty = script !== scene.script;
  return (
    <article style={{ width }} className="flex h-32 shrink-0 flex-col rounded-lg border border-[var(--border)] bg-[var(--panel)] p-2.5 hover:border-[var(--border-strong)]">
      <textarea maxLength={2000} aria-label={`Voiceover script for ${scene.title}`} className="min-h-0 flex-1 resize-none bg-transparent text-[11px] leading-4 text-[var(--ink)] outline-none" value={script} onChange={(event) => setScript(event.target.value)} />
      <div className="mt-2 grid grid-cols-[1fr_auto_auto] gap-1.5">
        <VersionSelect asset={scene.audio} onChange={onActivate} />
        {current && <IconButton label="Open voiceover provenance" className="h-7 w-7 border border-[var(--border)]" onClick={() => onProvenance(current)}><FileClock size={11} /></IconButton>}
        <IconButton label={dirty ? 'Regenerate edited script' : 'Regenerate voiceover'} disabled={disabled} className={`h-7 w-7 border ${dirty ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]' : 'border-[var(--border)]'}`} onClick={() => onRegenerate(script, current?.voice ?? voices[0] ?? 'Narrator A')}><RefreshCw size={11} /></IconButton>
      </div>
    </article>
  );
}

function Overlay({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div role="presentation" className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-label={title} className="w-full max-w-lg rounded-xl border border-[var(--border-strong)] bg-[var(--panel)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-4"><h2 className="text-sm font-semibold text-[var(--ink)]">{title}</h2><IconButton label="Close" onClick={onClose}><X size={15} /></IconButton></div>
        <div className="p-5">{children}</div>
      </section>
    </div>
  );
}

function ProvenanceDrawer({ version, provenance, onClose }: { version: AssetVersion; provenance: ProvenanceSummary | null; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/50" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <aside aria-label="Asset provenance" className="absolute inset-y-0 right-0 w-full max-w-md overflow-y-auto border-l border-[var(--border-strong)] bg-[var(--surface)] shadow-2xl">
        <div className="sticky top-0 flex items-center justify-between border-b border-[var(--border)] bg-[var(--surface)] px-5 py-4"><div><p className="text-sm font-semibold text-[var(--ink)]">Asset provenance</p><p className="mt-1 font-mono text-[10px] text-[var(--faint)]">version {version.v}</p></div><IconButton label="Close provenance" onClick={onClose}><X size={16} /></IconButton></div>
        <div className="space-y-6 p-5">
          <div className="flex flex-wrap gap-2"><Badge tone="success">{version.status.replaceAll('_', ' ')}</Badge>{version.eval && <Badge tone={version.eval.score >= 70 ? 'success' : 'warning'}>Eval {version.eval.score}/100</Badge>}</div>
          <DefinitionList rows={[
            ['Provider', version.provider],
            ['Model', version.model],
            ['Created', new Date(version.created_at).toLocaleString()],
            ['Cost', `${version.cost.amount_usd.toFixed(4)} USD (${version.cost.source.replaceAll('_', ' ')})`],
            ['Pipeline run', version.provenance.pipeline_run_id],
            ['Step', version.provenance.step_id],
            ['Content SHA-256', version.content_sha256],
            ['Manifest SHA-256', version.provenance.manifest_sha256],
          ]} />
          {version.eval?.reasons.length ? <div><h3 className="text-xs font-medium text-[var(--ink)]">Evaluation notes</h3><ul className="mt-2 list-disc space-y-2 pl-4 text-xs leading-5 text-[var(--muted)]">{version.eval.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul></div> : null}
          <div><h3 className="text-xs font-medium text-[var(--ink)]">Native Genblaze manifest</h3>{provenance ? <pre className="scrollbar-thin mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 font-mono text-[10px] leading-5 text-[var(--muted)]">{JSON.stringify(provenance, null, 2)}</pre> : <div className="mt-2 h-28 animate-pulse rounded-lg bg-[var(--panel)]" />}</div>
          <p className="flex items-start gap-2 text-xs leading-5 text-[var(--muted)]"><Link2 size={13} className="mt-0.5 shrink-0" /> The drawer renders the stored native manifest referenced by this asset. Cache reuse does not create a replacement provenance record.</p>
        </div>
      </aside>
    </div>
  );
}

function DefinitionList({ rows }: { rows: Array<[string, string]> }) {
  return <dl className="divide-y divide-[var(--border)] border-y border-[var(--border)]">{rows.map(([term, value]) => <div key={term} className="py-3"><dt className="text-[10px] font-medium text-[var(--faint)]">{term}</dt><dd className="mt-1 break-all font-mono text-[11px] leading-5 text-[var(--ink)]">{value}</dd></div>)}</dl>;
}
