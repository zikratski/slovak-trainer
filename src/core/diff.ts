import { normalize } from './normalize';

export type DiffSegment = { type: 'same' | 'extra' | 'missing'; text: string };
export type Diff = { unit: 'char' | 'word'; segments: DiffSegment[] };

/** Longest-common-subsequence diff. 'extra' is only in given, 'missing' only in expected. */
function diffParts(given: string[], expected: string[], separator: string): DiffSegment[] {
  const rows = given.length;
  const cols = expected.length;
  const lcs = Array.from({ length: rows + 1 }, () => new Array<number>(cols + 1).fill(0));
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = cols - 1; j >= 0; j--) {
      lcs[i]![j] =
        given[i] === expected[j]
          ? lcs[i + 1]![j + 1]! + 1
          : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }

  const segments: DiffSegment[] = [];
  const push = (type: DiffSegment['type'], part: string) => {
    const last = segments.at(-1);
    if (last?.type === type) last.text += separator + part;
    else segments.push({ type, text: part });
  };
  let i = 0;
  let j = 0;
  while (i < rows || j < cols) {
    if (i < rows && j < cols && given[i] === expected[j]) {
      push('same', given[i]!);
      i++;
      j++;
    } else if (i < rows && (j === cols || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) {
      push('extra', given[i++]!);
    } else {
      push('missing', expected[j++]!);
    }
  }
  return segments;
}

export function diffChars(given: string, expected: string): Diff {
  return { unit: 'char', segments: diffParts([...given], [...expected], '') };
}

export function diffWords(given: string[], expected: string[]): Diff {
  return { unit: 'word', segments: diffParts(given, expected, ' ') };
}

/**
 * Splits an answer into plain and marked parts. Mark positions refer to the normalised answer,
 * so letters are matched back to the original one, which has capitals and punctuation.
 */
export function highlightMarks(
  original: string,
  marks: readonly { index: number }[],
): { text: string; marked: boolean }[] {
  const normalized = [...normalize(original)];
  const marked = new Set(marks.map((mark) => mark.index));
  const parts: { text: string; marked: boolean }[] = [];
  let position = 0;
  for (const letter of original.normalize('NFC')) {
    const matches = letter.toLocaleLowerCase('sk') === normalized[position];
    const isMarked = matches && marked.has(position);
    if (matches) position++;
    const last = parts.at(-1);
    if (last?.marked === isMarked) last.text += letter;
    else parts.push({ text: letter, marked: isMarked });
  }
  return parts;
}
