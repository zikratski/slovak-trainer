import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isRightReading, progressOf, rightAnswer } from '../src/core/reading';
import type { ReadingText } from '../src/core/schema';
import { validateContent } from '../src/core/validate';
import { exportBackup, importBackup } from '../src/data/backup';
import { TrainerDb } from '../src/data/db';
import { answerReading } from '../src/data/reading';
import { content, toFiles } from './fixtures';

const NOW = new Date(2026, 11, 22, 10);

function reading(change: Partial<ReadingText> = {}): ReadingText {
  return {
    id: 'A1-L01-park',
    title_sk: 'V parku',
    level: 'A1',
    lessonId: 'A1-L01',
    source: 'free',
    body_sk: 'Peter býva v Košiciach.\n\nRád chodí do parku.',
    questions: [
      { id: 'q1', type: 'choice', question_sk: 'Kde býva Peter?', options: ['V Bratislave', 'V Košiciach'], answer: 1 },
      { id: 'q2', type: 'truefalse', statement_sk: 'Peter nerád chodí do parku.', answer: false },
      { id: 'q3', type: 'short', question_sk: 'Kam rád chodí Peter?', answers: ['do parku', 'do parku chodí'] },
    ],
    createdAt: '2026-12-22',
    version: 1,
    status: 'active',
    track: 'reading',
    ...change,
  };
}

describe('reading answers', () => {
  const [choice, statement, short] = reading().questions;

  it('checks each kind of question', () => {
    expect(isRightReading(choice!, '1')).toBe(true);
    expect(isRightReading(choice!, '0')).toBe(false);
    expect(isRightReading(statement!, 'false')).toBe(true);
    expect(isRightReading(statement!, 'true')).toBe(false);
    expect(isRightReading(short!, 'Do parku!')).toBe(true);
    expect(isRightReading(short!, 'do kina')).toBe(false);
    expect(isRightReading(short!, '')).toBe(false);
  });

  it('forgives missing diacritics in a short answer', () => {
    const question = { ...short!, answers: ['v Košiciach'] };
    expect(isRightReading(question, 'v kosiciach')).toBe(true);
  });

  it('shows the right answer', () => {
    expect(rightAnswer(choice!)).toBe('V Košiciach');
    expect(rightAnswer(statement!)).toBe('Nepravda');
    expect(rightAnswer(short!)).toBe('do parku');
  });
});

describe('saving reading answers', () => {
  let db: TrainerDb;
  let counter = 0;
  beforeEach(() => {
    db = new TrainerDb(`reading-${counter++}`);
  });
  afterEach(() => db.delete());

  it('keeps only the first answer to a question', async () => {
    const text = reading();
    await answerReading(db, text, text.questions[0]!, '0', NOW);
    await answerReading(db, text, text.questions[0]!, '1', NOW);
    const saved = await db.readings.toArray();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ given: '0', correct: false, questionType: 'choice', sent: 0 });
  });

  it('counts a text as read once every question has an answer', async () => {
    const text = reading();
    for (const [question, given] of [
      [text.questions[0]!, '1'],
      [text.questions[1]!, 'true'],
    ] as const)
      await answerReading(db, text, question, given, NOW);
    expect(progressOf(text, await db.readings.toArray())).toEqual({
      answered: 2,
      correct: 1,
      total: 3,
      done: false,
    });
    await answerReading(db, text, text.questions[2]!, 'do parku', NOW);
    expect(progressOf(text, await db.readings.toArray()).done).toBe(true);
    // A corrected text starts again.
    expect(progressOf(reading({ version: 2 }), await db.readings.toArray()).answered).toBe(0);
  });

  it('goes into a backup and comes back', async () => {
    const text = reading();
    await answerReading(db, text, text.questions[0]!, '1', NOW);
    const backup = await exportBackup(db, NOW);
    await db.readings.clear();
    await importBackup(db, backup);
    expect(await db.readings.count()).toBe(1);
  });

  it('reads an older backup without reading answers', async () => {
    const { readings: _, ...old } = await exportBackup(db, NOW);
    await importBackup(db, old);
    expect(await db.readings.count()).toBe(0);
  });
});

describe('validating texts', () => {
  const check = (text: unknown, path = 'texts/A1-L01-park.json') =>
    validateContent([...toFiles(content()), { path, bytes: 100, json: text }]).filter(
      (issue) => issue.path.startsWith('texts/'),
    );

  it('accepts a good text', () => {
    expect(check(reading())).toEqual([]);
  });

  it('finds broken questions', () => {
    const messages = check(
      reading({
        lessonId: 'A1-L99',
        questions: [
          { id: 'q1', type: 'choice', question_sk: 'Kde?', options: ['tu', 'Tu'], answer: 2 },
          { id: 'q1', type: 'short', question_sk: 'Kto?', answers: ['Пётр'] },
        ],
      }),
    ).map((issue) => issue.message);
    expect(messages).toEqual(
      expect.arrayContaining([
        'нет урока A1-L99',
        'id вопроса повторяется',
        'номер верного варианта больше числа вариантов',
        'варианты повторяются',
        expect.stringContaining('кириллица'),
        'меньше трёх вопросов к тексту',
      ]),
    );
  });

  it('wants the file named after the text', () => {
    expect(check(reading(), 'texts/other.json')[0]!.message).toContain('texts/A1-L01-park.json');
  });
});
