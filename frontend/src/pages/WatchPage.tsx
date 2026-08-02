import { Download, Film, Share2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useParams } from '../router';
import { api } from '../api';
import { Button, EmptyState, ErrorBanner, Header } from '../components/ui';
import { useSignedUrl } from '../hooks/useSignedUrl';
import type { Manifest } from '../types';

export function WatchPage() {
  const { id = '' } = useParams();
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.manifest(id).then(setManifest).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Video could not be loaded.'));
  }, [id]);

  const final = manifest?.final_renders.at(-1);
  const { url, error: signingError } = useSignedUrl(final?.b2_key);

  if (error) return <div className="min-h-screen"><Header /><ErrorBanner message={error} /><EmptyState icon={<Film />} title="Video unavailable" detail="The share link may be invalid or the project has not been exported yet." /></div>;

  return (
    <div className="min-h-screen bg-[var(--bg)]">
      <Header />
      {signingError && <ErrorBanner message={signingError} />}
      <main className="mx-auto max-w-6xl px-5 py-10 md:px-8 md:py-16">
        <div className="mb-7 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <h1 className="text-2xl font-semibold tracking-[-0.025em] text-[var(--ink)]">{manifest?.title ?? 'Loading video...'}</h1>
            {final && <p className="mt-2 text-sm text-[var(--muted)]">1080p / 30fps / Export v{final.v}</p>}
          </div>
          <div className="flex gap-2">
            <Button onClick={() => void navigator.clipboard.writeText(window.location.href)}><Share2 size={14} /> Copy share link</Button>
            {url && <a href={url} download><Button variant="primary"><Download size={14} /> Download MP4</Button></a>}
          </div>
        </div>
        <div className="overflow-hidden rounded-xl border border-[var(--border-strong)] bg-black shadow-2xl shadow-black/40">
          {url ? <video src={url} controls autoPlay={false} className="aspect-video w-full" /> : (
            <div className="checker flex aspect-video items-center justify-center text-sm text-[var(--muted)]">
              {manifest?.source?.development_fixture ? 'Development fixture has no playable media.' : final ? 'Signing video from B2...' : 'This project has not been exported yet.'}
            </div>
          )}
        </div>
        {manifest?.source?.development_fixture && <p className="mt-4 rounded-lg border border-[var(--warning)]/30 bg-[var(--warning-soft)] px-4 py-3 text-xs text-[var(--warning)]">Development fixture only. This is not the final seeded judge workspace.</p>}
      </main>
    </div>
  );
}
