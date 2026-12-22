import { beforeAll, describe, expect, it } from 'vitest';
import type { Content } from '../src/core/content';
import type { Exercise } from '../src/core/schema';
import {
  applyAnswer,
  buildLessonSession,
  buildRuleSession,
  buildSession,
  dueRuleIds,
  type Env,
  isDue,
  isFrozen,
  isMastered,
  lessonRuleIds,
  postpone,
  removeRule,
  unfreeze,
} from '../src/core/session';
import { createSrs, type Srs } from '../src/core/srs';
import { DEFAULT_SETTINGS, type RuleState, SessionSchema } from '../src/core/state';
import { content as sample, exercise } from './fixtures';

let srs: Srs;
beforeAll(async () => {
  srs = await createSrs(0.9);
});

const NOW = new Date(2026, 11, 16, 10);
const days = (n: number, from = NOW) => new Date(from.getTime() + n * 86_400_000);

/** Rules r1…rN, two rules per topic, `perLevel` exercises on each level. */
function makeContent(count: number, perLevel = 8, tags: string[] = []): Content {
  const base = sample();
  const ids = Array.from({ length: count }, (_, i) => `r${i + 1}`);
  const pools = new Map<string, Exercise[]>(
    ids.map((ruleId) => [
      ruleId,
      ([1, 2, 3, 4] as const).flatMap((level) =>
        Array.from({ length: perLevel }, (_, i) =>
          exercise({
            id: `${ruleId}-L${level}-${i}`,
            ruleIds: [ruleId],
            level,
            lemmas: [`w${i % 4}`],
            tags,
          }),
        ),
      ),
    ]),
  );
  return {
    topics: new Map(),
    lessons: [{ ...base.curriculum.levels[0]!.lessons[0]!, ruleIds: ids }],
    rules: new Map(
      ids.map((id, i) => [id, { ...base.rules[0]!, id, topicId: `t${Math.floor(i / 2)}` }]),
    ),
    lexicon: new Map(),
    exercises: new Map([...pools.values()].flat().map((e) => [e.id, e])),
    pools,
    texts: new Map(),
  };
}

function makeEnv(overrides: Partial<Env> = {}): Env {
  let seed = 7;
  return {
    content: makeContent(6),
    states: new Map(),
    settings: DEFAULT_SETTINGS,
    srs,
    removedRuleIds: new Set(),
    seen: new Map(),
    flagged: new Set(),
    now: NOW,
    random: () => (seed = (seed * 16807) % 2147483647) / 2147483647,
    ...overrides,
  };
}

/** A rule reviewed once with "Dobré" the given number of days ago (due after 3 days). */
function reviewed(ruleId: string, daysAgo: number, extra: Partial<RuleState> = {}): RuleState {
  return {
    ruleId,
    card: srs.review(undefined, 3, days(-daysAgo), ruleId),
    level: 1,
    streak: 0,
    wrongStreak: 0,
    lastLemmas: [],
    track: 'grammar',
    ...extra,
  };
}
const statesOf = (...states: RuleState[]) => new Map(states.map((s) => [s.ruleId, s]));
const answer = (result: 'correct' | 'almost' | 'wrong', extra = {}) => ({
  result,
  given: ['x'],
  hintUsed: false,
  ...extra,
});

describe('srs', () => {
  it('gives longer intervals to better ratings and loses retrievability with time', () => {
    const due = ([1, 2, 3, 4] as const).map((r) => srs.review(undefined, r, NOW, 'r').scheduledDays);
    expect(due).toEqual([...due].sort((a, b) => a - b));
    const card = srs.review(undefined, 3, NOW, 'r');
    expect(srs.retrievability(card, NOW)).toBe(1);
    expect(srs.retrievability(card, days(10))).toBeLessThan(srs.retrievability(card, days(3)));
  });
});

describe('what is due', () => {
  it('plans by calendar day', () => {
    const state = reviewed('r1', 3);
    expect(isDue(state, new Date(2026, 11, 16, 0, 5))).toBe(true);
    expect(isDue(reviewed('r1', 2), NOW)).toBe(false);
  });

  it('sorts by the lowest chance of remembering', () => {
    const env = makeEnv({ states: statesOf(reviewed('r1', 4), reviewed('r2', 20), reviewed('r3', 9)) });
    expect(dueRuleIds(env)).toEqual(['r2', 'r3', 'r1']);
  });

  it('skips a frozen rule and returns it as due when the freeze ends', () => {
    const frozen = reviewed('r1', 1, { frozenUntil: days(3).toISOString() });
    expect(isFrozen(frozen, NOW)).toBe(true);
    expect(isDue(frozen, NOW)).toBe(false);
    expect(isDue(frozen, days(3.1))).toBe(true);
    expect(isFrozen(reviewed('r1', 1, { frozenUntil: 'manual' }), days(999))).toBe(true);
    const thawed = unfreeze(frozen, NOW);
    expect(thawed.frozenUntil).toBeUndefined();
    expect(isDue(thawed, NOW)).toBe(true);
  });

});

describe('buildSession', () => {
  it('repeats only what has already been introduced in a lesson', () => {
    const env = makeEnv({ states: statesOf(reviewed('r2', 5), reviewed('r3', 1)) });
    const { queue } = buildSession(env, 's');
    expect(queue).toHaveLength(30);
    expect(new Set(queue.map((item) => item.ruleId))).toEqual(new Set(['r2', 'r3']));
    expect(queue.some((item) => item.intro)).toBe(false);
  });

  it('does not put one topic twice in a row when there is another one', () => {
    const states = statesOf(...['r1', 'r3', 'r5'].map((id) => reviewed(id, 5)));
    const env = makeEnv({ states });
    const { queue } = buildSession(env, 's');
    const topics = queue.map((item) => env.content.rules.get(item.ruleId)!.topicId);
    expect(topics.some((topic, i) => topic === topics[i + 1])).toBe(false);
  });

  it('keeps the size limit', () => {
    const content = makeContent(60, 2);
    const states = statesOf(...[...content.rules.keys()].map((id) => reviewed(id, 5)));
    const { queue } = buildSession(makeEnv({ content, states }), 's');
    expect(queue).toHaveLength(30);
    expect(queue.every((item) => item.kind === 'due')).toBe(true);
  });

  it('puts the rest of an unfinished session first, without plain practice', () => {
    const env = makeEnv({ states: statesOf(reviewed('r5', 5), reviewed('r6', 1)) });
    const old = buildSession(env, 'old');
    const unfinished = {
      ...old,
      queue: [
        { ruleId: 'r6', kind: 'retry' as const },
        { ruleId: 'r5', kind: 'extra' as const },
      ],
    };
    const { queue } = buildSession(env, 's', unfinished);
    expect(queue[0]).toMatchObject({ ruleId: 'r6', kind: 'retry' });
    expect(queue.filter((item) => item.kind === 'due').map((item) => item.ruleId)).toEqual(['r5']);
  });

  it('limits focus exercises to a fifth of the session', () => {
    const env = makeEnv({ content: makeContent(3, 8, ['focus']), states: statesOf(reviewed('r1', 5)) });
    const { queue } = buildSession(env, 's');
    expect(queue.filter((item) => item.kind === 'focus')).toHaveLength(6);
  });

  it('is empty before the first lesson', () => {
    expect(buildSession(makeEnv(), 's').queue).toEqual([]);
  });
});

describe('choosing an exercise', () => {
  const pick = (overrides: Partial<Env>, state: Partial<RuleState> = {}) => {
    const env = makeEnv({
      content: makeContent(1),
      states: statesOf(reviewed('r1', 5, state)),
      ...overrides,
    });
    return env.content.exercises.get(buildSession(env, 's').queue[0]!.exerciseId!)!;
  };

  it.each([
    [0.5, 2],
    [0.8, 1],
    [0.95, 3],
  ])('random %f at level 2 gives level %i', (value, level) => {
    expect(pick({ random: () => value }, { level: 2 }).level).toBe(level);
  });

  it('prefers unseen exercises, then the ones seen longest ago', () => {
    const level1 = [...makeContent(1).exercises.keys()].filter((id) => id.includes('-L1-'));
    const seen = new Map(level1.map((id, i) => [id, days(-i - 1).toISOString()]));
    expect(pick({ seen, random: () => 0 }).id).toBe(level1[7]);
    seen.delete(level1[2]!);
    expect(pick({ seen, random: () => 0 }).id).toBe(level1[2]);
  });

  it('avoids the words of the previous exercise and flagged exercises', () => {
    for (const value of [0, 0.3, 0.6])
      expect(pick({ random: () => value }, { lastLemmas: ['w0', 'w1', 'w2'] }).lemmas).toEqual(['w3']);
    const flagged = new Set(
      [...makeContent(1).exercises.keys()].filter((id) => id !== 'r1-L1-5'),
    );
    expect(pick({ flagged }).id).toBe('r1-L1-5');
  });
});

describe('applyAnswer', () => {
  const start = (state: RuleState, overrides: Partial<Env> = {}) => {
    const env = makeEnv({
      content: makeContent(1),
      states: statesOf(state),
      random: () => 0.5,
      ...overrides,
    });
    return { env, session: buildSession(env, 's') };
  };

  it.each([
    ['correct', { rating: 4 }, 4],
    ['correct', { rating: 4, hintUsed: true }, 2],
    ['almost', {}, 2],
    ['wrong', {}, 1],
  ] as const)('%s %j is rated %i', (result, extra, rating) => {
    const { env, session } = start(reviewed('r1', 5));
    const applied = applyAnswer(env, session, answer(result, extra), 'a');
    expect(applied.attempt).toMatchObject({ rating, result, ruleId: 'r1', sessionId: 's' });
    expect(applied.state.card).toEqual(srs.review(env.states.get('r1')!.card, rating, NOW, 'r1'));
  });

  it('rates "too easy" 4 or 1', () => {
    const { env, session } = start(reviewed('r1', 5));
    const rate = (result: 'too_easy_knew' | 'too_easy_didnt') =>
      applyAnswer(env, session, { result, given: [], hintUsed: false }, 'a');
    expect(rate('too_easy_knew').attempt.rating).toBe(4);
    expect(rate('too_easy_didnt').attempt.rating).toBe(1);
    expect(rate('too_easy_didnt').session.queue.some((i) => i.kind === 'retry')).toBe(true);
  });

  it('gives FSRS only the first attempt in a session', () => {
    const env = makeEnv({ content: makeContent(1) });
    const session = buildRuleSession(env, 's', 'r1');
    const first = applyAnswer(env, session, answer('correct', { rating: 3 }), 'a');
    const env2 = { ...env, states: statesOf(first.state) };
    const second = applyAnswer(env2, first.session, answer('wrong'), 'b');
    expect(second.attempt.rating).toBeUndefined();
    expect(second.state.card).toEqual(first.state.card);
  });

  it('practice of a rule that is not due counts only when it is wrong', () => {
    const { env, session } = start(reviewed('r1', 1));
    expect(session.queue[0]!.kind).toBe('extra');
    const good = applyAnswer(env, session, answer('correct'), 'a');
    expect(good.attempt.rating).toBeUndefined();
    expect(good.state.card).toEqual(env.states.get('r1')!.card);
    expect(applyAnswer(env, session, answer('wrong'), 'a').attempt.rating).toBe(1);
  });

  it('brings a wrong rule back after 5–8 exercises, with another exercise', () => {
    for (const [value, position] of [[0, 5], [0.99, 8]] as const) {
      const { env, session } = start(reviewed('r1', 5), { random: () => value });
      const next = applyAnswer(env, session, answer('wrong'), 'a').session;
      expect(next.queue.findIndex((item) => item.kind === 'retry')).toBe(position);
      expect(next.done + next.queue.length).toBe(30);
      expect(next.queue[0]!.exerciseId).not.toBe(session.queue[0]!.exerciseId);
    }
  });

  it('repeats a retry until it is solved', () => {
    const { env, session } = start(reviewed('r1', 5));
    const only = { ...session, queue: [{ ...session.queue[0]!, kind: 'retry' as const }] };
    const again = applyAnswer(env, only, answer('wrong'), 'a').session;
    expect(again.queue).toMatchObject([{ ruleId: 'r1', kind: 'retry' }]);
    expect(applyAnswer(env, only, answer('almost'), 'a').session.queue).toEqual([]);
  });

  it('promotes after three clean answers in a row, if the rule is stable enough', () => {
    const stable = reviewed('r1', 5, { streak: 2 });
    stable.card.stability = 5;
    const { env, session } = start(stable);
    const extra = { ...session, gradedRuleIds: ['r1'] };
    const up = applyAnswer(env, extra, answer('correct'), 'a');
    expect(up.state).toMatchObject({ level: 2, streak: 0 });
    expect(up.session.promotedRuleIds).toEqual(['r1']);
    expect(applyAnswer(env, extra, answer('almost'), 'a').state).toMatchObject({ level: 1, streak: 0 });
    expect(applyAnswer(env, extra, answer('correct', { hintUsed: true }), 'a').state.level).toBe(1);

    stable.card.stability = 3.9;
    expect(applyAnswer(env, extra, answer('correct'), 'a').state).toMatchObject({ level: 1, streak: 3 });
  });

  it('demotes after two mistakes in a row, never below level 1', () => {
    const { env, session } = start(reviewed('r1', 5, { level: 3, wrongStreak: 1 }));
    expect(applyAnswer(env, session, answer('wrong'), 'a').state).toMatchObject({ level: 2, wrongStreak: 0 });
    const low = start(reviewed('r1', 5, { level: 1, wrongStreak: 1 }));
    expect(applyAnswer(low.env, low.session, answer('wrong'), 'a').state.level).toBe(1);
  });

  it('a whole session with mistakes ends and stays valid', () => {
    let env = makeEnv({ states: statesOf(reviewed('r1', 5), reviewed('r2', 5)) });
    let session = buildSession(env, 's');
    let step = 0;
    while (session.queue.length > 0) {
      expect(++step).toBeLessThan(80);
      SessionSchema.parse(session);
      const applied = applyAnswer(env, session, answer(step % 5 === 0 ? 'wrong' : 'correct'), `a${step}`);
      session = applied.session;
      env = {
        ...env,
        states: new Map(env.states).set(applied.state.ruleId, applied.state),
        seen: new Map(env.seen).set(applied.attempt.exerciseId, NOW.toISOString()),
      };
    }
    expect(session.done).toBeGreaterThanOrEqual(30);
    expect(new Set(session.usedExerciseIds).size).toBe(session.usedExerciseIds.length);
  });
});

describe('other buttons', () => {
  it('"Teraz nie" moves the same exercise to the end without a rating', () => {
    const env = makeEnv({ states: statesOf(reviewed('r1', 5), reviewed('r3', 5)) });
    const session = buildSession(env, 's');
    const { session: next, attempt } = postpone(env, session, 'a');
    expect(next.queue).toHaveLength(session.queue.length);
    expect(next.queue.at(-1)!.exerciseId).toBe(session.queue[0]!.exerciseId);
    expect(attempt.result).toBe('postponed');
    expect(attempt.rating).toBeUndefined();
  });

  it('does not repeat the exercise that waits after "Teraz nie"', () => {
    const env = makeEnv({
      states: statesOf(reviewed('r1', 5)),
    });
    const started = buildSession(env, 's');
    const waiting = started.queue[0]!.exerciseId;
    let { session } = postpone(env, started, 'a');
    while (session.queue.length > 1) {
      expect(session.queue[0]!.exerciseId).not.toBe(waiting);
      session = applyAnswer(env, session, { result: 'correct', given: [], hintUsed: false }, 'a')
        .session;
    }
    expect(session.queue[0]!.exerciseId).toBe(waiting);
  });

  it('freezing removes the rule from the session', () => {
    const env = makeEnv({ states: statesOf(reviewed('r1', 5), reviewed('r3', 5)) });
    const next = removeRule(env, buildSession(env, 's'), 'r1');
    expect(next.queue.some((item) => item.ruleId === 'r1')).toBe(false);
    expect(next.queue[0]!.exerciseId).toBeDefined();
  });
});

describe('feeling after a correct answer', () => {
  const step = (state: RuleState, extra: object) => {
    const env = makeEnv({ states: statesOf(state) });
    const answer = { result: 'correct' as const, given: [], hintUsed: false, ...extra };
    return applyAnswer(env, buildSession(env, 's'), answer, 'a');
  };

  it('"very easy" in practice is an early review and speeds up the level', () => {
    const { attempt, state } = step(reviewed('r1', 1), { rating: 4 });
    expect(attempt).toMatchObject({ rating: 4, felt: 'easy' });
    expect(state.card.stability).toBeGreaterThan(reviewed('r1', 1).card.stability);
    expect(state.streak).toBe(reviewed('r1', 1).streak + 2);
  });

  it('"very easy" does not stretch the interval twice in one day', () => {
    const today = reviewed('r1', 0);
    const { attempt, state } = step(today, { rating: 4 });
    expect(attempt.rating).toBeUndefined();
    expect(attempt.felt).toBe('easy');
    expect(state.card).toEqual(today.card);
  });

  it('"hard" in practice brings the rule back and remembers the words', () => {
    const { attempt, state, session } = step(reviewed('r1', 1), { rating: 2 });
    expect(attempt.rating).toBeUndefined();
    expect(attempt.felt).toBe('hard');
    expect(state.streak).toBe(0);
    expect(Object.values(state.weakWords!)).toEqual([2]);
    expect(session.queue.some((item) => item.kind === 'retry')).toBe(true);
  });

  it('a slip counts as a correct answer', () => {
    const { attempt, state } = step(reviewed('r1', 5), { slip: true, given: ['sklo'] });
    expect(attempt).toMatchObject({ result: 'correct', slip: true, rating: 3, given: ['sklo'] });
    expect(state.weakWords).toEqual({});
  });
});

describe('words', () => {
  it('a missed word comes back until it has been right twice', () => {
    let env = makeEnv({ states: statesOf(reviewed('r1', 5)) });
    let session = buildSession(env, 's');
    const word = env.content.exercises.get(session.queue[0]!.exerciseId!)!.lemmas[0]!;
    let hits = 0;
    let asked = 0;
    for (let i = 0; i < 12; i++) {
      const lemmas = env.content.exercises.get(session.queue[0]!.exerciseId!)!.lemmas;
      const result = i === 0 ? ('wrong' as const) : ('correct' as const);
      const applied = applyAnswer(env, session, { result, given: [], hintUsed: false }, 'a');
      if (i === 0) expect(applied.state.weakWords).toEqual({ [word]: 2 });
      else if (env.states.get('r1')!.weakWords?.[word]) {
        asked++;
        if (lemmas.includes(word)) hits++;
      }
      env = { ...env, states: statesOf(applied.state) };
      session = applied.session;
    }
    expect(hits).toBe(2);
    expect(asked).toBeLessThan(12);
    expect(env.states.get('r1')!.weakWords).toEqual({});
  });
});

describe('going through a lesson', () => {
  const run = (count: number, sessionSize = 30) => {
    let env = makeEnv({
      content: makeContent(count),
      settings: { ...DEFAULT_SETTINGS, sessionSize },
    });
    const lesson = env.content.lessons[0]!;
    const sessions: { levels: number[]; rules: string[] }[] = [];
    while (!lesson.ruleIds.every((id) => isMastered(env, id)) && sessions.length < 10) {
      let session = buildLessonSession(env, 's', lesson);
      const log = { levels: [] as number[], rules: [] as string[] };
      while (session.queue.length > 0) {
        const exercise = env.content.exercises.get(session.queue[0]!.exerciseId!)!;
        log.levels.push(exercise.level);
        log.rules.push(exercise.ruleIds[0]!);
        const good = { result: 'correct' as const, given: [], hintUsed: false };
        const applied = applyAnswer(env, session, good, 'a');
        session = applied.session;
        env = { ...env, states: new Map(env.states).set(applied.state.ruleId, applied.state) };
      }
      sessions.push(log);
    }
    return sessions;
  };

  it('goes from the rule card to free sentences', () => {
    expect(run(1)[0]!.levels).toEqual([1, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4]);
  });

  it('covers every rule on every level, whatever the daily limit of new rules is', () => {
    const sessions = run(6);
    expect(sessions).toHaveLength(3);
    const all = sessions.flatMap(({ rules, levels }) => rules.map((id, i) => `${id}-${levels[i]}`));
    expect(new Set(all).size).toBe(24);
  });

  it('continues with the levels that are still missing', () => {
    const env = makeEnv({ states: statesOf({ ...reviewed('r1', 1), bestLevel: 2 }) });
    const lesson = { ...env.content.lessons[0]!, ruleIds: ['r1'] };
    expect(buildLessonSession(env, 's', lesson).queue.map((i) => i.level)).toEqual([3, 3, 3, 4, 4]);
  });

  it('is not merged into the next daily session', () => {
    const env = makeEnv();
    const lesson = buildLessonSession(env, 's', env.content.lessons[0]!);
    expect(buildSession(env, 't', lesson).queue).toEqual([]);
  });
});

describe('practising one rule', () => {
  it('goes through all levels, with the card only for a new rule', () => {
    const levels = [1, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4];
    const fresh = buildRuleSession(makeEnv(), 's', 'r2');
    expect(fresh).toMatchObject({ ruleId: 'r2' });
    expect(fresh.queue.map((item) => item.level)).toEqual(levels);
    expect(fresh.queue[0]!.intro).toBe(true);
    const known = makeEnv({ states: statesOf({ ...reviewed('r2', 1), bestLevel: 4 }) });
    const again = buildRuleSession(known, 's', 'r2');
    expect(again.queue.map((item) => item.level)).toEqual(levels);
    expect(again.queue[0]!.intro).toBeUndefined();
  });

  it('leaves a frozen rule frozen', () => {
    const env = makeEnv({ states: statesOf(reviewed('r1', 5, { frozenUntil: 'manual' })) });
    for (const result of ['correct', 'wrong'] as const) {
      const session = buildRuleSession(env, 's', 'r1');
      const { state } = applyAnswer(env, session, answer(result), 'a');
      expect(state.frozenUntil).toBe('manual');
    }
  });

  it('an ended freeze is forgotten after the first answer', () => {
    const frozenUntil = days(-1).toISOString();
    const env = makeEnv({ states: statesOf(reviewed('r1', 5, { frozenUntil })) });
    const applied = applyAnswer(env, buildSession(env, 's'), answer('correct'), 'a');
    expect(applied.state.frozenUntil).toBeUndefined();
  });
});

describe('removed rules', () => {
  it('are left out everywhere', () => {
    const states = statesOf(reviewed('r1', 5), reviewed('r3', 5));
    const env = makeEnv({ states, removedRuleIds: new Set(['r1', 'r2']) });
    const lesson = env.content.lessons[0]!;
    const rules = ({ queue }: { queue: { ruleId: string }[] }) => queue.map((item) => item.ruleId);
    expect(lessonRuleIds(env, lesson)).toEqual(['r3', 'r4', 'r5', 'r6']);
    expect(dueRuleIds(env)).toEqual(['r3']);
    expect(new Set(rules(buildSession(env, 's')))).toEqual(new Set(['r3']));
    expect(rules(buildLessonSession(env, 's', lesson))).not.toContain('r1');
    expect(rules(buildLessonSession(env, 's', lesson))).not.toContain('r2');
    expect(rules(buildRuleSession(env, 's', 'r1'))).toEqual([]);
  });
});
