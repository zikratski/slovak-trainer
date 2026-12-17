import { describe, expect, it } from 'vitest';
import { check } from '../src/core/check';
import { highlightMarks } from '../src/core/diff';
import { exercise, lexicon, sentence } from './fixtures';

const one = (given: string, ex = exercise()) => check(ex, [given], lexicon).gaps[0]!;

describe('krok 1–2: normalizácia a správna odpoveď', () => {
  it.each(['škole', '  ŠKOLE ', 'škole.', 'škole'.normalize('NFD')])('accepts %j', (given) => {
    expect(one(given)).toEqual({ gap: 0, result: 'correct', expected: 'škole' });
  });

  it('accepts any listed answer and reports the one that matched', () => {
    const ex = exercise({ gaps: [{ answers: ['v škole', 'som v škole'] }] });
    expect(one('Som  v škole!', ex)).toMatchObject({ result: 'correct', expected: 'som v škole' });
  });

  it('ignores punctuation, quotes and case inside a sentence', () => {
    const ex = sentence(['Áno, som v „škole“.']);
    expect(one('áno som v "Škole"', ex).result).toBe('correct');
  });
});

describe('krok 3: len diakritika', () => {
  it('is almost, with the missing marks', () => {
    expect(one('skole')).toEqual({
      gap: 0,
      result: 'almost',
      expected: 'škole',
      marks: [{ index: 0, given: 's', expected: 'š' }],
    });
  });

  it('counts a superfluous mark as well', () => {
    expect(one('školé').marks).toEqual([{ index: 4, given: 'é', expected: 'e' }]);
  });

  it('works for a whole sentence with several missing marks', () => {
    const result = one('som v skole a citam', sentence(['Som v škole a čítam.']));
    expect(result.result).toBe('almost');
    expect(result.marks).toHaveLength(3);
  });
});

describe('pravopis: tag strict', () => {
  const ex = exercise({
    gaps: [{ answers: ['súd'] }],
    diagnostics: [{ gap: 0, answer: 'sud', kind: 'spelling', message_sk: 'Sud je na pivo.' }],
    tags: ['strict'],
  });

  it('does not let a different word pass as almost correct', () => {
    expect(one('sud', ex)).toMatchObject({
      result: 'wrong',
      diagnosis: { kind: 'spelling', message_sk: 'Sud je na pivo.' },
    });
  });

  it('points at the marks when there is no prepared message', () => {
    expect(one('šúd', ex)).toMatchObject({ result: 'wrong', diagnosis: { kind: 'spelling' } });
    expect(one('SÚD.', ex).result).toBe('correct');
  });
});

describe('krok 4: pripravená diagnostika', () => {
  it('uses the prepared message', () => {
    expect(one('školu')).toMatchObject({
      result: 'wrong',
      diagnosis: { kind: 'wrong_case', message_sk: 'Školu je akuzatív.' },
    });
  });

  it('matches without diacritics too', () => {
    expect(one('skolu').diagnosis?.message_sk).toBe('Školu je akuzatív.');
  });

  it('prefers the exact entry over one that differs in diacritics', () => {
    const ex = exercise({
      diagnostics: [
        { gap: 0, answer: 'škólu', kind: 'other', message_sk: 'prvá' },
        { gap: 0, answer: 'školu', kind: 'wrong_case', message_sk: 'druhá' },
      ],
    });
    expect(one('školu', ex).diagnosis?.message_sk).toBe('druhá');
  });

  it('passes on the confused rule', () => {
    const ex = exercise({
      diagnostics: [
        { gap: 0, answer: 'školu', kind: 'wrong_case', message_sk: 'x', confusedRuleId: 'aku' },
      ],
    });
    expect(one('školu', ex).diagnosis?.confusedRuleId).toBe('aku');
  });

  it('does not use entries of another gap', () => {
    const ex = exercise({
      gaps: [{ answers: ['škole'] }, { answers: ['školou'] }],
      diagnostics: [{ gap: 1, answer: 'školy', kind: 'other', message_sk: 'x' }],
    });
    expect(check(ex, ['školy', 'školou'], lexicon).gaps[0]!.diagnosis).toEqual({ kind: 'unknown' });
  });
});

describe('krok 5: iný tvar toho istého slova', () => {
  const bare = exercise({ diagnostics: [] });

  it('recognises another case', () => {
    expect(one('školou', bare).diagnosis).toEqual({
      kind: 'wrong_case',
      matchedForm: 'ins.sg',
      message_sk: 'Toto je inštrumentál. Tu treba lokál.',
    });
  });

  it('takes the nearest cell when one form has several meanings', () => {
    expect(one('školy', bare).diagnosis?.matchedForm).toBe('gen.sg');
  });

  it('reads škole as the locative, not the dative', () => {
    const aku = exercise({
      gaps: [{ answers: ['školu'], targets: [{ lexemeId: 'škola', form: 'aku.sg' }] }],
      diagnostics: [],
    });
    expect(one('škole', aku).diagnosis?.matchedForm).toBe('lok.sg');
  });

  it('recognises another number', () => {
    expect(one('školách', bare).diagnosis).toEqual({
      kind: 'wrong_number',
      matchedForm: 'lok.pl',
      message_sk: 'Toto je plurál. Tu treba singulár.',
    });
  });

  it('names the number when both case and number differ', () => {
    expect(one('školami', bare).diagnosis?.message_sk).toBe(
      'Toto je inštrumentál (plurál). Tu treba lokál (singulár).',
    );
  });

  it('matches a form typed without diacritics', () => {
    expect(one('skolou', bare).diagnosis?.matchedForm).toBe('ins.sg');
  });

  const verb = exercise({
    gaps: [{ answers: ['voláme'], targets: [{ lexemeId: 'volať', form: 'pres.1pl' }] }],
    diagnostics: [],
  });

  it.each([
    ['volajú', 'wrong_person', 'Toto je tvar pre „oni / ony“. Tu treba tvar pre „my“.'],
    ['volám', 'wrong_number', 'Toto je tvar pre „ja“. Tu treba tvar pre „my“.'],
    ['volať', 'other', 'Toto je infinitív. Tu treba tvar pre „my“.'],
  ])('recognises the verb form %s', (given, kind, message_sk) => {
    expect(one(given, verb).diagnosis).toMatchObject({ kind, message_sk });
  });
});

describe('krok 6: čeština', () => {
  it('does not accept ě as a missing diacritic', () => {
    expect(one('školě')).toMatchObject({ result: 'wrong', diagnosis: { kind: 'czech_form' } });
  });

  it.each([
    ['banke', 'bance'],
    ['knihe', 'knize'],
    ['kamarátom', 'kamarátem'],
    ['píšu', 'píšou'],
    ['vidia', 'vidí'],
    ['som', 'jsem'],
  ])('expected %s, given %s', (expected, given) => {
    const ex = exercise({ gaps: [{ answers: [expected] }], diagnostics: [] });
    expect(one(given, ex).diagnosis?.kind).toBe('czech_form');
  });

  it('checks the paradigm before Czech endings', () => {
    const ex = exercise({
      gaps: [{ answers: ['volajú'], targets: [{ lexemeId: 'volať', form: 'pres.3pl' }] }],
      diagnostics: [],
    });
    expect(one('volají', ex).diagnosis?.kind).toBe('czech_form');
    expect(one('volá', ex).diagnosis?.kind).toBe('wrong_number');
  });
});

describe('krok 7: neznáma chyba', () => {
  it('is unknown, with a character diff', () => {
    expect(one('škale')).toMatchObject({
      result: 'wrong',
      diagnosis: { kind: 'unknown' },
      diff: {
        unit: 'char',
        segments: [
          { type: 'same', text: 'šk' },
          { type: 'extra', text: 'a' },
          { type: 'missing', text: 'o' },
          { type: 'same', text: 'le' },
        ],
      },
    });
  });

  it('treats an empty answer as missing, not as unknown', () => {
    expect(one('  ').diagnosis).toEqual({ kind: 'other', message_sk: 'Chýba odpoveď.' });
    expect(check(exercise(), [], lexicon).result).toBe('wrong');
  });
});

describe('celá veta', () => {
  const ex = sentence(['Teraz som v škole.', 'Som teraz v škole.'], [
    { lexemeId: 'škola', form: 'lok.sg' },
  ]);

  it('diagnoses the only wrong word', () => {
    expect(one('Teraz som v školu.', ex)).toMatchObject({
      result: 'wrong',
      diagnosis: { kind: 'wrong_case', matchedForm: 'aku.sg' },
      diff: { unit: 'char' },
    });
  });

  it('compares with the closest answer', () => {
    expect(one('Som teraz v školu', ex).expected).toBe('Som teraz v škole.');
  });

  it('ignores missing diacritics elsewhere when looking for the wrong word', () => {
    const two = sentence(['Čítam v škole.'], [{ lexemeId: 'škola', form: 'lok.sg' }]);
    expect(one('citam v školu', two).diagnosis?.matchedForm).toBe('aku.sg');
  });

  it('shows a word diff when more words differ', () => {
    expect(one('Teraz idem do školy', ex)).toMatchObject({
      diagnosis: { kind: 'unknown' },
      diff: {
        unit: 'word',
        segments: [
          { type: 'same', text: 'teraz' },
          { type: 'extra', text: 'idem do školy' },
          { type: 'missing', text: 'som v škole' },
        ],
      },
    });
  });

  it('shows a word diff when a word is missing', () => {
    expect(one('Teraz v škole', ex).diff?.unit).toBe('word');
  });

  it('can have a prepared diagnosis for the whole sentence', () => {
    const correct = sentence(['Som v škole.'], [], {
      diagnostics: [{ gap: 0, answer: 'Som v školu.', kind: 'wrong_case', message_sk: 'Pozor.' }],
    });
    expect(one('som v školu', correct).diagnosis?.message_sk).toBe('Pozor.');
  });
});

describe('viac medzier', () => {
  const ex = exercise({
    gaps: [{ answers: ['školu'] }, { answers: ['škole'] }, { answers: ['školou'] }],
    diagnostics: [],
  });

  it.each([
    [['školu', 'škole', 'školou'], 'correct'],
    [['školu', 'skole', 'školou'], 'almost'],
    [['školu', 'skole', 'xyz'], 'wrong'],
  ])('%j gives the worst result: %s', (given, result) => {
    expect(check(ex, given, lexicon).result).toBe(result);
  });
});

describe('highlightMarks', () => {
  it('finds the letters in the original answer with capitals and punctuation', () => {
    const ex = sentence(['Áno, „Žena“ číta.']);
    const { expected, marks } = one('ano zena číta', ex);
    const parts = highlightMarks(expected, marks!);
    expect(parts.map((part) => part.text).join('')).toBe('Áno, „Žena“ číta.');
    expect(parts.filter((part) => part.marked).map((part) => part.text)).toEqual(['Á', 'Ž']);
  });
});
