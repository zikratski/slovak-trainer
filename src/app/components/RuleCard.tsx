import type { Rule } from '../../core/schema';
import { Markdown } from './Markdown';

export function RuleTable({ table }: { table: NonNullable<Rule['table']> }) {
  return (
    <div className="table-wrap">
      <table>
        <caption>{table.caption_sk}</caption>
        <thead>
          <tr>
            {table.header.map((cell) => (
              <th key={cell} scope="col">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map(([first, ...cells]) => (
            <tr key={first}>
              <th scope="row">{first}</th>
              {cells.map((cell, i) => (
                <td key={i}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function RuleCard({ rule }: { rule: Rule }) {
  return (
    <div className="rule">
      <Markdown text={rule.explanation_sk} />
      {rule.table && <RuleTable table={rule.table} />}
      <h3>Príklady</h3>
      <ul className="examples">
        {rule.examples.map((example) => (
          <li key={example.sk}>
            {example.sk}
            {example.note_sk && <span className="note"> {example.note_sk}</span>}
          </li>
        ))}
      </ul>
      {!!rule.exceptions_sk?.length && (
        <>
          <h3>Výnimky</h3>
          <ul>
            {rule.exceptions_sk.map((exception) => (
              <li key={exception}>{exception}</li>
            ))}
          </ul>
        </>
      )}
      {rule.confusableWith.length > 0 && (
        <>
          <h3>Pozor</h3>
          <ul>
            {rule.confusableWith.map((item) => (
              <li key={item.note_sk}>{item.note_sk}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
