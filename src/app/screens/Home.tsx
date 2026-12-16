import { overview } from '../../core/session';
import { isResumable, startSession } from '../../data/actions';
import { SyncStatus } from '../components/SyncSection';
import { useContent, useProgress } from '../data';
import { db } from '../db';
import { go } from '../route';
import { exercisesCount, rulesCount } from '../text';
import { useReports } from './Reports';

export function Home() {
  const content = useContent();
  const progress = useProgress();
  const latest = useReports()?.[0];
  if (!progress) return null;
  const { env, session } = progress;
  const unfinished = isResumable(session, env.now) ? session : undefined;
  const { due, debt, fresh, newBlocked } = overview(env, unfinished);
  const newToday = newBlocked ? 0 : Math.min(fresh, env.settings.newRulesPerSession);
  const nothingOpened = env.openedLessonIds.size === 0 && env.states.size === 0;

  const start = () => void startSession(db, content).then(() => go('relacia'));

  return (
    <main className="page home">
      <h1>Slovenčina</h1>
      {nothingOpened ? (
        <section className="start">
          <p>Vyber lekciu, ktorú sa práve učíš, alebo odomkni pravidlá lekcií, ktoré už poznáš.</p>
          <a className="button primary" href="#/lekcie">
            Vybrať lekcie
          </a>
        </section>
      ) : (
        <>
          <dl className="numbers">
            <div>
              <dt>Na opakovanie</dt>
              <dd>{due}</dd>
            </div>
            <div>
              <dt>Nové pravidlá</dt>
              <dd>{newToday}</dd>
            </div>
          </dl>
          {newBlocked && (
            <p className="debt" role="status">
              <strong>Dlh: {debt}</strong> Nové pravidlá počkajú, kým sa dlh zmenší.
            </p>
          )}
          <button type="button" className="primary big" onClick={start}>
            {unfinished ? 'Pokračovať' : 'Začať'}
          </button>
          {unfinished ? (
            <p className="note">Zostáva {exercisesCount(unfinished.queue.length)}.</p>
          ) : (
            due + newToday === 0 && (
              <p className="note">Na dnes je hotovo. Môžeš si cvičiť navyše.</p>
            )
          )}
          {fresh > newToday && <p className="note">V rade čaká {rulesCount(fresh - newToday)}.</p>}
        </>
      )}
      <SyncStatus />
      {latest && (
        <p>
          <a href={`#/spravy/${latest.name}`}>Posledná správa ({latest.name})</a>
          {' · '}
          <a href="#/spravy">Všetky správy</a>
        </p>
      )}
    </main>
  );
}
