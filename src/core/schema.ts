import { z } from 'zod';

/** Every entity carries a track, so vocabulary, reading etc. can be added later. */
const track = z.literal('grammar');
const id = z.string().regex(/^[\p{L}\p{N}][\p{L}\p{N}._-]*$/u, 'недопустимый id');
const text = z.string().trim().min(1);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}(T[\d:.]+Z)?$/, 'нужна дата ISO');

export const LessonSchema = z.strictObject({
  id,
  order: z.number().int().positive(),
  title_sk: text,
  textbookId: id.optional(),
  textbookPages: z.array(z.number().int().positive()),
  ruleIds: z.array(id),
  lexiconIds: z.array(id),
  track,
});

export const CurriculumSchema = z.strictObject({
  textbooks: z.array(z.strictObject({ id, title: text })),
  /** Names of the rule topics (Rule.topicId). */
  topics: z.array(z.strictObject({ id, title_sk: text })).optional(),
  levels: z.array(z.strictObject({ id, lessons: z.array(LessonSchema) })),
  track,
});

export const RuleSchema = z.strictObject({
  id,
  topicId: id,
  title_sk: text,
  explanation_sk: text,
  table: z
    .strictObject({ caption_sk: text, header: z.array(text), rows: z.array(z.array(text)) })
    .optional(),
  examples: z.array(z.strictObject({ sk: text, note_sk: text.optional() })).min(1),
  exceptions_sk: z.array(text).optional(),
  lessonId: id,
  prerequisites: z.array(id),
  confusableWith: z.array(
    z.strictObject({
      ruleId: id.optional(),
      kind: z.enum(['case', 'person', 'number', 'aspect', 'czech', 'russian', 'other']),
      note_sk: text,
    }),
  ),
  source: z.strictObject({
    origin: z.enum(['textbook', 'claude']),
    pages: z.array(z.number().int().positive()).optional(),
  }),
  status: z.enum(['draft', 'confirmed']),
  version: z.number().int().positive(),
  track,
});

export const LexemeSchema = z.strictObject({
  id,
  lemma: text,
  pos: z.enum(['noun', 'adj', 'verb', 'pron', 'num', 'other']),
  gender: z.enum(['m', 'f', 'n']).optional(),
  animate: z.boolean().optional(),
  vzor: text.optional(),
  aspect: z.enum(['ipf', 'pf']).optional(),
  aspectPair: id.optional(),
  gloss_ru: text,
  /** Keys are described in forms.ts: 'lok.sg', 'pres.1sg', 'past.m.sg'… */
  forms: z.record(z.string(), text),
  lessonId: id,
  verified: z.boolean(),
  track,
});

export const DiagKindSchema = z.enum([
  'wrong_case',
  'wrong_person',
  'wrong_number',
  'wrong_gender',
  'agreement',
  'czech_form',
  'russian_calque',
  'stem_change',
  'spelling',
  'other',
]);

export const ExerciseTypeSchema = z.enum([
  'form',
  'cloze',
  'qa',
  'contrast',
  'transform',
  'translate_frame',
  'correct',
  'drill',
]);

export const LevelSchema = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]);

export const ExerciseSchema = z.strictObject({
  id,
  /** [main rule, ...secondary rules] */
  ruleIds: z.array(id).min(1),
  type: ExerciseTypeSchema,
  level: LevelSchema,
  prompt: z.strictObject({
    instruction_sk: text,
    text_sk: text,
    ru: text.optional(),
    cue: text.optional(),
    prefill: text.optional(),
  }),
  gaps: z
    .array(
      z.strictObject({
        answers: z.array(text).min(1),
        targets: z.array(z.strictObject({ lexemeId: id, form: text })).optional(),
      }),
    )
    .min(1),
  diagnostics: z.array(
    z.strictObject({
      gap: z.number().int().nonnegative(),
      answer: text,
      kind: DiagKindSchema,
      message_sk: text,
      confusedRuleId: id.optional(),
    }),
  ),
  explanation_sk: text,
  /** Lexeme ids of the practised words. */
  lemmas: z.array(id),
  origin: z.enum(['textbook', 'claude', 'replenish']),
  tags: z.array(text),
  createdAt: isoDate,
  version: z.number().int().positive(),
  status: z.enum(['active', 'disabled']),
  track,
});

export const AttemptSchema = z.strictObject({
  id: text,
  ts: z.iso.datetime(),
  sessionId: text,
  exerciseId: id,
  exerciseVersion: z.number().int().positive(),
  ruleId: id,
  level: LevelSchema,
  given: z.array(z.string()),
  result: z.enum(['correct', 'almost', 'wrong', 'too_easy_knew', 'too_easy_didnt', 'postponed']),
  rating: LevelSchema.optional(),
  diagnosis: z
    .array(
      z.strictObject({
        gap: z.number().int().nonnegative(),
        kind: z.union([DiagKindSchema, z.literal('unknown')]),
        matchedForm: z.string().optional(),
      }),
    )
    .optional(),
  hintUsed: z.boolean(),
  /** Typed wrong by accident: counts as correct, `given` keeps what was typed. */
  slip: z.literal(true).optional(),
  /** Misread the task but knew the grammar: counts as correct, like a slip. */
  misread: z.literal(true).optional(),
  /** How a correct answer felt, also when it did not count for FSRS. */
  felt: z.enum(['hard', 'easy']).optional(),
  track,
});

// ---------- reading ----------

const readingTrack = z.literal('reading');
const questionBase = { id, explanation_sk: text.optional() };

/** Questions are checked by the app without AI, so each has a fixed answer. */
export const ReadingQuestionSchema = z.discriminatedUnion('type', [
  z.strictObject({
    ...questionBase,
    type: z.literal('choice'),
    question_sk: text,
    options: z.array(text).min(2),
    /** Index of the right option. */
    answer: z.number().int().nonnegative(),
  }),
  z.strictObject({
    ...questionBase,
    type: z.literal('truefalse'),
    statement_sk: text,
    answer: z.boolean(),
  }),
  z.strictObject({
    ...questionBase,
    type: z.literal('short'),
    question_sk: text,
    /** All accepted answers of 1–3 words. */
    answers: z.array(text).min(1),
  }),
]);

export const ReadingTextSchema = z.strictObject({
  id,
  title_sk: text,
  /** CEFR level of the language: A1, A2… */
  level: z.enum(['A1', 'A2', 'B1', 'B2', 'C1']),
  /** The textbook lesson the text builds on, if any. */
  lessonId: id.optional(),
  topic_sk: text.optional(),
  source: z.enum(['textbook', 'free']),
  /** Paragraphs separated by an empty line. */
  body_sk: text,
  questions: z.array(ReadingQuestionSchema).min(1),
  createdAt: isoDate,
  version: z.number().int().positive(),
  status: z.enum(['active', 'disabled']),
  track: readingTrack,
});

/** One answer to a reading question. Only for statistics: texts are not repeated. */
export const ReadingAnswerSchema = z.strictObject({
  id: text,
  ts: z.iso.datetime(),
  textId: id,
  textVersion: z.number().int().positive(),
  questionId: id,
  questionType: z.enum(['choice', 'truefalse', 'short']),
  given: z.string(),
  correct: z.boolean(),
  track: readingTrack,
});

export type ReadingQuestion = z.infer<typeof ReadingQuestionSchema>;
export type ReadingText = z.infer<typeof ReadingTextSchema>;
export type ReadingAnswer = z.infer<typeof ReadingAnswerSchema>;
export type Lesson = z.infer<typeof LessonSchema>;
export type Curriculum = z.infer<typeof CurriculumSchema>;
export type Rule = z.infer<typeof RuleSchema>;
export type Lexeme = z.infer<typeof LexemeSchema>;
export type DiagKind = z.infer<typeof DiagKindSchema>;
export type ExerciseType = z.infer<typeof ExerciseTypeSchema>;
export type Exercise = z.infer<typeof ExerciseSchema>;
export type Attempt = z.infer<typeof AttemptSchema>;
