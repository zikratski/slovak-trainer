import { stripDiacritics } from './normalize';

const CZECH_LETTERS = /[ěřů]/iu;

/** Frequent Czech words that do not exist in standard Slovak. */
const CZECH_WORDS = new Set([
  'jsem', 'jsi', 'jsme', 'jste', 'jsou', 'být', 'byl', 'byla', 'bylo', 'byli',
  'se', 've', 'ze', 'ke', 'nebo', 'taky', 'také', 'protože',
]);

/** [Czech ending, Slovak ending], without diacritics; the stem before them must be the same. */
const CZECH_ENDINGS: readonly (readonly [string, string])[] = [
  ['aji', 'aju'], // volají – volajú
  ['eji', 'eju'],
  ['ou', 'u'], // píšou – píšu
  ['i', 'ia'], // vidí – vidia
  ['em', 'om'], // kamarádem – kamarátom
  ['ech', 'och'],
  ['ich', 'och'],
  ['ech', 'ach'],
  ['ce', 'ke'], // bance – banke
  ['ze', 'he'], // knize – knihe
  ['se', 'che'],
];

export function hasCzechLetters(input: string): boolean {
  return CZECH_LETTERS.test(input.normalize('NFC'));
}

/** Both arguments are single normalised tokens. */
export function isCzechForm(given: string, expected: string): boolean {
  if (hasCzechLetters(given) || CZECH_WORDS.has(given)) return true;
  const a = stripDiacritics(given);
  const b = stripDiacritics(expected);
  return CZECH_ENDINGS.some(([czech, slovak]) => {
    const stem = b.slice(0, -slovak.length);
    return stem.length >= 2 && b.endsWith(slovak) && a === stem + czech;
  });
}
