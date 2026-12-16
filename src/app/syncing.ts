import { useLiveQuery } from 'dexie-react-hooks';
import { useSyncExternalStore } from 'react';
import { connectGitHub, GitHubError, type GitHubErrorKind } from '../data/github';
import { getSyncState, getToken, restore, sync, unsentCount } from '../data/sync';
import { db } from './db';

const AUTO_PAUSE = 5 * 60_000;
const FIRST_RETRY = 15_000;
const LONGEST_RETRY = 30 * 60_000;

type Problem = GitHubErrorKind | 'content';
type Status = { running: boolean; problem?: Problem };

let status: Status = { running: false };
let timer: number | undefined;
let failures = 0;
let lastAuto = 0;
const listeners = new Set<() => void>();

function setStatus(next: Status) {
  status = next;
  for (const listener of listeners) listener();
}

const problemOf = (cause: unknown): Problem =>
  cause instanceof GitHubError ? cause.kind : 'content';

function schedule(delay: number) {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void autoSync(), delay);
}

async function run(withRestore = false): Promise<void> {
  if (status.running) return;
  const token = await getToken(db);
  if (!token) return;
  setStatus({ running: true });
  lastAuto = Date.now();
  window.clearTimeout(timer);
  try {
    const github = connectGitHub(token);
    if (withRestore) await restore(db, github);
    // The dev server has its own, possibly newer content.
    await sync(db, github, { withContent: !import.meta.env.DEV });
    failures = 0;
    setStatus({ running: false });
  } catch (cause) {
    const problem = problemOf(cause);
    setStatus({ running: false, problem });
    // A bad token or unreadable content does not get better by itself.
    if (problem === 'token' || problem === 'access' || problem === 'content') return;
    schedule(Math.min(LONGEST_RETRY, FIRST_RETRY * 2 ** failures++));
  }
}

/** Started by the learner. */
export const syncNow = () => run();
export const restoreFromGitHub = () => run(true);

/** On opening the app, after a session and when the connection is back. */
export async function autoSync(): Promise<void> {
  const wait = lastAuto + AUTO_PAUSE - Date.now();
  if (wait > 0 && failures === 0) return schedule(wait);
  await run();
}

export function startAutoSync() {
  void autoSync();
  window.addEventListener('online', () => {
    if (failures > 0) void run();
  });
  // Ask the browser not to clear the progress when the phone runs out of space.
  void navigator.storage?.persist?.();
}

export function useSync() {
  const { running, problem } = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => status,
  );
  const stored = useLiveQuery(async () => ({
    hasToken: (await getToken(db)) !== undefined,
    waiting: await unsentCount(db),
    ...(await getSyncState(db)),
  }));
  return stored && { ...stored, running, problem };
}

export const PROBLEM: Record<Problem, string> = {
  offline: 'Telefón je offline. Skúsim to znova.',
  token: 'Token neplatí. Vytvor nový a vlož ho sem.',
  access: 'Token nemá prístup k dátam. Skontroluj repozitár a povolenie Contents.',
  limit: 'GitHub chce prestávku. Skúsim to neskôr.',
  conflict: 'Dáta sa práve menili. Skúsim to znova.',
  server: 'GitHub teraz neodpovedá. Skúsim to znova.',
  content: 'Dátam nerozumiem. Zatvor aplikáciu a otvor ju znova, možno je stará.',
};
