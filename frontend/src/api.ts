import { developmentManifest, developmentStatus, fixtureCommentPlan } from './fixture';
import type {
  CommentPlan,
  Manifest,
  NativeProvenance,
  ProjectSettings,
  ProjectStatus,
  FrameSample,
  Track,
} from './types';

/** Backend runtime disclosure, read from /api/health. */
export interface RuntimeHealth {
  status: string;
  storage: 'local' | 'b2';
  runtime_mode: 'demo' | 'b2_only' | 'single_provider' | 'full';
  demo_mode: boolean;
  max_external_spend_usd: number;
  /** Present only once the backend reports its provenance retention window. */
  provenance_retention_days?: number;
}

const apiBase = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${apiBase}${path}`, {
    credentials: 'include',
    ...init,
    headers: init?.body instanceof FormData
      ? init.headers
      : { 'Content-Type': 'application/json', ...init?.headers },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({ detail: response.statusText })) as { detail?: string; error?: string };
    throw new ApiError(response.status, body.detail ?? body.error ?? 'Request failed');
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

function extractManifest(value: Manifest | { manifest: Manifest }): Manifest {
  return 'manifest' in value ? value.manifest : value;
}

export interface MutationResult {
  manifest: Manifest;
  job_id?: string;
}

function extractMutation(value: Manifest | MutationResult): MutationResult {
  return 'manifest' in value ? value : { manifest: value };
}

export interface DemoformApi {
  health(): Promise<RuntimeHealth>;
  createProject(input: { title?: string; prompt: string; footage_notes: string }): Promise<{ project_id: string; project_url: string }>;
  uploadSource(projectId: string, file: File): Promise<void>;
  analyze(projectId: string, steering?: string): Promise<Manifest>;
  saveScenes(projectId: string, manifest: Manifest): Promise<Manifest>;
  generate(projectId: string): Promise<{ job_id: string }>;
  status(projectId: string): Promise<ProjectStatus>;
  manifest(projectId: string): Promise<Manifest>;
  frames(projectId: string): Promise<FrameSample[]>;
  regenerate(sceneId: string, input: { track: Track; steering?: string; voice?: string; script?: string }): Promise<{ job_id: string }>;
  activateVersion(sceneId: string, track: 'audio' | 'visual' | 'background', v: number): Promise<MutationResult>;
  trim(sceneId: string, in_s: number, out_s: number): Promise<MutationResult>;
  comment(sceneId: string, t_local_s: number, text: string): Promise<CommentPlan>;
  applyComment(commentId: string): Promise<{ job_id: string }>;
  insertClip(projectId: string, file: File, afterSceneId: string, adjustNarration: boolean): Promise<{ manifest: Manifest; narration_diff: Array<{ scene_id: string; before: string; after: string }>; job_id?: string }>;
  applyInsertNarration(projectId: string, narrationDiff: Array<{ scene_id: string; before: string; after: string }>): Promise<{ manifest: Manifest; job_ids: string[] }>;
  deleteScene(sceneId: string): Promise<MutationResult>;
  setBackground(sceneId: string, enabled: boolean): Promise<MutationResult>;
  updateSettings(projectId: string, settings: Partial<ProjectSettings>): Promise<MutationResult>;
  exportProject(projectId: string): Promise<{ job_id: string }>;
  sign(key: string): Promise<{ url: string; expires_in: number }>;
  provenance(key: string): Promise<NativeProvenance>;
}

class HttpApi implements DemoformApi {
  health() {
    return request<RuntimeHealth>('/api/health');
  }

  createProject(input: { title?: string; prompt: string; footage_notes: string }) {
    return request<{ project_id: string; project_url: string }>('/api/projects', { method: 'POST', body: JSON.stringify(input) });
  }

  async uploadSource(projectId: string, file: File) {
    const form = new FormData();
    form.append('file', file);
    await request(`/api/projects/${projectId}/source`, { method: 'POST', body: form });
  }

  async analyze(projectId: string, steering?: string) {
    return extractManifest(await request<Manifest | { manifest: Manifest }>(`/api/projects/${projectId}/analyze`, {
      method: 'POST',
      body: JSON.stringify({ steering: steering || null }),
    }));
  }

  async saveScenes(projectId: string, manifest: Manifest) {
    return extractManifest(await request<Manifest | { manifest: Manifest }>(`/api/projects/${projectId}/scenes`, {
      method: 'PUT',
      body: JSON.stringify({ revision: manifest.revision, title: manifest.title, scenes: manifest.scenes }),
    }));
  }

  generate(projectId: string) {
    return request<{ job_id: string }>(`/api/projects/${projectId}/generate`, { method: 'POST', body: '{}' });
  }

  async status(projectId: string) {
    const raw = await request<ProjectStatus | {
      project_id: string;
      state: string;
      jobs?: Array<{ scene_id?: string | null; state?: string; status?: string; progress?: number; detail?: string; attempts?: Array<{ status?: string; cached_reuse?: boolean; provider?: string }> }>;
      scene_states?: Record<string, string>;
    }>(`/api/projects/${projectId}/status`);
    if ('scenes' in raw && 'percent' in raw) return raw;
    const jobs = raw.jobs ?? [];
    const sceneEntries = Object.entries(raw.scene_states ?? {});
    const latest = jobs[0];
    const progressValues = jobs.map((job) => job.progress ?? 0);
    const percent = progressValues.length ? Math.round(progressValues.reduce((sum, value) => sum + value, 0) / progressValues.length) : 0;
    const normalizeState = (value: string): ProjectStatus['state'] => {
      if (value === 'succeeded' || value === 'complete') return 'complete';
      if (value === 'failed') return 'failed';
      if (value === 'draft' || value === 'ready' || value === 'analyzing') return value;
      return 'generating';
    };
    return {
      project_id: raw.project_id,
      state: normalizeState(raw.state),
      percent: normalizeState(raw.state) === 'complete' ? 100 : percent,
      current_message: latest?.detail ?? raw.state,
      scenes: sceneEntries.map(([scene_id, stage]) => {
        const job = jobs.find((item) => item.scene_id === scene_id);
        const cached = job?.attempts?.some((attempt) => attempt.cached_reuse);
        return {
          scene_id,
          stage: (stage === 'succeeded' ? 'complete' : stage === 'failed' ? 'failed' : stage === 'leased' ? 'evaluating' : 'queued') as ProjectStatus['scenes'][number]['stage'],
          percent: job?.progress ?? (stage === 'succeeded' ? 100 : 0),
          detail: cached ? 'Resolved from deterministic demo cache' : job?.detail,
          generation_mode: (cached ? 'cached' : 'live') as ProjectStatus['scenes'][number]['generation_mode'],
          provider: job?.attempts?.find((attempt) => attempt.provider)?.provider,
        };
      }),
    };
  }

  manifest(projectId: string) {
    return request<Manifest>(`/api/projects/${projectId}/manifest`);
  }

  frames(projectId: string) {
    return request<FrameSample[]>(`/api/projects/${projectId}/frames`);
  }

  regenerate(sceneId: string, input: { track: Track; steering?: string; voice?: string; script?: string }) {
    return request<{ job_id: string }>(`/api/scenes/${sceneId}/regenerate`, { method: 'POST', body: JSON.stringify(input) });
  }

  async activateVersion(sceneId: string, track: 'audio' | 'visual' | 'background', v: number) {
    return extractMutation(await request<Manifest | MutationResult>(`/api/scenes/${sceneId}/versions/activate`, {
      method: 'POST',
      body: JSON.stringify({ track, v }),
    }));
  }

  async trim(sceneId: string, in_s: number, out_s: number) {
    return extractMutation(await request<Manifest | MutationResult>(`/api/scenes/${sceneId}/trim`, {
      method: 'POST',
      body: JSON.stringify({ in_s, out_s }),
    }));
  }

  comment(sceneId: string, t_local_s: number, text: string) {
    return request<CommentPlan>(`/api/scenes/${sceneId}/comments`, {
      method: 'POST',
      body: JSON.stringify({ t_local_s, text }),
    });
  }

  applyComment(commentId: string) {
    return request<{ job_id: string }>(`/api/comments/${commentId}/apply`, { method: 'POST', body: '{}' });
  }

  async insertClip(projectId: string, file: File, afterSceneId: string, adjustNarration: boolean) {
    const form = new FormData();
    form.append('file', file);
    form.append('after_scene_id', afterSceneId);
    form.append('adjust_narration', String(adjustNarration));
    const result = await request<Manifest | { manifest: Manifest; narration_diff?: Array<{ scene_id: string; before: string; after: string }>; job_id?: string }>(`/api/projects/${projectId}/insert`, { method: 'POST', body: form });
    if ('manifest' in result) return { manifest: result.manifest, narration_diff: result.narration_diff ?? [], job_id: result.job_id };
    return { manifest: result, narration_diff: [] };
  }

  applyInsertNarration(projectId: string, narrationDiff: Array<{ scene_id: string; before: string; after: string }>) {
    return request<{ manifest: Manifest; job_ids: string[] }>(`/api/projects/${projectId}/insert/narration/apply`, {
      method: 'POST',
      body: JSON.stringify({ narration_diff: narrationDiff }),
    });
  }

  async deleteScene(sceneId: string) {
    return extractMutation(await request<Manifest | MutationResult>(`/api/scenes/${sceneId}`, { method: 'DELETE' }));
  }

  async setBackground(sceneId: string, enabled: boolean) {
    return extractMutation(await request<Manifest | MutationResult>(`/api/scenes/${sceneId}/background`, {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    }));
  }

  async updateSettings(projectId: string, settings: Partial<ProjectSettings>) {
    return extractMutation(await request<Manifest | MutationResult>(`/api/projects/${projectId}/settings`, {
      method: 'PUT',
      body: JSON.stringify(settings),
    }));
  }

  exportProject(projectId: string) {
    return request<{ job_id: string }>(`/api/projects/${projectId}/export`, { method: 'POST', body: '{}' });
  }

  sign(key: string) {
    return request<{ url: string; expires_in: number }>(`/api/assets/sign?key=${encodeURIComponent(key)}`);
  }

  async provenance(key: string) {
    const { url } = await request<{ url: string }>(`/api/assets/sign?key=${encodeURIComponent(key)}`);
    const response = await fetch(url);
    if (!response.ok) throw new ApiError(response.status, 'Could not open provenance manifest');
    return response.json() as Promise<NativeProvenance>;
  }
}

let fixtureManifest = structuredClone(developmentManifest);
let fixtureStatus = structuredClone(developmentStatus);

const fixtureApi: DemoformApi = {
  async health() {
    return { status: 'ok', storage: 'local', runtime_mode: 'demo', demo_mode: true, max_external_spend_usd: 0 } as const;
  },
  async createProject() { return { project_id: developmentManifest.project_id, project_url: `/projects/${developmentManifest.project_id}` }; },
  async uploadSource() {},
  async analyze(_id, steering) {
    fixtureManifest = { ...structuredClone(developmentManifest), prompt: steering || developmentManifest.prompt, generation_frozen: false };
    return structuredClone(fixtureManifest);
  },
  async saveScenes(_id, manifest) { fixtureManifest = structuredClone(manifest); return structuredClone(fixtureManifest); },
  async generate() { fixtureManifest.generation_frozen = true; return { job_id: 'fixture-generate' }; },
  async status() { return structuredClone(fixtureStatus); },
  async manifest() { return structuredClone(fixtureManifest); },
  async frames() {
    return Array.from({ length: 14 }, (_, index) => ({
      t_s: index * (72 / 13),
      key: `development-fixture/frames/f_${index}.jpg`,
      url: '',
    }));
  },
  async regenerate() { return { job_id: 'fixture-regenerate' }; },
  async activateVersion(sceneId, track, v) {
    const scene = fixtureManifest.scenes.find((item) => item.scene_id === sceneId);
    if (scene) {
      const asset = track === 'audio' ? scene.audio : track === 'background' ? scene.background : scene.visual;
      if (asset) asset.active_version = v;
    }
    return { manifest: structuredClone(fixtureManifest) };
  },
  async trim(sceneId, in_s, out_s) {
    const scene = fixtureManifest.scenes.find((item) => item.scene_id === sceneId);
    if (scene) scene.trim = { in_s, out_s };
    return { manifest: structuredClone(fixtureManifest) };
  },
  async comment(_sceneId, _time, _text) { return fixtureCommentPlan(`fixture-comment-${Date.now()}`); },
  async applyComment() { return { job_id: 'fixture-comment-apply' }; },
  async insertClip(_id, _file, afterSceneId, adjust) {
    const afterIndex = afterSceneId ? fixtureManifest.scenes.findIndex((scene) => scene.scene_id === afterSceneId) : -1;
    const position = afterIndex + 1;
    const newScene = structuredClone(fixtureManifest.scenes[1]);
    if (newScene) {
      newScene.scene_id = `fixture-upload-${Date.now()}`;
      newScene.title = 'Inserted clip';
      newScene.visual_source = 'user_upload';
      fixtureManifest.scenes.splice(position, 0, newScene);
      fixtureManifest.scenes.forEach((scene, index) => { scene.order = index + 1; });
    }
    return {
      manifest: structuredClone(fixtureManifest),
      narration_diff: adjust ? fixtureManifest.scenes.slice(Math.max(0, position - 1), position + 2).filter((scene) => scene.scene_id !== newScene?.scene_id).map((scene) => ({ scene_id: scene.scene_id, before: scene.script, after: `${scene.script} Development fixture adjustment.` })) : [],
    };
  },
  async applyInsertNarration(_id, narrationDiff) {
    for (const diff of narrationDiff) {
      const scene = fixtureManifest.scenes.find((item) => item.scene_id === diff.scene_id);
      if (scene) scene.script = diff.after;
    }
    return { manifest: structuredClone(fixtureManifest), job_ids: ['fixture-narration-apply'] };
  },
  async deleteScene(sceneId) {
    const scene = fixtureManifest.scenes.find((item) => item.scene_id === sceneId);
    if (scene) scene.deleted = true;
    return { manifest: structuredClone(fixtureManifest) };
  },
  async setBackground(sceneId, enabled) {
    const scene = fixtureManifest.scenes.find((item) => item.scene_id === sceneId);
    if (scene?.background) scene.background.enabled = enabled;
    return { manifest: structuredClone(fixtureManifest) };
  },
  async updateSettings(_id, settings) {
    fixtureManifest.settings = { ...fixtureManifest.settings, ...settings };
    return { manifest: structuredClone(fixtureManifest) };
  },
  async exportProject() { return { job_id: 'fixture-export' }; },
  async sign() { return { url: '', expires_in: 86400 }; },
  async provenance() {
    return {
      schema_version: '1.5',
      run: {
        run_id: 'fixture-only',
        parent_run_id: null,
        name: 'demoform-development-fixture',
        status: 'completed',
        completed_at: '2026-08-01T12:00:00Z',
        steps: [{
          step_id: 'fixture-only',
          provider: 'demoform-development-fixture',
          model: 'deterministic-local-v1',
          step_type: 'generate',
          status: 'succeeded',
          retries: 0,
          cost_usd: 0,
          completed_at: '2026-08-01T12:00:00Z',
          prompt: 'No provider call was made. This record exists only to exercise the development UI.',
          assets: [{ sha256: '0'.repeat(64), size_bytes: 0, media_type: 'application/json' }],
          metadata: { development_fixture: true },
        }],
      },
      canonical_hash: '0'.repeat(64),
    };
  },
};

export const api: DemoformApi = import.meta.env.VITE_USE_FIXTURES === 'true' ? fixtureApi : new HttpApi();
