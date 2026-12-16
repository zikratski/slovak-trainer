import { Fragment, type ReactNode } from 'react';

/** The small part of Markdown used in rule texts: paragraphs, "- " lists, **bold**,
 *  *italics*; reports also use headings. */
export function Markdown({ text }: { text: string }) {
  // A heading needs no empty line around it.
  const spaced = text.replaceAll('\r', '').replace(/^(#{1,3} .+)$/gm, '\n\n$1\n\n').trim();
  return spaced.split(/\n{2,}/).map((block, i) => {
    const heading = /^(#{1,3}) +(.+)$/.exec(block.trim());
    if (heading) {
      const Tag = `h${heading[1]!.length}` as 'h1' | 'h2' | 'h3';
      return <Tag key={i}>{inline(heading[2]!)}</Tag>;
    }
    const lines = block.trim().split('\n');
    if (lines.every((line) => line.startsWith('- ')))
      return (
        <ul key={i}>
          {lines.map((line, j) => (
            <li key={j}>{inline(line.slice(2))}</li>
          ))}
        </ul>
      );
    return <p key={i}>{inline(block)}</p>;
  });
}

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/).map((part, i) => {
    if (part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('*')) return <em key={i}>{part.slice(1, -1)}</em>;
    return <Fragment key={i}>{part}</Fragment>;
  });
}
