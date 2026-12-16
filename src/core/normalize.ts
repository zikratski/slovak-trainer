/**
 * Answer normalisation: NFC, lower case, unified apostrophes, no punctuation.
 * A hyphen inside a word (e-mail) is kept.
 */
export function tokenize(input: string): string[] {
  return input
    .normalize('NFC')
    .toLocaleLowerCase('sk')
    .replace(/[’‘`´]/g, "'")
    .replace(/[.,!?;:…"„“”«»()[\]–—/]/g, ' ')
    .split(/\s+/)
    .filter((token) => /[\p{L}\p{N}]/u.test(token));
}

export function normalize(input: string): string {
  return tokenize(input).join(' ');
}

export function stripDiacritics(input: string): string {
  return input.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC');
}

export function normalizeLoose(input: string): string {
  return stripDiacritics(normalize(input));
}
