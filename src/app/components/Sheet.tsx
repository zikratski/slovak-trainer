import { type ReactNode, useEffect, useRef } from 'react';

/** Modal sheet at the bottom of the screen; Escape, "Zavrieť" and a tap outside close it. */
export function Sheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => event.target === ref.current && onClose()}
    >
      <div className="sheet-body">
        <h2>{title}</h2>
        {children}
        <button type="button" className="quiet" onClick={onClose}>
          Zavrieť
        </button>
      </div>
    </dialog>
  );
}
