import { expect, test } from 'vitest';
import { compareLexicons, parseDraftLexicon } from '../tools/lib/draft-lexicon';

const PAN = 'pán|m|a|chlap|pán|pána|pánovi/pánu|pána|pánovi|pánom|páni|pánov|pánom|pánov|pánoch|pánmi';
const SK = 'Česko|n||mesto|Česko|Česka|Česku|Česko|Česku|Českom||||||';
const parse = (...lines: string[]) => parseDraftLexicon(['# noun A1-L01', ...lines].join('\n'));

test('reads a word list', () => {
  const [pan, sk] = parse(PAN, SK);
  expect(pan).toMatchObject({ id: 'pán', gender: 'm', animate: true, lessonId: 'A1-L01' });
  expect(pan!.forms['dat.sg']).toEqual(['pánovi', 'pánu']);
  expect(Object.keys(sk!.forms)).toHaveLength(6);
  expect(() => parse('pán|m|a')).toThrow(/столбцов 3/);
});

test('reports different forms, missing forms and missing words, but not extra variants', () => {
  expect(compareLexicons(parse(PAN), parse(PAN.replace('pánovi/pánu', 'pánovi')))).toEqual([]);
  expect(
    compareLexicons(
      parse(PAN, SK),
      parse(PAN.replace('pánmi', 'pánami').replace('|a|', '||')),
    ),
  ).toEqual([
    { id: 'pán', field: 'animate', first: 'true', second: '—' },
    { id: 'pán', field: 'ins.pl', first: 'pánmi', second: 'pánami' },
    { id: 'Česko', field: 'слово', first: 'Česko', second: '—' },
  ]);
});
