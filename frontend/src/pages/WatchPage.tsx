import { Check, Download, Film, Share2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useParams } from '../router';
import { api } from '../api';
import { Button, EmptyState, ErrorBanner, Header, Notice, Skeleton } from '../components/ui';
import { Atmosphere } from '../components/atmosphere';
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
      <div className="min-h-screen bg-[var(--bg)]">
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
    <div className="flex min-h-screen flex-col bg-[var(--bg)]">
      <Header />
      {signingError && <ErrorBanner message={signingError} />}
      {isFixture && <Notice title="Fixture data">This is a development fixture project, not an exported demo.</Notice>}

      {/* Cinema. The player is the only lit object in the room. */}
      <section className="relative isolate flex-1 overflow-hidden">
        <Atmosphere className="-z-10" energy={0.5} />

        <main className="mx-auto max-w-6xl px-4 py-10 md:px-6 md:py-14">
          <div className="mb-6 flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
            <div className="min-w-0">
              <p className="label mb-3">Exported cut</p>
              {manifest ? (
                <h1 className="display truncate text-[clamp(1.8rem,4vw,2.9rem)] text-[var(--ink)]">{manifest.title}</h1>
              ) : (
                <Skeleton className="h-9 w-72" />
              )}
              <p className="meta mt-3 text-[var(--muted)]">
                {final && manifest
                  ? `${final.resolution} · ${final.fps} FPS · ${formatTime(projectDuration(manifest))} · EXPORT V${final.v}`
                  : manifest ? 'Not exported yet' : 'Loading'}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button className="h-9" onClick={copyLink}>
                {copied ? <><Check size={14} className="text-[var(--source)]" /> Link copied</> : <><Share2 size={14} /> Copy share link</>}
              </Button>
              {url && <a href={url} download><Button variant="primary" className="h-9"><Download size={14} /> Download MP4</Button></a>}
            </div>
          </div>

          <div className="overflow-hidden rounded border border-[var(--border-strong)] bg-black shadow-[0_40px_120px_-40px_var(--signal)]">
            {url ? (
              <video src={url} controls className="iris-in aspect-video w-full" />
            ) : (
              <div className="media-void flex aspect-video flex-col items-center justify-center gap-3 text-center">
                <Film size={22} className="text-[var(--faint)]" />
                <p className="text-[13px] text-[var(--muted)]">
                  {isFixture ? 'Fixture projects have no playable media' : final ? 'Signing the video URL' : 'This project has not been exported yet'}
                </p>
              </div>
            )}
          </div>

          {/* What the viewer is watching, in the product's own strip language. */}
          {manifest && <SceneRibbon manifest={manifest} />}
        </main>
      </section>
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
        <span className="meta text-[var(--faint)]">{scenes.length} scenes</span>
      </div>
      <div className="flex gap-px overflow-hidden rounded border border-[var(--border)]">
        {scenes.map((scene, index) => (
          <div
            key={scene.scene_id}
            title={`${scene.title} · ${sceneDuration(scene).toFixed(1)}s`}
            className="group relative h-9 min-w-0 bg-[var(--surface)] transition-colors hover:bg-[var(--panel)]"
            style={{ flex: `${sceneDuration(scene)} 1 0` }}
          >
            <span className="meta absolute left-1.5 top-1/2 -translate-y-1/2 text-[var(--faint)] transition-colors group-hover:text-[var(--ink)]">
              {String(index + 1).padStart(2, '0')}
            </span>
            <span
              className="absolute inset-x-0 bottom-0 h-[3px]"
              style={{ background: scene.kind === 'footage' ? 'var(--source)' : 'var(--signal)' }}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
