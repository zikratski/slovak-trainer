import { dueRuleIds, isPlayable } from '../../core/session';
import { isResumable, startSession } from '../../data/actions';
import { SyncStatus } from '../components/SyncSection';
import { useContent, useProgress } from '../data';
import { db } from '../db';
import { go } from '../route';
import { exercisesCount } from '../text';
import { useReports } from './Reports';

export function Home() {
  const content = useContent();
  const progress = useProgress();
  const latest = useReports()?.[0];
  if (!progress) return null;
  const { env, session } = progress;
  const unfinished = isResumable(session) ? session : undefined;
  const due = dueRuleIds(env).length;
  const canPractise = [...env.states.keys()].some((ruleId) => isPlayable(env, ruleId));

  const start = () => void startSession(db, content).then(() => go('relacia'));

  return (
    <main className="page home">
      <div className="page-head">
        <h1>Slovenčina</h1>
        <a className="settings-link" href="#/nastavenia" aria-label="Nastavenia" title="Nastavenia">
          ⚙
        </a>
      </div>
      {!canPractise ? (
        <section className="start">
          <p>Tu budeš opakovať pravidlá, ktoré si už cvičil v lekciách. Začni lekciou.</p>
          <a className="button primary" href="#/lekcie">
            Vybrať lekcie
          </a>
        </section>
      ) : (
        <>
          <dl className="numbers">
            <div>
              <dt>Pravidlá na opakovanie</dt>
              <dd>{due}</dd>
            </div>
          </dl>
          <button type="button" className="primary big" onClick={start}>
            {unfinished ? 'Pokračovať' : 'Opakovať'}
          </button>
          {unfinished ? (
            <p className="note">Zostáva {exercisesCount(unfinished.queue.length)}.</p>
          ) : (
            due === 0 && (
              <p className="note">Na dnes je hotovo. Môžeš si cvičiť navyše.</p>
            )
          )}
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
