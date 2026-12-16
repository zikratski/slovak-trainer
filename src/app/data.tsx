import { useLiveQuery } from 'dexie-react-hooks';
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import { type Content, parseContent } from '../core/content';
import { type Env } from '../core/session';
import type { Session } from '../core/state';
import { loadEnv } from '../data/actions';
import { getSession } from '../data/db';
import { devServerSource, pullContent } from '../data/pull';
import { SyncSection } from './components/SyncSection';
import { db } from './db';

const ContentContext = createContext<Content | undefined>(undefined);

/** Loads content from the device, and refreshes it from the dev server when there is one. */
export function ContentProvider({ children }: { children: ReactNode }) {
  const files = useLiveQuery(() => db.files.toArray(), []);
  const [pulled, setPulled] = useState(!import.meta.env.DEV);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    pullContent(db, devServerSource)
      .catch((cause) => setError(String(cause)))
      .finally(() => setPulled(true));
  }, []);

  const content = useMemo(() => (files?.length ? parseContent(files) : undefined), [files]);
  if (content) return <ContentContext value={content}>{children}</ContentContext>;
  return (
    <main className="page">
      <h1>Slovenčina</h1>
      {files && pulled ? (
        <>
          <p>Pripoj GitHub. Odtiaľ prídu pravidlá a úlohy a tam sa bude ukladať tvoj pokrok.</p>
          <SyncSection />
        </>
      ) : (
        <p>Načítavam…</p>
      )}
      {error && <p className="note">{error}</p>}
    </main>
  );
}

export function useContent(): Content {
  return useContext(ContentContext)!;
}

/** Progress, settings and the running session; updates by itself when the database changes. */
export function useProgress(): { env: Env; session: Session | undefined } | undefined {
  const content = useContent();
  return useLiveQuery(
    async () => ({ env: await loadEnv(db, content), session: await getSession(db) }),
    [content],
  );
}
