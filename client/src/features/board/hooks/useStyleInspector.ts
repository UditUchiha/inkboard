import { useCallback, useId, useRef, useState } from "react";
import { getBounds } from "../lib/elements/elements";
import { rectCenter } from "../lib/elements/geometry";
import type { Size } from "../lib/elements/geometry";
import { viewToReveal } from "../lib/elements/placement";
import type { BoardStore } from "../lib/sync/store";
import type { EditorViewport } from "./useEditorViewport";

export function useStyleInspector(store: BoardStore, selectedId: string | null, viewport: EditorViewport) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const openingSize = useRef<Size | null>(null);
  const { canvasSize, followingId, setCanvasSize, setViewport } = viewport;

  const onCanvasResize = useCallback(
    (size: Size) => {
      setCanvasSize(size);
      const before = openingSize.current;
      if (!before || (before.width === size.width && before.height === size.height)) return;
      openingSize.current = null;
      const element = selectedId && store.getElement(selectedId);
      if (!element || followingId || !size.width || !size.height) return;
      const center = rectCenter(getBounds(element));
      setViewport((view) => viewToReveal(view, size, { ...center, width: 1, height: 1 }));
    },
    [followingId, selectedId, setCanvasSize, setViewport, store],
  );

  function toggle() {
    openingSize.current = open ? null : canvasSize;
    setOpen(!open);
  }

  function close() {
    openingSize.current = null;
    setOpen(false);
    button.current?.focus();
  }

  return { open, id, button, onCanvasResize, toggle, close };
}

export type StyleInspectorState = ReturnType<typeof useStyleInspector>;
