import { describe, expect, it } from 'vitest';
import { validateContent } from '../src/core/validate';
import { type Content, content, toFiles } from './fixtures';

/** The sample has a single exercise, so the warning about missing levels is left out here. */
const COVERAGE = /нет заданий уровня/;

function issuesAfter(change: (c: Content) => void) {
  const c = content();
  change(c);
  return validateContent(toFiles(c)).filter((issue) => !COVERAGE.test(issue.message));
}

it('accepts valid content', () => {
  expect(issuesAfter(() => {})).toEqual([]);
});

it('warns when a confirmed rule does not have exercises of every level', () => {
  const coverage = (status: 'draft' | 'confirmed') => {
    const c = content();
    c.rules[0]!.status = status;
    return validateContent(toFiles(c)).filter((issue) => COVERAGE.test(issue.message));
  };
  expect(coverage('confirmed')).toMatchObject([
    { severity: 'warning', id: 'lok', message: 'нет заданий уровня 1, 3, 4' },
  ]);
  expect(coverage('draft')).toEqual([]);
});

describe('errors', () => {
  const cases: [string, RegExp, (c: Content) => void][] = [
    ['schema violation', /^схема: level/, (c) => void (c.exercises[0]!.level = 7 as never)],
    ['unknown field', /^схема/, (c) => void Object.assign(c.rules[0]!, { titel: 'x' })],
    ['duplicate id', /id повторяется/, (c) => {
      const copy = structuredClone(c.exercises[0]!);
      copy.prompt.text_sk = 'Sme v ___.';
      c.exercises.push(copy);
    }],
    ['duplicate prompt', /дубликат задания lok-001/, (c) => {
      const copy = structuredClone(c.exercises[0]!);
      copy.id = 'lok-002';
      copy.prompt.text_sk = 'som  v ___';
      c.exercises.push(copy);
    }],
    ['unknown rule', /нет правила nic/, (c) => void c.exercises[0]!.ruleIds.push('nic')],
    ['unknown prerequisite', /нет правила nic/, (c) => void c.rules[0]!.prerequisites.push('nic')],
    ['unknown lesson', /нет урока A1-L99/, (c) => void (c.rules[0]!.lessonId = 'A1-L99')],
    ['rule missing in the curriculum', /не содержит это правило/, (c) =>
      void (c.curriculum.levels[0]!.lessons[0]!.ruleIds = [])],
    ['unknown lexeme', /нет слова nic/, (c) =>
      void (c.exercises[0]!.gaps[0]!.targets![0]!.lexemeId = 'nic')],
    ['unknown form', /нет формы lok\.xx/, (c) =>
      void (c.exercises[0]!.gaps[0]!.targets![0]!.form = 'lok.xx')],
    ['target form missing in an answer', /нет формы škole/, (c) =>
      void c.exercises[0]!.gaps[0]!.answers.push('školou')],
    ['unverified word in a confirmed rule', /не подтверждено/, (c) =>
      void (c.lexemes[0]!.verified = false)],
    ['diagnosis equal to the answer without diacritics', /совпадает с правильным/, (c) =>
      void (c.exercises[0]!.diagnostics[0]!.answer = 'Skole')],
    ['diagnosis for a missing gap', /несуществующего пропуска 3/, (c) =>
      void (c.exercises[0]!.diagnostics[0]!.gap = 3)],
    ['Czech letter', /чешская буква/, (c) =>
      void (c.exercises[0]!.explanation_sk = 'Kde? Ve škole, ve městě.')],
    ['Cyrillic look-alike', /кириллица/, (c) =>
      void (c.rules[0]!.title_sk = 'Lokаl')],
    ['translate_frame without ru', /нет русской фразы/, (c) =>
      void Object.assign(c.exercises[0]!, { type: 'translate_frame', level: 4 })],
    ['correct without prefill', /нет исходного предложения/, (c) =>
      void Object.assign(c.exercises[0]!, {
        type: 'correct', level: 4, prompt: { instruction_sk: 'Oprav.', text_sk: 'Som v školu.' },
      })],
    ['gap count', /пропусков в тексте 2, а ответов 1/, (c) =>
      void (c.exercises[0]!.prompt.text_sk = 'Som v ___ a ___.')],
    ['level does not fit the type', /должен быть уровня 2/, (c) =>
      void (c.exercises[0]!.level = 3)],
    ['two diagnoses for one answer', /диагностика «školu» не срабатывает/, (c) =>
      void c.exercises[0]!.diagnostics.push({
        gap: 0, answer: 'školu', kind: 'other', message_sk: 'Iná správa.',
      })],
    ['incomplete paradigm', /неполная парадигма, нет: gen\.pl/, (c) =>
      void delete c.lexemes[0]!.forms['gen.pl']],
    ['unknown form key', /непонятный ключ формы lokal/, (c) =>
      void (c.lexemes[0]!.forms.lokal = 'škole')],
    ['lemma differs from the base form', /не равна начальной форме/, (c) =>
      void (c.lexemes[0]!.lemma = 'školy')],
  ];

  it.each(cases)('%s', (_name, message, change) => {
    const errors = issuesAfter(change).filter((issue) => issue.severity === 'error');
    expect(errors.map((issue) => issue.message)).toContainEqual(expect.stringMatching(message));
  });

  it('missing curriculum, unknown file, big file, wrong file name', () => {
    const files = toFiles(content())
      .filter((file) => file.path !== 'curriculum.json')
      .map((file) => (file.path === 'rules/lok.json' ? { ...file, path: 'rules/x.json' } : file));
    files.push({ path: 'poznamky.json', bytes: 2_000_000, json: {} });
    const messages = validateContent(files).map((issue) => issue.message);
    for (const expected of ['файла нет', 'неизвестный файл', 'файл больше 1 МБ'])
      expect(messages).toContain(expected);
    expect(messages).toContain('имя файла не совпадает с id правила');
  });
});

describe('not errors', () => {
  const severities = (change: (c: Content) => void) => issuesAfter(change).map((i) => i.severity);

  it('allows Czech letters in a czech_form diagnosis', () => {
    expect(
      severities((c) => {
        c.exercises[0]!.diagnostics[0] = {
          gap: 0, answer: 'školům', kind: 'czech_form', message_sk: 'Toto je po česky.',
        };
      }),
    ).toEqual([]);
  });

  it('allows the prompt of a disabled exercise to be reused', () => {
    expect(
      severities((c) => {
        c.exercises.push({ ...structuredClone(c.exercises[0]!), id: 'lok-002' });
        c.exercises[0]!.status = 'disabled';
      }),
    ).toEqual([]);
  });

  it('only warns about unverified words while the rule is a draft', () => {
    expect(
      severities((c) => {
        c.lexemes[0]!.verified = false;
        c.rules[0]!.status = 'draft';
      }),
    ).toEqual(['warning']);
  });

  it('warns about more than one word from later lessons', () => {
    const issues = issuesAfter((c) => {
      const [first, second] = c.curriculum.levels[0]!.lessons;
      first!.order = 3;
      second!.order = 1;
      second!.ruleIds = ['lok'];
      first!.ruleIds = [];
      c.rules[0]!.lessonId = 'A1-L02';
      c.exercises[0]!.lemmas = ['škola', 'volať'];
    });
    expect(issues).toEqual([
      expect.objectContaining({
        severity: 'warning',
        message: 'слова из более поздних уроков: škola, volať',
      }),
    ]);
  });
});
