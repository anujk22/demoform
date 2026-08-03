import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  Clapperboard,
  Download,
  Eye,
  FileClock,
  Film,
  Layers,
  Link2,
  MessageSquarePlus,
  Music2,
  Plus,
  RefreshCw,
  Scissors,
  Trash2,
  TriangleAlert,
  Upload,
  X,
} from 'lucide-react';
import { Link, useNavigate, useParams } from '../router';
import { api, type MutationResult } from '../api';
import { Badge, Button, EmptyState, ErrorBanner, Field, Header, IconButton, Notice, Panel, Skeleton } from '../components/ui';
import { useSignedUrl } from '../hooks/useSignedUrl';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useEscape } from '../hooks/useEscape';
import { useRuntime } from '../hooks/useRuntime';
import { RuntimeChip, RuntimePanel } from '../components/runtime';
import { ProvenanceTrace } from '../components/trace';
import { useAppStore } from '../store';
import {
  activeScenes,
  activeVersion,
  formatBytes,
  formatTime,
  projectDuration,
  provenanceFacts,
  sceneDuration,
  sceneKindLabel,
  type AssetVersion,
  type NativeProvenance,
  type Scene,
  type Track,
  type VersionedAsset,
} from '../types';

const voices = ['Narrator A', 'Narrator B', 'Founder', 'Warm guide', 'Direct studio'];

/** Scene columns are proportional to duration so the lanes read as a cut. */
const sceneWidth = (scene: Scene) => Math.round(Math.min(320, Math.max(176, sceneDuration(scene) * 17)));
const GUTTER = 24;

const vendorOf = (provider: string) => provider.split('/')[0] ?? provider;

/** Version, then who made it. The eval score is shown on the card, not crammed here. */
const versionLabel = (version: AssetVersion) => `v${version.v} · ${vendorOf(version.provider)}`;

function sceneAtTime(scenes: Scene[], time: number): { scene: Scene; index: number; local: number } | null {
  let cursor = 0;
  for (const [index, scene] of scenes.entries()) {
    const duration = sceneDuration(scene);
    if (time < cursor + duration || index === scenes.length - 1) return { scene, index, local: Math.max(0, time - cursor) };
    cursor += duration;
  }
  return null;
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
  const [commentTarget, setCommentTarget] = useState<{ scene: Scene; index: number; local: number } | null>(null);
  const [drawerVersion, setDrawerVersion] = useState<AssetVersion | null>(null);
  const [provenance, setProvenance] = useState<NativeProvenance | null>(null);
  const [regenerate, setRegenerate] = useState<{ scene: Scene; track: Track; steering: string; script?: string; voice?: string } | null>(null);
  const [trimScene, setTrimScene] = useState<Scene | null>(null);
  const [insertAt, setInsertAt] = useState<number | null>(null);
  const [insertFile, setInsertFile] = useState<File | null>(null);
  const [adjustNarration, setAdjustNarration] = useState(false);
  const [exportStarted, setExportStarted] = useState(false);
  const [narrationDiff, setNarrationDiff] = useState<Array<{ scene_id: string; before: string; after: string }>>([]);
  const [pendingInsertJobId, setPendingInsertJobId] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const isFixture = manifest?.source?.development_fixture === true;
  const runtime = useRuntime(isFixture);
  useDocumentTitle(manifest?.title);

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

  /** One column template drives every lane so the tracks stay in register. */
  const laneTemplate = useMemo(
    () => scenes.map((scene) => `${sceneWidth(scene)}px`).join(` ${GUTTER}px `),
    [scenes],
  );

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

  const openComment = () => {
    setCommentTarget(sceneAtTime(scenes, currentTime));
    setCommentOpen(true);
  };

  const submitComment = async () => {
    if (!commentTarget || !commentText.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const plan = await api.comment(commentTarget.scene.scene_id, commentTarget.local, commentText.trim());
      setPendingPlan(plan);
      setCommentOpen(false);
      setCommentText('');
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
    return (
      <div className="min-h-screen bg-[var(--bg)]">
        <Header backTo="/" />
        <EmptyState icon={<Film size={18} />} title="Project unavailable" detail="This project manifest could not be read from storage." action={<Link to="/"><Button>Return home</Button></Link>} />
      </div>
    );
  }

  const commentPlanScene = pendingPlan ? scenes.find((scene) => scene.comments.some((comment) => comment.comment_id === pendingPlan.comment_id)) ?? commentTarget?.scene : undefined;
  const commentPlanIndex = commentPlanScene ? scenes.indexOf(commentPlanScene) : (commentTarget?.index ?? -1);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[var(--bg)]">
      <Header
        backTo="/"
        title={manifest?.title ?? 'Editor'}
        subtitle={manifest && <span className="meta hidden text-[var(--faint)] sm:inline">rev {manifest.revision}</span>}
        center={<RuntimeChip runtime={runtime} />}
        actions={manifest && <>
          <Link to={`/p/${id}/watch`}><Button variant="ghost"><Eye size={14} /> <span className="hidden sm:inline">Share view</span></Button></Link>
          <Button variant="primary" loading={busy && exportStarted} onClick={exportProject}><Download size={14} /> Export</Button>
        </>}
      />
      {(error || playbackError) && <ErrorBanner message={error ?? playbackError ?? ''} onDismiss={() => setError(null)} />}
      {isFixture && (
        <Notice title="Fixture data">
          Scenes, versions, and provenance on this screen are deterministic development fixtures. No provider call was made.
        </Notice>
      )}

      {manifest && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_300px]">
            <section aria-label="Program monitor" className="flex min-h-0 min-w-0 flex-col border-b border-[var(--border)] lg:border-b-0 lg:border-r">
              <div className="flex min-h-0 flex-1 items-center justify-center bg-[var(--bg-deep)] p-4 md:p-6">
                <div className="relative aspect-video max-h-full w-full max-w-4xl overflow-hidden rounded border border-[var(--border)] bg-black shadow-[0_30px_90px_-50px_var(--signal)]">
                  {playbackUrl ? (
                    <video ref={videoRef} src={playbackUrl} controls className="iris-in h-full w-full bg-black" onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)} />
                  ) : (
                    /* No frame to show, so the monitor shows the slate instead. */
                    <div className="media-void flex h-full flex-col justify-between p-5 md:p-7">
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                          <p className="label">Program</p>
                          <p className="display mt-2 truncate text-[clamp(1.2rem,3vw,2rem)] text-[var(--ink)]">{manifest?.title ?? 'Untitled cut'}</p>
                        </div>
                        <Film size={18} className="mt-1 shrink-0 text-[var(--faint)]" />
                      </div>
                      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-4">
                        {[
                          ['Scenes', String(scenes.length)],
                          ['Duration', formatTime(duration)],
                          ['Output', finalRender?.resolution ?? '1920x1080'],
                          ['Revision', String(manifest?.revision ?? 0)],
                        ].map(([term, value]) => (
                          <div key={term}>
                            <dt className="label">{term}</dt>
                            <dd className="meta mt-1 text-[13px] text-[var(--ink)]">{value}</dd>
                          </div>
                        ))}
                      </dl>
                      <p className="max-w-[46ch] text-[12px] leading-5 text-[var(--muted)]">
                        <span className="text-[var(--ink)]">
                          {isFixture ? 'Fixture project has no playable media. ' : finalRender ? 'Signing playback URL. ' : 'No render yet. '}
                        </span>
                        {isFixture
                          ? 'Lanes, versions, and provenance below are still fully browsable.'
                          : finalRender ? 'Requesting a signed URL from storage.' : 'Export the project to render the assembled cut.'}
                      </p>
                    </div>
                  )}
                </div>
              </div>
              <Transport
                scenes={scenes}
                duration={duration}
                currentTime={currentTime}
                onChange={(value) => { setCurrentTime(value); if (videoRef.current) videoRef.current.currentTime = value; }}
                onComment={openComment}
              />
            </section>

            <aside aria-label="Inspector" className="scrollbar-thin min-h-0 space-y-3 overflow-y-auto bg-[var(--bg)] p-3">
              <Panel title="Cut" bodyClassName="divide-y divide-[var(--border)] px-4">
                <Row term="Output" value={`${finalRender?.resolution ?? '1920x1080'} · ${finalRender?.fps ?? 30} fps`} />
                <Row term="Duration" value={formatTime(duration)} />
                <Row term="Scenes" value={String(scenes.length)} />
                <Row term="Revision" value={String(manifest.revision)} />
              </Panel>

              <Panel title="Settings" bodyClassName="space-y-4 p-4">
                <label className="flex items-center justify-between gap-4 text-[13px] text-[var(--ink)]">
                  Background music
                  <input type="checkbox" checked={manifest.settings.music} onChange={(event) => void commitManifestAction(() => api.updateSettings(id, { music: event.target.checked }))} />
                </label>
                <Field label="Transition">
                  <select className="control" value={manifest.settings.transition} onChange={(event) => void commitManifestAction(() => api.updateSettings(id, { transition: event.target.value as 'crossfade' | 'cut' }))}>
                    <option value="crossfade">Crossfade, 0.3s</option>
                    <option value="cut">Hard cut</option>
                  </select>
                </Field>
              </Panel>

              <RuntimePanel runtime={runtime} />
            </aside>
          </div>

          <section aria-label="Scene lanes" className="shrink-0 border-t border-[var(--border)] bg-[var(--surface)]">
            <div className="scrollbar-thin overflow-x-auto">
              <div className="min-w-max">
                <Lane label="Visual" icon={<Layers size={13} />} template={laneTemplate}>
                  {scenes.flatMap((scene, index) => [
                    <VisualCard
                      key={scene.scene_id}
                      scene={scene}
                      index={index}
                      projectId={id}
                      disabled={busy}
                      onActivate={(v, track) => void activate(scene, track, v)}
                      onProvenance={setDrawerVersion}
                      onRegenerate={() => setRegenerate({ scene, track: 'visual', steering: '' })}
                      onBackground={(enabled) => void commitManifestAction(() => api.setBackground(scene.scene_id, enabled))}
                      onTrim={() => setTrimScene(structuredClone(scene))}
                      onDelete={() => void commitManifestAction(() => api.deleteScene(scene.scene_id))}
                    />,
                    ...(index < scenes.length - 1 ? [<InsertButton key={`${scene.scene_id}-insert`} onClick={() => setInsertAt(index + 1)} />] : []),
                  ])}
                </Lane>
                <Lane label="Voiceover" icon={<AudioLines size={13} />} template={laneTemplate}>
                  {scenes.flatMap((scene, index) => [
                    <VoiceCard
                      key={scene.scene_id}
                      scene={scene}
                      disabled={busy}
                      onActivate={(v) => void activate(scene, 'audio', v)}
                      onProvenance={setDrawerVersion}
                      onRegenerate={(script, voice) => setRegenerate({ scene, track: 'audio', steering: '', script, voice })}
                    />,
                    ...(index < scenes.length - 1 ? [<span key={`${scene.scene_id}-gap`} />] : []),
                  ])}
                </Lane>
                <Lane label="Music" icon={<Music2 size={13} />} template={laneTemplate}>
                  <button
                    style={{ gridColumn: '1 / -1' }}
                    aria-pressed={manifest.settings.music}
                    className="flex h-10 items-center justify-between gap-3 rounded border border-[var(--border)] bg-[var(--panel)] px-3 text-[12px] text-[var(--muted)] transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--panel-hover)]"
                    onClick={() => void commitManifestAction(() => api.updateSettings(id, { music: !manifest.settings.music }))}
                  >
                    <span className="flex items-center gap-2">
                      <span className={`h-1.5 w-1.5 rounded-full ${manifest.settings.music ? 'bg-[var(--accent)]' : 'bg-[var(--faint)]'}`} />
                      {manifest.settings.music ? 'Stock bed, voice ducking −18 dB' : 'No music bed'}
                    </span>
                    <span className="label">{manifest.settings.music ? 'Full cut' : 'Off'}</span>
                  </button>
                </Lane>
              </div>
            </div>
          </section>
        </div>
      )}

      {commentOpen && (
        <Overlay title="Comment on the cut" onClose={() => setCommentOpen(false)}>
          {commentTarget ? (
            <div className="mb-4 flex items-center gap-2.5 rounded border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5">
              <span className="meta text-[var(--faint)]">{formatTime(currentTime)}</span>
              <span className="h-3 w-px bg-[var(--border-strong)]" />
              <span className="truncate text-[13px] text-[var(--ink)]">
                Scene {String(commentTarget.index + 1).padStart(2, '0')} · {commentTarget.scene.title}
              </span>
            </div>
          ) : (
            <p className="mb-4 text-[13px] text-[var(--muted)]">Position the playhead on a scene to leave a comment.</p>
          )}
          <Field label="Requested change">
            <textarea autoFocus maxLength={1000} className="control min-h-24 resize-none" value={commentText} onChange={(event) => setCommentText(event.target.value)} placeholder="Make this line more direct." />
          </Field>
          <p className="mt-2.5 text-[12px] leading-5 text-[var(--muted)]">Demoform routes the note to one track on this scene and shows the plan before anything is regenerated.</p>
          <Actions>
            <Button variant="ghost" onClick={() => setCommentOpen(false)}>Cancel</Button>
            <Button variant="primary" loading={busy} disabled={!commentText.trim() || !commentTarget} onClick={submitComment}>Route comment</Button>
          </Actions>
        </Overlay>
      )}

      {pendingPlan && (
        <Overlay title="Confirm scene change" onClose={() => setPendingPlan(null)}>
          <div className="rounded border border-[var(--border)] bg-[var(--bg)]">
            <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] px-4 py-3">
              {commentPlanScene && <span className="text-[13px] font-medium text-[var(--ink)]">Scene {String(commentPlanIndex + 1).padStart(2, '0')} · {commentPlanScene.title}</span>}
              <Badge tone="accent">{trackLabel(pendingPlan.track)}</Badge>
            </div>
            <div className="space-y-3 px-4 py-3.5">
              <p className="text-[13px] leading-6 text-[var(--ink)]">{pendingPlan.confirmation}</p>
              {pendingPlan.steering && (
                <p className="text-[12px] leading-5 text-[var(--muted)]"><span className="text-[var(--faint)]">Steering: </span>{pendingPlan.steering}</p>
              )}
              {pendingPlan.revised_script && (
                <div>
                  <p className="label mb-1.5">Revised script</p>
                  <p className="rounded border border-[var(--border)] bg-[var(--surface)] p-3 text-[12px] leading-5 text-[var(--ink)]">{pendingPlan.revised_script}</p>
                </div>
              )}
            </div>
          </div>
          <p className="mt-3 text-[12px] leading-5 text-[var(--muted)]">
            Only the {trackLabel(pendingPlan.track).toLowerCase()} of {commentPlanScene ? `scene ${String(commentPlanIndex + 1).padStart(2, '0')}` : 'this scene'} is regenerated, as a new version alongside the current one.
            {scenes.length > 1 && ` The other ${scenes.length - 1} scene${scenes.length === 2 ? '' : 's'} and their renders are untouched.`}
          </p>
          <Actions>
            <Button variant="ghost" onClick={() => setPendingPlan(null)}>Cancel</Button>
            <Button variant="primary" loading={busy} onClick={applyComment}>Apply to this scene</Button>
          </Actions>
        </Overlay>
      )}

      {regenerate && (
        <Overlay title={`Regenerate ${regenerate.track === 'audio' ? 'voiceover' : 'visual'}`} onClose={() => setRegenerate(null)}>
          <p className="mb-4 text-[13px] text-[var(--muted)]">{regenerate.scene.title}</p>
          {regenerate.track === 'audio' && (
            <div className="mb-4 space-y-4">
              <Field label="Script">
                <textarea maxLength={2000} className="control min-h-24 resize-y" value={regenerate.script ?? regenerate.scene.script} onChange={(event) => setRegenerate({ ...regenerate, script: event.target.value })} />
              </Field>
              <Field label="Voice">
                <select className="control" value={regenerate.voice ?? activeVersion(regenerate.scene.audio)?.voice ?? voices[0]} onChange={(event) => setRegenerate({ ...regenerate, voice: event.target.value })}>
                  {voices.map((voice) => <option key={voice}>{voice}</option>)}
                </select>
              </Field>
            </div>
          )}
          <Field label="Steering note" hint="Optional">
            <input autoFocus className="control" value={regenerate.steering} onChange={(event) => setRegenerate({ ...regenerate, steering: event.target.value })} placeholder={regenerate.track === 'audio' ? 'More energy, slightly faster.' : 'Calmer background, more negative space.'} />
          </Field>
          <p className="mt-2.5 text-[12px] leading-5 text-[var(--muted)]">The current version stays selectable. This creates a new immutable version and rerenders only this scene's segment.</p>
          <Actions>
            <Button variant="ghost" onClick={() => setRegenerate(null)}>Cancel</Button>
            <Button variant="primary" loading={busy} onClick={submitRegenerate}>Regenerate scene</Button>
          </Actions>
        </Overlay>
      )}

      {trimScene?.trim && (
        <Overlay title={`Trim ${trimScene.title}`} onClose={() => setTrimScene(null)}>
          <div className="grid grid-cols-2 gap-4">
            <Field label="In point"><input className="control meta" type="number" min={trimScene.recording_in_s ?? 0} max={(trimScene.trim.out_s ?? 3) - 0.5} step={0.5} value={trimScene.trim.in_s} onChange={(event) => setTrimScene({ ...trimScene, trim: { ...trimScene.trim!, in_s: Number(event.target.value) } })} /></Field>
            <Field label="Out point"><input className="control meta" type="number" min={trimScene.trim.in_s + 0.5} max={trimScene.recording_out_s ?? trimScene.trim.out_s} step={0.5} value={trimScene.trim.out_s} onChange={(event) => setTrimScene({ ...trimScene, trim: { ...trimScene.trim!, out_s: Number(event.target.value) } })} /></Field>
          </div>
          <p className="mt-2.5 text-[12px] leading-5 text-[var(--muted)]">Handles snap to 0.5 seconds and stay inside the source range approved before generation.</p>
          <Actions>
            <Button variant="ghost" onClick={() => setTrimScene(null)}>Cancel</Button>
            <Button variant="primary" loading={busy} onClick={saveTrim}>Save trim</Button>
          </Actions>
        </Overlay>
      )}

      {insertAt !== null && (
        <Overlay title="Insert a clip" onClose={() => setInsertAt(null)}>
          <p className="mb-4 text-[13px] text-[var(--muted)]">Placed after scene {String(insertAt).padStart(2, '0')}.</p>
          <Field label="Video file" hint="MP4, WebM, or MOV">
            <input className="control file:mr-3 file:rounded file:border-0 file:bg-[var(--panel)] file:px-2.5 file:py-1 file:text-[var(--ink)]" type="file" accept="video/mp4,video/webm,video/quicktime,.mov" onChange={(event) => setInsertFile(event.target.files?.[0] ?? null)} />
          </Field>
          <label className="mt-4 flex items-start gap-3 rounded border border-[var(--border)] bg-[var(--bg)] p-3 text-[13px] text-[var(--ink)]">
            <input type="checkbox" className="mt-0.5" checked={adjustNarration} onChange={(event) => setAdjustNarration(event.target.checked)} />
            <span>Adjust neighbouring narration<span className="mt-1 block text-[12px] leading-5 text-[var(--muted)]">You review the proposed script changes before any voiceover is regenerated.</span></span>
          </label>
          <Actions>
            <Button variant="ghost" onClick={() => setInsertAt(null)}>Cancel</Button>
            <Button variant="primary" loading={busy} disabled={!insertFile} onClick={insertClip}><Upload size={14} /> Insert clip</Button>
          </Actions>
        </Overlay>
      )}

      {narrationDiff.length > 0 && (
        <Overlay title="Review narration changes" onClose={keepCurrentNarration}>
          <div className="scrollbar-thin max-h-[55vh] space-y-2.5 overflow-y-auto">
            {narrationDiff.map((diff) => {
              const scene = manifest?.scenes.find((item) => item.scene_id === diff.scene_id);
              return (
                <div key={diff.scene_id} className="rounded border border-[var(--border)] bg-[var(--bg)]">
                  <p className="border-b border-[var(--border)] px-3 py-2 text-[12px] font-medium text-[var(--ink)]">{scene?.title ?? 'Neighbouring scene'}</p>
                  <div className="grid gap-3 p-3 sm:grid-cols-2">
                    <div><p className="label mb-1">Current</p><p className="text-[12px] leading-5 text-[var(--muted)]">{diff.before}</p></div>
                    <div><p className="label mb-1 text-[var(--accent)]">Proposed</p><p className="text-[12px] leading-5 text-[var(--ink)]">{diff.after}</p></div>
                  </div>
                </div>
              );
            })}
          </div>
          <p className="mt-3 text-[12px] leading-5 text-[var(--muted)]">Keeping the current narration leaves the inserted clip in place and regenerates nothing.</p>
          <Actions>
            <Button variant="ghost" onClick={keepCurrentNarration}>Keep current narration</Button>
            <Button variant="primary" loading={busy} onClick={applyNarrationDiff}>Apply and regenerate</Button>
          </Actions>
        </Overlay>
      )}

      {drawerVersion && (
        <ProvenanceDrawer version={drawerVersion} provenance={provenance} onClose={() => setDrawerVersion(null)} />
      )}
    </div>
  );
}

const trackLabel = (track: Track) => track === 'audio' ? 'Voiceover' : track === 'visual' ? 'Visual' : 'Script and voiceover';

function Row({ term, value }: { term: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2">
      <dt className="text-[12px] text-[var(--muted)]">{term}</dt>
      <dd className="meta text-[var(--ink)]">{value}</dd>
    </div>
  );
}

function Actions({ children }: { children: React.ReactNode }) {
  return <div className="mt-5 flex justify-end gap-2">{children}</div>;
}

/**
 * The transport is the cut, at page scale: one duration-proportional block per
 * scene in its own channel colour, comments pinned above, and the playhead
 * riding across. The range input stays as the real control, laid transparently
 * over the blocks so keyboard seeking is unchanged.
 */
function Transport({ scenes, duration, currentTime, onChange, onComment }: {
  scenes: Scene[]; duration: number; currentTime: number; onChange: (value: number) => void; onComment: () => void;
}) {
  let cursor = 0;
  const comments = scenes.flatMap((scene) => {
    const items = scene.comments.map((comment) => ({ comment, globalTime: cursor + comment.t_local_s }));
    cursor += sceneDuration(scene);
    return items;
  });
  const played = duration ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div className="shrink-0 border-t border-[var(--border)] bg-[var(--bg)] px-4 pb-3 pt-2">
      <div className="relative h-11 pt-3">
        <div className="absolute inset-x-0 bottom-0 top-3 flex gap-px overflow-hidden rounded-sm">
          {scenes.map((scene, index) => (
            <div
              key={scene.scene_id}
              title={`${scene.title} · ${sceneDuration(scene).toFixed(1)}s`}
              className="media-void relative min-w-0"
              style={{ flex: `${sceneDuration(scene)} 1 0` }}
            >
              <span className="meta absolute left-1.5 top-1 text-[var(--faint)]">{String(index + 1).padStart(2, '0')}</span>
              <span
                className="absolute inset-x-0 bottom-0 h-[3px]"
                style={{ background: scene.kind === 'footage' ? 'var(--source)' : 'var(--signal)' }}
              />
            </div>
          ))}
        </div>
        {/* Everything behind the playhead reads as already seen. */}
        <div className="pointer-events-none absolute bottom-0 left-0 top-3 rounded-l-sm bg-[var(--ink)]/[0.09]" style={{ width: `${played}%` }} />

        {comments.map(({ comment, globalTime }) => (
          <span
            key={comment.comment_id}
            title={comment.text}
            className={`absolute top-0 h-2.5 w-[3px] -translate-x-1/2 rounded-[1px] ${comment.status === 'resolved' ? 'bg-[var(--source)]' : 'bg-[var(--warning)]'}`}
            style={{ left: `${Math.min(100, (globalTime / duration) * 100)}%` }}
          />
        ))}

        <span aria-hidden="true" className="pointer-events-none absolute bottom-0 top-1 w-px -translate-x-1/2 bg-[var(--ink)]" style={{ left: `${played}%` }}>
          <span className="absolute -left-[3.5px] top-0 h-2 w-2 bg-[var(--ink)]" style={{ clipPath: 'polygon(0 0, 100% 0, 50% 100%)' }} />
        </span>

        <input
          aria-label="Playhead position"
          className="absolute inset-x-0 bottom-0 top-3 h-auto w-full cursor-pointer appearance-none bg-transparent opacity-0"
          type="range" min={0} max={duration || 1} step={0.1}
          value={Math.min(currentTime, duration)}
          onChange={(event) => onChange(Number(event.target.value))}
        />
      </div>
      <div className="mt-2 flex items-center justify-between gap-3">
        <span className="meta text-[13px] text-[var(--muted)]"><span className="text-[var(--ink)]">{formatTime(currentTime)}</span> / {formatTime(duration)}</span>
        <Button size="sm" variant="ghost" onClick={onComment}><MessageSquarePlus size={13} /> Comment here</Button>
      </div>
    </div>
  );
}

function Lane({ label, icon, template, children }: { label: string; icon: React.ReactNode; template: string; children: React.ReactNode }) {
  return (
    <div className="flex items-stretch border-b border-[var(--border)] last:border-b-0">
      <div className="sticky left-0 z-10 flex w-[104px] shrink-0 flex-col justify-center gap-1.5 border-r border-[var(--border)] bg-[var(--surface)] px-3 text-[var(--faint)]">
        {icon}<span className="label">{label}</span>
      </div>
      <div className="grid items-start gap-0 px-3 py-3" style={{ gridTemplateColumns: template }}>{children}</div>
    </div>
  );
}

function InsertButton({ onClick }: { onClick: () => void }) {
  return (
    <button aria-label="Insert a clip here" title="Insert a clip here" onClick={onClick} className="group grid place-items-center self-stretch text-[var(--faint)]">
      <span className="grid h-5 w-5 place-items-center rounded-full border border-[var(--border)] bg-[var(--bg)] transition-colors group-hover:border-[var(--primary)] group-hover:text-[var(--primary)]">
        <Plus size={11} />
      </span>
    </button>
  );
}

function VersionSelect({ asset, label, onChange }: { asset: VersionedAsset; label: string; onChange: (version: number) => void }) {
  return (
    <select
      aria-label={label}
      className="control h-7 min-h-0 truncate px-2 py-0 text-[11px] text-[var(--muted)]"
      value={asset.active_version ?? ''}
      onChange={(event) => onChange(Number(event.target.value))}
      disabled={!asset.versions.length}
    >
      {!asset.versions.length && <option value="">Source footage</option>}
      {asset.versions.map((version) => <option key={version.v} value={version.v}>{versionLabel(version)}</option>)}
    </select>
  );
}

const kindIcon = { footage: Film, broll: Clapperboard, intro: Layers, outro: Layers };

function VisualCard({ scene, index, projectId, disabled, onActivate, onProvenance, onRegenerate, onBackground, onTrim, onDelete }: {
  scene: Scene; index: number; projectId: string; disabled: boolean;
  onActivate: (v: number, track: 'visual' | 'background') => void;
  onProvenance: (version: AssetVersion) => void;
  onRegenerate: () => void; onBackground: (enabled: boolean) => void; onTrim: () => void; onDelete: () => void;
}) {
  const asset = scene.kind === 'footage' && scene.background ? scene.background : scene.visual;
  const current = activeVersion(asset);
  const thumbnailKey = current ? `projects/${projectId}/thumbs/${scene.scene_id}_v${current.v}.jpg` : null;
  const { url: thumbnailUrl } = useSignedUrl(thumbnailKey);
  const canDelete = scene.kind === 'broll' || scene.visual_source === 'user_upload';
  const Icon = kindIcon[scene.kind];
  const isRecording = scene.kind === 'footage';

  return (
    <article className="group flex flex-col overflow-hidden rounded border border-[var(--border)] bg-[var(--panel)] transition-[border-color,transform,box-shadow] duration-200 ease-[var(--ease-out)] hover:-translate-y-0.5 hover:border-[var(--border-strong)] hover:shadow-[0_10px_24px_-16px_black]">
      {/* Channel bar: this card's material at a glance, before any text. */}
      <span className="h-[3px] shrink-0" style={{ background: isRecording ? 'var(--source)' : 'var(--signal)' }} />
      <div className="media-void relative h-[74px] shrink-0 overflow-hidden border-b border-[var(--border)]">
        {thumbnailUrl && <img src={thumbnailUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />}
        {!thumbnailUrl && <Icon size={15} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-[var(--faint)]" />}
        <span className="slate absolute bottom-1 left-2 text-[30px] text-[var(--ink)]/60 mix-blend-plus-lighter">{String(index + 1).padStart(2, '0')}</span>
        {current?.status === 'accepted_low_confidence' ? (
          <span className="absolute right-1.5 top-1.5 flex h-5 items-center gap-1 rounded-[3px] bg-black/75 px-1.5" title={`Accepted with a low evaluation score${current.eval ? ` of ${current.eval.score}` : ''}`}>
            <TriangleAlert size={11} className="text-[var(--warning)]" />
            {current.eval && <span className="meta text-[var(--warning)]">{current.eval.score}</span>}
          </span>
        ) : current?.eval ? (
          <span className="meta absolute right-1.5 top-1.5 rounded-[3px] bg-black/75 px-1.5 py-0.5 text-[var(--muted)]" title={`Evaluation score ${current.eval.score} of 100`}>{current.eval.score}</span>
        ) : null}
        <div className="absolute bottom-1.5 right-1.5 flex gap-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
          {current && <IconButton label="Open provenance" className="h-6 w-6 border-[var(--border)] bg-black/80 text-white" onClick={() => onProvenance(current)}><FileClock size={12} /></IconButton>}
          {scene.trim && <IconButton label="Trim scene" className="h-6 w-6 border-[var(--border)] bg-black/80 text-white" onClick={onTrim}><Scissors size={12} /></IconButton>}
          {canDelete && <IconButton label="Delete scene" className="h-6 w-6 border-[var(--border)] bg-black/80 text-white hover:border-[var(--error)] hover:text-[var(--error)]" onClick={onDelete}><Trash2 size={12} /></IconButton>}
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-2.5">
        <div>
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="truncate text-[12px] font-medium text-[var(--ink)]">{scene.title}</h3>
            <span className="meta shrink-0 text-[var(--faint)]">{sceneDuration(scene).toFixed(1)}s</span>
          </div>
          <p className={`mt-1 text-[11px] ${isRecording ? 'text-[var(--muted)]' : 'text-[var(--primary-ink)]'}`}>{sceneKindLabel[scene.kind]}</p>
        </div>
        <div className="mt-auto flex gap-1.5">
          <VersionSelect asset={asset} label={`Active ${isRecording ? 'environment' : 'visual'} version for ${scene.title}`} onChange={(v) => onActivate(v, isRecording ? 'background' : 'visual')} />
          <IconButton disabled={disabled} label={`Regenerate visual for ${scene.title}`} className="border-[var(--border)]" onClick={onRegenerate}><RefreshCw size={11} /></IconButton>
        </div>
        {scene.background && (
          <label className="flex items-center justify-between gap-2 border-t border-[var(--border)] pt-2 text-[11px] text-[var(--muted)]">
            Generated environment
            <input type="checkbox" className="h-3.5 w-3.5" disabled={disabled} checked={scene.background.enabled} onChange={(event) => onBackground(event.target.checked)} />
          </label>
        )}
      </div>
    </article>
  );
}

function VoiceCard({ scene, disabled, onActivate, onProvenance, onRegenerate }: {
  scene: Scene; disabled: boolean; onActivate: (v: number) => void; onProvenance: (version: AssetVersion) => void; onRegenerate: (script: string, voice: string) => void;
}) {
  const [script, setScript] = useState(scene.script);
  const current = activeVersion(scene.audio);
  const dirty = script !== scene.script;
  return (
    <article className="flex h-[132px] flex-col overflow-hidden rounded border border-[var(--border)] bg-[var(--panel)] transition-colors hover:border-[var(--border-strong)]">
      {/* Narration is always machine work, so this lane is warm throughout. */}
      <span className="h-[3px] shrink-0 bg-[var(--signal)]" />
      <div className="flex items-center justify-between gap-2 px-2.5 pt-1.5">
        <span className="label truncate">{current?.voice ?? 'Voiceover'}</span>
        <span className="meta text-[var(--faint)]">{current?.duration_s ? `${current.duration_s.toFixed(1)}s` : '—'}</span>
      </div>
      <textarea
        maxLength={2000}
        aria-label={`Voiceover script for ${scene.title}`}
        className="scrollbar-thin min-h-0 flex-1 resize-none bg-transparent px-2.5 py-1.5 text-[11px] leading-[1.45] text-[var(--ink)] outline-none"
        value={script}
        onChange={(event) => setScript(event.target.value)}
      />
      <div className="flex gap-1.5 px-2.5 pb-2.5">
        <VersionSelect asset={scene.audio} label={`Active voiceover version for ${scene.title}`} onChange={onActivate} />
        {current && <IconButton label={`Open voiceover provenance for ${scene.title}`} className="border-[var(--border)]" onClick={() => onProvenance(current)}><FileClock size={11} /></IconButton>}
        <IconButton
          label={dirty ? `Regenerate ${scene.title} with the edited script` : `Regenerate voiceover for ${scene.title}`}
          disabled={disabled}
          className={dirty ? 'border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-ink)]' : 'border-[var(--border)]'}
          onClick={() => onRegenerate(script, current?.voice ?? voices[0] ?? 'Narrator A')}
        >
          <RefreshCw size={11} />
        </IconButton>
      </div>
    </article>
  );
}

function Overlay({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEscape(onClose);
  return (
    <div role="presentation" className="scrim-in fixed inset-0 z-50 grid place-items-center bg-black/75 p-4 backdrop-blur-sm" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-label={title} className="overlay-in w-full max-w-lg overflow-hidden rounded border border-[var(--border-strong)] bg-[var(--panel)] shadow-[0_40px_100px_-40px_black]">
        <div className="flex h-11 items-center justify-between border-b border-[var(--border)] pl-4 pr-2.5">
          <h2 className="display text-[13px] tracking-[0.05em] text-[var(--ink)]">{title}</h2>
          <IconButton label="Close" onClick={onClose}><X size={15} /></IconButton>
        </div>
        <div className="p-4">{children}</div>
      </section>
    </div>
  );
}

function ProvenanceDrawer({ version, provenance, onClose }: { version: AssetVersion; provenance: NativeProvenance | null; onClose: () => void }) {
  const facts = provenanceFacts(provenance, version.provenance.step_id);
  useEscape(onClose);

  const cost = facts?.costUsd ?? version.cost.amount_usd;
  const rows: Array<[string, string | undefined]> = [
    ['Genblaze run ID', facts?.runId ?? version.provenance.pipeline_run_id],
    ['Parent run', facts?.parentRunId ?? version.provenance.parent_run_id ?? 'None'],
    ['Step ID', facts?.stepId ?? version.provenance.step_id],
    ['Provider', facts?.provider ?? version.provider],
    ['Model', facts?.model ?? version.model],
    ['Attempts', facts?.attempts !== undefined ? `${facts.attempts} (${facts.attempts === 1 ? 'no retry' : `${facts.attempts - 1} retried`})` : undefined],
    ['Cost', `${cost.toFixed(4)} USD · ${version.cost.source.replaceAll('_', ' ')}`],
    ['Retention', facts?.retention ?? 'Not recorded in this manifest'],
    ['Completed', facts?.completedAt ? new Date(facts.completedAt).toLocaleString() : new Date(version.created_at).toLocaleString()],
    ['Output SHA-256', facts?.outputSha256 ?? version.content_sha256],
    ['Output size', formatBytes(facts?.outputBytes)],
    ['Canonical hash', facts?.canonicalHash ?? version.provenance.canonical_hash],
    ['Manifest SHA-256', version.provenance.manifest_sha256],
    ['Manifest key', version.provenance.manifest_b2_key],
  ];

  return (
    <div className="scrim-in fixed inset-0 z-50 bg-black/60 backdrop-blur-sm" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <aside aria-label="Asset provenance" className="drawer-in absolute inset-y-0 right-0 flex w-full max-w-[420px] flex-col border-l border-[var(--border-strong)] bg-[var(--surface)] shadow-[-40px_0_100px_-40px_black]">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border)] pl-4 pr-2.5">
          <div className="flex items-baseline gap-2">
            <h2 className="text-[13px] font-semibold text-[var(--ink)]">Provenance</h2>
            <span className="meta text-[var(--faint)]">version {version.v}</span>
          </div>
          <IconButton label="Close provenance" onClick={onClose}><X size={15} /></IconButton>
        </div>

        <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
          <div className="flex flex-wrap gap-1.5 border-b border-[var(--border)] px-4 py-3">
            <Badge tone={version.status === 'accepted' ? 'success' : 'warning'}>{version.status.replaceAll('_', ' ')}</Badge>
            {version.eval && <Badge tone={version.eval.score >= 70 ? 'success' : 'warning'}>Eval {version.eval.score}/100</Badge>}
            {facts?.isFixture && <Badge tone="warning">Fixture, no provider call</Badge>}
          </div>

          {/* The chain, before the table of the same facts. */}
          <div className="border-b border-[var(--border)] p-4">
            <ProvenanceTrace facts={{
              provider: facts?.provider ?? version.provider,
              model: facts?.model ?? version.model,
              attempts: facts?.attempts,
              costUsd: facts?.costUsd ?? version.cost.amount_usd,
              outputSha256: facts?.outputSha256 ?? version.content_sha256,
              isFixture: facts?.isFixture,
            }} />
          </div>

          {provenance ? (
            <dl className="px-4">
              {rows.filter((row): row is [string, string] => row[1] !== undefined).map(([term, value]) => (
                <div key={term} className="border-b border-[var(--border)] py-2.5 last:border-b-0">
                  <dt className="label">{term}</dt>
                  <dd className="meta mt-1 break-all text-[var(--ink)]">{value}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <div className="space-y-3 p-4" aria-busy="true">
              <span className="sr-only">Reading the stored provenance manifest</span>
              {Array.from({ length: 7 }, (_, index) => <Skeleton key={index} className="h-9" />)}
            </div>
          )}

          {facts?.prompt && (
            <div className="border-t border-[var(--border)] p-4">
              <h3 className="label mb-2">Prompt of record</h3>
              <p className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded border border-[var(--border)] bg-[var(--bg)] p-3 text-[12px] leading-5 text-[var(--muted)]">{facts.prompt}</p>
            </div>
          )}

          {version.eval?.reasons.length ? (
            <div className="border-t border-[var(--border)] p-4">
              <h3 className="label mb-2">Evaluation notes</h3>
              <ul className="space-y-1.5 text-[12px] leading-5 text-[var(--muted)]">
                {version.eval.reasons.map((reason) => <li key={reason} className="flex gap-2"><span className="text-[var(--faint)]">·</span>{reason}</li>)}
              </ul>
            </div>
          ) : null}

          <p className="flex items-start gap-2 border-t border-[var(--border)] p-4 text-[12px] leading-5 text-[var(--faint)]">
            <Link2 size={13} className="mt-0.5 shrink-0" />
            These fields are read from the native Genblaze manifest stored beside the asset. Reusing a cached result does not write a replacement record.
          </p>
        </div>
      </aside>
    </div>
  );
}
