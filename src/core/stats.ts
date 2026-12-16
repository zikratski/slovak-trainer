import { nearestFormKey } from './forms';
import { normalize } from './normalize';
import type { Content } from './content';
import type { Attempt, DiagKind } from './schema';
import { missedWords } from './session';

export type Accuracy = { total: number; correct: number; almost: number; wrong: number };

const emptyAccuracy = (): Accuracy => ({ total: 0, correct: 0, almost: 0, wrong: 0 });

function add(accuracy: Accuracy, attempt: Attempt) {
  if (attempt.result === 'postponed') return;
  accuracy.total++;
  if (attempt.result === 'almost') accuracy.almost++;
  else if (attempt.result === 'correct' || attempt.result === 'too_easy_knew') accuracy.correct++;
  else accuracy.wrong++;
}

/** Share of answers without a mistake in the grammar; missing diacritics are not one. */
export const rate = ({ total, wrong }: Accuracy): number => (total ? (total - wrong) / total : 0);

export function accuracyBy(
  attempts: readonly Attempt[],
  keyOf: (attempt: Attempt) => string | undefined,
): Map<string, Accuracy> {
  const result = new Map<string, Accuracy>();
  for (const attempt of attempts) {
    const key = keyOf(attempt);
    if (key === undefined) continue;
    const accuracy = result.get(key) ?? emptyAccuracy();
    add(accuracy, attempt);
    if (accuracy.total > 0) result.set(key, accuracy);
  }
  return result;
}

/** Local calendar day as YYYY-MM-DD. */
export function dayKey(date: Date): string {
  const part = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())}`;
}

/** One entry per day, oldest first, including days without practice. */
export function history(attempts: readonly Attempt[], days: number, now: Date) {
  const byDay = accuracyBy(attempts, (attempt) => dayKey(new Date(attempt.ts)));
  return Array.from({ length: days }, (_, i) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1 - i));
    return { date, accuracy: byDay.get(dayKey(date)) ?? emptyAccuracy() };
  });
}

export type Confusion = {
  kind: DiagKind;
  /** Form keys: what was typed and what was needed. */
  given?: string;
  needed?: string;
  count: number;
};

/** Most frequent confusions, e.g. accusative instead of locative. Unrecognised mistakes say nothing. */
export function confusions(attempts: readonly Attempt[], content: Content): Confusion[] {
  const counts = new Map<string, Confusion>();
  for (const attempt of attempts) {
    const gaps = content.exercises.get(attempt.exerciseId)?.gaps;
    for (const { gap, kind, matchedForm } of attempt.diagnosis ?? []) {
      if (kind === 'unknown') continue;
      const target = gaps?.[gap]?.targets?.[0];
      const forms = target && content.lexicon.get(target.lexemeId)?.forms;
      // Prepared diagnostics carry no form key, so it is looked up from the typed word.
      const given = matchedForm ?? (forms && formOf(forms, attempt.given[gap], target.form));
      const pair = given && target ? { given, needed: target.form } : {};
      const key = [kind, pair.given, pair.needed].join('|');
      const entry = counts.get(key) ?? { kind, ...pair, count: 0 };
      entry.count++;
      counts.set(key, entry);
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count);
}

export type WordErrors = {
  lexemeId: string;
  ruleId: string;
  wrong: number;
  total: number;
  /** The rule goes well with other words, so it is the word that is not linked to the rule yet. */
  ruleKnown: boolean;
};

const KNOWN_RULE = { answers: 5, rate: 0.8 };

/** Words with mistakes, most mistakes first. A correct answer counts for all practised words. */
export function wordErrors(attempts: readonly Attempt[], content: Content): WordErrors[] {
  const words = new Map<string, WordErrors>();
  const rules = new Map<string, Accuracy>();
  for (const attempt of attempts) {
    const exercise = content.exercises.get(attempt.exerciseId);
    if (!exercise || attempt.result === 'postponed') continue;
    const { ruleId } = attempt;
    const rule = rules.get(ruleId) ?? emptyAccuracy();
    add(rule, attempt);
    rules.set(ruleId, rule);
    const missed = missedWords(exercise, attempt);
    for (const lexemeId of new Set([...exercise.lemmas, ...missed])) {
      const key = `${ruleId}|${lexemeId}`;
      const entry =
        words.get(key) ?? { lexemeId, ruleId, wrong: 0, total: 0, ruleKnown: false };
      entry.total++;
      if (missed.includes(lexemeId)) entry.wrong++;
      words.set(key, entry);
    }
  }
  return [...words.values()]
    .filter((word) => word.wrong > 0)
    .map((word) => {
      const rule = rules.get(word.ruleId)!;
      const others = { total: rule.total - word.total, wrong: Math.max(0, rule.wrong - word.wrong) };
      const ruleKnown =
        others.total >= KNOWN_RULE.answers && 1 - others.wrong / others.total >= KNOWN_RULE.rate;
      return { ...word, ruleKnown };
    })
    .sort((a, b) => b.wrong - a.wrong || b.wrong / b.total - a.wrong / a.total);
}

function formOf(forms: Record<string, string>, typed: string | undefined, needed: string) {
  const word = typed && normalize(typed);
  if (!word) return undefined;
  const keys = Object.keys(forms).filter((key) => normalize(forms[key]!) === word);
  return nearestFormKey(keys, needed);
}
