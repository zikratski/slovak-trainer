import { z } from 'zod';
import {
  CurriculumSchema,
  type Exercise,
  ExerciseSchema,
  type Lesson,
  type Lexeme,
  LexemeSchema,
  type ReadingText,
  ReadingTextSchema,
  type Rule,
  RuleSchema,
} from './schema';

/** content/manifest.json: lets the phone download only the files that changed. */
export const ManifestSchema = z.strictObject({
  version: z.literal(1),
  files: z.array(
    z.strictObject({ path: z.string(), sha256: z.string(), bytes: z.number().int() }),
  ),
});
export type Manifest = z.infer<typeof ManifestSchema>;

export type Content = {
  /** topicId → Slovak name */
  topics: ReadonlyMap<string, string>;
  lessons: Lesson[];
  rules: ReadonlyMap<string, Rule>;
  lexicon: ReadonlyMap<string, Lexeme>;
  exercises: ReadonlyMap<string, Exercise>;
  /** Exercises grouped by their main rule. */
  pools: ReadonlyMap<string, Exercise[]>;
  /** Reading texts, in file order. */
  texts: ReadonlyMap<string, ReadingText>;
};

/** Builds the in-memory content. Throws when a file does not fit its schema. */
export function parseContent(files: readonly { path: string; json: unknown }[]): Content {
  const lessons: Lesson[] = [];
  const topics = new Map<string, string>();
  const rules = new Map<string, Rule>();
  const lexicon = new Map<string, Lexeme>();
  const exercises = new Map<string, Exercise>();
  const pools = new Map<string, Exercise[]>();
  const texts = new Map<string, ReadingText>();

  for (const { path, json } of files) {
    if (path === 'curriculum.json') {
      const curriculum = CurriculumSchema.parse(json);
      lessons.push(...curriculum.levels.flatMap((level) => level.lessons));
      for (const topic of curriculum.topics ?? []) topics.set(topic.id, topic.title_sk);
    } else if (path.startsWith('rules/')) {
      const rule = RuleSchema.parse(json);
      rules.set(rule.id, rule);
    } else if (path.startsWith('lexicon/')) {
      for (const lexeme of z.array(LexemeSchema).parse(json)) lexicon.set(lexeme.id, lexeme);
    } else if (path.startsWith('exercises/')) {
      for (const exercise of z.array(ExerciseSchema).parse(json)) {
        exercises.set(exercise.id, exercise);
        const ruleId = exercise.ruleIds[0]!;
        pools.set(ruleId, [...(pools.get(ruleId) ?? []), exercise]);
      }
    } else if (path.startsWith('texts/')) {
      const reading = ReadingTextSchema.parse(json);
      texts.set(reading.id, reading);
    }
  }
  lessons.sort((a, b) => a.order - b.order);
  return { topics, lessons, rules, lexicon, exercises, pools, texts };
}
