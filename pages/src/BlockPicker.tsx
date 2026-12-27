import { useEffect, useId, useRef, type ReactNode } from "react";

import { Preview } from "./Preview";

export interface BlockChoice {
  id: string;
  label: string;
  hint?: string;
  preview: ReactNode;
  previewWidth: number;
  unavailable?: string;
}

export interface BlockPickerProps {
  choices: BlockChoice[];
  onPick: (id: string) => void;
  onClose: () => void;
  title?: string;
  description?: string;
  closeLabel?: string;
}

const noteOf = (choice: BlockChoice) => choice.unavailable ?? choice.hint;

export function BlockPicker({
  choices,
  onPick,
  onClose,
  title = "Ajouter un bloc",
  description = "Voici ce que chaque bloc donne avec vos données. Cliquez pour l’ajouter.",
  closeLabel = "Fermer",
}: BlockPickerProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      className="lp lp-picker"
      aria-labelledby={`${id}-title`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <header>
        <div>
          <h2 id={`${id}-title`}>{title}</h2>
          <p>{description}</p>
        </div>
        <button type="button" className="lp-close" aria-label={closeLabel} title={closeLabel} onClick={onClose}>
          <svg aria-hidden viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <path d="m4 4 8 8M12 4l-8 8" />
          </svg>
        </button>
      </header>
      <ul>
        {choices.map((choice) => (
          <li key={choice.id} data-unavailable={choice.unavailable !== undefined || undefined}>
            <Preview width={choice.previewWidth}>{choice.preview}</Preview>
            <button
              type="button"
              aria-describedby={noteOf(choice) ? `${id}-${choice.id}` : undefined}
              disabled={choice.unavailable !== undefined}
              onClick={() => onPick(choice.id)}
            >
              {choice.label}
            </button>
            {noteOf(choice) && <p id={`${id}-${choice.id}`}>{noteOf(choice)}</p>}
          </li>
        ))}
      </ul>
    </dialog>
  );
}
