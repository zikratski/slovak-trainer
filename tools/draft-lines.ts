import { readFileSync } from 'node:fs';
import path from 'node:path';
import { resolveDataDir } from './lib/data-dir';
import { DROPPED_LINE, EXERCISE_LINE } from './lib/draft-exercises';
import { firstNewNumber, publishedExercises } from './lib/published';

/**
 * npm run draft-lines -- <folder with drafts> noun.pl.n-012 …
 * Shows where the exercises named in a review are written: file:line and the line itself.
 */
const [folder, ...ids] = process.argv.slice(2);
if (!folder || ids.length === 0) throw new Error('Укажи папку с черновиками и id заданий');
for (const id of ids) {
  const [, ruleId, number] = /^(.+)-(\d+)$/.exec(id) ?? [];
  if (!ruleId) throw new Error(`Непонятный id ${id}`);
  const file = path.resolve(folder, `${ruleId}.txt`);
  let next = firstNewNumber(publishedExercises(resolveDataDir(), ruleId));
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  const index = lines.findIndex((line) => {
    const text = line.trim();
    return (text === DROPPED_LINE || EXERCISE_LINE.test(text)) && next++ === Number(number);
  });
  console.log(index < 0 ? `${id}: нет в черновике` : `${file}:${index + 1}: ${lines[index]}`);
}
