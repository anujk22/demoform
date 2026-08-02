import { useEffect, useState } from 'react';
import { api } from '../api';

export function useSignedUrl(key?: string | null) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setUrl(null);
    setError(null);
    if (!key || key.startsWith('development-fixture/')) return;
    api.sign(key).then((result) => {
      if (active) setUrl(result.url);
    }).catch((cause: unknown) => {
      if (active) setError(cause instanceof Error ? cause.message : 'Asset URL could not be signed.');
    });
    return () => { active = false; };
  }, [key]);

  return { url, error };
}
