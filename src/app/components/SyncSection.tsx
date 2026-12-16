import { useState } from 'react';
import { DATA_REPO } from '../../data/github';
import { keepLocal, removeToken, saveToken } from '../../data/sync';
import { db } from '../db';
import { PROBLEM, restoreFromGitHub, syncNow, useSync } from '../syncing';
import { count, shortDate } from '../text';
import { Sheet } from './Sheet';

const [OWNER, REPO] = DATA_REPO.split('/');
const NEW_TOKEN = `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({
  name: 'slovak-trainer',
  target_name: OWNER!,
  expires_in: '366',
  contents: 'write',
})}`;

const time = (iso: string) => {
  const date = new Date(iso);
  const clock = date.toLocaleTimeString('sk', { hour: '2-digit', minute: '2-digit' });
  return date.toDateString() === new Date().toDateString()
    ? `dnes o ${clock}`
    : `${shortDate(date)} o ${clock}`;
};

/** One line about the state of synchronisation. */
export function SyncStatus() {
  const sync = useSync();
  if (!sync) return null;
  if (!sync.hasToken)
    return (
      <p className="note">
        <a href="#/nastavenia">Pripojiť GitHub</a>, aby si nestratil pokrok.
      </p>
    );
  const waiting =
    sync.waiting > 0 && ` Čaká ${count(sync.waiting, 'odpoveď', 'odpovede', 'odpovedí')}.`;
  return (
    <p className={sync.problem && sync.problem !== 'offline' ? 'note error' : 'note'} role="status">
      {sync.running
        ? 'Synchronizujem…'
        : sync.problem
          ? PROBLEM[sync.problem]
          : sync.lastSyncAt
            ? `Synchronizované ${time(sync.lastSyncAt)}.`
            : 'Ešte nesynchronizované.'}
      {!sync.running && waiting}
    </p>
  );
}

export function SyncSection() {
  const sync = useSync();
  const [token, setToken] = useState('');
  if (!sync) return null;

  return (
    <section>
      <h2>GitHub</h2>
      <SyncStatusInSettings />
      {sync.hasToken ? (
        <div className="action-row">
          <button
            type="button"
            className="primary"
            disabled={sync.running}
            onClick={() => void syncNow()}
          >
            Synchronizovať
          </button>
          <button type="button" onClick={() => void removeToken(db)}>
            Odstrániť token
          </button>
        </div>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void saveToken(db, token).then(() => {
              setToken('');
              return syncNow();
            });
          }}
        >
          <ol>
            <li>
              Otvor{' '}
              <a href={NEW_TOKEN} target="_blank" rel="noreferrer">
                nový token na GitHube
              </a>
              .
            </li>
            <li>
              Repository access: <strong>Only select repositories</strong> → <strong>{REPO}</strong>.
            </li>
            <li>
              Permissions: <strong>Contents</strong> → <strong>Read and write</strong>.
            </li>
            <li>Klikni na Generate token, skopíruj token a vlož ho sem.</li>
          </ol>
          <input
            type="password"
            aria-label="Token"
            placeholder="github_pat_…"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={token}
            onChange={(event) => setToken(event.target.value)}
          />
          <p className="note">Token zostane iba v tomto telefóne.</p>
          <button type="submit" className="primary" disabled={!token.trim()}>
            Uložiť token
          </button>
        </form>
      )}
    </section>
  );
}

function SyncStatusInSettings() {
  return useSync()?.hasToken ? <SyncStatus /> : null;
}

/** Another device has uploaded its progress, so one of the two has to be chosen. */
export function ConflictSheet() {
  const sync = useSync();
  const [later, setLater] = useState('');
  const conflict = sync?.conflict;
  if (!conflict || conflict.sha === later || sync.running) return null;
  return (
    <Sheet title="Pokrok z iného zariadenia" onClose={() => setLater(conflict.sha)}>
      <p>
        Na GitHube je pokrok z iného zariadenia, uložený {time(conflict.savedAt)}. S ktorým chceš
        pokračovať?
      </p>
      <button type="button" className="primary" onClick={() => void restoreFromGitHub()}>
        S pokrokom z GitHubu
      </button>
      <button type="button" onClick={() => void keepLocal(db, conflict.sha).then(syncNow)}>
        S pokrokom v tomto zariadení
      </button>
      <p className="note">Odpovede z oboch zariadení zostanú uložené.</p>
    </Sheet>
  );
}
