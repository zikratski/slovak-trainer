import type { DiagKind, Lexeme } from './schema';

/**
 * Form keys used in Lexeme.forms:
 *   nouns       nom.sg … ins.pl
 *   adjectives  nom.sg.m … ins.pl.f  (ma = masculine animate, mi = inanimate)
 *   verbs       inf, pres.1sg … pres.3pl, past.m.sg, past.pl, imp.2sg …
 */
export const CASES = ['nom', 'gen', 'dat', 'aku', 'lok', 'ins'] as const;
export const NUMBERS = ['sg', 'pl'] as const;
const GENDERS = ['m', 'ma', 'mi', 'f', 'n'] as const;
const MOODS = ['inf', 'pres', 'past', 'fut', 'imp'] as const;
const PERSONS = ['1', '2', '3'] as const;

type Features = {
  case?: (typeof CASES)[number];
  number?: (typeof NUMBERS)[number];
  gender?: (typeof GENDERS)[number];
  mood?: (typeof MOODS)[number];
  person?: (typeof PERSONS)[number];
};

const includes = <T extends string>(list: readonly T[], value: string): value is T =>
  (list as readonly string[]).includes(value);

/** Returns undefined when the key is not a valid form key. */
export function parseFormKey(key: string): Features | undefined {
  const features: Features = {};
  for (const part of key.split('.')) {
    const finite = /^([123])(sg|pl)$/.exec(part);
    if (finite) {
      features.person = finite[1] as Features['person'];
      features.number = finite[2] as Features['number'];
    } else if (includes(CASES, part)) features.case = part;
    else if (includes(NUMBERS, part)) features.number = part;
    else if (includes(GENDERS, part)) features.gender = part;
    else if (includes(MOODS, part)) features.mood = part;
    else return undefined;
  }
  return features;
}

/** Keys a complete paradigm must contain. Nouns may exist in one number only. */
export function missingForms(lexeme: Lexeme): string[] {
  const missing = (keys: string[]) => keys.filter((key) => !(key in lexeme.forms));
  if (lexeme.pos === 'noun') {
    const byNumber = NUMBERS.map((number) => missing(CASES.map((c) => `${c}.${number}`)));
    const started = byNumber.filter((keys) => keys.length < CASES.length);
    return started.length > 0 ? started.flat() : byNumber[0]!;
  }
  if (lexeme.pos === 'verb') {
    const finite = NUMBERS.flatMap((number) => PERSONS.map((person) => `pres.${person}${number}`));
    return missing(lexeme.aspect === 'pf' ? ['inf'] : ['inf', ...finite]);
  }
  return [];
}

const CASE_SK: Record<(typeof CASES)[number], string> = {
  nom: 'nominatív',
  gen: 'genitív',
  dat: 'datív',
  aku: 'akuzatív',
  lok: 'lokál',
  ins: 'inštrumentál',
};
const NUMBER_SK = { sg: 'singulár', pl: 'plurál' } as const;
const GENDER_SK = {
  m: 'mužský rod',
  ma: 'mužský životný rod',
  mi: 'mužský neživotný rod',
  f: 'ženský rod',
  n: 'stredný rod',
} as const;
const MOOD_SK = {
  inf: 'infinitív',
  pres: 'prítomný čas',
  past: 'minulý čas',
  fut: 'budúci čas',
  imp: 'imperatív',
} as const;
const PRONOUN_SK: Record<string, string> = {
  '1sg': 'ja',
  '2sg': 'ty',
  '3sg': 'on / ona',
  '1pl': 'my',
  '2pl': 'vy',
  '3pl': 'oni / ony',
};

function distance(a: Features, b: Features): number {
  const keys = ['case', 'number', 'gender', 'mood', 'person'] as const;
  return keys.filter((key) => a[key] !== b[key]).length;
}

/**
 * One surface form often fills several cells (ženy = gen.sg, nom.pl…): take the nearest one.
 * On a tie the dative loses to the locative (škole), which learners meet first and use more.
 */
export function nearestFormKey(candidates: string[], expectedKey: string): string | undefined {
  const expected = parseFormKey(expectedKey);
  if (!expected) return candidates[0];
  const score = (key: string) => {
    const features = parseFormKey(key) ?? {};
    return distance(features, expected) + (features.case === 'dat' ? 0.5 : 0);
  };
  return candidates.reduce<string | undefined>(
    (best, key) => (best === undefined || score(key) < score(best) ? key : best),
    undefined,
  );
}

export function compareForms(
  givenKey: string,
  expectedKey: string,
): { kind: DiagKind; message_sk: string } {
  const given = parseFormKey(givenKey) ?? {};
  const expected = parseFormKey(expectedKey) ?? {};
  const message = (a: string, b: string) => `Toto je ${a}. Tu treba ${b}.`;

  if (given.mood !== expected.mood) {
    const label = (f: Features) =>
      f.mood === 'pres' && f.person
        ? `tvar pre „${PRONOUN_SK[`${f.person}${f.number}`]}“`
        : f.mood
          ? MOOD_SK[f.mood]
          : 'iný tvar';
    return { kind: 'other', message_sk: message(label(given), label(expected)) };
  }
  if (given.person !== expected.person || (given.person && given.number !== expected.number)) {
    const label = (f: Features) => `tvar pre „${PRONOUN_SK[`${f.person}${f.number}`] ?? '?'}“`;
    return {
      kind: given.person !== expected.person ? 'wrong_person' : 'wrong_number',
      message_sk: message(label(given), label(expected)),
    };
  }
  if (given.case && expected.case && given.case !== expected.case) {
    const label = (f: Features) =>
      given.number !== expected.number && f.number
        ? `${CASE_SK[f.case!]} (${NUMBER_SK[f.number]})`
        : CASE_SK[f.case!];
    return { kind: 'wrong_case', message_sk: message(label(given), label(expected)) };
  }
  if (given.number && expected.number && given.number !== expected.number) {
    return {
      kind: 'wrong_number',
      message_sk: message(NUMBER_SK[given.number], NUMBER_SK[expected.number]),
    };
  }
  if (given.gender && expected.gender && given.gender !== expected.gender) {
    return {
      kind: 'wrong_gender',
      message_sk: message(GENDER_SK[given.gender], GENDER_SK[expected.gender]),
    };
  }
  return { kind: 'other', message_sk: 'Toto je iný tvar toho istého slova.' };
}

/** Short Slovak name of a form key for statistics: 'aku.sg' → 'akuzatív', 'pres.1pl' → 'my'. */
export function formLabel(key: string): string {
  const { case: kase, number, gender, mood, person } = parseFormKey(key) ?? {};
  if (person) return `„${PRONOUN_SK[`${person}${number}`]}“`;
  const parts = [
    mood && MOOD_SK[mood],
    kase && CASE_SK[kase],
    number === 'pl' && NUMBER_SK.pl,
    gender && GENDER_SK[gender],
  ].filter(Boolean);
  return parts.join(', ') || key;
}
