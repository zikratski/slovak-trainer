import { check, type CheckResult } from '../core/check';
import type { Content } from '../core/content';
import type { Attempt, Lesson } from '../core/schema';
import {
  type Answer,
  applyAnswer,
  buildLessonSession,
  buildRuleSession,
  buildSession,
  chooseCurrent,
  type Env,
  isReview,
  postpone,
  removeRule,
  unfreeze,
} from '../core/session';
import { createSrs, type Srs } from '../core/srs';
import type { Session } from '../core/state';
import {
  getRemovedRules,
  getSession,
  getSettings,
  newId,
  setRemovedRules,
  setSession,
  type TrainerDb,
} from './db';

const schedulers = new Map<number, Promise<Srs>>();
export function getSrs(desiredRetention: number): Promise<Srs> {
  let srs = schedulers.get(desiredRetention);
  if (!srs) schedulers.set(desiredRetention, (srs = createSrs(desiredRetention)));
  return srs;
}

export async function loadEnv(db: TrainerDb, content: Content, now = new Date()): Promise<Env> {
  const settings = await getSettings(db);
  const [states, removed, seen, flags, srs] = await Promise.all([
    db.ruleStates.toArray(),
    getRemovedRules(db),
    db.seen.toArray(),
    db.flags.toArray(),
    getSrs(settings.desiredRetention),
  ]);
  return {
    content,
    states: new Map(states.map((state) => [state.ruleId, state])),
    settings,
    srs,
    removedRuleIds: new Set(removed),
    seen: new Map(seen.map(({ exerciseId, at }) => [exerciseId, at])),
    flagged: new Set(
      flags
        // A repaired exercise has a higher version and is usable again.
        .filter((f) => (content.exercises.get(f.exerciseId)?.version ?? 0) <= f.exerciseVersion)
        .map((f) => f.exerciseId),
    ),
    now,
    random: Math.random,
  };
}

/** The home screen continues only the daily review; a lesson is continued from its own card. */
export const isResumable = (session: Session | undefined): session is Session =>
  !!session && session.queue.length > 0 && isReview(session);

const sameDay = (iso: string, now: Date) => new Date(iso).toDateString() === now.toDateString();

/** Continues today's review; anything older is merged into a new one. */
export async function startSession(db: TrainerDb, content: Content, now = new Date()) {
  const env = await loadEnv(db, content, now);
  const unfinished = await getSession(db);
  const session =
    isResumable(unfinished) && sameDay(unfinished.startedAt, now)
      ? chooseCurrent(env, unfinished)
      : buildSession(env, newId(), unfinished);
  await setSession(db, session);
  return session;
}

/** Goes through the lesson, or continues where the learner stopped. */
export async function startLesson(
  db: TrainerDb,
  content: Content,
  lesson: Lesson,
  now = new Date(),
) {
  const env = await loadEnv(db, content, now);
  const running = await getSession(db);
  const session =
    running?.lessonId === lesson.id && running.queue.length > 0
      ? chooseCurrent(env, running)
      : buildLessonSession(env, newId(), lesson);
  await setSession(db, session);
  return session;
}

/** Practises one rule, however well it is known already. */
export async function startRule(
  db: TrainerDb,
  content: Content,
  ruleId: string,
  now = new Date(),
) {
  const env = await loadEnv(db, content, now);
  const running = await getSession(db);
  const session =
    running?.ruleId === ruleId && running.queue.length > 0
      ? chooseCurrent(env, running)
      : buildRuleSession(env, newId(), ruleId);
  await setSession(db, session);
  return session;
}

/** The current exercise is gone after a content update: the session goes on with another one. */
export async function repairSession(db: TrainerDb, content: Content, now = new Date()) {
  const session = await getSession(db);
  if (session) await setSession(db, chooseCurrent(await loadEnv(db, content, now), session));
}

async function current(db: TrainerDb, content: Content, now: Date) {
  const session = await getSession(db);
  if (!session || session.queue.length === 0) return undefined;
  const env = await loadEnv(db, content, now);
  const exercise = content.exercises.get(session.queue[0]!.exerciseId ?? '');
  return exercise && { env, session, exercise };
}

/** Guards against a double tap: the step is saved only if the session is still where it was. */
async function isStillCurrent(db: TrainerDb, before: Session): Promise<boolean> {
  const now = await getSession(db);
  return JSON.stringify(now) === JSON.stringify(before);
}

async function update(db: TrainerDb, change: (session: Session) => Session) {
  await db.transaction('rw', db.kv, async () => {
    const session = await getSession(db);
    if (session) await setSession(db, change(session));
  });
}

/** The learner has read the rule card. */
export const finishIntro = (db: TrainerDb) =>
  update(db, (session) => ({
    ...session,
    queue: session.queue.map((item, i) => (i === 0 ? { ...item, intro: false } : item)),
  }));

/** Shows the result. Nothing is graded until commitAnswer, but a reload keeps the answer. */
export const submitAnswer = (
  db: TrainerDb,
  given: string[],
  { hintUsed = false, tooEasy = false } = {},
) => update(db, (session) => ({ ...session, pending: { given, hintUsed, tooEasy } }));

function diagnosisOf(result: CheckResult): Attempt['diagnosis'] {
  return result.gaps.flatMap(({ gap, diagnosis }) =>
    diagnosis
      ? [
          {
            gap,
            kind: diagnosis.kind,
            ...(diagnosis.matchedForm && { matchedForm: diagnosis.matchedForm }),
          },
        ]
      : [],
  );
}

/** Grades the answer on screen and moves on to the next exercise. */
export async function commitAnswer(
  db: TrainerDb,
  content: Content,
  choice: { rating?: 2 | 3 | 4; knew?: boolean; slip?: boolean; misread?: boolean } = {},
  now = new Date(),
): Promise<void> {
  const found = await current(db, content, now);
  if (!found?.session.pending) return;
  const { env, session, exercise } = found;
  const { given, hintUsed, tooEasy } = found.session.pending;
  let answer: Answer;
  if (tooEasy) {
    answer = { result: choice.knew ? 'too_easy_knew' : 'too_easy_didnt', given: [], hintUsed };
  } else if (choice.slip) {
    answer = { result: 'correct', given, hintUsed, slip: true };
  } else if (choice.misread) {
    answer = { result: 'correct', given, hintUsed, misread: true };
  } else {
    const result = check(exercise, given, content.lexicon);
    answer = { result: result.result, given, hintUsed, diagnosis: diagnosisOf(result) };
    if (choice.rating) answer.rating = choice.rating;
  }
  const { session: next, state, attempt } = applyAnswer(env, session, answer, newId());
  await db.transaction('rw', db.ruleStates, db.seen, db.attempts, db.kv, async () => {
    if (!(await isStillCurrent(db, session))) return;
    await db.ruleStates.put(state);
    await db.seen.put({ exerciseId: exercise.id, at: attempt.ts });
    await db.attempts.put({ ...attempt, sent: 0 });
    await setSession(db, next);
  });
}

export async function postponeExercise(db: TrainerDb, content: Content, now = new Date()) {
  const found = await current(db, content, now);
  if (!found) return;
  const { session, attempt } = postpone(found.env, found.session, newId());
  await db.transaction('rw', db.attempts, db.kv, async () => {
    if (!(await isStillCurrent(db, found.session))) return;
    await db.attempts.put({ ...attempt, sent: 0 });
    await setSession(db, session);
  });
}

/** Switches the exercise off on this phone at once and shows another one; nothing is graded. */
export async function flagExercise(
  db: TrainerDb,
  content: Content,
  comment: string,
  now = new Date(),
) {
  const found = await current(db, content, now);
  if (!found) return;
  const { session, exercise } = found;
  await db.flags.put({
    id: newId(),
    ts: now.toISOString(),
    exerciseId: exercise.id,
    exerciseVersion: exercise.version,
    given: session.pending?.given ?? [],
    ...(comment.trim() && { comment: comment.trim() }),
    track: 'grammar',
    sent: 0,
  });
  await setSession(db, chooseCurrent(await loadEnv(db, content, now), session));
}

/** days = undefined freezes the rule until the learner brings it back. */
export async function freezeRule(
  db: TrainerDb,
  content: Content,
  ruleId: string,
  days: number | undefined,
  now = new Date(),
) {
  const state = await db.ruleStates.get(ruleId);
  if (!state) return;
  const until = days && new Date(now.getTime() + days * 86_400_000).toISOString();
  await db.ruleStates.put({ ...state, frozenUntil: until || 'manual' });
  const session = await getSession(db);
  if (session) await setSession(db, removeRule(await loadEnv(db, content, now), session, ruleId));
}

export async function unfreezeRule(db: TrainerDb, ruleId: string, now = new Date()) {
  const state = await db.ruleStates.get(ruleId);
  if (state) await db.ruleStates.put(unfreeze(state, now));
}

/**
 * Removes rules from lessons, reviews and statistics. Answers and progress stay stored, so a rule
 * that is brought back goes on where it stopped.
 */
export async function removeRules(
  db: TrainerDb,
  content: Content,
  ruleIds: string[],
  now = new Date(),
) {
  await setRemovedRules(db, [...(await getRemovedRules(db)), ...ruleIds]);
  const session = await getSession(db);
  if (!session) return;
  const env = await loadEnv(db, content, now);
  await setSession(
    db,
    ruleIds.reduce((rest, ruleId) => removeRule(env, rest, ruleId), session),
  );
}

export async function restoreRules(db: TrainerDb, ruleIds: string[]) {
  const removed = await getRemovedRules(db);
  await setRemovedRules(
    db,
    removed.filter((id) => !ruleIds.includes(id)),
  );
}
