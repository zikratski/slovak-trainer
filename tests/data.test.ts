import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Content, parseContent } from '../src/core/content';
import { confusions, wordErrors } from '../src/core/stats';
import {
  commitAnswer,
  finishIntro,
  flagExercise,
  freezeRule,
  postponeExercise,
  removeRules,
  restoreRules,
  startLesson,
  startRule,
  startSession,
  submitAnswer,
} from '../src/data/actions';
import { exportBackup, importBackup } from '../src/data/backup';
import { getSession, TrainerDb } from '../src/data/db';
import { type ContentSource, pullContent } from '../src/data/pull';
import { content as sample, exercise, toFiles } from './fixtures';

const NOW = new Date(2026, 11, 16, 10);
let db: TrainerDb;
let content: Content;
let counter = 0;

function files() {
  const c = sample();
  c.exercises = Array.from({ length: 12 }, (_, i) =>
    exercise({ id: `lok-${i}`, type: 'form', level: 1, lemmas: i % 2 ? ['škola'] : ['volať'] }),
  );
  return toFiles(c);
}
function source(list: ReturnType<typeof files>, hashes: Record<string, string> = {}) {
  const requested: string[] = [];
  const value: ContentSource = {
    manifest: async () => ({
      version: 1,
      files: list.map((f) => ({ path: f.path, sha256: hashes[f.path] ?? 'a', bytes: f.bytes })),
    }),
    file: async (path) => {
      requested.push(path);
      return list.find((f) => f.path === path)!.json;
    },
  };
  return { value, requested };
}

beforeEach(async () => {
  db = new TrainerDb(`test-${counter++}`);
  await pullContent(db, source(files()).value);
  content = parseContent(await db.files.toArray());
});
afterEach(() => db.delete());

/** A lesson with its only rule, which has not been introduced yet. */
const startNew = () => startLesson(db, content, content.lessons[0]!, NOW);
const head = async () => (await getSession(db))!.queue[0]!;
async function answerWith(given: string, rating?: 2 | 3 | 4) {
  await submitAnswer(db, [given]);
  await commitAnswer(db, content, rating ? { rating } : {}, NOW);
}

describe('pullContent', () => {
  it('downloads only changed files and drops removed ones', async () => {
    const list = files().filter((f) => !f.path.startsWith('exercises/'));
    const { value, requested } = source(list, { 'rules/lok.json': 'b' });
    expect(await pullContent(db, value)).toBe(2);
    expect(requested).toEqual(['rules/lok.json']);
    expect(await db.files.count()).toBe(3);
    expect(await pullContent(db, value)).toBe(0);
  });

  it('keeps the old content when the new one is broken', async () => {
    const before = await db.files.toArray();
    const broken = files().map((f) => (f.path === 'rules/lok.json' ? { ...f, json: {} } : f));
    const { value } = source(broken, { 'rules/lok.json': 'b' });
    await expect(pullContent(db, value)).rejects.toThrow();
    expect(await db.files.toArray()).toEqual(before);
  });
});

describe('session on the device', () => {
  it('survives a reload at every step', async () => {
    await startNew();
    expect((await head()).intro).toBe(true);
    await finishIntro(db);
    const shown = (await head()).exerciseId;
    await submitAnswer(db, ['školu']);

    const name = db.name;
    db.close();
    db = new TrainerDb(name);
    const session = await startNew();
    expect(session.queue[0]!.exerciseId).toBe(shown);
    expect(session.pending?.given).toEqual(['školu']);

    await commitAnswer(db, content, {}, NOW);
    expect((await getSession(db))!.done).toBe(1);
    expect((await db.attempts.toArray())[0]).toMatchObject({
      result: 'wrong',
      rating: 1,
      given: ['školu'],
      diagnosis: [{ gap: 0, kind: 'wrong_case' }],
      sent: 0,
    });
  });

  it('ignores a second tap on the button', async () => {
    await startNew();
    await submitAnswer(db, ['škole']);
    await Promise.all([
      commitAnswer(db, content, { rating: 3 }, NOW),
      commitAnswer(db, content, { rating: 3 }, NOW),
    ]);
    expect(await db.attempts.count()).toBe(1);
  });

  it('a slip is saved as a correct answer', async () => {
    await startNew();
    await submitAnswer(db, ['školu']);
    await commitAnswer(db, content, { slip: true }, NOW);
    const [attempt] = await db.attempts.toArray();
    expect(attempt).toMatchObject({ result: 'correct', slip: true, given: ['školu'], rating: 3 });
    expect(attempt!.diagnosis).toBeUndefined();
    expect((await getSession(db))!.tally).toEqual({ correct: 1, almost: 0, wrong: 0 });
  });

  it('a misread task is saved as a correct answer', async () => {
    await startNew();
    await submitAnswer(db, ['školu']);
    await commitAnswer(db, content, { misread: true }, NOW);
    const [attempt] = await db.attempts.toArray();
    expect(attempt).toMatchObject({ result: 'correct', misread: true, given: ['školu'] });
    expect(attempt!.slip).toBeUndefined();
    expect(attempt!.diagnosis).toBeUndefined();
  });

  it('starts a new review on the next day with the leftovers first', async () => {
    await startNew();
    await answerWith('školu');
    const first = await startSession(db, content, NOW);
    expect(first.queue[0]!.kind).toBe('extra');
    await answerWith('školu');
    expect((await getSession(db))!.queue.some((item) => item.kind === 'retry')).toBe(true);
    const next = await startSession(db, content, new Date(2026, 11, 17, 10));
    expect(next.id).not.toBe(first.id);
    expect(next.done).toBe(0);
    expect(next.queue[0]!.kind).toBe('retry');
  });

  it('does not mix a lesson into the review', async () => {
    const lesson = await startNew();
    await answerWith('škole');
    expect((await startNew()).id).toBe(lesson.id);
    const review = await startSession(db, content, NOW);
    expect(review.lessonId).toBeUndefined();
    expect((await startSession(db, content, NOW)).id).toBe(review.id);
    expect((await startNew()).id).not.toBe(lesson.id);
  });

  it('removes a rule and brings it back with its progress', async () => {
    await startNew();
    await answerWith('škole');
    const before = await db.ruleStates.toArray();
    await removeRules(db, content, ['lok'], NOW);
    expect((await getSession(db))!.queue).toEqual([]);
    expect((await startSession(db, content, NOW)).queue).toEqual([]);
    expect((await startRule(db, content, 'lok', NOW)).queue).toEqual([]);
    expect((await exportBackup(db, NOW)).snapshot.removedRuleIds).toEqual(['lok']);
    await restoreRules(db, ['lok']);
    expect(await db.ruleStates.toArray()).toEqual(before);
    expect((await startRule(db, content, 'lok', NOW)).queue.length).toBeGreaterThan(0);
  });

  it('switches a flagged exercise off without grading it', async () => {
    await startNew();
    const { exerciseId } = await head();
    await flagExercise(db, content, ' zlá veta ', NOW);
    expect((await head()).exerciseId).not.toBe(exerciseId);
    expect(await db.attempts.count()).toBe(0);
    expect(await db.flags.toArray()).toMatchObject([{ exerciseId, comment: 'zlá veta' }]);
  });

  it('postpones and freezes', async () => {
    await startNew();
    await answerWith('škole', 3);
    await postponeExercise(db, content, NOW);
    expect((await db.attempts.toArray()).map((a) => a.result).sort()).toEqual(['correct', 'postponed']);
    await freezeRule(db, content, 'lok', undefined, NOW);
    expect((await getSession(db))!.queue).toEqual([]);
    expect((await startSession(db, content, NOW)).queue).toEqual([]);
  });

  it('counts what was confused with what', async () => {
    await startNew();
    await answerWith('školu');
    await answerWith('školou');
    await answerWith('školou');
    expect(confusions(await db.attempts.toArray(), content)).toEqual([
      { kind: 'wrong_case', given: 'ins.sg', needed: 'lok.sg', count: 2 },
      { kind: 'wrong_case', given: 'aku.sg', needed: 'lok.sg', count: 1 },
    ]);
  });
});

describe('mistakes by word', () => {
  it('tells a word that is not linked to a known rule', () => {
    const attempt = (exerciseId: string, result: 'correct' | 'wrong', i: number) => ({
      id: String(i),
      ts: NOW.toISOString(),
      sessionId: 's',
      exerciseId,
      exerciseVersion: 1,
      ruleId: 'lok',
      level: 1 as const,
      given: [],
      result,
      hintUsed: false,
      track: 'grammar' as const,
    });
    const other = Array.from({ length: 5 }, (_, i) => attempt('lok-0', 'correct', i));
    expect(wordErrors([...other, attempt('lok-1', 'wrong', 9)], content)).toEqual([
      { lexemeId: 'škola', ruleId: 'lok', wrong: 1, total: 1, ruleKnown: true },
    ]);
    expect(wordErrors([attempt('lok-1', 'wrong', 9)], content)[0]!.ruleKnown).toBe(false);
  });
});

describe('backup', () => {
  it('restores everything', async () => {
    await startNew();
    await answerWith('školu');
    await answerWith('škole');
    const backup = JSON.parse(JSON.stringify(await exportBackup(db, NOW)));
    await answerWith('škole');
    await importBackup(db, backup);
    expect(await exportBackup(db, NOW)).toEqual(backup);
  });

  it('reads a backup from an older version of the app', async () => {
    await startNew();
    await answerWith('škole');
    const { snapshot, ...rest } = JSON.parse(JSON.stringify(await exportBackup(db, NOW)));
    const { removedRuleIds: _, ...old } = snapshot;
    old.settings.newRulesPerSession = 2;
    old.openedLessonIds = ['A1-L01'];
    old.session.queue = [{ ruleId: 'lok', kind: 'new' }];
    await importBackup(db, { ...rest, snapshot: old });
    const after = await exportBackup(db, NOW);
    expect(after.snapshot.ruleStates).toEqual(old.ruleStates);
    expect(after.snapshot.removedRuleIds).toEqual([]);
    expect(after.snapshot.session).toBeUndefined();
  });

  it('changes nothing when the file is not a backup', async () => {
    await startNew();
    const before = await exportBackup(db, NOW);
    await expect(importBackup(db, { kind: 'nic' })).rejects.toThrow();
    expect(await exportBackup(db, NOW)).toEqual(before);
  });
});
