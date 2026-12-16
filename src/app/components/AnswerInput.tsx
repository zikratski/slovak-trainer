import { type KeyboardEvent, useLayoutEffect, useRef } from 'react';

const LETTERS = [...'áäčďéíĺľňóôŕšťúýž'];

type Field = HTMLInputElement | HTMLTextAreaElement;

/**
 * State of a group of answer fields with one shared bar of Slovak letters.
 * Tapping a letter inserts it at the cursor and leaves the focus (and the keyboard) where it was.
 */
export function useAnswerFields(
  values: string[],
  setValues: (values: string[]) => void,
  onSubmit: () => void,
) {
  const fields = useRef<(Field | null)[]>([]);
  const active = useRef(0);
  const cursor = useRef<{ index: number; position: number } | undefined>(undefined);

  useLayoutEffect(() => {
    if (!cursor.current) return;
    const { index, position } = cursor.current;
    cursor.current = undefined;
    fields.current[index]?.setSelectionRange(position, position);
  });

  const change = (index: number, value: string) =>
    setValues(values.map((old, i) => (i === index ? value : old)));

  const insert = (letter: string) => {
    const index = active.current;
    const field = fields.current[index];
    if (!field) return;
    const value = values[index] ?? '';
    const start = field.selectionStart ?? value.length;
    const end = field.selectionEnd ?? start;
    cursor.current = { index, position: start + letter.length };
    change(index, value.slice(0, start) + letter + value.slice(end));
    if (document.activeElement !== field) field.focus();
  };

  const props = (index: number) => ({
    ref: (element: Field | null) => {
      fields.current[index] = element;
    },
    value: values[index] ?? '',
    onChange: (event: { target: { value: string } }) => change(index, event.target.value),
    onFocus: () => {
      active.current = index;
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
      event.preventDefault();
      const empty = values.findIndex((value, i) => i !== index && !value.trim());
      if (empty >= 0) fields.current[empty]?.focus();
      else if (values[index]?.trim()) onSubmit();
    },
    lang: 'sk',
    autoCapitalize: 'off',
    autoCorrect: 'off',
    autoComplete: 'off',
    spellCheck: false,
    enterKeyHint: 'done' as const,
  });

  return { props, insert };
}

export function LetterBar({ onLetter }: { onLetter: (letter: string) => void }) {
  return (
    <div className="letters" role="group" aria-label="Slovenské písmená">
      {LETTERS.map((letter) => (
        <button
          key={letter}
          type="button"
          tabIndex={-1}
          onPointerDown={(event) => event.preventDefault()}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onLetter(letter)}
        >
          {letter}
        </button>
      ))}
    </div>
  );
}
