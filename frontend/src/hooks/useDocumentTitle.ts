import { useEffect } from 'react';

/** Names the window. A standalone app should say what is open, not just its brand. */
export function useDocumentTitle(title?: string | null) {
  useEffect(() => {
    document.title = title ? `${title} — Demoform` : 'Demoform';
  }, [title]);
}
