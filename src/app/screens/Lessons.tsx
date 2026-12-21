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

/** A lesson is done once every rule has been managed up to its hardest exercises. */
function statusOf(env: Env, ruleIds: string[]): Status {
  if (ruleIds.length > 0 && ruleIds.every((id) => isMastered(env, id))) return 'done';
  return ruleIds.some((id) => env.states.has(id)) ? 'running' : 'new';
}

export function Lessons() {
  const content = useContent();
  const progress = useProgress();
  if (!progress) return null;
  return (
    <main className="page">
      <h1>Lekcie</h1>
      <ol className="cards">
        {content.lessons.map((lesson) => (
          <LessonCard key={lesson.id} env={progress.env} lesson={lesson} />
        ))}
      </ol>
    </main>
  );
}

function LessonCard({ env, lesson }: { env: Env; lesson: Lesson }) {
  const [choosing, setChoosing] = useState(false);
  const { content } = env;
  const ruleIds = lessonRuleIds(env, lesson);
  const status = statusOf(env, ruleIds);
  const mastered = ruleIds.filter((id) => isMastered(env, id)).length;
  const title = (id: string) => content.rules.get(id)?.title_sk ?? id;

  return (
    <li className="card">
      <div className="card-head">
        <h2>
          {lesson.order}. {lesson.title_sk}
        </h2>
        <span className={`badge ${status}`}>{STATUS[status]}</span>
      </div>
      {lesson.ruleIds.length === 0 ? (
        <p className="note">Táto lekcia zatiaľ nemá pravidlá.</p>
      ) : choosing ? (
        <RuleChooser env={env} lesson={lesson} title={title} onDone={() => setChoosing(false)} />
      ) : (
        <>
          <ul className="rows">
            {ruleIds.map((id) => (
              <li key={id}>
                <a href={`#/pravidla/${id}`}>
                  {title(id)}
                  {isMastered(env, id) && <span className="check"> ✓</span>}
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
          {ruleIds.length === 0 && <p className="note">Všetky pravidlá lekcie sú odstránené.</p>}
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
