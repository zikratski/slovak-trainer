import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import type { Rule } from '../../core/schema';
import { type Env, isDue, isFrozen, isPlayable } from '../../core/session';
import { accuracyBy, rate } from '../../core/stats';
import type { RuleState } from '../../core/state';
import { freezeRule, restoreRules, startRule, unfreezeRule } from '../../data/actions';
import { RuleCard } from '../components/RuleCard';
import { Sheet } from '../components/Sheet';
import { useContent, useProgress } from '../data';
import { db } from '../db';
import { daysCount, percent, shortDate } from '../text';
import { go } from '../route';
import { FreezeOptions, RemoveSheet } from './SessionScreen';

const stabilityText = ({ card }: RuleState) =>
  card.stability < 1 ? 'menej ako 1 deň' : daysCount(Math.round(card.stability));

function frozenText(state: RuleState): string {
  return state.frozenUntil && state.frozenUntil !== 'manual'
    ? `odložené do ${shortDate(new Date(state.frozenUntil))}`
    : 'odložené';
}

function RuleMeta({ env, rule, share }: { env: Env; rule: Rule; share: number | undefined }) {
  const state = env.states.get(rule.id);
  if (!state) return <span className="note">ešte nezačaté</span>;
  return (
    <span className="note">
      úroveň {state.level} · stabilita {stabilityText(state)}
      {share !== undefined && ` · presnosť ${percent(share)}`}
      {isFrozen(state, env.now) && ` · ${frozenText(state)}`}
    </span>
  );
}

export function Rules() {
  const content = useContent();
  const progress = useProgress();
  const attempts = useLiveQuery(() => db.attempts.toArray(), []);
  if (!progress || !attempts) return null;
  const { env } = progress;
  const byRule = accuracyBy(attempts, (attempt) => attempt.ruleId);
  const ordered = content.lessons
    .flatMap((lesson) => lesson.ruleIds)
    .flatMap((id) => content.rules.get(id) ?? []);
  const isRemoved = (rule: Rule) => env.removedRuleIds.has(rule.id);
  const removed = ordered.filter(isRemoved);
  const topics = Map.groupBy(
    ordered.filter((rule) => !isRemoved(rule)),
    (rule) => rule.topicId,
  );

  return (
    <main className="page">
      <h1>Pravidlá</h1>
      {[...topics].map(([topicId, rules]) => (
        <section key={topicId}>
          <h2>{content.topics.get(topicId) ?? topicId}</h2>
          <ul className="cards">
            {rules.map((rule) => {
              const accuracy = byRule.get(rule.id);
              return (
                <li key={rule.id}>
                  <a className="card link" href={`#/pravidla/${rule.id}`}>
                    <strong>{rule.title_sk}</strong>
                    <RuleMeta env={env} rule={rule} share={accuracy && rate(accuracy)} />
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {removed.length > 0 && (
        <details className="more">
          <summary>Odstránené pravidlá ({removed.length})</summary>
          <ul className="rows">
            {removed.map((rule) => (
              <li key={rule.id}>
                <a href={`#/pravidla/${rule.id}`}>{rule.title_sk}</a>
                <button type="button" onClick={() => void restoreRules(db, [rule.id])}>
                  Vrátiť
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </main>
  );
}

export function RuleDetail({ ruleId }: { ruleId: string }) {
  const content = useContent();
  const progress = useProgress();
  const attempts = useLiveQuery(
    () => db.attempts.where('ruleId').equals(ruleId).toArray(),
    [ruleId],
  );
  const [sheet, setSheet] = useState<'freeze' | 'remove'>();
  const rule = content.rules.get(ruleId);
  if (!progress || !attempts) return null;
  if (!rule)
    return (
      <main className="page">
        <h1>Toto pravidlo tu nie je</h1>
        <a href="#/pravidla">Všetky pravidlá</a>
      </main>
    );

  const { env } = progress;
  const state = env.states.get(ruleId);
  const accuracy = accuracyBy(attempts, () => 'all').get('all');
  const frozen = state && isFrozen(state, env.now);
  const removed = env.removedRuleIds.has(ruleId);
  const pool = (content.pools.get(ruleId) ?? []).filter((exercise) => exercise.status === 'active');
  const unseen = pool.filter((exercise) => !env.seen.has(exercise.id)).length;

  return (
    <main className="page">
      <p>
        <a href="#/pravidla">← Pravidlá</a>
      </p>
      <h1>{rule.title_sk}</h1>
      <dl className="facts">
        <dt>Úroveň</dt>
        <dd>{state ? `${state.level} zo 4` : 'ešte nezačaté'}</dd>
        {state && (
          <>
            <dt>Stabilita</dt>
            <dd>{stabilityText(state)}</dd>
            <dt>Ďalšie opakovanie</dt>
            <dd>
              {frozen
                ? frozenText(state)
                : isDue(state, env.now)
                  ? 'dnes'
                  : shortDate(new Date(state.card.dueAt))}
            </dd>
          </>
        )}
        {accuracy && (
          <>
            <dt>Presnosť</dt>
            <dd>
              {percent(rate(accuracy))} ({accuracy.total - accuracy.wrong} z {accuracy.total})
            </dd>
          </>
        )}
        <dt>Nové úlohy</dt>
        <dd>
          {unseen} z {pool.length}
        </dd>
      </dl>
      {removed ? (
        <>
          <p className="note">Toto pravidlo je odstránené. Necvičí sa.</p>
          <button type="button" className="primary" onClick={() => void restoreRules(db, [ruleId])}>
            Vrátiť pravidlo
          </button>
        </>
      ) : (
        <div className="stack">
          {isPlayable(env, ruleId) && (
            <button
              type="button"
              className="primary"
              onClick={() => void startRule(db, content, ruleId).then(() => go('relacia'))}
            >
              Cvičiť pravidlo
            </button>
          )}
          <div className="action-row">
            {state &&
              (frozen ? (
                <button type="button" onClick={() => void unfreezeRule(db, ruleId)}>
                  Vrátiť do opakovania
                </button>
              ) : (
                <button type="button" onClick={() => setSheet('freeze')}>
                  Odložiť
                </button>
              ))}
            <button type="button" onClick={() => setSheet('remove')}>
              Odstrániť
            </button>
          </div>
        </div>
      )}
      <RuleCard rule={rule} />
      {sheet === 'remove' && <RemoveSheet rule={rule} onClose={() => setSheet(undefined)} />}
      {sheet === 'freeze' && (
        <Sheet title="Odložiť pravidlo" onClose={() => setSheet(undefined)}>
          <FreezeOptions
            onChoose={(days) =>
              void freezeRule(db, content, ruleId, days).then(() => setSheet(undefined))
            }
          />
        </Sheet>
      )}
    </main>
  );
}
