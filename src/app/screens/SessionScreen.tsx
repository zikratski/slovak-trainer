import { type ReactNode, useEffect, useRef, useState } from 'react';
import { check, type CheckResult } from '../../core/check';
import { normalize } from '../../core/normalize';
import type { Exercise, Rule } from '../../core/schema';
import type { Env } from '../../core/session';
import type { Session } from '../../core/state';
import {
  commitAnswer,
  finishIntro,
  flagExercise,
  freezeRule,
  postponeExercise,
  removeRules,
  repairSession,
  startLesson,
  startRule,
  submitAnswer,
} from '../../data/actions';
import { setSession } from '../../data/db';
import { LetterBar, useAnswerFields } from '../components/AnswerInput';
import { GivenAnswer, MarkedAnswer } from '../components/Feedback';
import { GapText } from '../components/GapText';
import { RuleCard, RuleTable } from '../components/RuleCard';
import { Sheet } from '../components/Sheet';
import { useContent, useProgress } from '../data';
import { db } from '../db';
import { go } from '../route';
import { autoSync } from '../syncing';
import { exercisesCount, topicTitle } from '../text';

/** Where a session was started, and where it returns. */
function originOf({ lessonId, ruleId }: Session): { path: string; label: string } {
  if (lessonId) return { path: 'lekcie', label: 'Späť na lekcie' };
  if (ruleId) return { path: `pravidla/${ruleId}`, label: 'Späť na pravidlo' };
  return { path: '', label: 'Domov' };
}

export function SessionScreen() {
  const content = useContent();
  const progress = useProgress();
  const session = progress?.session;
  const item = session?.queue[0];
  const exercise = item && content.exercises.get(item.exerciseId ?? '');
  const broken = !!item && (!exercise || !!progress?.env.flagged.has(exercise.id));

  useEffect(() => {
    // The exercise was removed or switched off by a content update: choose another one.
    if (broken) void repairSession(db, content);
  }, [broken, content]);

  const missing = !!progress && !session;
  useEffect(() => {
    // The summary clears the session after it has already gone to another screen.
    if (missing && window.location.hash === '#/relacia') go('');
  }, [missing]);

  if (!progress || !session || broken) return null;
  if (!item || !exercise) return <Summary session={session} />;

  const rule = content.rules.get(item.ruleId)!;
  return (
    <div className="session">
      <SessionBar session={session} topic={topicTitle(content, item.ruleId)} level={exercise.level} />
      {item.intro ? (
        <Intro key={rule.id} rule={rule} />
      ) : (
        <Task
          key={`${session.done}-${exercise.id}`}
          env={progress.env}
          session={session}
          exercise={exercise}
          rule={rule}
        />
      )}
    </div>
  );
}

function SessionBar({ session, topic, level }: { session: Session; topic: string; level: number }) {
  const total = session.done + session.queue.length;
  return (
    <header className="session-bar">
      <button type="button" className="icon" aria-label="Ukončiť a pokračovať neskôr" onClick={() => go(originOf(session).path)}>
        ✕
      </button>
      <div className="session-info">
        <div>
          <span>
            {topic} · úroveň {level}
          </span>
          <span>
            {session.done + 1} / {total}
          </span>
        </div>
        <progress value={session.done} max={total} aria-label="Priebeh relácie" />
      </div>
    </header>
  );
}

function Intro({ rule }: { rule: Rule }) {
  const [removing, setRemoving] = useState(false);
  return (
    <>
      <main className="task">
        <p className="eyebrow">Nové pravidlo</p>
        <h1>{rule.title_sk}</h1>
        <RuleCard rule={rule} />
      </main>
      <footer className="actions">
        <button type="button" className="primary" onClick={() => void finishIntro(db)}>
          Rozumiem, ideme cvičiť
        </button>
        <button type="button" className="quiet" onClick={() => setRemoving(true)}>
          Toto viem – odstrániť pravidlo
        </button>
      </footer>
      {removing && <RemoveSheet rule={rule} onClose={() => setRemoving(false)} />}
    </>
  );
}

const WHOLE_ANSWER: ReadonlySet<Exercise['type']> = new Set(['form', 'qa', 'transform', 'correct']);

function Prompt({ exercise, children }: { exercise: Exercise; children?: ReactNode }) {
  const { prompt } = exercise;
  return (
    <>
      <p className="instruction">{prompt.instruction_sk}</p>
      {prompt.ru && (
        <p className="ru" lang="ru">
          {prompt.ru}
        </p>
      )}
      <div className="task-text">{children}</div>
      {prompt.cue && <p className="cue">({prompt.cue})</p>}
    </>
  );
}

type TaskProps = { env: Env; session: Session; exercise: Exercise; rule: Rule };

function Task({ env, session, exercise, rule }: TaskProps) {
  const { pending } = session;
  const [menu, setMenu] = useState(false);
  let body: ReactNode;
  if (!pending) {
    body = <Question exercise={exercise} rule={rule} onMenu={() => setMenu(true)} />;
  } else if (pending.tooEasy) {
    body = <TooEasy exercise={exercise} />;
  } else {
    const result = check(exercise, pending.given, env.content.lexicon);
    body = (
      <Result
        exercise={exercise}
        rule={rule}
        result={result}
        given={pending.given}
        rated={result.result === 'correct' && !pending.hintUsed}
        ruleKnown={(env.states.get(rule.id)?.streak ?? 0) >= 2}
        onMenu={() => setMenu(true)}
      />
    );
  }
  return (
    <>
      {body}
      {menu && (
        <TaskMenu
          rule={rule}
          answered={!!pending}
          introduced={env.states.has(rule.id)}
          onClose={() => setMenu(false)}
        />
      )}
    </>
  );
}

// ---------- before the answer ----------

function Question({
  exercise,
  rule,
  onMenu,
}: {
  exercise: Exercise;
  rule: Rule;
  onMenu: () => void;
}) {
  const [values, setValues] = useState(() =>
    exercise.gaps.map(() => exercise.prompt.prefill ?? ''),
  );
  const [hint, setHint] = useState(false);
  const ready = values.every((value) => value.trim());
  const submit = () => {
    if (ready) void submitAnswer(db, values, { hintUsed: hint });
  };
  const { props, insert } = useAnswerFields(values, setValues, submit);
  const whole = WHOLE_ANSWER.has(exercise.type);

  return (
    <>
      <main className="task">
        {whole ? (
          <>
            <Prompt exercise={exercise}>
              {exercise.type !== 'correct' && <p className="task-line">{exercise.prompt.text_sk}</p>}
            </Prompt>
            <textarea className="whole-answer" rows={2} aria-label="Odpoveď" autoFocus {...props(0)} />
          </>
        ) : (
          <Prompt exercise={exercise}>
            <GapText
              text={exercise.prompt.text_sk}
              renderGap={(i) => (
                <input
                  type="text"
                  className="gap"
                  style={{ width: `${Math.max(6, (values[i] ?? '').length + 1)}ch` }}
                  aria-label={`Medzera ${i + 1}`}
                  autoFocus={i === 0}
                  {...props(i)}
                />
              )}
            />
          </Prompt>
        )}
        <LetterBar onLetter={insert} />
        {hint && (
          <section className="hint">
            <h2>{rule.title_sk}</h2>
            {rule.table && <RuleTable table={rule.table} />}
          </section>
        )}
      </main>
      <footer className="actions">
        <button type="button" className="primary" disabled={!ready} onClick={submit}>
          Skontrolovať
        </button>
        <div className="action-row">
          <button type="button" onClick={() => setHint(true)} disabled={hint}>
            Nápoveda
          </button>
          <button
            type="button"
            onClick={() => void submitAnswer(db, [], { hintUsed: hint, tooEasy: true })}
          >
            Príliš ľahké
          </button>
          <button type="button" className="menu-button" aria-label="Ďalšie možnosti" onClick={onMenu}>
            ⋯
          </button>
        </div>
      </footer>
    </>
  );
}

// ---------- after the answer ----------

function RuleLink({ rule }: { rule: Rule }) {
  return (
    <details className="more">
      <summary>Pravidlo: {rule.title_sk}</summary>
      <RuleCard rule={rule} />
    </details>
  );
}

/** Primary button that takes the focus, so that Enter continues. */
function NextButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);
  return (
    <button ref={ref} type="button" className="primary" onClick={onClick}>
      {children}
    </button>
  );
}

const HEADINGS = { correct: 'Správne', almost: 'Takmer', wrong: 'Nesprávne' } as const;

function Result({
  exercise,
  rule,
  result,
  given,
  rated,
  ruleKnown,
  onMenu,
}: {
  exercise: Exercise;
  rule: Rule;
  result: CheckResult;
  given: string[];
  rated: boolean;
  /** The last answers to this rule were right, so the problem is rather the word. */
  ruleKnown: boolean;
  onMenu: () => void;
}) {
  const content = useContent();
  const next = (rating?: 2 | 3 | 4) => void commitAnswer(db, content, rating ? { rating } : {});
  const whole = WHOLE_ANSWER.has(exercise.type);
  const outcome = result.result;

  return (
    <>
      <main className={`task ${outcome}`}>
        <div className="verdict">
          <h1 role="status">{HEADINGS[outcome]}</h1>
          <button type="button" className="menu-button" aria-label="Ďalšie možnosti" onClick={onMenu}>
            ⋯
          </button>
        </div>
        <Prompt exercise={exercise}>
          {whole ? (
            <p className="task-line">{exercise.prompt.text_sk}</p>
          ) : (
            <GapText
              text={exercise.prompt.text_sk}
              renderGap={(i) => (
                <span
                  className={`filled ${result.gaps[i]!.result === 'almost' ? 'almost' : 'correct'}`}
                >
                  {result.gaps[i]!.result === 'correct' ? given[i] : result.gaps[i]!.expected}
                </span>
              )}
            />
          )}
        </Prompt>

        {whole && outcome === 'correct' && <p className="answer-line">{result.gaps[0]!.expected}</p>}
        {result.gaps.map((gap) => {
          if (gap.result === 'almost')
            return (
              <div key={gap.gap} className="gap-feedback">
                <MarkedAnswer gap={gap} />
                <p>Pozor na znamienka: dĺžne, mäkčene, vokáň a dve bodky.</p>
              </div>
            );
          if (gap.result === 'wrong')
            return (
              <div key={gap.gap} className="gap-feedback">
                <p>Tvoja odpoveď: {gap.diff && <GivenAnswer diff={gap.diff} />}</p>
                <p>
                  Správne: <strong className="answer">{gap.expected}</strong>
                </p>
                {gap.diagnosis?.message_sk && <p>{gap.diagnosis.message_sk}</p>}
                <WordInfo exercise={exercise} gap={gap.gap} ruleKnown={ruleKnown} />
              </div>
            );
          return null;
        })}

        {outcome !== 'correct' && (
          <div className="excuses">
            <button type="button" onClick={() => void commitAnswer(db, content, { slip: true })}>
              Preklep – vedel som to
            </button>
            <button type="button" onClick={() => void commitAnswer(db, content, { misread: true })}>
              Nepochopil som úlohu – vedel som to
            </button>
          </div>
        )}

        {outcome === 'correct' ? (
          <details className="more">
            <summary>Vysvetlenie</summary>
            <p>{exercise.explanation_sk}</p>
            <RuleCard rule={rule} />
          </details>
        ) : (
          <>
            <p className="explanation">{exercise.explanation_sk}</p>
            <RuleLink rule={rule} />
          </>
        )}
      </main>

      {outcome === 'wrong' ? (
        <Retype
          answers={result.gaps.filter((gap) => gap.result === 'wrong').map((gap) => gap.expected)}
          onDone={() => next()}
        />
      ) : (
        <footer className="actions">
          {rated ? (
            <div className="rating">
              <button type="button" onClick={() => next(2)}>
                Ťažké
              </button>
              <NextButton onClick={() => next(3)}>Dobré</NextButton>
              <button type="button" onClick={() => next(4)}>
                Veľmi ľahké
              </button>
            </div>
          ) : (
            <NextButton onClick={() => next()}>Ďalej</NextButton>
          )}
        </footer>
      )}
    </>
  );
}

const GENDER = { m: 'mužský rod', f: 'ženský rod', n: 'stredný rod' } as const;

/** Links the word itself to its pattern: the rule may be clear, but not that the word follows it. */
function WordInfo({
  exercise,
  gap,
  ruleKnown,
}: {
  exercise: Exercise;
  gap: number;
  ruleKnown: boolean;
}) {
  const { lexicon } = useContent();
  return exercise.gaps[gap]?.targets?.map(({ lexemeId }) => {
    const word = lexicon.get(lexemeId);
    if (!word?.vzor) return null;
    const pattern = [word.gender && GENDER[word.gender], `vzor ${word.vzor}`].filter(Boolean);
    return (
      <p key={lexemeId}>
        Slovo <strong>{word.lemma}</strong>: {pattern.join(', ')}.
        {ruleKnown && ' Pravidlo vieš, zapamätaj si toto slovo.'}
      </p>
    );
  });
}

/** After a mistake the right answer has to be typed once before going on. */
function Retype({ answers, onDone }: { answers: string[]; onDone: () => void }) {
  const [values, setValues] = useState(() => answers.map(() => ''));
  const ok = answers.map((answer, i) => normalize(answer) === normalize(values[i] ?? ''));
  const ready = ok.every(Boolean);
  const { props, insert } = useAnswerFields(values, setValues, () => {
    if (ready) onDone();
  });
  return (
    <footer className="actions retype">
      <p id="retype-label">Prepíš správnu odpoveď:</p>
      {answers.map((answer, i) => (
        <input
          key={i}
          type="text"
          className={ok[i] ? 'ok' : ''}
          aria-labelledby="retype-label"
          placeholder={answer}
          // On a phone the keyboard would cover the diagnosis before it has been read.
          autoFocus={i === 0 && window.matchMedia('(pointer: fine)').matches}
          {...props(i)}
        />
      ))}
      <LetterBar onLetter={insert} />
      <button type="button" className="primary" disabled={!ready} onClick={onDone}>
        Ďalej
      </button>
    </footer>
  );
}

function TooEasy({ exercise }: { exercise: Exercise }) {
  const content = useContent();
  const whole = WHOLE_ANSWER.has(exercise.type);
  return (
    <>
      <main className="task">
        <h1>Správna odpoveď</h1>
        <Prompt exercise={exercise}>
          {whole ? (
            <p className="task-line">{exercise.prompt.text_sk}</p>
          ) : (
            <GapText
              text={exercise.prompt.text_sk}
              renderGap={(i) => <span className="filled correct">{exercise.gaps[i]!.answers[0]}</span>}
            />
          )}
        </Prompt>
        {whole && <p className="answer-line">{exercise.gaps[0]!.answers[0]}</p>}
        <p className="explanation">{exercise.explanation_sk}</p>
      </main>
      <footer className="actions">
        <div className="rating two">
          <button type="button" onClick={() => void commitAnswer(db, content, { knew: false })}>
            Nevedel som
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => void commitAnswer(db, content, { knew: true })}
          >
            Vedel som
          </button>
        </div>
      </footer>
    </>
  );
}

// ---------- menu ----------

function TaskMenu({
  rule,
  answered,
  introduced,
  onClose,
}: {
  rule: Rule;
  answered: boolean;
  introduced: boolean;
  onClose: () => void;
}) {
  const content = useContent();
  const [view, setView] = useState<'menu' | 'freeze' | 'remove' | 'flag'>('menu');
  const [comment, setComment] = useState('');
  const run = (action: Promise<unknown>) => void action.then(onClose);

  if (view === 'freeze')
    return (
      <Sheet title="Odložiť pravidlo" onClose={onClose}>
        <FreezeOptions onChoose={(days) => run(freezeRule(db, content, rule.id, days))} />
      </Sheet>
    );
  if (view === 'remove') return <RemoveSheet rule={rule} onClose={onClose} />;
  if (view === 'flag')
    return (
      <Sheet title="Chyba v úlohe" onClose={onClose}>
        <p>Úloha sa hneď vypne. Komentár nie je povinný.</p>
        <textarea
          rows={3}
          aria-label="Komentár"
          value={comment}
          onChange={(event) => setComment(event.target.value)}
        />
        <button
          type="button"
          className="primary"
          onClick={() => run(flagExercise(db, content, comment))}
        >
          Vypnúť úlohu
        </button>
      </Sheet>
    );
  return (
    <Sheet title="Možnosti" onClose={onClose}>
      {!answered && (
        <>
          <button type="button" onClick={() => run(postponeExercise(db, content))}>
            Teraz nie
          </button>
          {introduced && (
            <button type="button" onClick={() => setView('freeze')}>
              Odložiť pravidlo
            </button>
          )}
          <button type="button" onClick={() => setView('remove')}>
            Odstrániť pravidlo
          </button>
        </>
      )}
      <button type="button" onClick={() => setView('flag')}>
        Chyba v úlohe
      </button>
    </Sheet>
  );
}

export function RemoveSheet({
  rule,
  onClose,
  onDone = onClose,
}: {
  rule: Rule;
  onClose: () => void;
  onDone?: () => void;
}) {
  const content = useContent();
  return (
    <Sheet title="Odstrániť pravidlo" onClose={onClose}>
      <p>
        <strong>{rule.title_sk}</strong>
      </p>
      <p>
        Pravidlo zmizne z lekcií, z opakovania aj zo štatistiky. Vrátiť ho môžeš na stránke Pravidlá,
        úplne dole.
      </p>
      <button
        type="button"
        className="primary"
        onClick={() => void removeRules(db, content, [rule.id]).then(onDone)}
      >
        Odstrániť
      </button>
    </Sheet>
  );
}

export function FreezeOptions({ onChoose }: { onChoose: (days: number | undefined) => void }) {
  return (
    <>
      <button type="button" onClick={() => onChoose(3)}>
        Na 3 dni
      </button>
      <button type="button" onClick={() => onChoose(7)}>
        Na týždeň
      </button>
      <button type="button" onClick={() => onChoose(30)}>
        Na mesiac
      </button>
      <button type="button" onClick={() => onChoose(undefined)}>
        Kým ho nevrátim
      </button>
    </>
  );
}

// ---------- end ----------

function Summary({ session }: { session: Session }) {
  const content = useContent();
  const { correct, almost, wrong } = session.tally;
  const { lessonId, ruleId } = session;
  const lesson = content.lessons.find((item) => item.id === lessonId);
  const origin = originOf(session);
  const again = ruleId
    ? () => startRule(db, content, ruleId)
    : lesson && (() => startLesson(db, content, lesson));
  useEffect(() => void autoSync(), []);
  return (
    <div className="session">
      <main className="task summary">
        <h1>Hotovo</h1>
        <p>{exercisesCount(session.done)}</p>
        <dl className="numbers">
          <div className="correct">
            <dt>Správne</dt>
            <dd>{correct}</dd>
          </div>
          <div className="almost">
            <dt>Takmer</dt>
            <dd>{almost}</dd>
          </div>
          <div className="wrong">
            <dt>Chyby</dt>
            <dd>{wrong}</dd>
          </div>
        </dl>
        {session.promotedRuleIds.length > 0 && (
          <>
            <h2>Vyššia úroveň</h2>
            <ul>
              {session.promotedRuleIds.map((id) => (
                <li key={id}>{content.rules.get(id)?.title_sk ?? id}</li>
              ))}
            </ul>
          </>
        )}
      </main>
      <footer className="actions">
        <NextButton
          onClick={() => {
            go(origin.path);
            void setSession(db, undefined);
          }}
        >
          {origin.label}
        </NextButton>
        {again && session.done > 0 && (
          <button type="button" onClick={() => void again()}>
            {ruleId ? 'Cvičiť znova' : 'Pokračovať v lekcii'}
          </button>
        )}
      </footer>
    </div>
  );
}
