import { useState } from 'react';
import type { Lesson } from '../../core/schema';
import { type Env, isMastered, isPlayable, lessonRuleIds } from '../../core/session';
import { removeRules, restoreRules, startLesson, startRule } from '../../data/actions';
import { useContent, useProgress } from '../data';
import { db } from '../db';
import { go } from '../route';
import { rulesCount } from '../text';

type Status = 'new' | 'running' | 'done';
const STATUS: Record<Status, string> = {
  new: 'nezačatá',
  running: 'prebieha',
  done: 'zvládnutá',
};

/** Rules without exercises to practise are 'off'. */
type RuleStatus = Status | 'off';
const RULE_STATUS: Record<RuleStatus, string> = {
  done: 'zvládnuté',
  running: 'začaté',
  new: 'nové',
  off: 'bez cvičení',
};

/** A lesson is done once every rule has been managed up to its hardest exercises. */
function statusOf(env: Env, ruleIds: string[]): Status {
  if (ruleIds.length > 0 && ruleIds.every((id) => isMastered(env, id))) return 'done';
  return ruleIds.some((id) => env.states.has(id)) ? 'running' : 'new';
}

function ruleStatusOf(env: Env, ruleId: string): RuleStatus {
  if (isMastered(env, ruleId)) return 'done';
  if (!isPlayable(env, ruleId)) return 'off';
  return env.states.has(ruleId) ? 'running' : 'new';
}

const OPEN_KEY = 'lekcie-otvorene';

/** Which lessons are unfolded, kept on this device. At first only the lessons in progress. */
function useOpenLessons(env: Env, lessons: readonly Lesson[]) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => {
    const saved = localStorage.getItem(OPEN_KEY);
    if (saved) return new Set(JSON.parse(saved) as string[]);
    const running = lessons.filter((l) => statusOf(env, lessonRuleIds(env, l)) === 'running');
    const first = lessons.find((l) => statusOf(env, lessonRuleIds(env, l)) !== 'done');
    return new Set((running.length > 0 ? running : first ? [first] : []).map((l) => l.id));
  });
  const set = (id: string, isOpen: boolean) => {
    if (open.has(id) === isOpen) return;
    const next = new Set(open);
    if (isOpen) next.add(id);
    else next.delete(id);
    localStorage.setItem(OPEN_KEY, JSON.stringify([...next]));
    setOpen(next);
  };
  return { open, set };
}

export function Lessons() {
  const progress = useProgress();
  if (!progress) return null;
  return <LessonList env={progress.env} />;
}

function LessonList({ env }: { env: Env }) {
  const content = useContent();
  const { open, set } = useOpenLessons(env, content.lessons);
  return (
    <main className="page">
      <h1>Lekcie</h1>
      <p className="legend">
        {(['done', 'running', 'new'] as const).map((status) => (
          <span key={status}>
            <span className={`dot ${status}`} /> {RULE_STATUS[status]}{' '}
          </span>
        ))}
      </p>
      <ol className="cards">
        {content.lessons.map((lesson) => (
          <LessonCard
            key={lesson.id}
            env={env}
            lesson={lesson}
            open={open.has(lesson.id)}
            onToggle={(isOpen) => set(lesson.id, isOpen)}
          />
        ))}
      </ol>
    </main>
  );
}

function LessonCard({
  env,
  lesson,
  open,
  onToggle,
}: {
  env: Env;
  lesson: Lesson;
  open: boolean;
  onToggle: (open: boolean) => void;
}) {
  const [choosing, setChoosing] = useState(false);
  const { content } = env;
  const ruleIds = lessonRuleIds(env, lesson);
  const status = statusOf(env, ruleIds);
  const mastered = ruleIds.filter((id) => isMastered(env, id)).length;
  const title = (id: string) => content.rules.get(id)?.title_sk ?? id;

  return (
    <li>
      <details
        className="card lesson"
        open={open}
        onToggle={(event) => onToggle(event.currentTarget.open)}
      >
        <summary>
          <div className="card-head">
            <h2>
              <span className="chevron" aria-hidden="true">
                ›
              </span>
              {lesson.order}. {lesson.title_sk}
            </h2>
            <span className={`badge ${status}`}>{STATUS[status]}</span>
          </div>
          {ruleIds.length > 0 && (
            <span
              className="dots"
              aria-label={`Zvládnuté: ${mastered} / ${rulesCount(ruleIds.length)}`}
            >
              {ruleIds.map((id) => (
                <span key={id} className={`dot ${ruleStatusOf(env, id)}`} />
              ))}
            </span>
          )}
        </summary>
        <div className="lesson-body">
          {lesson.ruleIds.length === 0 ? (
            <p className="note">Táto lekcia zatiaľ nemá pravidlá.</p>
          ) : choosing ? (
            <RuleChooser
              env={env}
              lesson={lesson}
              title={title}
              onDone={() => setChoosing(false)}
            />
          ) : (
            <>
              <ul className="rows">
                {ruleIds.map((id) => (
                  <li key={id} className={`rule-row ${ruleStatusOf(env, id)}`}>
                    <a href={`#/pravidla/${id}`}>
                      <span className={`dot ${ruleStatusOf(env, id)}`} aria-hidden="true" />
                      <span>
                        {title(id)}
                        {isMastered(env, id) && <span className="check"> ✓</span>}
                        <span className="visually-hidden">
                          {' '}
                          ({RULE_STATUS[ruleStatusOf(env, id)]})
                        </span>
                      </span>
                    </a>
                    {isPlayable(env, id) && (
                      <button
                        type="button"
                        aria-label={`Cvičiť pravidlo: ${title(id)}`}
                        onClick={() => void startRule(db, content, id).then(() => go('relacia'))}
                      >
                        Cvičiť
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {ruleIds.length === 0 && (
                <p className="note">Všetky pravidlá lekcie sú odstránené.</p>
              )}
              {status === 'running' && (
                <p className="note">
                  Zvládnuté: {mastered} / {rulesCount(ruleIds.length)}
                </p>
              )}
              {ruleIds.length > 0 && (
                <button
                  type="button"
                  className={status === 'done' ? '' : 'primary'}
                  onClick={() => void startLesson(db, content, lesson).then(() => go('relacia'))}
                >
                  {status === 'done'
                    ? 'Cvičiť lekciu znova'
                    : status === 'running'
                      ? 'Pokračovať v lekcii'
                      : 'Cvičiť lekciu'}
                </button>
              )}
              <button type="button" className="quiet" onClick={() => setChoosing(true)}>
                Vybrať pravidlá
              </button>
            </>
          )}
        </div>
      </details>
    </li>
  );
}

/** Removes and brings back several rules of a lesson at once. */
function RuleChooser({
  env,
  lesson,
  title,
  onDone,
}: {
  env: Env;
  lesson: Lesson;
  title: (ruleId: string) => string;
  onDone: () => void;
}) {
  const [kept, setKept] = useState(() => new Set(lessonRuleIds(env, lesson)));
  const toggle = (id: string) => {
    const next = new Set(kept);
    if (!next.delete(id)) next.add(id);
    setKept(next);
  };
  const save = async () => {
    const { removedRuleIds, content } = env;
    await restoreRules(
      db,
      lesson.ruleIds.filter((id) => kept.has(id) && removedRuleIds.has(id)),
    );
    await removeRules(
      db,
      content,
      lesson.ruleIds.filter((id) => !kept.has(id) && !removedRuleIds.has(id)),
    );
    onDone();
  };
  return (
    <>
      <p>Nechaj zaškrtnuté pravidlá, ktoré chceš cvičiť. Ostatné sa odstránia.</p>
      <ul className="choices">
        {lesson.ruleIds.map((id) => (
          <li key={id}>
            <label>
              <input type="checkbox" checked={kept.has(id)} onChange={() => toggle(id)} />
              <span>{title(id)}</span>
            </label>
          </li>
        ))}
      </ul>
      <button type="button" className="primary" onClick={() => void save()}>
        Uložiť výber
      </button>
      <button type="button" className="quiet" onClick={onDone}>
        Zrušiť
      </button>
    </>
  );
}
