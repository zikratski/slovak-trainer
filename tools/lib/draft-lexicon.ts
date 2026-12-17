/** Word lists as subagents write them: one word per line, see .claude/skills/ingest/lexicon-format.md */
export type DraftWord = {
  id: string;
  pos: 'noun' | 'verb' | 'adj';
  lessonId: string;
  gender?: string;
  animate?: boolean;
  aspect?: string;
  vzor?: string;
  /** The first variant is the form the app teaches, the others are only for information. */
  forms: Record<string, string[]>;
};

const CASES = ['nom', 'gen', 'dat', 'aku', 'lok', 'ins'];
const FINITE = ['1sg', '2sg', '3sg', '1pl', '2pl', '3pl'].map((person) => `pres.${person}`);
const COLUMNS = {
  noun: ['gender', 'animate', 'vzor', ...['sg', 'pl'].flatMap((n) => CASES.map((c) => `${c}.${n}`))],
  verb: [
    ...['aspect', 'vzor', 'inf', ...FINITE],
    ...['past.m.sg', 'past.f.sg', 'past.n.sg', 'past.pl', 'imp.2sg', 'imp.1pl', 'imp.2pl'],
  ],
  adj: ['vzor', 'nom.sg.m', 'nom.sg.f', 'nom.sg.n', 'nom.pl.ma', 'nom.pl.f'],
} as const;

export function parseDraftLexicon(text: string): DraftWord[] {
  const words: DraftWord[] = [];
  let section: { pos: DraftWord['pos']; lessonId: string } | undefined;
  text.split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    const fail = (message: string) => new Error(`строка ${index + 1}: ${message}: ${line}`);
    const header = /^# (noun|verb|adj) (\S+)$/.exec(line.trim());
    if (header) {
      section = { pos: header[1] as DraftWord['pos'], lessonId: header[2]! };
      return;
    }
    if (!section) throw fail('нет заголовка раздела');
    const columns: readonly string[] = COLUMNS[section.pos];
    const [id, ...values] = line.split('|').map((value) => value.trim().normalize('NFC'));
    if (!id || values.length !== columns.length)
      throw fail(`столбцов ${values.length + 1}, а нужно ${columns.length + 1}`);
    const word: DraftWord = { id, ...section, forms: {} };
    columns.forEach((column, i) => {
      const value = values[i]!;
      if (!value) return;
      if (column === 'animate') word.animate = true;
      else if (column === 'gender' || column === 'aspect' || column === 'vzor') word[column] = value;
      else word.forms[column] = value.split('/').map((variant) => variant.trim());
    });
    words.push(word);
  });
  return words;
}

export type Difference = { id: string; field: string; first: string; second: string };

const FIELDS = ['pos', 'lessonId', 'gender', 'animate', 'aspect', 'vzor'] as const;
const ABSENT = '—';

/** Every place where two independently written word lists disagree about what to teach. */
export function compareLexicons(
  first: readonly DraftWord[],
  second: readonly DraftWord[],
): Difference[] {
  const other = new Map(second.map((word) => [word.id, word]));
  const known = new Set(first.map((word) => word.id));
  const differences: Difference[] = [];
  const add = (id: string, field: string, a: unknown, b: unknown) =>
    differences.push({ id, field, first: String(a ?? ABSENT), second: String(b ?? ABSENT) });

  for (const word of first) {
    const twin = other.get(word.id);
    if (!twin) {
      add(word.id, 'слово', word.id, undefined);
      continue;
    }
    for (const field of FIELDS)
      if (word[field] !== twin[field]) add(word.id, field, word[field], twin[field]);
    for (const key of new Set([...Object.keys(word.forms), ...Object.keys(twin.forms)])) {
      const [a, b] = [word.forms[key], twin.forms[key]];
      if (a?.[0] !== b?.[0]) add(word.id, key, a?.join('/'), b?.join('/'));
    }
  }
  for (const word of second) if (!known.has(word.id)) add(word.id, 'слово', undefined, word.id);
  return differences;
}
