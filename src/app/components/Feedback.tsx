import type { GapResult } from '../../core/check';
import { highlightMarks } from '../../core/diff';

/** What was typed, with the wrong letters or words marked, and a caret where something is missing. */
export function GivenAnswer({ diff }: { diff: NonNullable<GapResult['diff']> }) {
  const gap = diff.unit === 'word' ? ' ' : '';
  return (
    <span className="given">
      {diff.segments.map((segment, i) => {
        const space = i > 0 ? gap : '';
        if (segment.type === 'missing') {
          const replaced =
            diff.segments[i - 1]?.type === 'extra' || diff.segments[i + 1]?.type === 'extra';
          return replaced ? null : (
            <span key={i} className="missing" title={segment.text}>
              {space}‸
            </span>
          );
        }
        return (
          <span key={i}>
            {space}
            {segment.type === 'extra' ? <del>{segment.text}</del> : segment.text}
          </span>
        );
      })}
    </span>
  );
}

/** The right answer with the letters whose marks were missing. */
export function MarkedAnswer({ gap }: { gap: GapResult }) {
  return (
    <strong className="answer">
      {highlightMarks(gap.expected, gap.marks ?? []).map((part, i) =>
        part.marked ? <mark key={i}>{part.text}</mark> : <span key={i}>{part.text}</span>,
      )}
    </strong>
  );
}
