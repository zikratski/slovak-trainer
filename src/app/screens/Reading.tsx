import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { answersFor, isRightReading, progressOf, rightAnswer } from '../../core/reading';
import type { ReadingAnswer, ReadingQuestion, ReadingText } from '../../core/schema';
import { answerReading } from '../../data/reading';
import { Markdown } from '../components/Markdown';
import { useContent } from '../data';
import { db } from '../db';

const useReadingAnswers = () => useLiveQuery(() => db.readings.orderBy('ts').toArray(), []);

export function Reading({ textId }: { textId: string | undefined }) {
  const content = useContent();
  const answers = useReadingAnswers();
  if (!answers) return null;
  const text = textId ? content.texts.get(textId) : undefined;
  if (text) return <TextScreen text={text} answers={answers} />;
  return <TextList answers={answers} />;
}

function TextList({ answers }: { answers: ReadingAnswer[] }) {
  const content = useContent();
  const lessonOrder = new Map(content.lessons.map((lesson) => [lesson.id, lesson.order]));
  const texts = [...content.texts.values()]
    .filter((text) => text.status === 'active')
    .sort(
      (a, b) =>
        a.level.localeCompare(b.level) ||
        (lessonOrder.get(a.lessonId ?? '') ?? 999) - (lessonOrder.get(b.lessonId ?? '') ?? 999) ||
        a.createdAt.localeCompare(b.createdAt),
    );
  const fresh = texts.filter((text) => !progressOf(text, answers).done);
  const read = texts.filter((text) => progressOf(text, answers).done);

  return (
    <main className="page">
      <h1>Čítanie</h1>
      {texts.length === 0 && <p>Texty tu zatiaľ nie sú.</p>}
      {fresh.length > 0 && <TextCards texts={fresh} answers={answers} />}
      {read.length > 0 && (
        <>
          <h2>Prečítané</h2>
          <TextCards texts={read} answers={answers} />
        </>
      )}
    </main>
  );
}

function TextCards({ texts, answers }: { texts: ReadingText[]; answers: ReadingAnswer[] }) {
  const content = useContent();
  return (
    <ul className="cards">
      {texts.map((text) => {
        const progress = progressOf(text, answers);
        const lesson = content.lessons.find((l) => l.id === text.lessonId);
        return (
          <li key={text.id}>
            <a className="card link" href={`#/citanie/${encodeURIComponent(text.id)}`}>
              <div className="card-head">
                <h2>{text.title_sk}</h2>
                <span className={`badge ${progress.done ? 'done' : progress.answered ? 'running' : ''}`}>
                  {progress.done
                    ? `${progress.correct} / ${progress.total}`
                    : progress.answered
                      ? 'rozčítaný'
                      : 'nový'}
                </span>
              </div>
              <p className="note">{metaOf(text, lesson?.order)}</p>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

function metaOf(text: ReadingText, lessonOrder: number | undefined): string {
  return [
    text.level,
    lessonOrder !== undefined && `lekcia ${lessonOrder}`,
    text.topic_sk,
    `otázky: ${text.questions.length}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

function TextScreen({ text, answers }: { text: ReadingText; answers: ReadingAnswer[] }) {
  const content = useContent();
  const mine = answersFor(text, answers);
  const progress = progressOf(text, answers);
  const lesson = content.lessons.find((l) => l.id === text.lessonId);
  return (
    <main className="page reading">
      <p>
        <a href="#/citanie">← Čítanie</a>
      </p>
      <h1>{text.title_sk}</h1>
      <p className="note">{metaOf(text, lesson?.order)}</p>
      <article className="reading-text" lang="sk">
        <Markdown text={text.body_sk} />
      </article>

      <h2>Otázky</h2>
      <ol className="questions">
        {text.questions.map((question) => (
          <Question key={question.id} text={text} question={question} answer={mine.get(question.id)} />
        ))}
      </ol>
      {progress.done && (
        <p className="result" role="status">
          Správne: {progress.correct} / {progress.total}
        </p>
      )}
    </main>
  );
}

function Question({
  text,
  question,
  answer,
}: {
  text: ReadingText;
  question: ReadingQuestion;
  answer: ReadingAnswer | undefined;
}) {
  const reply = (given: string) => void answerReading(db, text, question, given);
  const state = (value: string) => {
    if (!answer) return '';
    if (isRightReading(question, value)) return 'right';
    return answer.given === value ? 'wrong' : 'dim';
  };

  return (
    <li className={`card question ${answer ? (answer.correct ? 'right' : 'wrong') : ''}`}>
      {question.type === 'truefalse' ? (
        <p>
          <span className="note">Pravda alebo nepravda? </span>
          {question.statement_sk}
        </p>
      ) : (
        <p>{question.question_sk}</p>
      )}

      {question.type === 'choice' && (
        <div className="options">
          {question.options.map((option, i) => (
            <button
              key={option}
              type="button"
              className={state(String(i))}
              disabled={!!answer}
              onClick={() => reply(String(i))}
            >
              {option}
            </button>
          ))}
        </div>
      )}
      {question.type === 'truefalse' && (
        <div className="options two">
          {(['true', 'false'] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={state(value)}
              disabled={!!answer}
              onClick={() => reply(value)}
            >
              {value === 'true' ? 'Pravda' : 'Nepravda'}
            </button>
          ))}
        </div>
      )}
      {question.type === 'short' && <ShortAnswer answer={answer} onAnswer={reply} />}

      {answer && (
        <>
          <p className="verdict-line">
            {answer.correct ? 'Správne.' : `Nesprávne. Správne: ${rightAnswer(question)}`}
          </p>
          {question.explanation_sk && <p className="note">{question.explanation_sk}</p>}
        </>
      )}
    </li>
  );
}

function ShortAnswer({
  answer,
  onAnswer,
}: {
  answer: ReadingAnswer | undefined;
  onAnswer: (given: string) => void;
}) {
  const [value, setValue] = useState('');
  if (answer) return <p>Tvoja odpoveď: {answer.given}</p>;
  return (
    <form
      className="short-answer"
      onSubmit={(event) => {
        event.preventDefault();
        if (value.trim()) onAnswer(value.trim());
      }}
    >
      <input
        type="text"
        lang="sk"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        aria-label="Odpoveď"
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      <button type="submit" className="primary" disabled={!value.trim()}>
        Skontrolovať
      </button>
    </form>
  );
}
