import { execFileSync } from 'node:child_process';
import { type Exercise, ExerciseSchema } from '../../src/core/schema';

/** Exercises of a rule in the last commit of the data repository: the phone may already have them. */
export function publishedExercises(dataDir: string, ruleId: string): Exercise[] {
  const file = `content/exercises/${ruleId}.json`;
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: dataDir, encoding: 'utf8', maxBuffer: 1 << 26 });
  if (!git('ls-tree', '--name-only', 'HEAD', file).trim()) return [];
  return ExerciseSchema.array().parse(JSON.parse(git('show', `HEAD:${file}`)));
}

/** The number the first new exercise of the rule gets. */
export const firstNewNumber = (published: readonly Exercise[]): number =>
  1 + Math.max(0, ...published.map(({ id }) => Number(/-(\d+)$/.exec(id)?.[1] ?? 0)));
