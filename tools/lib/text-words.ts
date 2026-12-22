import { tokenize } from '../../src/core/normalize';

export type KnownWord = { sk: string; source: 'textbook' | 'anki' };
export type WordShare = {
  /** Different words of the text. */
  words: number;
  known: string[];
  /** Probably a form of a known word: same beginning, other ending. */
  likely: string[];
  /** Written only with a capital letter: probably a name, which does not count. */
  names: string[];
  unknown: string[];
};

/** Common stems are short in Slovak: keep at least 4 letters and cut at most 3. */
function stemOf(word: string): string | undefined {
  // kupovať → kupujem: the suffix changes in the present tense.
  if (word.endsWith('ovať') && word.length >= 7) return word.slice(0, -4);
  const cut = word.length - Math.min(3, Math.max(0, word.length - 4));
  return word.length >= 4 ? word.slice(0, cut) : undefined;
}

/**
 * Sorts the words of a text into known, probably known and new. Known words are forms from the
 * lexicon of the textbook and words from Anki; Anki holds only base forms, so a word that begins
 * like a known one is only "likely" known and has to be judged by a person.
 */
export function shareOfWords(text: string, known: readonly KnownWord[]): WordShare {
  const exact = new Set<string>();
  const stems = new Set<string>();
  for (const { sk } of known)
    for (const token of tokenize(sk)) {
      exact.add(token);
      const stem = stemOf(token);
      if (stem) stems.add(stem);
    }
  const lower = new Set(
    text
      .normalize('NFC')
      .split(/[^\p{L}'-]+/u)
      .filter((word) => /^\p{Ll}/u.test(word))
      .map((word) => word.toLocaleLowerCase('sk')),
  );
  const isLikely = (word: string) => [...stems].some((stem) => word.startsWith(stem));
  // A negated verb is written together with "ne": nemá, nepozná.
  const positive = (word: string) => (word.startsWith('ne') ? word.slice(2) : undefined);
  const words = [...new Set(tokenize(text).filter((token) => /\p{L}/u.test(token)))];
  const result: WordShare = { words: 0, known: [], likely: [], names: [], unknown: [] };
  for (const word of words) {
    const base = positive(word);
    if (exact.has(word) || (base && exact.has(base))) result.known.push(word);
    else if (isLikely(word) || (base && isLikely(base))) result.likely.push(word);
    else if (!lower.has(word)) result.names.push(word);
    else result.unknown.push(word);
  }
  result.words = words.length - result.names.length;
  return result;
}

/** Lines of source/anki-words.tsv: sk, ru, status. */
export function parseAnkiWords(tsv: string): { sk: string; ru: string; status: string }[] {
  return tsv
    .split('\n')
    .slice(1)
    .filter((line) => line.trim())
    .map((line) => {
      const [sk = '', ru = '', status = ''] = line.split('\t');
      return { sk, ru, status };
    });
}
