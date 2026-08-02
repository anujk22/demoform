import type { AssetVersion, CommentPlan, Manifest, ProjectStatus, Scene, SceneKind, Track } from './types';

const now = '2026-08-01T12:00:00Z';
const hash = '0'.repeat(64);

function version(v: number, provider: string, score: number, duration_s?: number): AssetVersion {
  return {
    v,
    b2_key: `development-fixture/asset-v${v}`,
    content_sha256: hash,
    provenance: {
      manifest_b2_key: `development-fixture/provenance-v${v}.json`,
      manifest_sha256: hash,
      canonical_hash: hash,
      native_manifest_uri: `genblaze://development-fixture/run-${v}`,
      pipeline_run_id: `fixture-run-${v}`,
      step_id: 'fixture-only',
    },
    provider,
    model: 'development-fixture',
    status: score >= 70 ? 'accepted' : 'accepted_low_confidence',
    duration_s,
    created_at: now,
    eval: {
      score,
      reasons: ['Development fixture only. No provider call was made.'],
      evaluator_provenance: {
        manifest_b2_key: `development-fixture/eval-v${v}.json`,
        manifest_sha256: hash,
        canonical_hash: hash,
        native_manifest_uri: `genblaze://development-fixture/eval-${v}`,
        pipeline_run_id: `fixture-eval-${v}`,
        step_id: 'fixture-only',
      },
    },
    cost: { amount_usd: 0, source: 'unknown' },
  };
}

function makeScene(order: number, kind: SceneKind, title: string, script: string, duration: number): Scene {
  const scene_id = `s${String(order).padStart(2, '0')}`;
  const isFootage = kind === 'footage';
  const sourceIn = (order - 1) * 12;
  return {
    scene_id,
    order,
    kind,
    title,
    visual_source: kind === 'intro' || kind === 'outro' || kind === 'broll' ? 'generated' : 'recording',
    script,
    target_duration_s: duration,
    deleted: false,
    recording_in_s: isFootage ? sourceIn : undefined,
    recording_out_s: isFootage ? sourceIn + duration : undefined,
    trim: isFootage ? { in_s: sourceIn, out_s: sourceIn + duration } : null,
    visual: !isFootage
      ? { active_version: 1, versions: [version(1, kind === 'broll' ? 'replicate/fixture-video' : 'replicate/fixture-image', 89)] }
      : { active_version: null, versions: [] },
    background: isFootage
      ? { enabled: true, active_version: 1, versions: [version(1, 'replicate/fixture-image', 84)] }
      : null,
    audio: {
      active_version: order === 2 ? 2 : 1,
      versions: order === 2
        ? [version(1, 'elevenlabs/fixture', 88, duration), version(2, 'openai/fixture', 91, duration)]
        : [version(1, 'elevenlabs/fixture', 88, duration)],
    },
    comments: order === 2
      ? [{
          comment_id: 'fixture-comment-1',
          t_local_s: 2.4,
          text: 'Make the result feel more direct.',
          status: 'resolved',
          created_at: now,
          resolved_at: now,
          resolved_by: { track: 'audio', new_version: 2 },
        }]
      : [],
    segment_render: {
      b2_key: `development-fixture/renders/${scene_id}.mp4`,
      render_hash: hash,
      renderer_policy_version: 1,
      rendered_at: now,
    },
  };
}

export const developmentManifest: Manifest = {
  schema_version: 1,
  revision: 7,
  project_id: 'fixtureProject00000001',
  title: 'Ripple Product Tour',
  created_at: now,
  updated_at: now,
  source: {
    b2_key: 'development-fixture/source/recording.mp4',
    duration_s: 72,
    width: 1920,
    height: 1080,
    fps: 30,
    content_sha256: hash,
    original_filename: 'fixture-recording.mp4',
    development_fixture: true,
  },
  prompt: 'Create a precise 60-second demo focused on the collaborative dashboard.',
  footage_notes: '0:12 dashboard, 0:32 activity feed, 0:50 export',
  settings: { aspect: '16:9', music: true, transition: 'crossfade' },
  generation_frozen: true,
  scenes: [
    makeScene(1, 'intro', 'A clearer product story', 'Meet Ripple, a calmer way to keep a product team aligned.', 6),
    makeScene(2, 'footage', 'Your work at a glance', 'The dashboard keeps current work, decisions, and owners in one readable view.', 12),
    makeScene(3, 'footage', 'Follow every decision', 'Open any project to see the decisions that moved it forward and the context behind them.', 13),
    makeScene(4, 'broll', 'Momentum without noise', 'Updates stay connected, so progress is visible without another status meeting.', 7),
    makeScene(5, 'footage', 'Share the result', 'When the work is ready, export a concise update that anyone can understand.', 12),
    makeScene(6, 'outro', 'Move together', 'Ripple turns project activity into a story your whole team can follow.', 6),
  ],
  final_renders: [{
    v: 1,
    b2_key: 'development-fixture/renders/final/v1.mp4',
    rendered_at: now,
    resolution: '1920x1080',
    render_hash: hash,
    fps: 30,
    video_codec: 'h264',
    pixel_format: 'yuv420p',
    audio_codec: 'aac',
    audio_bitrate_kbps: 192,
  }],
};

export const developmentStatus: ProjectStatus = {
  project_id: developmentManifest.project_id,
  state: 'complete',
  percent: 100,
  current_message: 'Development fixture loaded',
  generation_cap: { used: 1, limit: 10 },
  scenes: developmentManifest.scenes.map((scene) => ({
    scene_id: scene.scene_id,
    stage: 'complete',
    percent: 100,
    detail: 'Fixture metadata, no provider call',
    generation_mode: 'fixture',
  })),
};

export const fixtureCommentPlan = (commentId: string, track: Track = 'audio'): CommentPlan => ({
  comment_id: commentId,
  track,
  steering: 'Use a more direct delivery while preserving the meaning.',
  confirmation: 'Regenerate voiceover with a more direct delivery?',
});
