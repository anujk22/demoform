import { create } from 'zustand';
import type { CommentPlan, Manifest, ProjectStatus } from './types';

interface AppState {
  manifest: Manifest | null;
  status: ProjectStatus | null;
  loading: boolean;
  error: string | null;
  pendingCommentPlan: CommentPlan | null;
  setManifest: (manifest: Manifest | null) => void;
  setStatus: (status: ProjectStatus | null) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  setPendingCommentPlan: (plan: CommentPlan | null) => void;
  updateManifest: (mutate: (manifest: Manifest) => Manifest) => void;
  reset: () => void;
}

export const useAppStore = create<AppState>((set) => ({
  manifest: null,
  status: null,
  loading: false,
  error: null,
  pendingCommentPlan: null,
  setManifest: (manifest) => set({ manifest }),
  setStatus: (status) => set({ status }),
  setLoading: (loading) => set({ loading }),
  setError: (error) => set({ error }),
  setPendingCommentPlan: (pendingCommentPlan) => set({ pendingCommentPlan }),
  updateManifest: (mutate) => set((state) => ({
    manifest: state.manifest ? mutate(state.manifest) : null,
  })),
  reset: () => set({
    manifest: null,
    status: null,
    loading: false,
    error: null,
    pendingCommentPlan: null,
  }),
}));
