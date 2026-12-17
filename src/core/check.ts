import { hasCzechLetters, isCzechForm } from './czech';
import { type Diff, diffChars, diffWords } from './diff';
import { compareForms, nearestFormKey } from './forms';
import { normalize, normalizeLoose, stripDiacritics, tokenize } from './normalize';
import type { DiagKind, Exercise, Lexeme } from './schema';

export type Lexicon = ReadonlyMap<string, Lexeme>;
export type Outcome = 'correct' | 'almost' | 'wrong';

/** A letter whose diacritics differ; index points into the normalised expected answer. */
export type DiacriticMark = { index: number; given: string; expected: string };

export type Diagnosis = {
  kind: DiagKind | 'unknown';
  message_sk?: string;
  matchedForm?: string;
  confusedRuleId?: string;
};

export type GapResult = {
  gap: number;
  result: Outcome;
  /** The accepted answer closest to what was typed. */
  expected: string;
  marks?: DiacriticMark[];
  diagnosis?: Diagnosis;
  diff?: Diff;
};

export type CheckResult = { result: Outcome; gaps: GapResult[] };

/** Tag of exercises about spelling: sud and súd are different words, not an almost correct answer. */
export const STRICT_TAG = 'strict';

const CZECH_MESSAGE = 'Toto vyzerá ako čeština. Po slovensky je to inak.';
const STRICT_MESSAGE = 'Pozor na znamienka. Tu menia slovo alebo jeho výslovnosť.';
const SEVERITY: Record<Outcome, number> = { correct: 0, almost: 1, wrong: 2 };

/** Checks every gap on its own; the exercise gets the worst of the gap results. */
export function check(exercise: Exercise, given: readonly string[], lexicon: Lexicon): CheckResult {
  const gaps = exercise.gaps.map((_, gap) => checkGap(exercise, gap, given[gap] ?? '', lexicon));
  const result = gaps.reduce<Outcome>(
    (worst, { result: r }) => (SEVERITY[r] > SEVERITY[worst] ? r : worst),
    'correct',
  );
  return { result, gaps };
}

function checkGap(exercise: Exercise, gap: number, raw: string, lexicon: Lexicon): GapResult {
  const { answers } = exercise.gaps[gap]!;
  const strict = exercise.tags.includes(STRICT_TAG);
  const given = normalize(raw);

  const exact = answers.find((answer) => normalize(answer) === given);
  if (exact !== undefined) return { gap, result: 'correct', expected: exact };

  // ě, ř, ů are not "missing diacritics": mestě must not pass as almost correct meste.
  const czechLetters = hasCzechLetters(given);
  if (!czechLetters && !strict) {
    const loose = answers.find((answer) => normalizeLoose(answer) === stripDiacritics(given));
    if (loose !== undefined) {
      const marks = diacriticMarks(given, normalize(loose));
      return { gap, result: 'almost', expected: loose, marks };
    }
  }

  const expected = closestAnswer(answers, given);
  const wrong = (diagnosis: Diagnosis, diff: Diff): GapResult => ({
    gap,
    result: 'wrong',
    expected,
    diagnosis,
    diff,
  });
  const charDiff = () => diffChars(given, normalize(expected));

  if (given === '') return wrong({ kind: 'other', message_sk: 'Chýba odpoveď.' }, charDiff());

  const prepared = findDiagnostic(exercise, gap, given);
  if (prepared) return wrong(prepared, charDiff());
  if (strict && normalizeLoose(expected) === stripDiacritics(given))
    return wrong({ kind: 'spelling', message_sk: STRICT_MESSAGE }, charDiff());

  const givenTokens = tokenize(given);
  const expectedTokens = tokenize(expected);
  const differing = differingPositions(givenTokens, expectedTokens);
  if (differing?.length === 1) {
    const givenToken = givenTokens[differing[0]!]!;
    const expectedToken = expectedTokens[differing[0]!]!;
    const diagnosis =
      findDiagnostic(exercise, gap, givenToken) ??
      (hasCzechLetters(givenToken)
        ? undefined
        : matchParadigm(exercise, gap, givenToken, expectedToken, lexicon)) ??
      czechDiagnosis(givenToken, expectedToken) ?? { kind: 'unknown' as const };
    return wrong(diagnosis, charDiff());
  }

  return wrong(
    czechLetters ? { kind: 'czech_form', message_sk: CZECH_MESSAGE } : { kind: 'unknown' },
    diffWords(givenTokens, expectedTokens),
  );
}

/** Letters line up one to one, because both strings are equal without diacritics. */
function diacriticMarks(given: string, expected: string): DiacriticMark[] {
  const typed = [...given];
  return [...expected].flatMap((letter, index) =>
    letter === typed[index] ? [] : [{ index, given: typed[index]!, expected: letter }],
  );
}

function findDiagnostic(exercise: Exercise, gap: number, given: string): Diagnosis | undefined {
  const entries = exercise.diagnostics.filter((entry) => entry.gap === gap);
  const entry =
    entries.find((e) => normalize(e.answer) === given) ??
    (hasCzechLetters(given) || exercise.tags.includes(STRICT_TAG)
      ? undefined
      : entries.find((e) => normalizeLoose(e.answer) === stripDiacritics(given)));
  return (
    entry && {
      kind: entry.kind,
      message_sk: entry.message_sk,
      ...(entry.confusedRuleId && { confusedRuleId: entry.confusedRuleId }),
    }
  );
}

/** Positions that differ in more than diacritics; undefined when the word counts differ. */
function differingPositions(given: string[], expected: string[]): number[] | undefined {
  if (given.length !== expected.length) return undefined;
  return given.flatMap((token, i) =>
    token === expected[i] ||
    (!hasCzechLetters(token) && stripDiacritics(token) === stripDiacritics(expected[i]!))
      ? []
      : [i],
  );
}

function closestAnswer(answers: readonly string[], given: string): string {
  const tokens = tokenize(given);
  const cost = (answer: string) => {
    const expected = tokenize(answer);
    return (
      differingPositions(tokens, expected)?.length ??
      diffWords(tokens, expected).segments.reduce(
        (sum, s) => (s.type === 'same' ? sum : sum + s.text.split(' ').length),
        0,
      )
    );
  };
  return answers.reduce((best, answer) => (cost(answer) < cost(best) ? answer : best));
}

function matchParadigm(
  exercise: Exercise,
  gap: number,
  given: string,
  expected: string,
  lexicon: Lexicon,
): Diagnosis | undefined {
  for (const target of exercise.gaps[gap]!.targets ?? []) {
    const forms = lexicon.get(target.lexemeId)?.forms;
    if (!forms || normalize(forms[target.form] ?? '') !== expected) continue;
    const keys = (same: (form: string) => boolean) =>
      Object.keys(forms).filter((key) => same(forms[key]!));
    const strict = keys((form) => normalize(form) === given);
    const found =
      strict.length > 0 ? strict : keys((form) => normalizeLoose(form) === stripDiacritics(given));
    const matchedForm = nearestFormKey(found, target.form);
    if (matchedForm) return { ...compareForms(matchedForm, target.form), matchedForm };
  }
  return undefined;
}

function czechDiagnosis(given: string, expected: string): Diagnosis | undefined {
  return isCzechForm(given, expected)
    ? { kind: 'czech_form', message_sk: CZECH_MESSAGE }
    : undefined;
}
