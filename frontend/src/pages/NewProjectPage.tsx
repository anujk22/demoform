import { useRef, useState } from 'react';
import { FileVideo2, X } from 'lucide-react';
import { useNavigate } from '../router';
import { api } from '../api';
import { Button, ErrorBanner, Field, Header } from '../components/ui';
import { RuntimeChip } from '../components/runtime';
import { Projector } from '../components/projector';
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
    <div className="flex min-h-screen flex-col bg-[var(--paper)]">
      <Header backTo="/" title="Load the stock" subtitle={<span className="meta text-[var(--ink-faint)]">step 1 of 3</span>} center={<RuntimeChip runtime={runtime} />} />
      {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

      {/* The gate on the left holds the material; the bench on the right holds
          the direction. Ingestion reads as threading a machine, not as a form
          with an upload box bolted on top of it. */}
      <main className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <section aria-label="Recording gate" className="on-plate relative flex min-h-[340px] flex-col bg-[var(--plate-deep)]">
          <input ref={inputRef} type="file" hidden accept="video/mp4,video/webm,video/quicktime,.mov" onChange={(event) => chooseFile(event.target.files?.[0])} />

          {file ? (
            <>
              <div className="relative min-h-0 flex-1 overflow-hidden">
                <Projector kind="footage" seed={file.size % 7} progress={0.4} playing={false} />
                <div className="pointer-events-none absolute inset-0 flex items-end p-5 md:p-7">
                  <div>
                    <p className="label" style={{ color: 'var(--source-lit)' }}>Threaded</p>
                    <p className="display mt-2 max-w-[22ch] truncate text-[clamp(1.3rem,2.6vw,2rem)] uppercase text-[var(--plate-ink)]">{file.name}</p>
                  </div>
                </div>
              </div>
              <dl className="ruled shrink-0 border-t border-[var(--plate-rule)] px-5 py-1 [&>*]:border-[var(--plate-rule)] md:px-7">
                {[
                  ['Size', `${(file.size / 1024 / 1024).toFixed(1)} MB`],
                  ['Type', file.type || 'video'],
                  ['State', 'ready to analyse'],
                ].map(([term, value]) => (
                  <div key={term} className="flex items-baseline justify-between gap-4 py-2">
                    <dt className="label">{term}</dt>
                    <dd className="meta text-[var(--source-lit)]">{value}</dd>
                  </div>
                ))}
              </dl>
              <div className="flex shrink-0 items-center gap-2 border-t border-[var(--plate-rule)] px-5 py-3 md:px-7">
                <button className="text-[12px] font-medium text-[var(--plate-soft)] underline-offset-4 hover:text-[var(--plate-ink)] hover:underline" onClick={() => inputRef.current?.click()}>
                  Thread a different file
                </button>
                <button aria-label="Remove this recording" className="ml-auto grid h-7 w-7 place-items-center text-[var(--plate-faint)] hover:text-[var(--plate-ink)]" onClick={() => setFile(null)}>
                  <X size={16} />
                </button>
              </div>
            </>
          ) : (
            <button
              type="button"
              className={`gate flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center transition-[box-shadow] duration-200 ${dragging ? 'shadow-[inset_0_0_0_3px_var(--source-lit)]' : ''}`}
              onClick={() => inputRef.current?.click()}
              onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => { event.preventDefault(); setDragging(false); chooseFile(event.dataTransfer.files[0]); }}
            >
              <FileVideo2 size={26} className={dragging ? 'text-[var(--source-lit)]' : 'text-[var(--plate-faint)]'} />
              <span className="display mt-5 text-[clamp(1.1rem,2.2vw,1.7rem)] uppercase text-[var(--plate-ink)]">Drop a screen recording</span>
              <span className="mt-2 text-[13px] text-[var(--plate-soft)]">or click to open the gate</span>
              <span className="meta mt-6 text-[var(--plate-faint)]">MP4 · WEBM · MOV · MAX 500 MB · 10 MIN</span>
            </button>
          )}

          {/* Perforation rails. The plate reads as a strip held in a machine. */}
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-2 w-1.5 bg-[repeating-linear-gradient(to_bottom,var(--plate-rule)_0_10px,transparent_10px_24px)]" />
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-2 w-1.5 bg-[repeating-linear-gradient(to_bottom,var(--plate-rule)_0_10px,transparent_10px_24px)]" />
        </section>

        <section aria-label="Direction" className="flex flex-col border-t border-[var(--ink)] px-5 py-8 md:px-8 md:py-10 lg:border-l lg:border-t-0">
          <div className="max-w-[52ch]">
            <h1 className="display text-[clamp(1.5rem,2.8vw,2.2rem)] uppercase text-[var(--ink)]">Direct the cut</h1>
            <p className="mt-3 text-[14px] leading-7 text-[var(--ink-soft)]">
              Demoform keeps your real product footage at the centre and builds narration, cards, and backgrounds around it. Nothing is generated until you approve the scene plan.
            </p>
          </div>

          <div className="mt-8 space-y-6">
            <Field label="Direction" hint="required">
              <textarea
                className="control min-h-[136px] resize-y leading-6"
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder="Energetic and concise. Focus on the dashboard and the export flow."
                maxLength={4000}
              />
            </Field>
            <Field label="Notes about the footage" hint="optional">
              <textarea
                className="control min-h-24 resize-y leading-6"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="0:40 is the export feature. Skip the loading screen at 1:12."
                maxLength={4000}
              />
            </Field>
          </div>

          <div className="mt-8 border-t border-[var(--ink)] pt-5">
            <Button variant="primary" className="h-11 w-full text-[14px]" loading={busy} onClick={submit}>
              {busy ? 'Analysing recording' : 'Analyse recording'}
            </Button>
          </div>

          <ol className="ruled mt-8 border-t border-[var(--rule)]">
            {steps.map(([name, detail], index) => (
              <li key={name} className="flex gap-4 py-3">
                <span className={`slate w-8 shrink-0 text-[24px] ${index === 0 ? 'text-[var(--ink)]' : 'text-[var(--ink-faint)]'}`}>{String(index + 1).padStart(2, '0')}</span>
                <span className="text-[12px] leading-5 text-[var(--ink-soft)]">
                  <span className="font-medium text-[var(--ink)]">{name}. </span>{detail}
                </span>
              </li>
            ))}
          </ol>
        </section>
      </main>
    </div>
  );
}
