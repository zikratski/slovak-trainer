import { useLiveQuery } from 'dexie-react-hooks';
import { useRef, useState } from 'react';
import { dayKey } from '../../core/stats';
import { type Settings, SettingsSchema } from '../../core/state';
import { exportBackup, importBackup } from '../../data/backup';
import { getSettings, setSettings } from '../../data/db';
import { Sheet } from '../components/Sheet';
import { SyncSection } from '../components/SyncSection';
import { db } from '../db';

type Form = {
  sessionSize: string;
  newRulesPerSession: string;
  retention: string;
  thresholds: [string, string, string];
};

const toForm = (settings: Settings): Form => ({
  sessionSize: String(settings.sessionSize),
  newRulesPerSession: String(settings.newRulesPerSession),
  retention: String(Math.round(settings.desiredRetention * 100)),
  thresholds: settings.levelThresholds.map(String) as Form['thresholds'],
});

const numberOf = (text: string) => (text.trim() === '' ? Number.NaN : Number(text));

const parseForm = (form: Form) =>
  SettingsSchema.safeParse({
    sessionSize: numberOf(form.sessionSize),
    newRulesPerSession: numberOf(form.newRulesPerSession),
    desiredRetention: numberOf(form.retention) / 100,
    levelThresholds: form.thresholds.map(numberOf),
  });

export function SettingsScreen() {
  const settings = useLiveQuery(() => getSettings(db), []);
  if (!settings) return null;
  return (
    <main className="page">
      <h1>Nastavenia</h1>
      <SettingsForm key={JSON.stringify(settings)} settings={settings} />
      <SyncSection />
      <BackupSection />
    </main>
  );
}

function SettingsForm({ settings }: { settings: Settings }) {
  const saved = toForm(settings);
  const [form, setForm] = useState(saved);
  const parsed = parseForm(form);
  const changed = JSON.stringify(form) !== JSON.stringify(saved);
  const set = (change: Partial<Form>) => setForm({ ...form, ...change });

  const field = (
    label: string,
    value: string,
    onChange: (value: string) => void,
    hint?: string,
  ) => (
    <label className="field">
      <span>
        {label}
        {hint && <span className="note"> {hint}</span>}
      </span>
      <input
        type="text"
        inputMode="numeric"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (parsed.success) void setSettings(db, parsed.data);
      }}
    >
      {field('Počet úloh v relácii', form.sessionSize, (v) => set({ sessionSize: v }), '5 – 200')}
      {field(
        'Nové pravidlá v jednej relácii',
        form.newRulesPerSession,
        (v) => set({ newRulesPerSession: v }),
        '0 – 10',
      )}
      {field('Cieľ zapamätania v %', form.retention, (v) => set({ retention: v }), '70 – 97')}
      <fieldset>
        <legend>Stabilita potrebná na vyššiu úroveň (dni)</legend>
        {form.thresholds.map((value, i) => (
          <div key={i}>
            {field(`Úroveň ${i + 1} → ${i + 2}`, value, (v) =>
              set({
                thresholds: form.thresholds.map((old, j) =>
                  j === i ? v : old,
                ) as Form['thresholds'],
              }),
            )}
          </div>
        ))}
      </fieldset>
      {changed && !parsed.success && (
        <p className="error" role="alert">
          Skontroluj čísla: niektoré nie je v povolenom rozsahu.
        </p>
      )}
      <button type="submit" className="primary" disabled={!changed || !parsed.success}>
        Uložiť
      </button>
    </form>
  );
}

function BackupSection() {
  const fileInput = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<unknown>();
  const [message, setMessage] = useState('');

  const download = async () => {
    const now = new Date();
    const blob = new Blob([JSON.stringify(await exportBackup(db, now))], {
      type: 'application/json',
    });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `slovencina-${dayKey(now)}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  };
  const choose = async (file: File | undefined) => {
    if (!file) return;
    setMessage('');
    try {
      setChosen(JSON.parse(await file.text()));
    } catch {
      setMessage('Tento súbor nie je záloha.');
    }
  };
  const restore = async () => {
    try {
      await importBackup(db, chosen);
      setMessage('Záloha je obnovená.');
    } catch {
      setMessage('Tento súbor nie je platná záloha. Nič sa nezmenilo.');
    }
    setChosen(undefined);
  };

  return (
    <section>
      <h2>Záloha</h2>
      <div className="action-row">
        <button type="button" onClick={() => void download()}>
          Stiahnuť zálohu
        </button>
        <button type="button" onClick={() => fileInput.current?.click()}>
          Obnoviť zo zálohy
        </button>
      </div>
      <input
        ref={fileInput}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(event) => {
          void choose(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      {message && <p role="status">{message}</p>}
      {chosen !== undefined && (
        <Sheet title="Obnoviť zo zálohy" onClose={() => setChosen(undefined)}>
          <p>Záloha nahradí celý pokrok v tomto telefóne. Nedá sa to vrátiť späť.</p>
          <button type="button" className="primary" onClick={() => void restore()}>
            Nahradiť a obnoviť
          </button>
        </Sheet>
      )}
    </section>
  );
}
