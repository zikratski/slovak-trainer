import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { LexemeSchema } from '../src/core/schema';
import { resolveDataDir } from './lib/data-dir';
import { parseDraftExercises, wordIndex } from './lib/draft-exercises';
import { firstNewNumber, publishedExercises } from './lib/published';

/**
 * npm run import-exercises -- <folder with ruleId.txt drafts> [ruleId …]
 * Committed exercises stay as they are, drafts are numbered after them. Safe to repeat until commit.
 */
const dataDir = resolveDataDir();
const draftDir = path.resolve(process.argv[2] ?? '');
if (!process.argv[2] || !existsSync(draftDir)) throw new Error('Укажи папку с черновиками');

const lexiconDir = path.join(dataDir, 'content/lexicon');
const lexicon = new Map(
  readdirSync(lexiconDir).filter((file) => file.endsWith('.json')).flatMap((file) =>
    LexemeSchema.array()
      .parse(JSON.parse(readFileSync(path.join(lexiconDir, file), 'utf8')))
      .map((lexeme) => [lexeme.id, lexeme] as const),
  ),
);

const words = wordIndex(lexicon);
const unknown = new Set<string>();
let total = 0;
const only = process.argv.slice(3);
const files = readdirSync(draftDir).filter(
  (name) => name.endsWith('.txt') && (only.length === 0 || only.includes(path.basename(name, '.txt'))),
);
for (const file of files) {
  const ruleId = path.basename(file, '.txt');
  const target = `content/exercises/${ruleId}.json`;
  const published = publishedExercises(dataDir, ruleId);
  const drafts = parseDraftExercises(readFileSync(path.join(draftDir, file), 'utf8'), lexicon, {
    ruleId,
    createdAt: new Date().toISOString().slice(0, 10),
    firstNumber: firstNewNumber(published),
  });
  const all = [...published, ...drafts];
  writeFileSync(path.join(dataDir, target), `${JSON.stringify(all, null, 2)}\n`);
  const levels = [1, 2, 3, 4].map((level) => all.filter((e) => e.level === level).length);
  console.log(`${ruleId}: ${all.length} (новых ${drafts.length}), по уровням ${levels.join('/')}`);
  for (const { prompt, gaps, type } of drafts) {
    // The prompt of a "correct the mistake" exercise contains wrong words on purpose.
    const texts = [type === 'correct' ? '' : prompt.text_sk, ...gaps.map((gap) => gap.answers[0]!)];
    for (const word of words.unknown(texts.join(' '))) unknown.add(word);
  }
  total += drafts.length;
}
console.log(`Новых заданий: ${total}`);
if (unknown.size > 0) console.log(`Нет в словаре: ${[...unknown].join(', ')}`);
