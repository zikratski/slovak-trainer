import { isRightReading } from '../core/reading';
import type { ReadingQuestion, ReadingText } from '../core/schema';
import { newId, type TrainerDb } from './db';

/** Saves the first answer to a question; a second tap or a later change is ignored. */
export async function answerReading(
  db: TrainerDb,
  text: ReadingText,
  question: ReadingQuestion,
  given: string,
  now = new Date(),
): Promise<void> {
  await db.transaction('rw', db.readings, async () => {
    const earlier = await db.readings
      .where('textId')
      .equals(text.id)
      .filter((a) => a.textVersion === text.version && a.questionId === question.id)
      .count();
    if (earlier > 0) return;
    await db.readings.put({
      id: newId(),
      ts: now.toISOString(),
      textId: text.id,
      textVersion: text.version,
      questionId: question.id,
      questionType: question.type,
      given,
      correct: isRightReading(question, given),
      track: 'reading',
      sent: 0,
    });
  });
}
