export type SceneKind = 'intro' | 'footage' | 'broll' | 'outro';
export type AssetStatus = 'accepted' | 'rejected' | 'accepted_low_confidence';
export type GenerationMode = 'live' | 'cached' | 'fixture';
export type Track = 'audio' | 'visual' | 'script_and_audio';
export type Transition = 'crossfade' | 'cut';

export interface SourceMedia {
  b2_key: string;
  duration_s: number;
  width: number;
  height: number;
  fps: number;
  content_sha256: string;
  original_filename?: string;
  development_fixture?: boolean;
}

export interface FrameSample {
  t_s: number;
  key: string;
  url: string;
}

export interface ProvenanceRef {
  manifest_b2_key: string;
  manifest_sha256: string;
  canonical_hash: string;
  native_manifest_uri?: string | null;
  pipeline_run_id: string;
  step_id: string;
  parent_run_id?: string | null;
}

export interface ProvenanceSummary {
  provider: string;
  model?: string;
  prompt?: string;
  input_hash?: string;
  output_hash?: string;
  created_at?: string;
  reported_cost_usd?: number | null;
  generation_mode?: GenerationMode;
  run_id?: string;
  parent_run_id?: string;
}

export interface AssetCost {
  amount_usd: number;
  source: 'provider_reported' | 'estimated' | 'free_quota' | 'unknown';
}

export interface AssetEval {
  score: number;
  reasons: string[];
  evaluator_provenance: ProvenanceRef;
}

export interface AssetVersion {
  v: number;
  b2_key: string;
  content_sha256: string;
  provenance: ProvenanceRef;
  provider: string;
  model: string;
  prompt_hash?: string | null;
  status: AssetStatus;
  duration_s?: number;
  voice?: string;
  created_at: string;
  eval?: AssetEval | null;
  cost: AssetCost;
}

export interface VersionedAsset {
  active_version: number | null;
  versions: AssetVersion[];
}

export interface CommentResolution {
  track: Track;
  new_version: number;
  job_id?: string;
}

export interface SceneComment {
  comment_id: string;
  t_local_s: number;
  text: string;
  status: 'pending' | 'planned' | 'resolved' | 'cancelled';
  router_plan?: (Omit<CommentPlan, 'comment_id' | 'revised_script'> & { revised_script?: string | null; provenance: ProvenanceRef }) | null;
  resolved_by?: CommentResolution | null;
  created_at: string;
  resolved_at?: string | null;
}

export interface SegmentRender {
  b2_key: string;
  render_hash: string;
  renderer_policy_version: number;
  rendered_at: string;
}

export interface Scene {
  scene_id: string;
  order: number;
  kind: SceneKind;
  title: string;
  visual_source: 'generated' | 'recording' | 'user_upload';
  script: string;
  generated_prompt?: string | null;
  target_duration_s: number;
  recording_in_s?: number;
  recording_out_s?: number;
  trim?: { in_s: number; out_s: number } | null;
  deleted: boolean;
  deleted_at?: string | null;
  user_upload?: VersionedAsset | null;
  visual: VersionedAsset;
  background?: (VersionedAsset & { enabled: boolean }) | null;
  audio: VersionedAsset;
  comments: SceneComment[];
  segment_render?: SegmentRender | null;
}

export interface FinalRender {
  v: number;
  b2_key: string;
  rendered_at: string;
  resolution: '1920x1080';
  render_hash: string;
  fps: 30;
  video_codec: 'h264';
  pixel_format?: 'yuv420p';
  audio_codec: 'aac';
  audio_bitrate_kbps?: 192;
}

export interface ProjectSettings {
  aspect: '16:9';
  music: boolean;
  transition: Transition;
}

export interface Manifest {
  schema_version: 1;
  revision: number;
  project_id: string;
  title: string;
  created_at: string;
  updated_at: string;
  source: SourceMedia | null;
  prompt: string;
  footage_notes: string;
  settings: ProjectSettings;
  generation_frozen: boolean;
  scenes: Scene[];
  final_renders: FinalRender[];
  demo_seed?: {
    seed_version: number;
    built_at: string;
    source_is_final_sample: true;
    fallback_attempt_id: string;
    resolved_comment_id: string;
  } | null;
}

export type JobStage =
  | 'queued'
  | 'script_done'
  | 'voiceover_done'
  | 'visuals_done'
  | 'evaluating'
  | 'retrying'
  | 'segment_rendered'
  | 'complete'
  | 'failed';

export interface SceneJobStatus {
  scene_id: string;
  stage: JobStage;
  percent: number;
  detail?: string;
  generation_mode?: GenerationMode;
  provider?: string;
}

export interface ProjectStatus {
  project_id: string;
  state: 'draft' | 'analyzing' | 'ready' | 'generating' | 'complete' | 'failed';
  percent: number;
  scenes: SceneJobStatus[];
  current_message?: string;
  final_render_url?: string;
  generation_cap?: { used: number; limit: number };
  error?: string;
}

export interface CommentPlan {
  comment_id: string;
  track: Track;
  revised_script?: string;
  steering: string;
  confirmation: string;
}

export interface ApiErrorShape {
  error: string;
  detail: string;
}

export const activeVersion = (asset?: VersionedAsset | null): AssetVersion | undefined =>
  asset?.versions.find((version) => version.v === asset.active_version);

export const activeScenes = (manifest: Manifest): Scene[] =>
  manifest.scenes.filter((scene) => !scene.deleted).sort((a, b) => a.order - b.order);

export const sceneDuration = (scene: Scene): number => {
  const audioDuration = activeVersion(scene.audio)?.duration_s;
  if (audioDuration) return audioDuration;
  if (scene.trim) {
    return scene.trim.out_s - scene.trim.in_s;
  }
  if (scene.recording_in_s !== undefined && scene.recording_out_s !== undefined) {
    return scene.recording_out_s - scene.recording_in_s;
  }
  return scene.target_duration_s;
};

export const projectDuration = (manifest: Manifest): number =>
  activeScenes(manifest).reduce((sum, scene) => sum + sceneDuration(scene), 0);

export const formatTime = (seconds: number): string => {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const remainder = Math.floor(safe % 60);
  return `${minutes}:${remainder.toString().padStart(2, '0')}`;
};
