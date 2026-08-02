import { useRef, useState } from 'react';
import { FileVideo2, UploadCloud, X } from 'lucide-react';
import { useNavigate } from '../router';
import { api } from '../api';
import { Button, ErrorBanner, Field, Header } from '../components/ui';
import { useAppStore } from '../store';

const allowedExtensions = ['mp4', 'webm', 'mov'];
const maxBytes = 500 * 1024 * 1024;

function validateFile(file: File): string | null {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (!extension || !allowedExtensions.includes(extension)) return 'Choose an MP4, WebM, or MOV recording.';
  if (file.size > maxBytes) return 'The recording must be 500 MB or smaller.';
  return null;
}

export function NewProjectPage() {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const setManifest = useAppStore((state) => state.setManifest);
  const [file, setFile] = useState<File | null>(null);
  const [prompt, setPrompt] = useState('');
  const [notes, setNotes] = useState('');
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const chooseFile = (candidate?: File) => {
    if (!candidate) return;
    const issue = validateFile(candidate);
    if (issue) { setError(issue); return; }
    setFile(candidate);
    setError(null);
  };

  const submit = async () => {
    if (!file) { setError('Add a screen recording before analysis.'); return; }
    if (!prompt.trim()) { setError('Tell Demoform what the video should emphasize.'); return; }
    setBusy(true);
    setError(null);
    try {
      const { project_id: id } = await api.createProject({ prompt: prompt.trim(), footage_notes: notes.trim() });
      await api.uploadSource(id, file);
      const manifest = await api.analyze(id);
      setManifest(manifest);
      navigate(`/projects/${id}/review`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Analysis could not start.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg)]">
      <Header backTo="/" title="New project" />
      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
      <main className="mx-auto max-w-4xl px-5 py-12 md:px-8 md:py-16">
        <div className="mb-10 max-w-2xl">
          <h1 className="text-3xl font-semibold tracking-[-0.03em] text-[var(--ink)]">Build a cut from your recording</h1>
          <p className="mt-3 max-w-[65ch] text-sm leading-6 text-[var(--muted)]">Demoform samples the footage and proposes 5 to 10 scenes. You can adjust every boundary and line before generation begins.</p>
        </div>
        <div className="grid gap-8 lg:grid-cols-[0.9fr_1.1fr]">
          <section aria-labelledby="recording-label">
            <h2 id="recording-label" className="mb-3 text-sm font-medium text-[var(--ink)]">Screen recording</h2>
            {file ? (
              <div className="flex min-h-56 flex-col justify-between rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-5">
                <div className="flex items-start gap-3">
                  <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[var(--primary-soft)] text-[var(--primary)]"><FileVideo2 size={20} /></div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-[var(--ink)]">{file.name}</p>
                    <p className="mt-1 text-xs text-[var(--muted)]">{(file.size / 1024 / 1024).toFixed(1)} MB</p>
                  </div>
                  <button aria-label="Remove recording" className="text-[var(--muted)] hover:text-[var(--ink)]" onClick={() => setFile(null)}><X size={17} /></button>
                </div>
                <button className="text-left text-xs font-medium text-[var(--primary)] hover:text-[var(--primary-hover)]" onClick={() => inputRef.current?.click()}>Choose a different file</button>
              </div>
            ) : (
              <button
                type="button"
                className={`flex min-h-56 w-full flex-col items-center justify-center rounded-xl border border-dashed px-6 text-center transition-colors ${dragging ? 'border-[var(--primary)] bg-[var(--primary-soft)]' : 'border-[var(--border-strong)] bg-[var(--surface)] hover:border-[var(--muted)] hover:bg-[var(--panel)]'}`}
                onClick={() => inputRef.current?.click()}
                onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => { event.preventDefault(); setDragging(false); chooseFile(event.dataTransfer.files[0]); }}
              >
                <UploadCloud size={28} className="text-[var(--primary)]" />
                <span className="mt-4 text-sm font-medium text-[var(--ink)]">Drop a recording or choose a file</span>
                <span className="mt-1.5 text-xs text-[var(--muted)]">MP4, WebM, or MOV. Up to 500 MB and 10 minutes.</span>
              </button>
            )}
            <input ref={inputRef} type="file" hidden accept="video/mp4,video/webm,video/quicktime,.mov" onChange={(event) => chooseFile(event.target.files?.[0])} />
          </section>
          <section className="space-y-6">
            <Field label="Direction" hint="Required">
              <textarea
                className="control min-h-32 resize-y leading-6"
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder="Make this energetic and concise. Focus on the dashboard and export flow."
                maxLength={4000}
              />
            </Field>
            <Field label="Notes about the footage" hint="Optional, timestamps help">
              <textarea
                className="control min-h-24 resize-y leading-6"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="0:40 is the export feature. Skip the loading screen at 1:12."
                maxLength={4000}
              />
            </Field>
            <div className="border-t border-[var(--border)] pt-6">
              <Button variant="primary" className="w-full min-h-11" loading={busy} onClick={submit}>Analyze recording</Button>
              <p className="mt-3 text-center text-xs leading-5 text-[var(--muted)]">Analysis samples frames and reads on-screen text. Generation begins only after you approve the scene plan.</p>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
