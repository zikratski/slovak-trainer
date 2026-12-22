import { z } from 'zod';
import { type Attempt, AttemptSchema, type ReadingAnswer, ReadingAnswerSchema } from '../core/schema';
import { type Snapshot, SnapshotSchema } from '../core/state';
import {
  getDeviceId,
  getRemovedRules,
  getSession,
  getSettings,
  setRemovedRules,
  setSession,
  setSettings,
  type TrainerDb,
} from './db';

const BackupSchema = z.strictObject({
  kind: z.literal('slovak-trainer-backup'),
  snapshot: SnapshotSchema,
  attempts: z.array(AttemptSchema),
  /** Answers to reading questions; older backups have none. */
  readings: z.array(ReadingAnswerSchema).default([]),
});
export type Backup = z.infer<typeof BackupSchema>;

export const withoutSent = <T extends { sent: 0 | 1 }>({ sent: _, ...rest }: T) => rest;

export async function makeSnapshot(db: TrainerDb, now = new Date()): Promise<Snapshot> {
  const session = await getSession(db);
  return SnapshotSchema.parse({
    version: 1,
    savedAt: now.toISOString(),
    deviceId: await getDeviceId(db),
    settings: await getSettings(db),
    removedRuleIds: await getRemovedRules(db),
    ruleStates: await db.ruleStates.toArray(),
    seen: Object.fromEntries((await db.seen.toArray()).map((s) => [s.exerciseId, s.at])),
    flags: (await db.flags.toArray()).map(withoutSent),
    ...(session && { session }),
    track: 'grammar',
  } satisfies Snapshot);
}

export async function exportBackup(db: TrainerDb, now = new Date()): Promise<Backup> {
  return BackupSchema.parse({
    kind: 'slovak-trainer-backup',
    snapshot: await makeSnapshot(db, now),
    attempts: (await db.attempts.toArray()).map(withoutSent),
    readings: (await db.readings.toArray()).map(withoutSent),
  });
}

/** Replaces all progress on this phone. Invalid data throws before anything is changed. */
export async function importBackup(db: TrainerDb, json: unknown): Promise<void> {
  const { snapshot, attempts, readings } = BackupSchema.parse(json);
  // Uploaded entries keep their mark, so that a restore does not upload them twice.
  const sent = new Set([
    ...(await db.attempts.where('sent').equals(1).primaryKeys()),
    ...(await db.flags.where('sent').equals(1).primaryKeys()),
    ...(await db.readings.where('sent').equals(1).primaryKeys()),
  ]);
  await replaceProgress(db, snapshot, attempts, (id) => (sent.has(id) ? 1 : 0), readings);
}

export async function replaceProgress(
  db: TrainerDb,
  snapshot: Snapshot,
  attempts: Attempt[],
  sentMark: (id: string) => 0 | 1,
  readings: ReadingAnswer[] = [],
): Promise<void> {
  await db.transaction('rw', db.userTables, async () => {
    const deviceId = await getDeviceId(db);
    await Promise.all(db.userTables.map((table) => table.clear()));
    await db.kv.put({ key: 'deviceId', value: deviceId });
    await setSettings(db, snapshot.settings);
    await setRemovedRules(db, snapshot.removedRuleIds);
    await setSession(db, snapshot.session);
    await db.ruleStates.bulkPut(snapshot.ruleStates);
    await db.seen.bulkPut(
      Object.entries(snapshot.seen).map(([exerciseId, at]) => ({ exerciseId, at })),
    );
    await db.flags.bulkPut(snapshot.flags.map((f) => ({ ...f, sent: sentMark(f.id) })));
    await db.attempts.bulkPut(attempts.map((a) => ({ ...a, sent: sentMark(a.id) })));
    await db.readings.bulkPut(readings.map((r) => ({ ...r, sent: sentMark(r.id) })));
  });
}
