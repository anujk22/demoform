import { Check, Download, Film, Share2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useParams } from '../router';
import { api } from '../api';
import { Button, EmptyState, ErrorBanner, Header, Notice, Skeleton } from '../components/ui';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useSignedUrl } from '../hooks/useSignedUrl';
import { activeScenes, formatTime, projectDuration, sceneDuration, type Manifest } from '../types';

export function WatchPage() {
  const { id = '' } = useParams();
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useDocumentTitle(manifest?.title);

  useEffect(() => {
    api.manifest(id).then(setManifest).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Video could not be loaded.'));
  }, [id]);

  const final = manifest?.final_renders.at(-1);
  const { url, error: signingError } = useSignedUrl(final?.b2_key);
  const isFixture = manifest?.source?.development_fixture === true;

  const copyLink = () => {
    void navigator.clipboard.writeText(window.location.href).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  if (error) {
    return (
      <div className="min-h-screen bg-[var(--paper)]">
        <Header />
        <EmptyState
          icon={<Film size={18} />}
          title="Video unavailable"
          detail="This share link may be invalid, or the project has not been exported yet."
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-[var(--paper)]">
      <Header />
      {signingError && <ErrorBanner message={signingError} />}
      {isFixture && <Notice title="Fixture data">This is a development fixture project, not an exported demo.</Notice>}

      {/* The exported cut runs edge to edge on the plate. Everything about it
          is printed underneath, on the bench. */}
      <div className="on-plate flex min-h-[42vh] items-center justify-center bg-[var(--plate-deep)] p-3 md:p-6">
        <div className="w-full max-w-[1180px]">
          {url ? (
            <video src={url} controls className="iris-in aspect-video w-full bg-black" />
          ) : (
            <div className="gate flex aspect-video w-full flex-col items-center justify-center gap-3 text-center">
              <Film size={22} className="text-[var(--plate-faint)]" />
              <p className="text-[13px] text-[var(--plate-soft)]">
                {isFixture ? 'Fixture projects have no playable media' : final ? 'Signing the video URL' : 'This project has not been exported yet'}
              </p>
            </div>
          )}
        </div>
      </div>

      <main className="mx-auto w-full max-w-[1180px] px-4 py-8 md:px-6">
        <div className="flex flex-col justify-between gap-5 border-b border-[var(--ink)] pb-5 sm:flex-row sm:items-end">
          <div className="min-w-0">
            <p className="label mb-3">Exported cut</p>
            {manifest ? (
              <h1 className="display truncate text-[clamp(1.6rem,3.4vw,2.5rem)] uppercase text-[var(--ink)]">{manifest.title}</h1>
            ) : (
              <Skeleton className="h-9 w-72" />
            )}
            <p className="meta mt-3 text-[var(--ink-soft)]">
              {final && manifest
                ? `${final.resolution} · ${final.fps} FPS · ${formatTime(projectDuration(manifest))} · EXPORT V${final.v}`
                : manifest ? 'Not exported yet' : 'Loading'}
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button className="h-9" onClick={copyLink}>
              {copied ? <><Check size={14} className="text-[var(--chop)]" /> Link copied</> : <><Share2 size={14} /> Copy share link</>}
            </Button>
            {url && <a href={url} download><Button variant="primary" className="h-9"><Download size={14} /> Download MP4</Button></a>}
          </div>
        </div>

        {manifest && <SceneRibbon manifest={manifest} />}
      </main>
    </div>
  );
}

function SceneRibbon({ manifest }: { manifest: Manifest }) {
  const scenes = activeScenes(manifest);
  if (!scenes.length) return null;
  return (
    <div className="mt-6">
      <div className="mb-2 flex items-baseline justify-between">
        <span className="label">Scenes in this cut</span>
        <span className="meta text-[var(--ink-faint)]">{scenes.length} scenes</span>
      </div>
      <div className="flex gap-px overflow-hidden bg-[var(--plate-deep)]">
        {scenes.map((scene, index) => (
          <div
            key={scene.scene_id}
            title={`${scene.title} · ${sceneDuration(scene).toFixed(1)}s`}
            className="group relative h-10 min-w-0 bg-[var(--plate)] transition-colors hover:bg-[oklch(0.2_0.006_255)]"
            style={{ flex: `${sceneDuration(scene)} 1 0` }}
          >
            <span className="meta absolute left-1.5 top-1/2 -translate-y-1/2 text-[var(--plate-faint)] transition-colors group-hover:text-[var(--plate-ink)]">
              {String(index + 1).padStart(2, '0')}
            </span>
            <span
              className="absolute inset-x-0 bottom-0 h-[3px]"
              style={{ background: scene.kind === 'footage' ? 'var(--source-lit)' : 'var(--mark)' }}
            />
          </div>
        ))}
      </div>
      <p className="mt-2 text-[12px] text-[var(--ink-soft)]">
        <span className="text-[var(--mark-ink)]">Vermilion</span> marks material Demoform generated. Unmarked segments are your own recording.
      </p>
    </div>
  );
}
