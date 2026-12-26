import type { ReactNode } from "react";
import { format } from "../i18n";
import type { NotesState } from "../state/notes";
import { useT } from "../state/prefs";

/** Round "i" button that shows or hides the explanations of a card or row. */
export function NotesButton({ state, of, testId }: { state: NotesState; of: string; testId: string }) {
  const t = useT();
  return (
    <button
      type="button"
      className="notes-button"
      aria-expanded={state.open}
      aria-controls={state.id}
      aria-label={format(t.notes.about, { of })}
      onClick={() => state.setOpen(!state.open)}
      data-testid={testId}
    >
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20">
        <circle cx="10" cy="10" r="8.75" />
        <path d="M10 9v5M10 6v.01" />
      </svg>
    </button>
  );
}

export function NotesBody({ state, children }: { state: NotesState; children: ReactNode }) {
  return (
    <div id={state.id} className="notes" hidden={!state.open}>
      {children}
    </div>
  );
}
