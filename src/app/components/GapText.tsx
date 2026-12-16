import { Fragment, type ReactNode } from 'react';

/** Splits "Idem do ___. / Som v ___." into lines and puts renderGap(i) into every blank. */
export function GapText({
  text,
  renderGap,
}: {
  text: string;
  renderGap: (index: number) => ReactNode;
}) {
  let gap = 0;
  return text.split(' / ').map((line, i) => (
    <p key={i} className="task-line">
      {line.split(/(_{3,})/).map((part, j) =>
        part.startsWith('___') ? (
          <Fragment key={j}>{renderGap(gap++)}</Fragment>
        ) : (
          <Fragment key={j}>{part}</Fragment>
        ),
      )}
    </p>
  ));
}
