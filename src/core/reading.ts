import { normalizeLoose } from './normalize';
import type { ReadingAnswer, ReadingQuestion, ReadingText } from './schema';

/**
 * Checks an answer to a reading question. `given` is the option index for a choice,
 * "true" or "false" for a statement and the typed words for a short answer.
 * Reading tests understanding, not spelling, so missing diacritics are forgiven.
 */
export function isRightReading(question: ReadingQuestion, given: string): boolean {
  switch (question.type) {
    case 'choice':
      return given === String(question.answer);
    case 'truefalse':
      return given === String(question.answer);
    case 'short': {
      const typed = normalizeLoose(given);
      return typed !== '' && question.answers.some((answer) => normalizeLoose(answer) === typed);
    }
  }
}

/** The right answer as the learner should see it. */
export function rightAnswer(question: ReadingQuestion): string {
  switch (question.type) {
    case 'choice':
      return question.options[question.answer]!;
    case 'truefalse':
      return question.answer ? 'Pravda' : 'Nepravda';
    case 'short':
      return question.answers[0]!;
  }
}

export type TextProgress = { answered: number; correct: number; total: number; done: boolean };

/** Answers to the current version of the text: a corrected text can be read again. */
export function answersFor(
  text: ReadingText,
  answers: readonly ReadingAnswer[],
): Map<string, ReadingAnswer> {
  const byQuestion = new Map<string, ReadingAnswer>();
  for (const answer of answers)
    if (answer.textId === text.id && answer.textVersion === text.version)
      if (!byQuestion.has(answer.questionId)) byQuestion.set(answer.questionId, answer);
  return byQuestion;
}

export function progressOf(text: ReadingText, answers: readonly ReadingAnswer[]): TextProgress {
  const mine = answersFor(text, answers);
  const asked = text.questions.filter((question) => mine.has(question.id));
  const correct = asked.filter((question) => mine.get(question.id)!.correct).length;
  const total = text.questions.length;
  return { answered: asked.length, correct, total, done: asked.length === total };
}
