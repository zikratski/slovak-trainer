import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ExerciseSchema, LexemeSchema } from '../src/core/schema';
import { resolveDataDir } from './lib/data-dir';
import { parseDraftExercises } from './lib/draft-exercises';

/**
 * npm run import-exercises -- <folder with ruleId.txt drafts>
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

let total = 0;
for (const file of readdirSync(draftDir).filter((name) => name.endsWith('.txt'))) {
  const ruleId = path.basename(file, '.txt');
  const target = `content/exercises/${ruleId}.json`;
  const committed = () =>
    execFileSync('git', ['show', `HEAD:${target}`], {
      cwd: dataDir,
      encoding: 'utf8',
      maxBuffer: 1 << 26,
    });
  const known = execFileSync('git', ['ls-tree', '--name-only', 'HEAD', target], { cwd: dataDir });
  const published =
    known.length > 0 ? ExerciseSchema.array().parse(JSON.parse(committed())) : [];
  const last = Math.max(0, ...published.map(({ id }) => Number(/-(\d+)$/.exec(id)?.[1] ?? 0)));
  const drafts = parseDraftExercises(readFileSync(path.join(draftDir, file), 'utf8'), lexicon, {
    ruleId,
    createdAt: new Date().toISOString().slice(0, 10),
    firstNumber: last + 1,
  });
  const all = [...published, ...drafts];
  writeFileSync(path.join(dataDir, target), `${JSON.stringify(all, null, 2)}\n`);
  const levels = [1, 2, 3, 4].map((level) => all.filter((e) => e.level === level).length);
  console.log(`${ruleId}: ${all.length} (новых ${drafts.length}), по уровням ${levels.join('/')}`);
  total += drafts.length;
}
console.log(`Новых заданий: ${total}`);
