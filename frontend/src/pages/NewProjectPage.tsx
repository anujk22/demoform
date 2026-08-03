import { useRef, useState } from 'react';
import { FileVideo2, UploadCloud, X } from 'lucide-react';
import { useNavigate } from '../router';
import { api } from '../api';
import { Button, ErrorBanner, Field, Header } from '../components/ui';
import { RuntimeChip } from '../components/runtime';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useRuntime } from '../hooks/useRuntime';
import { useAppStore } from '../store';

const allowedExtensions = ['mp4', 'webm', 'mov'];
const maxBytes = 500 * 1024 * 1024;

function validateFile(file: File): string | null {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (!extension || !allowedExtensions.includes(extension)) return `"${file.name}" is not a supported recording. Choose an MP4, WebM, or MOV file.`;
  if (file.size > maxBytes) return `"${file.name}" is ${(file.size / 1024 / 1024).toFixed(0)} MB. The limit is 500 MB.`;
  return null;
}

const steps = [
  ['Analyse', 'Demoform samples frames, reads on-screen text, and proposes 5 to 10 scenes.'],
  ['Review', 'You correct boundaries, titles, and narration before anything is generated.'],
  ['Generate', 'Each scene gets an immutable version with its own provenance record.'],
];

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
  const runtime = useRuntime();
  useDocumentTitle('New project');

  const chooseFile = (candidate?: File) => {
    if (!candidate) return;
    const issue = validateFile(candidate);
    if (issue) { setError(issue); return; }
    setFile(candidate);
    setError(null);
  };

  const submit = async () => {
    if (!file) { setError('Add a screen recording before analysis.'); return; }
    if (!prompt.trim()) { setError('Describe what the demo should emphasise.'); return; }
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
      <Header backTo="/" title="New project" center={<RuntimeChip runtime={runtime} />} />
      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}
      <main className="mx-auto max-w-5xl px-4 py-12 md:px-6 md:py-16">
        <div className="mb-10 max-w-[62ch]">
          <p className="label mb-3">Step 1 of 3 · load the stock</p>
          <h1 className="display text-[clamp(2rem,4.4vw,3.1rem)] text-[var(--ink)]">
            Build a cut from your recording
          </h1>
          <p className="mt-4 text-[14px] leading-7 text-[var(--muted)]">
            Demoform keeps your real product footage at the centre and builds narration, cards, and backgrounds around it.
          </p>
        </div>

        <div className="grid gap-8 lg:grid-cols-[0.9fr_1.1fr]">
          <section aria-labelledby="recording-heading">
            <h2 id="recording-heading" className="label mb-2">Screen recording</h2>
            {/* The gate. Cold channel throughout, because everything that passes
                through it is the user's own footage. */}
            <div className="overflow-hidden rounded border border-[var(--border)] bg-[var(--surface)]">
              <div className="sprocket h-3.5 border-b border-[var(--border)]" aria-hidden="true" />
              {file ? (
                <div className="flex min-h-[188px] flex-col justify-between p-4">
                  <div className="flex items-start gap-3">
                    <div className="grid h-10 w-10 shrink-0 place-items-center rounded border border-[var(--source)]/40 bg-[var(--source-soft)] text-[var(--source-ink)]"><FileVideo2 size={18} /></div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-[var(--ink)]">{file.name}</p>
                      <p className="meta mt-1.5 text-[var(--source-ink)]">{(file.size / 1024 / 1024).toFixed(1)} MB · ready to analyse</p>
                    </div>
                    <button aria-label="Remove this recording" className="rounded p-1 text-[var(--muted)] transition-colors hover:bg-[var(--panel)] hover:text-[var(--ink)]" onClick={() => setFile(null)}><X size={16} /></button>
                  </div>
                  <div className="mt-4">
                    <div className="media-void h-8 rounded-sm shadow-[inset_0_0_0_1px_var(--source-soft),inset_0_-20px_24px_-20px_var(--source)]" />
                    <button className="mt-3 text-[12px] font-medium text-[var(--source-ink)] hover:text-[var(--ink)]" onClick={() => inputRef.current?.click()}>Choose a different file</button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className={`flex min-h-[188px] w-full flex-col items-center justify-center px-6 text-center transition-[background-color,box-shadow] duration-200 ${dragging
                    ? 'bg-[var(--source-soft)] shadow-[inset_0_0_60px_-20px_var(--source)]'
                    : 'media-void hover:bg-[var(--panel)]'}`}
                  onClick={() => inputRef.current?.click()}
                  onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(event) => { event.preventDefault(); setDragging(false); chooseFile(event.dataTransfer.files[0]); }}
                >
                  <UploadCloud size={24} className={dragging ? 'text-[var(--source)]' : 'text-[var(--faint)]'} />
                  <span className="mt-4 text-[13px] font-medium text-[var(--ink)]">Drop a recording, or choose a file</span>
                  <span className="meta mt-1.5 text-[var(--faint)]">MP4 · WEBM · MOV · MAX 500 MB · 10 MIN</span>
                </button>
              )}
              <div className="sprocket h-3.5 border-t border-[var(--border)]" aria-hidden="true" />
            </div>
            <input ref={inputRef} type="file" hidden accept="video/mp4,video/webm,video/quicktime,.mov" onChange={(event) => chooseFile(event.target.files?.[0])} />

            <ol className="mt-8 space-y-4">
              {steps.map(([name, detail], index) => (
                <li key={name} className="flex gap-4 border-t border-[var(--border)] pt-4">
                  <span className="slate w-8 shrink-0 text-[26px] text-[var(--border-strong)]">{String(index + 1).padStart(2, '0')}</span>
                  <span className="text-[12px] leading-5 text-[var(--muted)]"><span className="font-medium text-[var(--ink)]">{name}. </span>{detail}</span>
                </li>
              ))}
            </ol>
          </section>

          <section className="space-y-5">
            <Field label="Direction" hint="Required">
              <textarea
                className="control min-h-[148px] resize-y leading-6"
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder="Energetic and concise. Focus on the dashboard and the export flow."
                maxLength={4000}
              />
            </Field>
            <Field label="Notes about the footage" hint="Optional">
              <textarea
                className="control min-h-24 resize-y leading-6"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="0:40 is the export feature. Skip the loading screen at 1:12."
                maxLength={4000}
              />
            </Field>
            <div className="border-t border-[var(--border)] pt-5">
              <Button variant="primary" className="h-10 w-full" loading={busy} onClick={submit}>
                {busy ? 'Analysing recording' : 'Analyse recording'}
              </Button>
              <p className="mt-3 text-center text-[12px] leading-5 text-[var(--muted)]">
                Nothing is generated until you approve the scene plan.
              </p>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
