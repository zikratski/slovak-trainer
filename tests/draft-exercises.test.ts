import { describe, expect, it } from 'vitest';
import { ExerciseSchema } from '../src/core/schema';
import { parseDraftExercises } from '../tools/lib/draft-exercises';
import { skola, volat } from './fixtures';

const lexicon = new Map([skola, { ...volat, vzor: 'volať' }].map((lexeme) => [lexeme.id, lexeme]));
const parse = (text: string) =>
  parseDraftExercises(text, lexicon, { ruleId: 'lok', createdAt: '2026-01-01', firstNumber: 5 });

describe('parseDraftExercises', () => {
  it('reads a line with a cue, a macro and a textbook mark', () => {
    const [ex] = parse(
      [
        '# komentár',
        '@C Doplň slovo.',
        '$aku case: Tu nie je akuzatív.',
        'C | Som v ___. | škole | c=škola | t=škola:lok.sg | školu > $aku | b | ?=Kde? V škole.',
      ].join('\n'),
    );
    expect(ExerciseSchema.parse(ex)).toMatchObject({
      id: 'lok-005',
      type: 'cloze',
      level: 2,
      origin: 'textbook',
      prompt: { instruction_sk: 'Doplň slovo.', text_sk: 'Som v ___.', cue: 'škola' },
      gaps: [{ answers: ['škole'], targets: [{ lexemeId: 'škola', form: 'lok.sg' }] }],
      diagnostics: [{ gap: 0, answer: 'školu', kind: 'wrong_case', message_sk: 'Tu nie je akuzatív.' }],
      lemmas: ['škola'],
    });
  });

  it('adds typical mistakes and an explanation to a verb form', () => {
    const [ex] = parse('@F Napíš tvar.\nF | volať → my | voláme | t=volať:pres.1pl');
    expect(ex!.explanation_sk).toBe('Volať: my → voláme.');
    expect(ex!.diagnostics.map((d) => d.answer)).toEqual(
      expect.arrayContaining(['volajeme', 'volá', 'volám']),
    );
  });

  it('negates the mistakes of a negated verb and records no target', () => {
    const [ex] = parse('@F Napíš zápor.\nF | volá | nevolá | t=ne:volať:pres.3sg | ?=Spolu.');
    expect(ex!.gaps[0]!.targets).toBeUndefined();
    expect(ex!.diagnostics.every((d) => d.answer.startsWith('ne'))).toBe(true);
  });

  it('keeps the place of a gap without a target', () => {
    const [ex] = parse('@K Doplň.\nK | Ja ___ ___. | sa ; volám | t=;volať:pres.1sg | ?=Sa.');
    expect(ex!.gaps[0]!.targets).toBeUndefined();
    expect(ex!.gaps[1]!.targets).toEqual([{ lexemeId: 'volať', form: 'pres.1sg' }]);
  });

  it('fills in the answer, the words and the explanation from the lexicon', () => {
    const [one, two] = parse(
      [
        '@C Doplň.',
        'C | (škola) Voláme zo ___. | = | t=škola:gen.sg',
        'C | On ___, ___ mama. | = | t=ne:volať:pres.3sg;volať:pres.3sg',
      ].join('\n'),
    );
    expect(one!.gaps[0]!.answers).toEqual(['školy']);
    expect(one!.lemmas).toEqual(['škola', 'volať']);
    expect(one!.explanation_sk).toBe('Škola → školy: genitív.');
    expect(two!.gaps.map((gap) => gap.answers)).toEqual([['nevolá'], ['volá']]);
  });

  it('keeps the numbers of the others when an exercise is dropped', () => {
    const line = 'C | Som v ___. | = | t=škola:lok.sg';
    expect(parse(`@C Doplň.\n${line}\n-\n${line}`).map((ex) => ex.id)).toEqual(['lok-005', 'lok-007']);
  });

  it('never lists an accepted answer as a mistake', () => {
    const [ex] = parse('@C Doplň.\nC | Som v ___. | škole | skole > spell: x | školy > case: y | ?=z');
    expect(ex!.diagnostics.map((d) => d.answer)).toEqual(['školy']);
  });

  it.each([
    ['C | Som v ___. | škole | ?=x', 'nie je inštrukcia'],
    ['@C Doplň.\nC | Som v ___. | škole | t=dom:lok.sg | ?=x', 'nie je slovo'],
    ['@C Doplň.\nC | Som v ___. | škole', 'nie je vysvetlenie'],
    ['@C Doplň.\nC | Som v ___. | = | t=škola:lok.xx', 'nie je tvar'],
    ['@C Doplň.\nC | Som v ___. | škole | školu > $aku | ?=x', 'nie je makro'],
  ])('rejects %j', (text) => {
    expect(() => parse(text)).toThrow(/строка \d/);
  });
});
