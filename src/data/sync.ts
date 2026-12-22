import { z } from 'zod';
import { type Attempt, AttemptSchema, type ReadingAnswer, ReadingAnswerSchema } from '../core/schema';
import { type Snapshot, SnapshotSchema } from '../core/state';
import { makeSnapshot, replaceProgress, withoutSent } from './backup';
import { getDeviceId, type TrainerDb } from './db';
import { type GitHub, GitHubError } from './github';
import { type ContentSource, pullContent } from './pull';

const SNAPSHOT = 'state/phone-snapshot.json';
const BATCH = 1000;
const REPORTS_KEPT = 30;
const PARALLEL_DOWNLOADS = 6;

/** Facts about this device only. They live apart from progress and are never exported. */
export const SyncStateSchema = z.object({
  lastSyncAt: z.string().optional(),
  /** Blob SHA of the snapshot this phone wrote or knowingly accepted. */
  snapshotSha: z.string().optional(),
  /** The last uploaded snapshot without its time, to skip uploads that change nothing. */
  snapshotBody: z.string().optional(),
  /** A batch being uploaded; it keeps its path, so a repeated upload cannot create a copy. */
  outbox: z
    .object({
      table: z.enum(['attempts', 'flags', 'readings']),
      path: z.string(),
      ids: z.array(z.string()),
    })
    .optional(),
  /** Progress of another device that the learner has to decide about. */
  conflict: z.object({ sha: z.string(), savedAt: z.string() }).optional(),
});
export type SyncState = z.infer<typeof SyncStateSchema>;

export async function getSyncState(db: TrainerDb): Promise<SyncState> {
  const parsed = SyncStateSchema.safeParse((await db.device.get('sync'))?.value);
  return parsed.success ? parsed.data : {};
}

const updateSyncState = (db: TrainerDb, change: Partial<SyncState>) =>
  db.transaction('rw', db.device, async () => {
    await db.device.put({ key: 'sync', value: { ...(await getSyncState(db)), ...change } });
  });

export async function getToken(db: TrainerDb): Promise<string | undefined> {
  const value = (await db.device.get('token'))?.value;
  return typeof value === 'string' ? value : undefined;
}
export const saveToken = (db: TrainerDb, token: string) =>
  db.device.put({ key: 'token', value: token.trim() });
export const removeToken = (db: TrainerDb) => db.device.delete('token');

export const unsentCount = async (db: TrainerDb): Promise<number> =>
  (await db.attempts.where('sent').equals(0).count()) +
  (await db.flags.where('sent').equals(0).count()) +
  (await db.readings.where('sent').equals(0).count());

const LOG_MESSAGE = { attempts: 'Log attempts', flags: 'Log flags', readings: 'Log reading' };
/** Answers are appended line by line; flags are one JSON list. */
const isLines = (table: keyof typeof LOG_MESSAGE) => table !== 'flags';

/** Windows does not allow ":" in file names, and the repository is cloned there. */
const fileTime = (now: Date) => now.toISOString().replaceAll(/[:.]/g, '-');

// ---------- upload ----------

async function pushLogs(db: TrainerDb, github: GitHub, now: Date): Promise<void> {
  for (const table of ['attempts', 'flags', 'readings'] as const) {
    let { outbox } = await getSyncState(db);
    if (outbox) await pushBatch(db, github, outbox);
    for (;;) {
      const ids = (await db[table].where('sent').equals(0).limit(BATCH).primaryKeys()) as string[];
      if (ids.length === 0) break;
      const extension = isLines(table) ? 'jsonl' : 'json';
      const path = `logs/${table}/${await getDeviceId(db)}/${fileTime(now)}-${ids[0]!.slice(0, 6)}.${extension}`;
      outbox = { table, path, ids };
      await updateSyncState(db, { outbox });
      await pushBatch(db, github, outbox);
    }
  }
}

async function pushBatch(db: TrainerDb, github: GitHub, outbox: NonNullable<SyncState['outbox']>) {
  const { table, path, ids } = outbox;
  const stored: ({ ts: string; sent: 0 | 1 } | undefined)[] = await db[table].bulkGet(ids);
  const rows = stored.filter((row) => row !== undefined).map(withoutSent);
  if (rows.length > 0) {
    rows.sort((a, b) => a.ts.localeCompare(b.ts));
    const text = isLines(table)
      ? rows.map((row) => `${JSON.stringify(row)}\n`).join('')
      : `${JSON.stringify(rows, null, 2)}\n`;
    await retryConflict(async () => {
      try {
        await github.write(path, text, LOG_MESSAGE[table]);
      } catch (cause) {
        // The earlier upload may have arrived although its answer got lost.
        if (!isConflict(cause) || (await github.sha(path)) === undefined) throw cause;
      }
    });
  }
  await db.transaction('rw', db[table], db.device, async () => {
    await db[table].bulkUpdate(ids.map((key) => ({ key, changes: { sent: 1 } })));
    await updateSyncState(db, { outbox: undefined });
  });
}

const isConflict = (cause: unknown) => cause instanceof GitHubError && cause.kind === 'conflict';

/** Another commit at the same moment makes GitHub refuse a write; it works a moment later. */
async function retryConflict<T>(action: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await action();
    } catch (cause) {
      if (!isConflict(cause) || attempt === 3) throw cause;
      await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
    }
  }
}

const bodyOf = ({ savedAt: _, ...rest }: Snapshot) => JSON.stringify(rest);

async function isUntouched(db: TrainerDb): Promise<boolean> {
  return (await db.ruleStates.count()) === 0 && (await db.attempts.count()) === 0;
}

/**
 * Uploads the progress unless another device has uploaded its own since. A fresh phone takes over
 * that progress at once, otherwise the learner decides.
 */
async function syncSnapshot(db: TrainerDb, github: GitHub, now: Date): Promise<void> {
  await retryConflict(async () => {
    const remoteSha = await github.sha(SNAPSHOT);
    const { snapshotSha, snapshotBody } = await getSyncState(db);
    if (remoteSha && remoteSha !== snapshotSha) {
      const remote = SnapshotSchema.parse(JSON.parse((await github.read(SNAPSHOT)) ?? 'null'));
      if (remote.deviceId !== (await getDeviceId(db))) {
        if (await isUntouched(db)) return restore(db, github, now);
        return updateSyncState(db, { conflict: { sha: remoteSha, savedAt: remote.savedAt } });
      }
    }
    const snapshot = await makeSnapshot(db, now);
    const body = bodyOf(snapshot);
    if (remoteSha && remoteSha === snapshotSha && body === snapshotBody)
      return updateSyncState(db, { conflict: undefined });
    if (!remoteSha && (await isUntouched(db))) return;
    const text = `${JSON.stringify(snapshot, null, 1)}\n`;
    const sha = await github.write(SNAPSHOT, text, 'Save progress', remoteSha);
    await updateSyncState(db, { snapshotSha: sha, snapshotBody: body, conflict: undefined });
  });
}

/** The learner keeps the progress of this phone; the next upload replaces the other one. */
export const keepLocal = (db: TrainerDb, sha: string) =>
  updateSyncState(db, { snapshotSha: sha, snapshotBody: undefined, conflict: undefined });

/** Takes over the uploaded progress together with the answers of all devices. */
export async function restore(db: TrainerDb, github: GitHub, now = new Date()): Promise<void> {
  // Answers from this phone must not get lost: they are uploaded first and come back below.
  await pushLogs(db, github, now);
  const sha = await github.sha(SNAPSHOT);
  const text = await github.read(SNAPSHOT);
  if (!sha || !text) throw new GitHubError('access', 404);
  const snapshot = SnapshotSchema.parse(JSON.parse(text));

  const head = await github.head();
  const attempts = await readLines(github, await github.tree('logs/attempts', head), AttemptSchema);
  const readings = await readLines(github, await github.tree('logs/readings', head), ReadingAnswerSchema);
  await replaceProgress(db, snapshot, attempts, () => 1, readings);
  // The phone now continues this progress, so the next change has to be uploaded.
  await updateSyncState(db, { snapshotSha: sha, snapshotBody: undefined, conflict: undefined });
}

/** All valid lines of the logs, each id once. */
async function readLines<T extends Attempt | ReadingAnswer>(
  github: GitHub,
  paths: string[],
  schema: z.ZodType<T>,
): Promise<T[]> {
  const rows = new Map<string, T>();
  await inParallel(paths, async (path) => {
    for (const line of ((await github.read(path)) ?? '').split('\n')) {
      const row = parseLine(line, schema);
      if (row) rows.set(row.id, row);
    }
  });
  return [...rows.values()];
}

function parseLine<T>(line: string, schema: z.ZodType<T>): T | undefined {
  if (!line.trim()) return undefined;
  try {
    return schema.safeParse(JSON.parse(line)).data;
  } catch {
    return undefined;
  }
}

async function inParallel<T>(items: T[], action: (item: T) => Promise<void>): Promise<void> {
  const rest = [...items];
  const worker = async () => {
    for (let item = rest.shift(); item !== undefined; item = rest.shift()) await action(item);
  };
  await Promise.all(Array.from({ length: PARALLEL_DOWNLOADS }, worker));
}

// ---------- download ----------

const contentAt = (github: GitHub, ref: string): ContentSource => {
  const json = async (path: string): Promise<unknown> => {
    const text = await github.read(`content/${path}`, ref);
    if (text === undefined) throw new GitHubError('server', 404);
    return JSON.parse(text);
  };
  return { manifest: () => json('manifest.json'), file: json };
};

async function pullReports(db: TrainerDb, github: GitHub, ref: string): Promise<void> {
  const remote = (await github.list('reports', ref))
    .filter(({ path }) => path.endsWith('.md'))
    .sort((a, b) => b.path.localeCompare(a.path))
    .slice(0, REPORTS_KEPT);
  const local = new Map((await db.reports.toArray()).map((report) => [report.path, report.sha]));
  for (const { path, sha } of remote) {
    if (local.get(path) === sha) continue;
    const text = await github.read(path, ref);
    if (text !== undefined) await db.reports.put({ path, sha, text });
  }
}

/** One full synchronisation. Every step can be repeated safely after a failure. */
export async function sync(
  db: TrainerDb,
  github: GitHub,
  { now = new Date(), withContent = true } = {},
): Promise<void> {
  // First of all, this proves that the token works and has access to the repository.
  await github.head();
  await pushLogs(db, github, now);
  await syncSnapshot(db, github, now);
  const ref = await github.head();
  if (withContent) await pullContent(db, contentAt(github, ref));
  await pullReports(db, github, ref);
  await updateSyncState(db, { lastSyncAt: now.toISOString() });
}
