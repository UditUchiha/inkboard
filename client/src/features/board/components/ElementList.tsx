import type { Element as BoardElement } from "@inkboard/shared/types";
import clsx from "clsx";
import { ListTree, X } from "lucide-react";
import { useDeferredValue, useMemo } from "react";
import { IconButton } from "../../../components/Button";
import { describeElement } from "../lib/elements/elementLabels";
import { boardOutline } from "../lib/elements/order";
import type { OutlineNode } from "../lib/elements/order";
import type { SelectedIds } from "../lib/elements/selection";

// Capped to keep the page light on a big board; the rest are reachable by selecting on the canvas.
const MAX_LISTED = 200;

export interface ElementListProps {
  elements: BoardElement[];
  selectedIds: SelectedIds;
  onSelect: (id: string, add: boolean) => void; // `add`: to what's selected already, or taken out of it
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ElementList({ elements, selectedIds, onSelect, open, onOpenChange }: ElementListProps) {
  // Only while open, and when the board is quiet rather than on every drag step.
  const settled = useDeferredValue(elements);
  const { outline, find } = useMemo(() => {
    if (!open) return { outline: [], find: () => undefined };
    const byId = new Map(settled.map((element) => [element.id, element]));
    return { outline: boardOutline(settled, MAX_LISTED), find: (id: string) => byId.get(id) };
  }, [open, settled]);
  const count = elements.length === 1 ? "1 element on the board" : `${elements.length} elements on the board`;

  const list = (nodes: OutlineNode[], label?: string) => (
    <ul aria-label={label} className={clsx(!label && "ml-3 border-l border-rule pl-1")}>
      {nodes.map(({ element, children }) => (
        <li key={element.id}>
          <button
            type="button"
            aria-pressed={selectedIds.includes(element.id)}
            onClick={(event) => onSelect(element.id, event.shiftKey)}
            className={clsx(
              "block w-full truncate rounded-lg px-3 py-1.5 text-left text-sm hover:bg-ink/6",
              selectedIds.includes(element.id) && "bg-signal/10 font-medium",
            )}
          >
            {describeElement(element, find)}
          </button>
          {children.length > 0 && list(children)}
        </li>
      ))}
    </ul>
  );

  return (
    <div
      className={clsx(
        "z-20",
        open
          ? "absolute right-3 bottom-[calc(6.75rem+var(--editor-safe-bottom,env(safe-area-inset-bottom)))] max-md:pointer-events-none max-md:top-[calc(3.75rem+env(safe-area-inset-top))] max-md:flex max-md:flex-col max-md:justify-end md:bottom-16"
          : "sr-only focus-within:not-sr-only focus-within:absolute focus-within:bottom-[calc(6.75rem+var(--editor-safe-bottom,env(safe-area-inset-bottom)))] focus-within:left-1/2 focus-within:-translate-x-1/2 md:focus-within:bottom-16",
      )}
    >
      <div className="floating-panel pointer-events-auto flex min-h-0 w-[min(22rem,calc(100vw-1.5rem))] flex-col rounded-xl p-1">
        <div className="flex shrink-0 items-center">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => onOpenChange(!open)}
            className="flex h-10 flex-1 items-center gap-2 rounded-lg px-3 text-left text-sm font-medium hover:bg-ink/6"
          >
            <ListTree className="size-4" aria-hidden />
            {count}
          </button>
          {open && <IconButton label="Close the outline" icon={X} onClick={() => onOpenChange(false)} />}
        </div>
        {open && (
          <div className="min-h-0 max-h-[50vh] overflow-y-auto overscroll-contain">
            {list(outline, "Board outline")}
            {elements.length > MAX_LISTED && (
              <p className="px-3 py-1.5 text-sm text-graphite">and {elements.length - MAX_LISTED} more</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
