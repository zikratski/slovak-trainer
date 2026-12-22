import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { resolveDataDir } from './lib/data-dir';

/**
 * npm run anki-words: saves the words of the Anki deck to source/anki-words.tsv (not committed).
 * Needs the desktop Anki with the AnkiConnect add-on running.
 */
const URL = process.env.ANKI_CONNECT_URL ?? 'http://127.0.0.1:8765';
const MODEL = 'Slovak SK-RU';

async function call<T>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, version: 6, params }),
    });
  } catch (cause) {
    throw new Error(`Нет связи с AnkiConnect (${String(cause)}). Anki запущен?`);
  }
  const body = (await response.json()) as { result: T; error: string | null };
  if (body.error) throw new Error(`${action}: ${body.error}`);
  return body.result;
}

const plain = (html: string) =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .normalize('NFC');

type Note = { noteId: number; fields: Record<string, { value: string }>; cards: number[] };
type Card = { cardId: number; type: number; interval: number };

const noteIds = await call<number[]>('findNotes', { query: `"note:${MODEL}"` });
const notes = noteIds.length ? await call<Note[]>('notesInfo', { notes: noteIds }) : [];
const cards = new Map(
  (await call<Card[]>('cardsInfo', { cards: notes.flatMap((n) => n.cards) })).map((c) => [
    c.cardId,
    c,
  ]),
);

/** learned: a card is in review for 3+ weeks; learning: studied; new: not studied yet. */
function statusOf(note: Note): string {
  const mine = note.cards.map((id) => cards.get(id)).filter((card) => card !== undefined);
  if (mine.some((card) => card.type === 2 && card.interval >= 21)) return 'learned';
  if (mine.some((card) => card.type !== 0)) return 'learning';
  return 'new';
}

const rows = notes.map((note) =>
  [plain(note.fields.SK?.value ?? ''), plain(note.fields.RU?.value ?? ''), statusOf(note)].join('\t'),
);
const file = path.join(resolveDataDir(), 'source', 'anki-words.tsv');
mkdirSync(path.dirname(file), { recursive: true });
writeFileSync(file, `sk\tru\tstatus\n${rows.join('\n')}\n`);
const count = (status: string) => rows.filter((row) => row.endsWith(`\t${status}`)).length;
console.log(
  `Карточек: ${rows.length} (выучено ${count('learned')}, учится ${count('learning')}, новых ${count('new')}) → ${file}`,
);
