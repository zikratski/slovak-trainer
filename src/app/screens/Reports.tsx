import { useLiveQuery } from 'dexie-react-hooks';
import { Markdown } from '../components/Markdown';
import { db } from '../db';

/** Reports are called after their day, e.g. reports/2026-12-16.md. */
const nameOf = (path: string) => path.replace('reports/', '').replace('.md', '');

export const useReports = () =>
  useLiveQuery(async () =>
    (await db.reports.orderBy('path').reverse().toArray()).map((report) => ({
      ...report,
      name: nameOf(report.path),
    })),
  );

export function Reports({ name }: { name: string | undefined }) {
  const reports = useReports();
  if (!reports) return null;
  const report = reports.find((item) => item.name === name);
  if (report)
    return (
      <main className="page">
        <p>
          <a href="#/spravy">← Správy</a>
        </p>
        <article lang="ru">
          <Markdown text={report.text} />
        </article>
      </main>
    );
  return (
    <main className="page">
      <h1>Správy</h1>
      {reports.length === 0 ? (
        <p>Zatiaľ tu nie sú žiadne správy.</p>
      ) : (
        <ul className="cards">
          {reports.map((item) => (
            <li key={item.path}>
              <a className="card link" href={`#/spravy/${item.name}`}>
                {item.name}
              </a>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
