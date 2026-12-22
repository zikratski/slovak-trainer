import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { LexemeSchema, ReadingTextSchema } from '../src/core/schema';
import { resolveDataDir } from './lib/data-dir';
import { loadContent } from './lib/load-content';
import { type KnownWord, parseAnkiWords, shareOfWords } from './lib/text-words';

/**
 * npm run text-words -- <text.json>: how many words of the text the learner knows from the
 * textbook (lexicon up to the text's lesson) and from Anki (source/anki-words.tsv).
 */
const [file] = process.argv.slice(2);
if (!file) throw new Error('Укажи файл текста');
const reading = ReadingTextSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
const dataDir = resolveDataDir();
const { files } = loadContent(dataDir);

const curriculum = files.find((f) => f.path === 'curriculum.json')?.json as {
  levels: { lessons: { id: string; order: number }[] }[];
};
const order = new Map(curriculum.levels.flatMap((l) => l.lessons).map((l) => [l.id, l.order]));
const upTo = reading.lessonId ? (order.get(reading.lessonId) ?? Infinity) : Infinity;

const known: KnownWord[] = [];
for (const f of files.filter((f) => f.path.startsWith('lexicon/')))
  for (const lexeme of z.array(LexemeSchema).parse(f.json))
    if ((order.get(lexeme.lessonId) ?? Infinity) <= upTo)
      for (const form of [lexeme.lemma, ...Object.values(lexeme.forms)])
        known.push({ sk: form, source: 'textbook' });

const ankiFile = path.join(dataDir, 'source', 'anki-words.tsv');
if (existsSync(ankiFile)) {
  for (const word of parseAnkiWords(readFileSync(ankiFile, 'utf8')))
    if (word.status !== 'new') known.push({ sk: word.sk, source: 'anki' });
} else {
  console.warn('Нет source/anki-words.tsv: сначала npm run anki-words');
}

const text = [
  reading.body_sk,
  ...reading.questions.flatMap((q) =>
    q.type === 'truefalse' ? [q.statement_sk] : [q.question_sk, ...(q.type === 'choice' ? q.options : q.answers)],
  ),
].join('\n');
const share = shareOfWords(reading.body_sk, known);
const percent = (n: number) => `${Math.round((n / share.words) * 100)} %`;
console.log(`Разных слов в тексте без имён: ${share.words}`);
console.log(`Известные: ${share.known.length} (${percent(share.known.length)})`);
console.log(`Вероятно известные формы: ${share.likely.length} (${percent(share.likely.length)}): ${share.likely.join(', ')}`);
if (share.names.length > 0)
  console.log(`Только с большой буквы, не считаются (проверь, что это имена): ${share.names.join(', ')}`);
console.log(`Новые: ${share.unknown.length} (${percent(share.unknown.length)}): ${share.unknown.join(', ')}`);
const inQuestions = shareOfWords(text, known).unknown.filter((w) => !share.unknown.includes(w));
if (inQuestions.length > 0) console.log(`Новые слова только в вопросах: ${inQuestions.join(', ')}`);
