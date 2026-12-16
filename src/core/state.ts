import { z } from 'zod';
import { LevelSchema } from './schema';
import { SrsCardSchema } from './srs';

export const SettingsSchema = z.strictObject({
  sessionSize: z.number().int().min(5).max(200).default(30),
  newRulesPerSession: z.number().int().min(0).max(10).default(2),
  desiredRetention: z.number().min(0.7).max(0.97).default(0.9),
  /** FSRS stability in days needed for level 1→2, 2→3 and 3→4. */
  levelThresholds: z
    .tuple([z.number().min(0), z.number().min(0), z.number().min(0)])
    .default([4, 10, 21]),
});
export type Settings = z.infer<typeof SettingsSchema>;
export const DEFAULT_SETTINGS: Settings = SettingsSchema.parse({});

/** What the learner knows about one rule. It exists once the rule has been introduced. */
export const RuleStateSchema = z.strictObject({
  ruleId: z.string(),
  card: SrsCardSchema,
  level: LevelSchema,
  /** Correct answers in a row at the current level or above, without a hint. */
  streak: z.number().int().nonnegative(),
  wrongStreak: z.number().int().nonnegative(),
  /** Words of the previous exercise, so that the next one uses others. */
  lastLemmas: z.array(z.string()),
  /** Words that went wrong under this rule: lexemeId → good answers still needed. */
  weakWords: z.record(z.string(), z.number().int().positive()).optional(),
  /** Highest exercise level answered without a mistake or a hint. */
  bestLevel: LevelSchema.optional(),
  /** ISO time, or 'manual' when only the learner can unfreeze the rule. */
  frozenUntil: z.union([z.iso.datetime(), z.literal('manual')]).optional(),
  track: z.literal('grammar'),
});
export type RuleState = z.infer<typeof RuleStateSchema>;

/**
 * due   – scheduled review            new   – introduction of a rule
 * focus – aimed at frequent mistakes  extra – practice that fills the session
 * retry – comes back after a mistake  lesson – a step of going through a whole lesson
 */
export const QueueItemSchema = z.strictObject({
  ruleId: z.string(),
  kind: z.enum(['due', 'new', 'focus', 'extra', 'retry', 'lesson']),
  /** Show the rule card before this exercise. */
  intro: z.boolean().optional(),
  /** Fixed level; otherwise it follows from the level of the rule. */
  level: LevelSchema.optional(),
  /** Chosen only when the item reaches the front, because the level may change before that. */
  exerciseId: z.string().optional(),
});
export type QueueItem = z.infer<typeof QueueItemSchema>;

export const SessionSchema = z.strictObject({
  id: z.string(),
  startedAt: z.iso.datetime(),
  /** Set when the session goes through one lesson instead of the daily mix. */
  lessonId: z.string().optional(),
  queue: z.array(QueueItemSchema),
  done: z.number().int().nonnegative(),
  /** Rules whose FSRS card has already been updated in this session. */
  gradedRuleIds: z.array(z.string()),
  usedExerciseIds: z.array(z.string()),
  tally: z.strictObject({
    correct: z.number().int(),
    almost: z.number().int(),
    wrong: z.number().int(),
  }),
  promotedRuleIds: z.array(z.string()),
  /** A checked answer that is still on screen, so that a reload cannot undo it. */
  pending: z
    .strictObject({ given: z.array(z.string()), hintUsed: z.boolean(), tooEasy: z.boolean() })
    .optional(),
});
export type Session = z.infer<typeof SessionSchema>;

export const FlagSchema = z.strictObject({
  id: z.string(),
  ts: z.iso.datetime(),
  exerciseId: z.string(),
  exerciseVersion: z.number().int().positive(),
  given: z.array(z.string()),
  comment: z.string().optional(),
  track: z.literal('grammar'),
});
export type Flag = z.infer<typeof FlagSchema>;

/** Everything needed to continue on another phone; becomes state/phone-snapshot.json. */
export const SnapshotSchema = z.strictObject({
  version: z.literal(1),
  savedAt: z.iso.datetime(),
  deviceId: z.string(),
  settings: SettingsSchema,
  openedLessonIds: z.array(z.string()),
  ruleStates: z.array(RuleStateSchema),
  /** exerciseId → when it was last seen */
  seen: z.record(z.string(), z.iso.datetime()),
  flags: z.array(FlagSchema),
  session: SessionSchema.optional(),
  track: z.literal('grammar'),
});
export type Snapshot = z.infer<typeof SnapshotSchema>;
