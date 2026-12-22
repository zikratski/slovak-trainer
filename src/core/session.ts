import type { Content } from './content';
import type { Attempt, Exercise, Lesson } from './schema';
import type { Rating, Srs } from './srs';
import type { QueueItem, RuleState, Session, Settings } from './state';

const FOCUS_SHARE = 0.2;
const FOCUS_WEIGHT = 3;
const PROMOTION_STREAK = 3;
const DEMOTION_STREAK = 2;
/** Good answers that clear a word after a mistake, and how often such a word is preferred. */
const WEAK_WORD_ANSWERS = 2;
const WEAK_WORD_SHARE = 0.5;
/** Exercises per level when a rule is worked through; level 1 is the introduction. */
const RULE_STEPS = { 1: 4, 2: 3, 3: 3, 4: 2 } as const;

export type RuleStates = ReadonlyMap<string, RuleState>;

/** Everything the session logic reads. Time and randomness come from outside, for tests. */
export type Env = {
  content: Content;
  states: RuleStates;
  settings: Settings;
  srs: Srs;
  /** Rules the learner does not want to practise at all. */
  removedRuleIds: ReadonlySet<string>;
  /** exerciseId → ISO time it was last seen */
  seen: ReadonlyMap<string, string>;
  /** Exercises switched off on this phone by "Chyba v úlohe". */
  flagged: ReadonlySet<string>;
  now: Date;
  random: () => number;
};

// ---------- what is waiting ----------

export function isFrozen(state: RuleState, now: Date): boolean {
  return state.frozenUntil === 'manual' || (!!state.frozenUntil && new Date(state.frozenUntil) > now);
}

/** Reviews are planned by calendar day: a rule due this evening can be done in the morning. */
export function isDue(state: RuleState, now: Date): boolean {
  if (isFrozen(state, now)) return false;
  if (state.frozenUntil) return true; // the freeze has run out
  const endOfDay = new Date(now);
  endOfDay.setHours(23, 59, 59, 999);
  return new Date(state.card.dueAt) <= endOfDay;
}

const isAsleep = (env: Env, ruleId: string): boolean => {
  const state = env.states.get(ruleId);
  return !!state && isFrozen(state, env.now);
};

/** Rules that can be practised: confirmed, not removed and with at least one usable exercise. */
export function isPlayable(env: Env, ruleId: string): boolean {
  return (
    env.content.rules.get(ruleId)?.status === 'confirmed' &&
    !env.removedRuleIds.has(ruleId) &&
    usable(env, ruleId).length > 0
  );
}

/** Rules of the lesson without the removed ones. */
export const lessonRuleIds = (env: Env, lesson: Lesson): string[] =>
  lesson.ruleIds.filter((ruleId) => !env.removedRuleIds.has(ruleId));

function usable(env: Env, ruleId: string): Exercise[] {
  return (env.content.pools.get(ruleId) ?? []).filter(
    (exercise) => exercise.status === 'active' && !env.flagged.has(exercise.id),
  );
}

/** Due rules, the one most likely forgotten first. */
export function dueRuleIds(env: Env): string[] {
  return [...env.states.values()]
    .filter((state) => isDue(state, env.now) && isPlayable(env, state.ruleId))
    .map((state) => ({ id: state.ruleId, p: env.srs.retrievability(state.card, env.now) }))
    .sort((a, b) => a.p - b.p)
    .map(({ id }) => id);
}

/**
 * Leftovers worth keeping from an unfinished session; plain practice is simply rebuilt.
 * So are a lesson and the practice of one rule: they start from the lesson or the rule.
 */
function leftoverOf(env: Env, session: Session | undefined): QueueItem[] {
  if (session && !isReview(session)) return [];
  return (session?.queue ?? []).filter(
    (item) =>
      item.kind !== 'extra' && isPlayable(env, item.ruleId) && !isAsleep(env, item.ruleId),
  );
}

/** The daily review, as opposed to going through a lesson or practising one rule. */
export const isReview = (session: Session): boolean => !session.lessonId && !session.ruleId;

// ---------- building the queue ----------

/** The daily review: only rules that have already been introduced in a lesson. */
export function buildSession(env: Env, id: string, unfinished?: Session): Session {
  const { sessionSize } = env.settings;
  const leftover = leftoverOf(env, unfinished).slice(0, sessionSize);
  const planned = new Set(leftover.map((item) => item.ruleId));
  const units: QueueItem[][] = leftover.map((item) => [item]);
  let size = leftover.length;

  for (const ruleId of dueRuleIds(env)) {
    if (size >= sessionSize) break;
    if (planned.has(ruleId)) continue;
    units.push([{ ruleId, kind: 'due' }]);
    planned.add(ruleId);
    size++;
  }

  const practised = [...env.states.keys()].filter(
    (ruleId) => isPlayable(env, ruleId) && !isAsleep(env, ruleId),
  );

  const focus = practised
    .flatMap((ruleId) => usable(env, ruleId))
    .filter((exercise) => exercise.tags.includes('focus') && !env.seen.has(exercise.id))
    .slice(0, Math.max(0, Math.min(Math.floor(sessionSize * FOCUS_SHARE), sessionSize - size)));
  for (const exercise of focus) {
    units.push([{ ruleId: exercise.ruleIds[0]!, kind: 'focus', exerciseId: exercise.id }]);
    size++;
  }

  const weakestFirst = practised
    .map((ruleId) => ({ ruleId, stability: env.states.get(ruleId)?.card.stability ?? 0 }))
    .sort((a, b) => a.stability - b.stability);
  for (let i = 0; size < sessionSize && weakestFirst.length > 0; i++, size++) {
    units.push([{ ruleId: weakestFirst[i % weakestFirst.length]!.ruleId, kind: 'extra' }]);
  }

  return newSession(env, id, interleave(units, topicOf(env)));
}

const topicOf = (env: Env) => (ruleId: string) => env.content.rules.get(ruleId)?.topicId;

function newSession(
  env: Env,
  id: string,
  queue: QueueItem[],
  source: Pick<Session, 'lessonId' | 'ruleId'> = {},
): Session {
  return chooseCurrent(env, {
    id,
    startedAt: env.now.toISOString(),
    ...source,
    queue,
    done: 0,
    gradedRuleIds: [],
    usedExerciseIds: [],
    tally: { correct: 0, almost: 0, wrong: 0 },
    promotedRuleIds: [],
  });
}

// ---------- going through a lesson ----------

const LEVELS = [1, 2, 3, 4] as const;

/** Levels that have exercises. */
function levelsOf(env: Env, ruleId: string) {
  const available = new Set(usable(env, ruleId).map((exercise) => exercise.level));
  return LEVELS.filter((level) => available.has(level));
}

/** Levels the learner has not managed yet. */
function openLevels(env: Env, ruleId: string) {
  const best = env.states.get(ruleId)?.bestLevel ?? 0;
  return levelsOf(env, ruleId).filter((level) => level > best);
}

/** A rule is mastered for its lesson when its hardest kind of exercise has been answered well. */
export const isMastered = (env: Env, ruleId: string): boolean =>
  env.states.has(ruleId) && isPlayable(env, ruleId) && openLevels(env, ruleId).length === 0;

/**
 * Works through the grammar of a lesson from the rule card up to free sentences, so that it can
 * replace the grammar exercises in the textbook. Large lessons take several sessions: each one
 * continues with what is not mastered yet. A finished lesson is repeated, the weakest rule first.
 */
export function buildLessonSession(env: Env, id: string, lesson: Lesson): Session {
  const playable = lesson.ruleIds.filter(
    (ruleId) => isPlayable(env, ruleId) && !isAsleep(env, ruleId),
  );
  const open = playable.filter((ruleId) => !isMastered(env, ruleId));
  const stability = (ruleId: string) => env.states.get(ruleId)?.card.stability ?? 0;
  const ruleIds =
    open.length > 0 ? open : playable.sort((a, b) => stability(a) - stability(b));

  /** The first steps of a rule stay together; sentences of all rules are mixed afterwards. */
  const basics: QueueItem[] = [];
  const mixed: QueueItem[][] = [];
  let size = 0;
  for (const ruleId of ruleIds) {
    const steps = ruleSteps(env, ruleId, open.length > 0 ? openLevels(env, ruleId) : LEVELS.slice(1));
    if (size > 0 && size + steps.length > env.settings.sessionSize) break;
    size += steps.length;
    basics.push(...steps.filter((step) => step.level! <= 2));
    mixed.push(...steps.filter((step) => step.level! > 2).map((step) => [step]));
  }
  mixed.sort((a, b) => a[0]!.level! - b[0]!.level!);
  const sentences = ([3, 4] as const).flatMap((level) =>
    interleave(
      mixed.filter((unit) => unit[0]!.level === level),
      topicOf(env),
    ),
  );
  return newSession(env, id, [...basics, ...sentences], { lessonId: lesson.id });
}

function ruleSteps(env: Env, ruleId: string, levels: readonly QueueItem['level'][]): QueueItem[] {
  const steps = levels.flatMap((level) =>
    Array.from({ length: RULE_STEPS[level!] }, (): QueueItem => ({ ruleId, kind: 'lesson', level })),
  );
  if (steps[0] && !env.states.has(ruleId)) steps[0].intro = true;
  return steps;
}

/** One rule again from the first level to the last, whenever the learner wants to return to it. */
export function buildRuleSession(env: Env, id: string, ruleId: string): Session {
  const queue = isPlayable(env, ruleId) ? ruleSteps(env, ruleId, levelsOf(env, ruleId)) : [];
  return newSession(env, id, queue, { ruleId });
}

/** Keeps the order, but avoids two units of one topic (or rule) in a row when it can. */
function interleave(
  units: QueueItem[][],
  topicOf: (ruleId: string) => string | undefined,
): QueueItem[] {
  const rest = [...units];
  const queue: QueueItem[] = [];
  while (rest.length > 0) {
    const last = queue.at(-1)?.ruleId;
    const pick = (ok: (ruleId: string) => boolean) => rest.findIndex((unit) => ok(unit[0]!.ruleId));
    let index = last === undefined ? 0 : pick((id) => topicOf(id) !== topicOf(last));
    if (index < 0) index = pick((id) => id !== last);
    queue.push(...rest.splice(Math.max(0, index), 1)[0]!);
  }
  return queue;
}

// ---------- choosing an exercise ----------

/** Makes sure the first item has a usable exercise; drops items that cannot get one. */
export function chooseCurrent(env: Env, session: Session): Session {
  const queue = [...session.queue];
  while (queue.length > 0) {
    const item = queue[0]!;
    const current = item.exerciseId && env.content.exercises.get(item.exerciseId);
    if (current && current.status === 'active' && !env.flagged.has(current.id))
      return { ...session, queue };
    const chosen = selectExercise(env, item, session);
    if (chosen) {
      queue[0] = { ...item, exerciseId: chosen.id };
      return { ...session, queue, pending: undefined };
    }
    queue.shift();
  }
  return { ...session, queue, pending: undefined };
}

function selectExercise(env: Env, item: QueueItem, session: Session): Exercise | undefined {
  const all = usable(env, item.ruleId);
  // A postponed exercise waits further down the queue, so it must not come up earlier.
  const waiting = new Set(session.queue.map((queued) => queued.exerciseId));
  const others = all.filter((exercise) => !waiting.has(exercise.id));
  const fresh = others.filter((exercise) => !session.usedExerciseIds.includes(exercise.id));
  const pool = [fresh, others, all].find((list) => list.length > 0) ?? [];
  if (pool.length === 0) return undefined;

  const state = env.states.get(item.ruleId);
  const level = item.level ?? pickLevel(env, state?.level ?? 1, pool);
  const distance = (exercise: Exercise) => Math.abs(exercise.level - level);
  const nearest = Math.min(...pool.map(distance));
  let candidates = pool.filter((exercise) => distance(exercise) === nearest);

  const narrow = (keep: (exercise: Exercise) => boolean) => {
    const kept = candidates.filter(keep);
    if (kept.length > 0) candidates = kept;
  };
  // A word that went wrong comes back more often, if need be from a neighbouring level.
  const weakWords = Object.keys(state?.weakWords ?? {});
  if (weakWords.length > 0 && env.random() < WEAK_WORD_SHARE) {
    const withWeakWord = pool.filter(
      (exercise) =>
        distance(exercise) <= (item.level ? 0 : 1) &&
        exercise.lemmas.some((lemma) => weakWords.includes(lemma)),
    );
    if (withWeakWord.length > 0) candidates = withWeakWord;
  }
  const unseen = candidates.filter((exercise) => !env.seen.has(exercise.id));
  if (unseen.length > 0) candidates = unseen;
  else {
    candidates.sort((a, b) => env.seen.get(a.id)!.localeCompare(env.seen.get(b.id)!));
    candidates = candidates.slice(0, Math.ceil(candidates.length / 3));
  }
  narrow((exercise) => !exercise.lemmas.some((lemma) => state?.lastLemmas.includes(lemma)));

  const weight = (exercise: Exercise) => (exercise.tags.includes('focus') ? FOCUS_WEIGHT : 1);
  let point = env.random() * candidates.reduce((sum, exercise) => sum + weight(exercise), 0);
  return candidates.find((exercise) => (point -= weight(exercise)) < 0) ?? candidates.at(-1);
}

/** 70 % current level, 20 % one below, 10 % one above; a missing level falls to the current one. */
function pickLevel(env: Env, level: number, pool: Exercise[]): number {
  const roll = env.random();
  const wanted = roll < 0.7 ? level : roll < 0.9 ? level - 1 : level + 1;
  return pool.some((exercise) => exercise.level === wanted) ? wanted : level;
}

// ---------- answering ----------

export type Answer = {
  result: Exclude<Attempt['result'], 'postponed'>;
  /** The learner's own choice after a correct answer: hard, good or very easy. */
  rating?: 2 | 3 | 4;
  /** The mistake was only a slip of the finger; result is then 'correct'. */
  slip?: boolean;
  /** The task was misread, the grammar was known; result is then 'correct'. */
  misread?: boolean;
  given: string[];
  diagnosis?: Attempt['diagnosis'];
  hintUsed: boolean;
};

const isWrong = (result: Attempt['result']) => result === 'wrong' || result === 'too_easy_didnt';

/** True when any correct answer updates FSRS: the first one to a due or new rule. */
function countsForSrs(env: Env, session: Session): boolean {
  const ruleId = session.queue[0]?.ruleId;
  if (!ruleId || session.gradedRuleIds.includes(ruleId)) return false;
  const state = env.states.get(ruleId);
  return !state || isDue(state, env.now);
}

/**
 * FSRS gets only the first attempt at a rule in a session. Practice of a rule that is not due yet
 * changes nothing when it goes well, but a mistake always sends the rule back to a short interval,
 * and "very easy" counts as an early review unless the rule has already been reviewed today.
 */
function ratingFor(env: Env, session: Session, answer: Answer): Rating | undefined {
  const { result } = answer;
  if (session.gradedRuleIds.includes(session.queue[0]!.ruleId)) return undefined;
  if (isWrong(result)) return 1;
  if (!countsForSrs(env, session)) return isEasy(answer) && !reviewedToday(env, session) ? 4 : undefined;
  if (isEasy(answer)) return 4;
  if (result === 'almost' || answer.hintUsed) return 2;
  return answer.rating ?? 3;
}

const isEasy = ({ result, rating, hintUsed }: Answer) =>
  result === 'too_easy_knew' || (result === 'correct' && rating === 4 && !hintUsed);
const isHard = ({ result, rating }: Answer) => result === 'correct' && rating === 2;

function reviewedToday(env: Env, session: Session): boolean {
  const last = env.states.get(session.queue[0]!.ruleId)?.card.lastReviewAt;
  return !!last && new Date(last).toDateString() === env.now.toDateString();
}

/** Words behind the mistakes of this answer. */
export function missedWords(
  exercise: Exercise,
  { result, diagnosis }: Pick<Attempt, 'result' | 'diagnosis'>,
): string[] {
  if (!isWrong(result)) return [];
  const words = (diagnosis ?? []).flatMap(
    ({ gap }) => exercise.gaps[gap]?.targets?.map((target) => target.lexemeId) ?? [],
  );
  return words.length > 0 ? [...new Set(words)] : exercise.lemmas;
}

function updateWeakWords(
  before: Record<string, number> = {},
  practised: string[],
  missed: string[],
): Record<string, number> {
  const next = { ...before };
  for (const word of practised) {
    if (missed.includes(word)) continue;
    if ((next[word] ?? 0) > 1) next[word]!--;
    else delete next[word];
  }
  for (const word of missed) next[word] = WEAK_WORD_ANSWERS;
  return next;
}

export type Applied = { session: Session; state: RuleState; attempt: Attempt };

export function applyAnswer(
  env: Env,
  session: Session,
  answer: Answer,
  attemptId: string,
): Applied {
  const [item, ...rest] = session.queue;
  const exercise = env.content.exercises.get(item!.exerciseId!)!;
  const { ruleId } = item!;
  const before = env.states.get(ruleId);
  const rating = ratingFor(env, session, answer);
  const card =
    rating === undefined ? before!.card : env.srs.review(before?.card, rating, env.now, ruleId);
  const wrong = isWrong(answer.result);

  let level = before?.level ?? 1;
  let streak = before?.streak ?? 0;
  let wrongStreak = wrong ? (before?.wrongStreak ?? 0) + 1 : 0;
  let promoted = false;
  const clean = (answer.result === 'correct' && !answer.hintUsed) || answer.result === 'too_easy_knew';
  const hard = isHard(answer);
  if (!clean || hard) streak = 0;
  else if (exercise.level >= level) streak += isEasy(answer) ? 2 : 1;
  const managed = !wrong && !answer.hintUsed;
  const bestLevel = managed
    ? (Math.max(before?.bestLevel ?? 1, exercise.level) as RuleState['level'])
    : before?.bestLevel;
  if (
    level < 4 &&
    streak >= PROMOTION_STREAK &&
    card.stability >= env.settings.levelThresholds[level - 1]!
  ) {
    level = (level + 1) as RuleState['level'];
    streak = 0;
    promoted = true;
  } else if (level > 1 && wrongStreak >= DEMOTION_STREAK) {
    level = (level - 1) as RuleState['level'];
    streak = 0;
    wrongStreak = 0;
  }

  const state: RuleState = {
    ruleId,
    card,
    level,
    streak,
    wrongStreak,
    lastLemmas: exercise.lemmas,
    weakWords: updateWeakWords(
      before?.weakWords,
      exercise.lemmas,
      hard ? exercise.lemmas : missedWords(exercise, answer),
    ),
    ...(bestLevel && { bestLevel }),
    // Practising a frozen rule on purpose does not bring it back to the reviews.
    ...(before && isFrozen(before, env.now) && { frozenUntil: before.frozenUntil }),
    track: 'grammar',
  };
  const outcome = wrong ? 'wrong' : answer.result === 'almost' ? 'almost' : 'correct';
  const next: Session = {
    ...session,
    queue: wrong || hard ? withRetry(env, rest, ruleId, item!.level) : rest,
    done: session.done + 1,
    gradedRuleIds: rating === undefined ? session.gradedRuleIds : [...session.gradedRuleIds, ruleId],
    usedExerciseIds: [...session.usedExerciseIds, exercise.id],
    tally: { ...session.tally, [outcome]: session.tally[outcome] + 1 },
    promotedRuleIds: promoted
      ? [...new Set([...session.promotedRuleIds, ruleId])]
      : session.promotedRuleIds,
    pending: undefined,
  };
  const states = new Map(env.states).set(ruleId, state);
  const seen = new Map(env.seen).set(exercise.id, env.now.toISOString());
  return {
    session: chooseCurrent({ ...env, states, seen }, next),
    state,
    attempt: {
      ...attemptBase(env, session, exercise, attemptId),
      given: answer.given,
      result: answer.result,
      ...(rating !== undefined && { rating }),
      ...(answer.diagnosis?.length && { diagnosis: answer.diagnosis }),
      hintUsed: answer.hintUsed,
      ...(answer.slip && { slip: true as const }),
      ...(answer.misread && { misread: true as const }),
      ...(isEasy(answer) && { felt: 'easy' as const }),
      ...(hard && { felt: 'hard' as const }),
    },
  };
}

/** Brings the rule back after 5–8 other exercises; one practice item makes room for it. */
function withRetry(
  env: Env,
  rest: QueueItem[],
  ruleId: string,
  level: QueueItem['level'],
): QueueItem[] {
  if (rest.some((item) => item.ruleId === ruleId && item.kind === 'retry')) return rest;
  const queue = [...rest];
  const spare = queue.findLastIndex((item) => item.kind === 'extra');
  if (spare >= 0) queue.splice(spare, 1);
  const position = 5 + Math.floor(env.random() * 4);
  queue.splice(Math.min(position, queue.length), 0, {
    ruleId,
    kind: 'retry',
    ...(level && { level }),
  });
  return queue;
}

function attemptBase(env: Env, session: Session, exercise: Exercise, id: string) {
  return {
    id,
    ts: env.now.toISOString(),
    sessionId: session.id,
    exerciseId: exercise.id,
    exerciseVersion: exercise.version,
    ruleId: exercise.ruleIds[0]!,
    level: exercise.level,
    track: 'grammar' as const,
  };
}

// ---------- the other buttons ----------

/** "Teraz nie": the same exercise goes to the end of the queue, without a rating. */
export function postpone(
  env: Env,
  session: Session,
  attemptId: string,
): { session: Session; attempt: Attempt } {
  const [item, ...rest] = session.queue;
  const exercise = env.content.exercises.get(item!.exerciseId!)!;
  return {
    session: chooseCurrent(env, {
      ...session,
      queue: rest.length > 0 ? [...rest, { ...item!, intro: undefined }] : [],
      pending: undefined,
    }),
    attempt: {
      ...attemptBase(env, session, exercise, attemptId),
      given: [],
      result: 'postponed',
      hintUsed: false,
    },
  };
}

/** Takes a frozen or removed rule out of the running session. */
export function removeRule(env: Env, session: Session, ruleId: string): Session {
  return chooseCurrent(env, {
    ...session,
    queue: session.queue.filter((item) => item.ruleId !== ruleId),
    pending: undefined,
  });
}

/** After unfreezing, the rule is due at once. */
export function unfreeze(state: RuleState, now: Date): RuleState {
  const { frozenUntil: _, ...rest } = state;
  return { ...rest, card: { ...state.card, dueAt: now.toISOString() } };
}
