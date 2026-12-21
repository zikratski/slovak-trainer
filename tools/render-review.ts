import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type Exercise, ExerciseSchema, RuleSchema } from '../src/core/schema';
import { resolveDataDir } from './lib/data-dir';
import { publishedExercises } from './lib/published';

/**
 * npm run review-text -- <lesson folder> [--changed]
 * Writes exercises that are not committed yet, with their rule cards, as compact text for reviewers:
 * review/part-1.txt … With --changed only what has changed since the last run: review/changed.txt
 */
const PART = 250; // exercises one reviewer can read carefully
const dataDir = resolveDataDir();
const folder = path.resolve(process.argv[2] ?? '');
const onlyChanged = process.argv.includes('--changed');
const draftDir = path.join(folder, 'drafts');
if (!process.argv[2] || !existsSync(draftDir)) throw new Error('Укажи папку урока с папкой drafts');

const reviewDir = path.join(folder, 'review');
mkdirSync(reviewDir, { recursive: true });
const seenFile = path.join(reviewDir, 'rendered.json');
const seen: Record<string, string> = existsSync(seenFile)
  ? JSON.parse(readFileSync(seenFile, 'utf8'))
  : {};
const read = (file: string) => JSON.parse(readFileSync(path.join(dataDir, 'content', file), 'utf8'));

function render({ id, type, prompt, gaps, diagnostics, explanation_sk, tags }: Exercise): string {
  return [
    `[${id}] ${type}${tags.includes('strict') ? ' STRICT' : ''} | ${prompt.instruction_sk}`,
    `  text: ${prompt.text_sk}`,
    prompt.ru && `  ru: ${prompt.ru}`,
    prompt.cue && `  cue: ${prompt.cue}`,
    ...gaps.map((gap, i) => `  ok${i + 1}: ${gap.answers.join(' / ')}`),
    diagnostics.length > 0 &&
      `  bad: ${diagnostics.map((d) => `${d.gap + 1}:${d.answer} -> ${d.message_sk}`).join(' ; ')}`,
    `  why: ${explanation_sk}`,
  ]
    .filter(Boolean)
    .join('\n');
}

const parts: { text: string[]; count: number }[] = [];
const rendered: Record<string, string> = {};
for (const file of readdirSync(draftDir).filter((name) => name.endsWith('.txt'))) {
  const ruleId = path.basename(file, '.txt');
  const published = new Set(publishedExercises(dataDir, ruleId).map(({ id }) => id));
  const fresh = ExerciseSchema.array()
    .parse(read(`exercises/${ruleId}.json`))
    .filter(({ id }) => !published.has(id))
    .map((exercise) => ({ id: exercise.id, text: render(exercise) }));
  for (const { id, text } of fresh) rendered[id] = text;
  const shown = onlyChanged ? fresh.filter(({ id, text }) => seen[id] !== text) : fresh;
  if (shown.length === 0) continue;
  let part = parts.at(-1);
  if (!part || part.count + shown.length > PART) parts.push((part = { text: [], count: 0 }));
  const rule = RuleSchema.parse(read(`rules/${ruleId}.json`));
  part.text.push(`===== ${ruleId}: ${rule.title_sk}\n${rule.explanation_sk}`, ...shown.map((e) => e.text));
  part.count += shown.length;
}
parts.forEach(({ text, count }, i) => {
  const name = onlyChanged ? `changed-${i + 1}.txt` : `part-${i + 1}.txt`;
  writeFileSync(path.join(reviewDir, name), `${text.join('\n\n')}\n`);
  console.log(`${path.join(reviewDir, name)}: ${count}`);
});
if (parts.length === 0) console.log('Нечего проверять');
writeFileSync(seenFile, JSON.stringify(rendered));
