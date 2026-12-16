import type { Curriculum, Exercise, Lexeme, Rule } from '../src/core/schema';
import type { ContentFile } from '../src/core/validate';

export const skola: Lexeme = {
  id: 'škola',
  lemma: 'škola',
  pos: 'noun',
  gender: 'f',
  vzor: 'žena',
  gloss_ru: 'школа',
  forms: {
    'nom.sg': 'škola', 'gen.sg': 'školy', 'dat.sg': 'škole',
    'aku.sg': 'školu', 'lok.sg': 'škole', 'ins.sg': 'školou',
    'nom.pl': 'školy', 'gen.pl': 'škôl', 'dat.pl': 'školám',
    'aku.pl': 'školy', 'lok.pl': 'školách', 'ins.pl': 'školami',
  },
  lessonId: 'A1-L01',
  verified: true,
  track: 'grammar',
};

export const volat: Lexeme = {
  id: 'volať',
  lemma: 'volať',
  pos: 'verb',
  aspect: 'ipf',
  gloss_ru: 'звать, звонить',
  forms: {
    inf: 'volať',
    'pres.1sg': 'volám', 'pres.2sg': 'voláš', 'pres.3sg': 'volá',
    'pres.1pl': 'voláme', 'pres.2pl': 'voláte', 'pres.3pl': 'volajú',
  },
  lessonId: 'A1-L01',
  verified: true,
  track: 'grammar',
};

export const lexicon = new Map([skola, volat].map((lexeme) => [lexeme.id, lexeme]));

export function exercise(overrides: Partial<Exercise> = {}): Exercise {
  return {
    id: 'lok-001',
    ruleIds: ['lok'],
    type: 'cloze',
    level: 2,
    prompt: { instruction_sk: 'Doplň slovo.', text_sk: 'Som v ___.', cue: 'škola' },
    gaps: [{ answers: ['škole'], targets: [{ lexemeId: 'škola', form: 'lok.sg' }] }],
    diagnostics: [
      { gap: 0, answer: 'školu', kind: 'wrong_case', message_sk: 'Školu je akuzatív.' },
      { gap: 0, answer: 'školi', kind: 'other', message_sk: 'Tu je koncovka -e.' },
    ],
    explanation_sk: 'Kde? V škole.',
    lemmas: ['škola'],
    origin: 'claude',
    tags: [],
    createdAt: '2026-01-01',
    version: 1,
    status: 'active',
    track: 'grammar',
    ...overrides,
  };
}

export const sentence = (
  answers: string[],
  targets: { lexemeId: string; form: string }[] = [],
  overrides: Partial<Exercise> = {},
): Exercise =>
  exercise({
    type: 'transform',
    level: 3,
    prompt: { instruction_sk: 'Zmeň vetu.', text_sk: 'Idem do práce.' },
    gaps: [{ answers, targets }],
    diagnostics: [],
    ...overrides,
  });

const rule: Rule = {
  id: 'lok',
  topicId: 'case.lokal',
  title_sk: 'Lokál',
  explanation_sk: 'Kde? V škole.',
  examples: [{ sk: 'Som v škole.' }],
  lessonId: 'A1-L01',
  prerequisites: [],
  confusableWith: [],
  source: { origin: 'claude' },
  status: 'confirmed',
  version: 1,
  track: 'grammar',
};

const curriculum: Curriculum = {
  textbooks: [],
  topics: [{ id: 'case.lokal', title_sk: 'Lokál' }],
  levels: [
    {
      id: 'A1',
      lessons: [
        {
          id: 'A1-L01',
          order: 1,
          title_sk: 'Prvá lekcia',
          textbookPages: [],
          ruleIds: ['lok'],
          lexiconIds: ['škola', 'volať'],
          track: 'grammar',
        },
        {
          id: 'A1-L02',
          order: 2,
          title_sk: 'Druhá lekcia',
          textbookPages: [],
          ruleIds: [],
          lexiconIds: [],
          track: 'grammar',
        },
      ],
    },
  ],
  track: 'grammar',
};

export type Content = {
  curriculum: Curriculum;
  rules: Rule[];
  lexemes: Lexeme[];
  exercises: Exercise[];
};

/** Valid content; tests break one thing at a time. */
export const content = (): Content =>
  structuredClone({
    curriculum,
    rules: [rule],
    lexemes: [skola, volat],
    exercises: [
      exercise({
        diagnostics: [
          ...exercise().diagnostics,
          { gap: 0, answer: 'škola', kind: 'wrong_case', message_sk: 'Škola je nominatív.' },
        ],
      }),
    ],
  });

export function toFiles({ curriculum, rules, lexemes, exercises }: Content): ContentFile[] {
  const file = (path: string, json: unknown) => ({ path, bytes: 100, json });
  return [
    file('curriculum.json', curriculum),
    ...rules.map((r) => file(`rules/${r.id}.json`, r)),
    file('lexicon/A1-L01.json', lexemes),
    file('exercises/lok.json', exercises),
  ];
}
