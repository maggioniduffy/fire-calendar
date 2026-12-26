import { useId, useState } from "react";

export interface NotesState {
  id: string;
  open: boolean;
  setOpen: (open: boolean) => void;
}

/** One block of explanations: closed until the reader opens it. */
export function useNotes(): NotesState {
  const id = useId();
  const [open, setOpen] = useState(false);
  return { id, open, setOpen };
}
