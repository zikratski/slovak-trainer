import type { Lesson } from '../../core/schema';
import { type Env, isMastered } from '../../core/session';
import { closeLesson, openLesson, startLesson } from '../../data/actions';
import { useContent, useProgress } from '../data';
import { db } from '../db';
import { go } from '../route';
import { rulesCount } from '../text';

type Status = 'closed' | 'running' | 'done';
const STATUS: Record<Status, string> = { closed: 'zatvorená', running: 'prebieha', done: 'zvládnutá' };

/** A lesson is done once every rule has been managed up to its hardest exercises. */
function statusOf(env: Env, lesson: Lesson): Status {
  if (!env.openedLessonIds.has(lesson.id)) return 'closed';
  return lesson.ruleIds.length > 0 && lesson.ruleIds.every((id) => isMastered(env, id))
    ? 'done'
    : 'running';
}

export function Lessons() {
  const content = useContent();
  const progress = useProgress();
  if (!progress) return null;
  const { env } = progress;

  return (
    <main className="page">
      <h1>Lekcie</h1>
      <ol className="cards">
        {content.lessons.map((lesson) => {
          const status = statusOf(env, lesson);
          const mastered = lesson.ruleIds.filter((id) => isMastered(env, id)).length;
          const introduced = lesson.ruleIds.filter((id) => env.states.has(id)).length;
          return (
            <li key={lesson.id} className="card">
              <div className="card-head">
                <h2>
                  {lesson.order}. {lesson.title_sk}
                </h2>
                <span className={`badge ${status}`}>{STATUS[status]}</span>
              </div>
              {lesson.ruleIds.length === 0 ? (
                <p className="note">Táto lekcia zatiaľ nemá pravidlá.</p>
              ) : (
                <ul className="plain">
                  {lesson.ruleIds.map((id) => (
                    <li key={id}>
                      <a href={`#/pravidla/${id}`}>{content.rules.get(id)?.title_sk ?? id}</a>
                      {isMastered(env, id) && <span className="check"> ✓</span>}
                    </li>
                  ))}
                </ul>
              )}
              {status === 'running' && lesson.ruleIds.length > 0 && (
                <p className="note">
                  Zvládnuté: {mastered} / {rulesCount(lesson.ruleIds.length)}
                </p>
              )}
              {lesson.ruleIds.length > 0 && (
                <button
                  type="button"
                  className={status === 'done' ? '' : 'primary'}
                  onClick={() => void startLesson(db, content, lesson).then(() => go('relacia'))}
                >
                  {status === 'done'
                    ? 'Cvičiť znova'
                    : introduced > 0
                      ? 'Pokračovať v lekcii'
                      : 'Cvičiť lekciu'}
                </button>
              )}
              {lesson.ruleIds.length > 0 &&
                (status === 'closed' ? (
                  <button type="button" onClick={() => void openLesson(db, lesson.id)}>
                    Lekcia prebratá – odomknúť pravidlá
                  </button>
                ) : (
                  introduced === 0 && (
                    <button
                      type="button"
                      className="quiet"
                      onClick={() => void closeLesson(db, lesson.id)}
                    >
                      Zatvoriť lekciu
                    </button>
                  )
                ))}
            </li>
          );
        })}
      </ol>
    </main>
  );
}
