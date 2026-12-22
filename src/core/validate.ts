import type { z } from 'zod';
import { hasCzechLetters } from './czech';
import { check, STRICT_TAG } from './check';
import { missingForms, parseFormKey } from './forms';
import { normalize, normalizeLoose, tokenize } from './normalize';
import {
  CurriculumSchema,
  type Exercise,
  ExerciseSchema,
  type ExerciseType,
  type Lesson,
  type Lexeme,
  LexemeSchema,
  type ReadingText,
  ReadingTextSchema,
  type Rule,
  RuleSchema,
} from './schema';

/** A content file: path relative to content/, its size and its parsed JSON. */
export type ContentFile = { path: string; bytes: number; json: unknown };
export type Issue = { severity: 'error' | 'warning'; path: string; id?: string; message: string };

const MAX_FILE_BYTES = 1_000_000;
const MAX_EXPLANATION_WORDS = 120;
const GAP = /_{3,}/g;

const LEVEL_OF_TYPE: Record<ExerciseType, number> = {
  form: 1,
  drill: 1,
  cloze: 2,
  qa: 2,
  contrast: 3,
  transform: 3,
  translate_frame: 4,
  correct: 4,
};
const TYPES_WITH_BLANKS: ReadonlySet<ExerciseType> = new Set([
  'cloze',
  'drill',
  'contrast',
  'translate_frame',
]);

type Located<T> = { path: string; value: T };

/** Checks the whole content folder. Messages are in Russian: the user reads them, not the app. */
export function validateContent(files: readonly ContentFile[]): Issue[] {
  const issues: Issue[] = [];
  const add = (severity: Issue['severity'], path: string, id: string | undefined, message: string) =>
    issues.push({ severity, path, ...(id !== undefined && { id }), message });

  function parse<T>(schema: z.ZodType<T>, path: string, json: unknown): T | undefined {
    const parsed = schema.safeParse(json);
    if (parsed.success) return parsed.data;
    const id = (json as { id?: unknown } | null)?.id;
    for (const issue of parsed.error.issues) {
      add(
        'error',
        path,
        typeof id === 'string' ? id : undefined,
        `схема: ${issue.path.join('.') || '(корень)'}: ${issue.message}`,
      );
    }
    return undefined;
  }

  function parseList<T>(schema: z.ZodType<T>, file: ContentFile): Located<T>[] {
    if (!Array.isArray(file.json)) {
      add('error', file.path, undefined, 'схема: файл должен содержать массив');
      return [];
    }
    return file.json.flatMap((item) => {
      const value = parse(schema, file.path, item);
      return value === undefined ? [] : [{ path: file.path, value }];
    });
  }

  const lessons = new Map<string, Lesson>();
  const rules: Located<Rule>[] = [];
  const lexemes: Located<Lexeme>[] = [];
  const exercises: Located<Exercise>[] = [];
  const texts: Located<ReadingText>[] = [];
  const topicIds = new Set<string>();
  let curriculumPath: string | undefined;

  for (const file of files) {
    if (file.bytes >= MAX_FILE_BYTES) add('error', file.path, undefined, 'файл больше 1 МБ');
    if (file.path === 'curriculum.json') {
      curriculumPath = file.path;
      const curriculum = parse(CurriculumSchema, file.path, file.json);
      for (const topic of curriculum?.topics ?? []) topicIds.add(topic.id);
      const textbooks = new Set(curriculum?.textbooks.map((t) => t.id));
      for (const lesson of curriculum?.levels.flatMap((level) => level.lessons) ?? []) {
        if (lessons.has(lesson.id)) add('error', file.path, lesson.id, 'id урока повторяется');
        if (lesson.textbookId && !textbooks.has(lesson.textbookId))
          add('error', file.path, lesson.id, `нет учебника ${lesson.textbookId}`);
        lessons.set(lesson.id, lesson);
      }
    } else if (file.path.startsWith('rules/')) {
      const rule = parse(RuleSchema, file.path, file.json);
      if (rule) rules.push({ path: file.path, value: rule });
    } else if (file.path.startsWith('lexicon/')) {
      lexemes.push(...parseList(LexemeSchema, file));
    } else if (file.path.startsWith('exercises/')) {
      exercises.push(...parseList(ExerciseSchema, file));
    } else if (file.path.startsWith('texts/')) {
      const reading = parse(ReadingTextSchema, file.path, file.json);
      if (reading) texts.push({ path: file.path, value: reading });
    } else if (file.path !== 'manifest.json') {
      add('error', file.path, undefined, 'неизвестный файл');
    }
  }
  if (!curriculumPath) add('error', 'curriculum.json', undefined, 'файла нет');

  function index<T extends { id: string }>(items: Located<T>[]): Map<string, T> {
    const map = new Map<string, T>();
    for (const { path, value } of items) {
      if (map.has(value.id)) add('error', path, value.id, 'id повторяется');
      map.set(value.id, value);
    }
    return map;
  }
  const ruleById = index(rules);
  const lexemeById = index(lexemes);
  index(exercises);
  index(texts);

  /** Slovak text must not contain Czech letters or Cyrillic look-alikes. */
  function checkSlovak(path: string, id: string, texts: (string | undefined)[]) {
    for (const value of texts) {
      if (!value) continue;
      if (hasCzechLetters(value)) add('error', path, id, `чешская буква в словацком тексте: ${value}`);
      if (/\p{Script=Cyrillic}/u.test(value))
        add('error', path, id, `кириллица в словацком тексте: ${value}`);
    }
  }

  for (const lesson of lessons.values()) {
    const path = 'curriculum.json';
    checkSlovak(path, lesson.id, [lesson.title_sk]);
    for (const ruleId of lesson.ruleIds) {
      const rule = ruleById.get(ruleId);
      if (!rule) add('error', path, lesson.id, `нет правила ${ruleId}`);
      else if (rule.lessonId !== lesson.id)
        add('error', path, lesson.id, `правило ${ruleId} относится к уроку ${rule.lessonId}`);
    }
    for (const lexemeId of lesson.lexiconIds) {
      const lexeme = lexemeById.get(lexemeId);
      if (!lexeme) add('error', path, lesson.id, `нет слова ${lexemeId}`);
      else if (lexeme.lessonId !== lesson.id)
        add('error', path, lesson.id, `слово ${lexemeId} относится к уроку ${lexeme.lessonId}`);
    }
  }

  for (const { path, value: rule } of rules) {
    if (path !== `rules/${rule.id}.json`)
      add('error', path, rule.id, 'имя файла не совпадает с id правила');
    const lesson = lessons.get(rule.lessonId);
    if (!lesson) add('error', path, rule.id, `нет урока ${rule.lessonId}`);
    else if (!lesson.ruleIds.includes(rule.id))
      add('error', path, rule.id, `урок ${lesson.id} не содержит это правило`);
    if (!topicIds.has(rule.topicId))
      add('warning', path, rule.id, `у темы ${rule.topicId} нет названия в curriculum.json`);
    const references = [
      ...rule.prerequisites,
      ...rule.confusableWith.flatMap((c) => (c.ruleId ? [c.ruleId] : [])),
    ];
    for (const ref of references)
      if (!ruleById.has(ref)) add('error', path, rule.id, `нет правила ${ref}`);
    if (rule.table?.rows.some((row) => row.length !== rule.table!.header.length))
      add('error', path, rule.id, 'в таблице разное число столбцов');
    if (tokenize(rule.explanation_sk).length > MAX_EXPLANATION_WORDS)
      add('warning', path, rule.id, `объяснение длиннее ${MAX_EXPLANATION_WORDS} слов`);
    checkSlovak(path, rule.id, [
      rule.title_sk,
      rule.explanation_sk,
      rule.table?.caption_sk,
      ...(rule.table?.header ?? []),
      ...(rule.table?.rows.flat() ?? []),
      ...rule.examples.flatMap((e) => [e.sk, e.note_sk]),
      ...(rule.exceptions_sk ?? []),
      // Notes on Czech and Russian quote the other language.
      ...rule.confusableWith.flatMap((c) =>
        c.kind === 'czech' || c.kind === 'russian' ? [] : [c.note_sk],
      ),
    ]);
  }

  for (const { path, value: lexeme } of lexemes) {
    if (path !== `lexicon/${lexeme.lessonId}.json`)
      add('error', path, lexeme.id, 'имя файла не совпадает с уроком слова');
    const lesson = lessons.get(lexeme.lessonId);
    if (!lesson) add('error', path, lexeme.id, `нет урока ${lexeme.lessonId}`);
    else if (!lesson.lexiconIds.includes(lexeme.id))
      add('error', path, lexeme.id, `урок ${lesson.id} не содержит это слово`);
    for (const key of Object.keys(lexeme.forms))
      if (!parseFormKey(key)) add('error', path, lexeme.id, `непонятный ключ формы ${key}`);
    const missing = missingForms(lexeme);
    if (missing.length > 0)
      add('error', path, lexeme.id, `неполная парадигма, нет: ${missing.join(', ')}`);
    const base = lexeme.forms['nom.sg'] ?? lexeme.forms.inf;
    if (base !== undefined && base !== lexeme.lemma)
      add('error', path, lexeme.id, `лемма ${lexeme.lemma} не равна начальной форме ${base}`);
    checkSlovak(path, lexeme.id, [lexeme.lemma, lexeme.vzor, ...Object.values(lexeme.forms)]);
  }

  const seenPrompts = new Map<string, string>();
  const unverified = new Set<string>();
  for (const { path, value: exercise } of exercises) {
    const error = (message: string) => add('error', path, exercise.id, message);
    const warning = (message: string) => add('warning', path, exercise.id, message);
    const { prompt, gaps, type } = exercise;
    const mainRule = ruleById.get(exercise.ruleIds[0]!);

    if (path !== `exercises/${exercise.ruleIds[0]}.json`)
      error('имя файла не совпадает с основным правилом');
    for (const ruleId of exercise.ruleIds)
      if (!ruleById.has(ruleId)) error(`нет правила ${ruleId}`);

    if (exercise.level !== LEVEL_OF_TYPE[type])
      error(`тип ${type} должен быть уровня ${LEVEL_OF_TYPE[type]}`);
    const blanks = prompt.text_sk.match(GAP)?.length ?? 0;
    if (TYPES_WITH_BLANKS.has(type) && blanks !== gaps.length)
      error(`пропусков в тексте ${blanks}, а ответов ${gaps.length}`);
    if (!TYPES_WITH_BLANKS.has(type) && (blanks !== 0 || gaps.length !== 1))
      error(`у типа ${type} должен быть один ответ и текст без пропусков`);
    if (type === 'translate_frame' && !prompt.ru) error('нет русской фразы (ru)');
    if (prompt.ru && !/\p{Script=Cyrillic}/u.test(prompt.ru)) error('ru не на русском');
    if (type === 'correct' && !prompt.prefill) error('нет исходного предложения (prefill)');

    gaps.forEach((gap, i) => {
      for (const { lexemeId, form } of gap.targets ?? []) {
        const lexeme = lexemeById.get(lexemeId);
        if (!lexeme) {
          error(`нет слова ${lexemeId}`);
          continue;
        }
        const value = lexeme.forms[form];
        if (value === undefined) {
          error(`у слова ${lexemeId} нет формы ${form}`);
          continue;
        }
        for (const answer of gap.answers)
          if (!tokenize(answer).includes(normalize(value)))
            error(`в ответе «${answer}» (пропуск ${i + 1}) нет формы ${value}`);
        if (!lexeme.verified) {
          // Draft rules are still waiting for the user, confirmed ones must be safe to learn from.
          if (mainRule?.status === 'confirmed') error(`слово ${lexemeId} не подтверждено`);
          else unverified.add(lexemeId);
        }
      }
    });

    const same = exercise.tags.includes(STRICT_TAG) ? normalize : normalizeLoose;
    for (const entry of exercise.diagnostics) {
      const gap = gaps[entry.gap];
      if (!gap) error(`диагностика для несуществующего пропуска ${entry.gap}`);
      else if (gap.answers.some((a) => same(a) === same(entry.answer)))
        error(`диагностика «${entry.answer}» совпадает с правильным ответом`);
      if (entry.confusedRuleId && !ruleById.has(entry.confusedRuleId))
        error(`нет правила ${entry.confusedRuleId}`);
    }
    // The app checks the content itself: every listed answer has to pass and every prepared
    // mistake has to come back with its own message.
    const right = gaps.map((gap) => gap.answers[0]!);
    const resultOf = (gap: number, answer: string) =>
      check(exercise, right.with(gap, answer), lexemeById).gaps[gap]!;
    gaps.forEach((gap, i) => {
      for (const answer of gap.answers)
        if (resultOf(i, answer).result !== 'correct')
          error(`приложение не принимает ответ «${answer}» (пропуск ${i + 1})`);
    });
    for (const entry of exercise.diagnostics)
      if (
        gaps[entry.gap] &&
        resultOf(entry.gap, entry.answer).diagnosis?.message_sk !== entry.message_sk
      )
        error(`диагностика «${entry.answer}» не срабатывает`);

    // Other forms of a target word are recognised without preparation, but a present tense has
    // typical forms that do not exist.
    const verb = gaps.some((gap) => gap.targets?.some(({ form }) => form.startsWith('pres.')));
    const least = verb ? 3 : 1;
    if (exercise.diagnostics.length < least || exercise.diagnostics.length > 6)
      warning(`диагностик ${exercise.diagnostics.length}, а нужно ${least}–6`);

    const promptKey = [prompt.text_sk, prompt.cue ?? '', prompt.ru ?? ''].map(normalize).join('|');
    if (exercise.status === 'active') {
      const twin = seenPrompts.get(promptKey);
      if (twin) error(`дубликат задания ${twin}`);
      else seenPrompts.set(promptKey, exercise.id);
    }

    const ruleOrder = mainRule && lessons.get(mainRule.lessonId)?.order;
    const later = exercise.lemmas.filter((lemma) => {
      const lexeme = lexemeById.get(lemma);
      if (!lexeme) {
        error(`нет слова ${lemma} из lemmas`);
        return false;
      }
      const order = lessons.get(lexeme.lessonId)?.order;
      return order !== undefined && ruleOrder !== undefined && order > ruleOrder;
    });
    if (later.length > 1) warning(`слова из более поздних уроков: ${later.join(', ')}`);

    checkSlovak(path, exercise.id, [
      prompt.instruction_sk,
      prompt.text_sk,
      prompt.cue,
      prompt.prefill,
      exercise.explanation_sk,
      ...gaps.flatMap((gap) => gap.answers),
      ...exercise.diagnostics.flatMap((d) =>
        d.kind === 'czech_form' ? [] : [d.answer, d.message_sk],
      ),
    ]);
  }

  // The app replaces the grammar exercises of a lesson, so every rule needs the whole way up.
  for (const { value: rule, path } of rules) {
    if (rule.status !== 'confirmed') continue;
    const levels = new Set(
      exercises
        .filter(({ value }) => value.status === 'active' && value.ruleIds[0] === rule.id)
        .map(({ value }) => value.level),
    );
    const missing = [1, 2, 3, 4].filter((level) => !levels.has(level as 1 | 2 | 3 | 4));
    if (missing.length > 0)
      add('warning', path, rule.id, `нет заданий уровня ${missing.join(', ')}`);
  }

  if (unverified.size > 0) {
    const words = [...unverified].join(', ');
    add('warning', 'lexicon/', undefined, `слова ждут подтверждения (${unverified.size}): ${words}`);
  }

  for (const { path, value: reading } of texts) {
    if (path !== `texts/${reading.id}.json`)
      add('error', path, reading.id, `текст должен лежать в texts/${reading.id}.json`);
    if (reading.lessonId && !lessons.has(reading.lessonId))
      add('error', path, reading.id, `нет урока ${reading.lessonId}`);
    checkSlovak(path, reading.id, [reading.title_sk, reading.topic_sk, reading.body_sk]);
    const questionIds = new Set<string>();
    for (const question of reading.questions) {
      const where = `${reading.id}/${question.id}`;
      if (questionIds.has(question.id)) add('error', path, where, 'id вопроса повторяется');
      questionIds.add(question.id);
      checkSlovak(path, where, [question.explanation_sk]);
      if (question.type === 'choice') {
        checkSlovak(path, where, [question.question_sk, ...question.options]);
        if (question.answer >= question.options.length)
          add('error', path, where, 'номер верного варианта больше числа вариантов');
        if (new Set(question.options.map(normalize)).size !== question.options.length)
          add('error', path, where, 'варианты повторяются');
      } else if (question.type === 'truefalse') {
        checkSlovak(path, where, [question.statement_sk]);
      } else {
        checkSlovak(path, where, [question.question_sk, ...question.answers]);
        for (const answer of question.answers)
          if (tokenize(answer).length > 4)
            add('warning', path, where, `длинный короткий ответ: ${answer}`);
      }
    }
    if (reading.questions.length < 3)
      add('warning', path, reading.id, 'меньше трёх вопросов к тексту');
  }

  return issues;
}
