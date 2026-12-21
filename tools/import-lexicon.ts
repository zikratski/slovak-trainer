import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CurriculumSchema, type Lexeme, LexemeSchema } from '../src/core/schema';
import { resolveDataDir } from './lib/data-dir';
import { parseDraftLexicon } from './lib/draft-lexicon';

/**
 * npm run import-lexicon -- <folder>: writes confirmed words into content/lexicon and the curriculum.
 *   lexicon.txt  paradigms (lexicon-format.md), already compared and corrected
 *   words.txt    "id|русское значение" under the same section lines
 *   extra.txt    words without a paradigm: "id|lemma|pos|lessonId|значение|key=form,key=form"
 *   forms.txt    more forms of known words, e.g. new cases of adjectives: "id|key=form,key=form"
 *   move.txt     words of the base that a lesson uses earlier: "id|lessonId"
 */
const dataDir = resolveDataDir();
const folder = path.resolve(process.argv[2] ?? '');
const read = (name: string) => {
  const file = path.join(folder, name);
  return existsSync(file) ? readFileSync(file, 'utf8').normalize('NFC') : '';
};
const rows = (name: string) =>
  read(name)
    .split(/\r?\n/)
    .filter((line) => line.trim() && !line.startsWith('#'))
    .map((line) => line.split('|').map((value) => value.trim()));

const curriculumFile = path.join(dataDir, 'content/curriculum.json');
const curriculum = CurriculumSchema.parse(JSON.parse(readFileSync(curriculumFile, 'utf8')));
const lessons = curriculum.levels.flatMap((level) => level.lessons);
const lexiconFile = (lessonId: string) => path.join(dataDir, `content/lexicon/${lessonId}.json`);
const words = new Map<string, Lexeme>();
for (const { id } of lessons)
  if (existsSync(lexiconFile(id)))
    for (const word of LexemeSchema.array().parse(JSON.parse(readFileSync(lexiconFile(id), 'utf8'))))
      words.set(word.id, word);

const glosses = new Map(rows('words.txt').map(([id, gloss]) => [id!, gloss!]));
const common = { verified: true, track: 'grammar' } as const;
for (const { forms, aspect, gender, pos, ...word } of parseDraftLexicon(read('lexicon.txt'))) {
  const gloss = glosses.get(word.id);
  if (!gloss) throw new Error(`Нет значения слова ${word.id}`);
  const first = Object.fromEntries(Object.entries(forms).map(([key, variants]) => [key, variants[0]!]));
  words.set(
    word.id,
    LexemeSchema.parse({
      ...word,
      lemma: word.id,
      pos,
      ...(gender && { gender }),
      ...(aspect && { aspect }),
      gloss_ru: gloss,
      forms: first,
      ...common,
    }),
  );
}
const parseForms = (text = '') =>
  Object.fromEntries(
    text
      .split(',')
      .filter(Boolean)
      .map((form) => form.split('=').map((part) => part.trim())),
  );
for (const [id, lemma, pos, lessonId, gloss, forms] of rows('extra.txt'))
  words.set(
    id!,
    LexemeSchema.parse({
      id,
      lemma,
      pos,
      gloss_ru: gloss,
      forms: parseForms(forms),
      lessonId,
      ...common,
    }),
  );
for (const [id, forms] of rows('forms.txt')) {
  const word = words.get(id!);
  if (!word) throw new Error(`Нет слова ${id}`);
  words.set(id!, LexemeSchema.parse({ ...word, forms: { ...word.forms, ...parseForms(forms) } }));
}
for (const [id, lessonId] of rows('move.txt')) {
  const word = words.get(id!);
  if (!word) throw new Error(`Нет слова ${id}`);
  words.set(id!, { ...word, lessonId: lessonId! });
}

const write = (file: string, json: unknown) => writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`);
for (const lesson of lessons) {
  const own = [...words.values()].filter((word) => word.lessonId === lesson.id);
  if (own.length === 0) continue;
  lesson.lexiconIds = own.map((word) => word.id);
  write(lexiconFile(lesson.id), own);
  console.log(`${lesson.id}: ${own.length}`);
}
write(curriculumFile, curriculum);
