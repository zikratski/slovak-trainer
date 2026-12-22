import { useLiveQuery } from 'dexie-react-hooks';
import { formLabel } from '../../core/forms';
import type { DiagKind, ReadingAnswer, ReadingText } from '../../core/schema';
import { progressOf } from '../../core/reading';
import { type Accuracy, accuracyBy, confusions, history, rate, wordErrors } from '../../core/stats';
import { useContent, useProgress } from '../data';
import { db } from '../db';
import { exercisesCount, percent, shortDate } from '../text';

const DAYS = 14;
const WEAK_MIN_ATTEMPTS = 5;

const KIND: Record<DiagKind, string> = {
  wrong_case: 'iný pád',
  wrong_person: 'iná osoba',
  wrong_number: 'iné číslo',
  wrong_gender: 'iný rod',
  agreement: 'zhoda',
  czech_form: 'česká forma',
  russian_calque: 'vplyv ruštiny',
  stem_change: 'zmena v základe slova',
  spelling: 'pravopis',
  other: 'iná chyba',
};

function AccuracyRow({ label, href, value }: { label: string; href?: string; value: Accuracy }) {
  return (
    <li className="meter-row">
      <div>
        {href ? <a href={href}>{label}</a> : <span>{label}</span>}
        <span className="nowrap">
          {percent(rate(value))} <span className="note">z {value.total}</span>
        </span>
      </div>
      <div className="meter" aria-hidden="true">
        <div style={{ width: `${rate(value) * 100}%` }} />
      </div>
    </li>
  );
}

export function Stats() {
  const content = useContent();
  const progress = useProgress();
  const answered = useLiveQuery(() => db.attempts.orderBy('ts').toArray(), []);
  const readings = useLiveQuery(() => db.readings.toArray(), []);
  if (!answered || !progress || !readings) return null;
  const attempts = answered.filter((a) => !progress.env.removedRuleIds.has(a.ruleId));

  const byTopic = [...accuracyBy(attempts, (a) => content.rules.get(a.ruleId)?.topicId)];
  const reading = readingSection(readings, [...content.texts.values()]);
  if (byTopic.length === 0 && !reading)
    return (
      <main className="page">
        <h1>Štatistika</h1>
        <p>Štatistika sa objaví po prvých úlohách.</p>
      </main>
    );
  const weakest = [...accuracyBy(attempts, (a) => a.ruleId)]
    .filter(([, value]) => value.total >= WEAK_MIN_ATTEMPTS && value.wrong > 0)
    .sort(([, a], [, b]) => rate(a) - rate(b))
    .slice(0, 5);
  const words = wordErrors(attempts, content).slice(0, 10);
  const pairs = confusions(attempts, content).slice(0, 8);
  const days = history(answered, DAYS, new Date());
  const most = Math.max(1, ...days.map((day) => day.accuracy.total));
  const slips = attempts.filter((a) => a.slip).length;
  const misreads = attempts.filter((a) => a.misread).length;

  return (
    <main className="page">
      <h1>Štatistika</h1>

      <h2>Posledných {DAYS} dní</h2>
      <ul className="days">
        {days.map(({ date, accuracy }) => (
          <li
            key={date.getTime()}
            aria-label={`${shortDate(date)}: ${exercisesCount(accuracy.total)}, chyby: ${accuracy.wrong}`}
          >
            <span className="count">{accuracy.total || ''}</span>
            <span className="bar" style={{ height: `${(accuracy.total / most) * 100}%` }}>
              <span
                className="bad"
                style={{ height: `${accuracy.total ? (accuracy.wrong / accuracy.total) * 100 : 0}%` }}
              />
            </span>
            <span className="day">{date.getDate()}.</span>
          </li>
        ))}
      </ul>
      <p className="legend">
        <span className="key good" /> bez chyby <span className="key bad" /> s chybou
      </p>

      {reading}

      <h2>Presnosť podľa tém</h2>
      <ul className="plain">
        {byTopic.map(([id, value]) => (
          <AccuracyRow key={id} label={content.topics.get(id) ?? id} value={value} />
        ))}
      </ul>

      {weakest.length > 0 && (
        <>
          <h2>Najslabšie pravidlá</h2>
          <ul className="plain">
            {weakest.map(([id, value]) => (
              <AccuracyRow
                key={id}
                label={content.rules.get(id)?.title_sk ?? id}
                href={`#/pravidla/${id}`}
                value={value}
              />
            ))}
          </ul>
        </>
      )}

      {words.length > 0 && (
        <>
          <h2>Ťažké slová</h2>
          <ul className="plain">
            {words.map((word) => (
              <li key={`${word.ruleId}|${word.lexemeId}`} className="word-row">
                <div>
                  <strong>{content.lexicon.get(word.lexemeId)?.lemma ?? word.lexemeId}</strong>
                  <span className="nowrap">
                    {word.wrong}× <span className="note">z {word.total}</span>
                  </span>
                </div>
                <a href={`#/pravidla/${word.ruleId}`}>
                  {content.rules.get(word.ruleId)?.title_sk ?? word.ruleId}
                </a>
                {word.ruleKnown && (
                  <p className="note">Pravidlo vieš. Zapamätaj si, že sem patrí aj toto slovo.</p>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {slips + misreads > 0 && (
        <>
          <h2>Uznané chyby</h2>
          <p className="note">
            Chyby, ktoré si označil ako „vedel som to“. Počítajú sa ako správne.
          </p>
          <ul className="plain pairs">
            <li>
              <span>Preklep</span>
              <span>{slips}×</span>
            </li>
            <li>
              <span>Nepochopená úloha</span>
              <span>{misreads}×</span>
            </li>
          </ul>
        </>
      )}

      {pairs.length > 0 && (
        <>
          <h2>Časté chyby</h2>
          <ul className="plain pairs">
            {pairs.map((pair) => (
              <li key={[pair.kind, pair.given, pair.needed].join('|')}>
                <span>
                  {pair.given && pair.needed
                    ? `${formLabel(pair.given)} → treba ${formLabel(pair.needed)}`
                    : KIND[pair.kind]}
                </span>
                <span>{pair.count}×</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}

const QUESTION_TYPE = {
  choice: 'Výber odpovede',
  truefalse: 'Pravda / nepravda',
  short: 'Krátka odpoveď',
} as const;

/** Reading is counted apart from grammar: the texts are not repeated. */
function readingSection(readings: ReadingAnswer[], texts: ReadingText[]) {
  if (readings.length === 0) return null;
  const done = texts.filter((text) => progressOf(text, readings).done).length;
  const byType = (Object.keys(QUESTION_TYPE) as (keyof typeof QUESTION_TYPE)[])
    .map((type) => {
      const mine = readings.filter((r) => r.questionType === type);
      const correct = mine.filter((r) => r.correct).length;
      const value: Accuracy = {
        total: mine.length,
        correct,
        almost: 0,
        wrong: mine.length - correct,
      };
      return [type, value] as const;
    })
    .filter(([, value]) => value.total > 0);
  return (
    <>
      <h2>Čítanie</h2>
      <p>Prečítané texty: {done}</p>
      <ul className="plain">
        {byType.map(([type, value]) => (
          <AccuracyRow key={type} label={QUESTION_TYPE[type]} value={value} />
        ))}
      </ul>
    </>
  );
}
