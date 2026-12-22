import Dexie, { type Table } from 'dexie';
import { z } from 'zod';
import type { Attempt, ReadingAnswer } from '../core/schema';
import {
  DEFAULT_SETTINGS,
  type Flag,
  type RuleState,
  type Session,
  SessionSchema,
  type Settings,
  SettingsSchema,
} from '../core/state';

/** `sent` marks what has already been uploaded; it is never part of the uploaded data. */
export type Unsent<T> = T & { sent: 0 | 1 };
export type StoredFile = { path: string; sha256: string; json: unknown };

export class TrainerDb extends Dexie {
  declare files: Table<StoredFile, string>;
  declare ruleStates: Table<RuleState, string>;
  declare seen: Table<{ exerciseId: string; at: string }, string>;
  declare attempts: Table<Unsent<Attempt>, string>;
  declare flags: Table<Unsent<Flag>, string>;
  declare readings: Table<Unsent<ReadingAnswer>, string>;
  declare kv: Table<{ key: string; value: unknown }, string>;
  /** The GitHub token and the sync bookkeeping. Never part of a backup or an upload. */
  declare device: Table<{ key: string; value: unknown }, string>;
  declare reports: Table<{ path: string; sha: string; text: string }, string>;

  constructor(name = 'slovak-trainer') {
    super(name);
    this.version(1).stores({
      files: 'path',
      ruleStates: 'ruleId',
      seen: 'exerciseId',
      attempts: 'id, ts, ruleId, sent',
      flags: 'id, exerciseId, sent',
      kv: 'key',
    });
    this.version(2).stores({ device: 'key', reports: 'path' });
    this.version(3).stores({ readings: 'id, ts, textId, sent' });
  }

  /** Tables with the learner's progress, as opposed to downloads and facts about the device. */
  get userTables(): Table[] {
    return [this.ruleStates, this.seen, this.attempts, this.flags, this.readings, this.kv];
  }
}

/** Random id that also works over plain http on the home network (no crypto.randomUUID there). */
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function read<T>(db: TrainerDb, key: string, schema: z.ZodType<T>): Promise<T | undefined> {
  const row = await db.kv.get(key);
  const parsed = schema.safeParse(row?.value);
  return parsed.success ? parsed.data : undefined;
}
const write = (db: TrainerDb, key: string, value: unknown) => db.kv.put({ key, value });

export const getSettings = async (db: TrainerDb): Promise<Settings> =>
  (await read(db, 'settings', SettingsSchema)) ?? DEFAULT_SETTINGS;
export const setSettings = (db: TrainerDb, settings: Settings) =>
  write(db, 'settings', SettingsSchema.parse(settings));

export const getRemovedRules = async (db: TrainerDb): Promise<string[]> =>
  (await read(db, 'removedRules', z.array(z.string()))) ?? [];
export const setRemovedRules = (db: TrainerDb, ids: string[]) =>
  write(db, 'removedRules', [...new Set(ids)]);

export const getSession = (db: TrainerDb): Promise<Session | undefined> =>
  read(db, 'session', SessionSchema);
export const setSession = (db: TrainerDb, session: Session | undefined) =>
  session ? write(db, 'session', session) : db.kv.delete('session');

export async function getDeviceId(db: TrainerDb): Promise<string> {
  const stored = await read(db, 'deviceId', z.string());
  if (stored) return stored;
  const id = `phone-${newId().slice(0, 8)}`;
  await write(db, 'deviceId', id);
  return id;
}
