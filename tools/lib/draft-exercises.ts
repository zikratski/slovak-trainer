import { formLabel } from '../../src/core/forms';
import { normalize, normalizeLoose, tokenize } from '../../src/core/normalize';
import type { DiagKind, Exercise, ExerciseType, Lexeme } from '../../src/core/schema';

/**
 * Exercises as Claude writes them, one per line. The format is described in
 * .claude/skills/ingest/exercise-format.md. Answers written as "=", typical verb mistakes, the words
 * used and simple explanations are added automatically.
 */
type Diagnostic = Exercise['diagnostics'][number];
type Lexicon = ReadonlyMap<string, Lexeme>;
type Mistake = { answer: string; kind: DiagKind; message: string };

const TYPES: Record<string, { type: ExerciseType; level: Exercise['level'] }> = {
  F: { type: 'form', level: 1 },
  D: { type: 'drill', level: 1 },
  C: { type: 'cloze', level: 2 },
  Q: { type: 'qa', level: 2 },
  K: { type: 'contrast', level: 3 },
  T: { type: 'transform', level: 3 },
  R: { type: 'translate_frame', level: 4 },
  X: { type: 'correct', level: 4 },
};
const KINDS: Record<string, DiagKind> = {
  case: 'wrong_case',
  person: 'wrong_person',
  number: 'wrong_number',
  gender: 'wrong_gender',
  agree: 'agreement',
  cz: 'czech_form',
  ru: 'russian_calque',
  stem: 'stem_change',
  spell: 'spelling',
  other: 'other',
};
const PRONOUNS: Record<string, string> = {
  '1sg': 'ja',
  '2sg': 'ty',
  '3sg': 'on / ona',
  '1pl': 'my',
  '2pl': 'vy',
  '3pl': 'oni / ony',
};
const PRONOUN_LIST: Record<string, string[]> = {
  '1sg': ['ja'],
  '2sg': ['ty'],
  '3sg': ['on', 'ona', 'ono'],
  '1pl': ['my'],
  '2pl': ['vy'],
  '3pl': ['oni', 'ony'],
};
const CZECH_BYT: Record<string, string> = {
  '1sg': 'jsem',
  '2sg': 'jsi',
  '1pl': 'jsme',
  '2pl': 'jste',
  '3pl': 'jsou',
};
const GENDERS = { m: 'mužský', f: 'ženský', n: 'stredný' } as const;
const BY_GENDER = [
  { m: 'on', f: 'ona', n: 'ono' },
  { m: 'jeden', f: 'jedna', n: 'jedno' },
  { m: 'môj', f: 'moja', n: 'moje' },
] as const;

const capital = (text: string) => text.charAt(0).toLocaleUpperCase('sk') + text.slice(1);
const split = (text: string, by: RegExp | string) =>
  text.split(by).map((part) => part.trim()).filter(Boolean);

/** What learners write instead of a present form, the most typical mistakes first. */
function verbMistakes(lexeme: Lexeme, person: string, negative: boolean): Mistake[] {
  const form = (p: string) => lexeme.forms[`pres.${p}`]!;
  const ne = negative && lexeme.id !== 'byť' ? 'ne' : '';
  // "nie som" is two words: the messages name the whole form, the answers replace only "som".
  const right = `${negative && lexeme.id === 'byť' ? 'nie ' : ne}${form(person)}`;
  const { lemma } = lexeme;
  const mistakes: Mistake[] = [];
  const add = (answer: string | undefined, kind: DiagKind, message: string) => {
    if (answer) mistakes.push({ answer: `${ne}${answer}`, kind, message });
  };
  const byClass = (stem: string, endings: Record<string, string>) =>
    endings[person] === undefined ? undefined : stem + endings[person];

  if (lemma === 'byť') {
    add(CZECH_BYT[person], 'czech_form', `„${capital(CZECH_BYT[person] ?? '')}“ je po česky. Po slovensky: ${right}.`);
  } else if (lexeme.vzor === 'študovať') {
    const stem = lemma.slice(0, -'ovať'.length);
    add(
      byClass(stem, { '1sg': 'ovám', '2sg': 'ováš', '3sg': 'ová', '1pl': 'ováme', '2pl': 'ováte', '3pl': 'ovajú' }),
      'other',
      `Slovesá na -ovať majú v prítomnom čase -uj-: ${lemma} → ${right}.`,
    );
    add(
      byClass(stem, { '1sg': 'uju', '3pl': 'ují' }),
      'czech_form',
      `Toto je česká koncovka. Po slovensky je: ${right}.`,
    );
  } else if (lexeme.vzor === 'rozumieť') {
    const stem = lemma.slice(0, -'ieť'.length);
    add(
      byClass(stem, { '1sg': 'ím', '2sg': 'íš', '3sg': 'í', '1pl': 'íme', '2pl': 'íte' }),
      'czech_form',
      `Po česky je tu -í-, po slovensky -ie-: ${right}.`,
    );
    add(byClass(stem, { '3pl': 'ia' }), 'other', `Rozumieť má pre „oni“ koncovku -ejú: ${right}.`);
    add(byClass(stem, { '3pl': 'iejú' }), 'other', `Pre „oni“ je tu -ejú, nie -iejú: ${right}.`);
  } else if (lexeme.vzor === 'hovoriť') {
    const stem = lemma.replace(/(iť|ieť)$/, ''); // hovoriť, but also myslieť
    add(
      byClass(stem, { '1sg': 'iem', '2sg': 'ieš', '3sg': 'ie', '1pl': 'ieme', '2pl': 'iete' }),
      'other',
      `Toto sloveso má v koncovke -í- (-i-), nie -ie-: ${right}.`,
    );
    add(
      byClass(stem, { '3pl': 'ajú' }),
      'other',
      `Koncovku -ajú majú slovesá na -ať. Toto sloveso má -ia: ${right}.`,
    );
  } else if (lexeme.vzor === 'volať') {
    const stem = lemma.slice(0, -'ať'.length);
    if (lemma !== 'mať')
      add(
        byClass(stem, { '1sg': 'ajem', '2sg': 'aješ', '3sg': 'aje', '1pl': 'ajeme', '2pl': 'ajete' }),
        'russian_calque',
        `Toto sloveso nemá v koncovke -aje-. Správne je: ${right}.`,
      );
    add(
      byClass(stem, { '3pl': 'ají' }),
      'czech_form',
      `Koncovka -ají je česká. Po slovensky je -ajú: ${right}.`,
    );
  }

  const others = [
    person === '3sg' ? '3pl' : '3sg',
    person[0] + (person.endsWith('sg') ? 'pl' : 'sg'),
    person === '1sg' ? '2sg' : '1sg',
  ];
  for (const other of new Set(others)) {
    const kind = other[0] === person[0] ? 'wrong_number' : 'wrong_person';
    add(
      form(other),
      kind,
      `„${capital(ne + form(other))}“ je tvar pre „${PRONOUNS[other]}“. Tu treba tvar pre „${PRONOUNS[person]}“: ${right}.`,
    );
  }
  add(lemma, 'other', `Toto je infinitív. Tu treba tvar pre „${PRONOUNS[person]}“: ${right}.`);
  return mistakes;
}

/** on / ona / ono, jeden / jedna / jedno and so on: the two other genders. */
function genderMistakes(lexeme: Lexeme, answer: string): Mistake[] {
  const set = BY_GENDER.find((words) => Object.values<string>(words).includes(normalize(answer)));
  const gender = lexeme.gender;
  if (!set || !gender) return [];
  return (['m', 'f', 'n'] as const)
    .filter((other) => other !== gender)
    .map((other) => ({
      answer: set[other],
      kind: 'wrong_gender',
      message: `„${capital(lexeme.lemma)}“ je ${GENDERS[gender]} rod: ${set[gender]}.`,
    }));
}

/** Words too common to say anything about what an exercise practises. */
const COMMON_WORDS = new Set(['byť', 'a', 'to']);

/** Finds the words of a text in the lexicon; a form shared by several words is left out. */
export function wordIndex(lexicon: Lexicon) {
  const byForm = new Map<string, Set<string>>();
  for (const { id, lemma, forms } of lexicon.values())
    for (const form of [lemma, ...Object.values(forms)])
      byForm.set(normalize(form), (byForm.get(normalize(form)) ?? new Set()).add(id));
  const idsOf = (token: string) => byForm.get(token) ?? byForm.get(token.replace(/^ne/, ''));
  return {
    find: (text: string): string[] => [
      ...new Set(
        tokenize(text).flatMap((token) => {
          const ids = [...(idsOf(token) ?? [])];
          return ids.length === 1 && !COMMON_WORDS.has(ids[0]!) ? ids : [];
        }),
      ),
    ],
    unknown: (text: string): string[] =>
      tokenize(text).filter((token) => /^\p{L}+$/u.test(token) && !idsOf(token)),
  };
}

export const EXERCISE_LINE = /^[FDCQKTRX] ?\|/;
/** Stands for a dropped exercise, so that the others keep their numbers during a review. */
export const DROPPED_LINE = '-';

export function parseDraftExercises(
  text: string,
  lexicon: Lexicon,
  options: { ruleId: string; createdAt: string; firstNumber: number },
): Exercise[] {
  const { ruleId, createdAt } = options;
  const exercises: Exercise[] = [];
  const instructions = new Map<string, string>();
  const macros = new Map<string, { kind: DiagKind; message: string }>();
  let commonTags: string[] = [];
  let number = options.firstNumber;
  const words = wordIndex(lexicon);

  text.normalize('NFC').split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const fail = (message: string) => new Error(`${ruleId}, строка ${index + 1}: ${message}: ${line}`);

    if (line === DROPPED_LINE) {
      number++;
      return;
    }
    if (line.startsWith('%')) {
      commonTags = split(line.slice(1), ',');
      return;
    }
    const instruction = /^@([FDCQKTRX]) (.+)$/.exec(line);
    if (instruction) {
      instructions.set(instruction[1]!, instruction[2]!);
      return;
    }
    const parseKind = (source: string) => {
      const found = /^(\w+): (.+)$/.exec(source);
      const kind = found && KINDS[found[1]!];
      if (!kind) throw fail(`непонятная ошибка «${source}»`);
      return { kind, message: found![2]! };
    };
    const macro = /^\$(\w+) (.+)$/.exec(line);
    if (macro) {
      macros.set(macro[1]!, parseKind(macro[2]!));
      return;
    }

    const [code, textSk, answersField, ...rest] = line.split('|').map((field) => field.trim());
    const kind = TYPES[code!];
    if (!kind || !textSk || !answersField) throw fail('непонятная строка');
    const pronounForms: string[] = [];
    const options_: Record<string, string> = {};
    const mistakes: Diagnostic[] = [];
    let origin: Exercise['origin'] = 'claude';
    for (const field of rest) {
      const option = /^(t|l|c|ru|i|tag|p|r|\?)=\s*(.*)$/.exec(field);
      if (option) options_[option[1]!] = option[2]!;
      else if (field === 'b') origin = 'textbook';
      else {
        const diagnostic = /^(?:(\d):)?(.+?) > (.+)$/.exec(field);
        if (!diagnostic) throw fail(`непонятное поле «${field}»`);
        const name = /^\$(\w+)$/.exec(diagnostic[3]!);
        const meaning = name ? macros.get(name[1]!) : parseKind(diagnostic[3]!);
        if (!meaning) throw fail(`нет сокращения ${diagnostic[3]}`);
        mistakes.push({
          gap: Number(diagnostic[1] ?? 1) - 1,
          answer: diagnostic[2]!,
          kind: meaning.kind,
          message_sk: meaning.message,
        });
      }
    }

    const targetForms = (source: string) => {
      const [negated, id, key] = source.startsWith('ne:') ? source.split(':') : ['', ...source.split(':')];
      const form = lexicon.get(id!)?.forms[key ?? ''];
      if (!form) throw fail(`нет формы ${source}`);
      return `${negated ? (id === 'byť' ? 'nie ' : 'ne') : ''}${form}`;
    };
    const written =
      answersField === '='
        ? (options_.t ?? '').split(';').map((gap) => split(gap, ',').map(targetForms).join(' '))
        : split(answersField, ';');
    const gaps = written.map((gap) => ({ answers: split(gap, ' / ') }));

    // "pracovať:pres.3sg" is a target, "ne:pracovať:pres.3sg" a negated verb, "g:loď" a gender.
    const lemmas: string[] = [];
    const explanations: string[] = [];
    const automatic: Diagnostic[][] = gaps.map(() => []);
    const targets = gaps.map((gap, i) =>
      // Not split() for the gaps: an empty place means a gap without a target.
      split((options_.t ?? '').split(';')[i] ?? '', ',').flatMap((source) => {
        const [mode, id, key] = /^(?:ne|g):/.test(source) ? source.split(':') : ['', ...source.split(':')];
        const lexeme = lexicon.get(id!);
        if (!lexeme) throw fail(`нет слова ${id}`);
        lemmas.push(id!);
        const person = /^pres\.(\d\w\w)$/.exec(key ?? '')?.[1];
        const first = gap.answers[0]!;
        const found = person
          ? verbMistakes(lexeme, person, mode === 'ne')
          : mode === 'g'
            ? genderMistakes(lexeme, first)
            : [];
        const right = person
          ? `${mode === 'ne' && id !== 'byť' ? 'ne' : ''}${lexeme.forms[key!]}`
          : first;
        // "robiť → ja": both "robím" and "ja robím" are right.
        if (person && code === 'F' && first === right)
          pronounForms.push(...PRONOUN_LIST[person]!.map((pronoun) => `${pronoun} ${right}`));
        if (person)
          explanations.push(`${capital(lexeme.lemma)}: ${PRONOUNS[person]} → ${right}.`);
        else if (key && lexeme.forms[key])
          explanations.push(`${capital(lexeme.lemma)} → ${lexeme.forms[key]}: ${formLabel(key)}.`);
        const replace = (wrong: string) => {
          const at = new RegExp(`(?<![\\p{L}])${right}(?![\\p{L}])`, 'iu');
          if (!at.test(first)) throw fail(`в ответе «${first}» нет формы ${right}`);
          const sentence = first.replace(at, wrong);
          return /^\p{Lu}/u.test(first) ? capital(sentence) : sentence;
        };
        if (mode === 'ne' && id === 'byť')
          automatic[i]!.push({
            gap: i,
            answer: first.replace(new RegExp(`nie ${right}`, 'iu'), `ne${right}`),
            kind: 'other',
            message_sk: `Pri slovese byť je „nie“ zvlášť: nie ${right}.`,
          });
        automatic[i]!.push(
          ...found.map((m) => ({ gap: i, answer: replace(m.answer), kind: m.kind, message_sk: m.message })),
        );
        return key && (mode === '' || id === 'byť') ? [{ lexemeId: id!, form: key }] : [];
      }),
    );
    gaps[0]!.answers.push(...pronounForms.filter((form) => !gaps[0]!.answers.includes(form)));
    lemmas.push(...split(options_.l ?? '', ','));
    lemmas.push(...words.find([textSk, ...gaps.map((gap) => gap.answers[0]!)].join(' ')));
    for (const id of lemmas) if (!lexicon.has(id)) throw fail(`нет слова ${id}`);

    const tags = [...new Set([...commonTags, ...split(options_.tag ?? '', ',')])];
    const same = tags.includes('strict') ? normalize : normalizeLoose;
    const perGap = gaps.length === 1 ? 5 : gaps.length === 2 ? 3 : 2;
    const diagnostics = gaps.flatMap((gap, i) => {
      const seen = new Set(gap.answers.map(same));
      return [...mistakes.filter((m) => m.gap === i), ...automatic[i]!]
        .filter((m) => !seen.has(same(m.answer)) && seen.add(same(m.answer)))
        .slice(0, perGap);
    });
    if (mistakes.some((m) => m.gap >= gaps.length)) throw fail('ошибка для лишнего пропуска');

    const instructionSk = options_.i ?? instructions.get(code!);
    const explanation = options_['?'] ?? explanations.join(' ');
    if (!instructionSk) throw fail('нет инструкции');
    if (!explanation) throw fail('нет объяснения');
    exercises.push({
      id: `${ruleId}-${String(number++).padStart(3, '0')}`,
      ruleIds: [ruleId, ...split(options_.r ?? '', ',')],
      ...kind,
      prompt: {
        instruction_sk: instructionSk,
        text_sk: textSk,
        ...(options_.ru && { ru: options_.ru }),
        ...(options_.c && { cue: options_.c }),
        ...(code === 'X' && { prefill: options_.p ?? textSk }),
      },
      gaps: gaps.map((gap, i) => ({
        ...gap,
        ...(targets[i]!.length > 0 && { targets: targets[i] }),
      })),
      diagnostics,
      explanation_sk: explanation,
      lemmas: [...new Set(lemmas)],
      origin,
      tags,
      createdAt,
      version: 1,
      status: 'active',
      track: 'grammar',
    });
  });
  return exercises;
}
