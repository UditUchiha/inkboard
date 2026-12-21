import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "../../../lib/api";
import { isComposing } from "../lib/mentions";
import { titleToSave } from "../lib/titleEdit";

export type RenamedBoard = { title: string };

export interface BoardTitleProps {
  board: { title: string };
  rename: (title: string) => Promise<RenamedBoard>;
  onRenamed: (updated: RenamedBoard) => void;
  readOnly: boolean;
}

export function BoardTitle({ board, rename, onRenamed, readOnly }: BoardTitleProps) {
  const [title, setTitle] = useState(board.title);
  // Null until typing starts, so a rename someone else makes still shows and leaving the field doesn't undo it.
  const base = useRef<string | null>(null);
  useEffect(() => {
    if (readOnly) base.current = null;
    if (base.current === null) setTitle(board.title);
  }, [board.title, readOnly]);

  if (readOnly) {
    return <h1 className="truncate px-1.5 text-sm font-semibold sm:px-2 sm:text-base">{board.title}</h1>;
  }

  async function save() {
    const next = titleToSave(title, { current: board.title, base: base.current });
    base.current = null;
    if (!next) {
      setTitle(board.title);
      return;
    }
    try {
      onRenamed(await rename(next));
    } catch (error) {
      toast.error(errorMessage(error));
      setTitle(board.title);
    }
  }

  return (
    <input
      value={title}
      onChange={(event) => {
        base.current ??= title;
        setTitle(event.target.value);
      }}
      onBlur={save}
      onKeyDown={(event) => {
        if (isComposing(event)) return; // Enter and Escape belong to the input method then
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          base.current = null;
          setTitle(board.title);
          // `currentTarget` is cleared by the time this runs; the key was pressed in the input, so `target` is it.
          requestAnimationFrame(() => (event.target as HTMLInputElement).blur());
        }
      }}
      maxLength={80}
      aria-label="Board title"
      className="h-10 w-full min-w-0 max-w-72 truncate rounded-lg bg-transparent px-1.5 text-sm font-semibold transition-colors hover:bg-ink/5 focus:bg-surface-2 focus-visible:outline-offset-0 sm:px-2 sm:text-base"
    />
  );
}
