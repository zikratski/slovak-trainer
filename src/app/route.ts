import { useSyncExternalStore } from 'react';

/** Hash routes work on GitHub Pages without any server configuration. */
export function useRoute(): string[] {
  const hash = useSyncExternalStore(
    (onChange) => {
      window.addEventListener('hashchange', onChange);
      return () => window.removeEventListener('hashchange', onChange);
    },
    () => window.location.hash,
  );
  return hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
}

export const go = (path: string) => {
  window.location.hash = `#/${path}`;
};
