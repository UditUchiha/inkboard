import { MAX_TEXT_LENGTH } from "@inkboard/shared/element-rules";
import type { Element as BoardElement, StickyElement, TextElement } from "@inkboard/shared/types";
import { useCallback, useState } from "react";
import type { TextEdit } from "../constants/editor";
import { canChange } from "../lib/elements/classroom";
import type { Zone } from "../lib/elements/classroom";
import { isConnector } from "../lib/elements/connectors";
import type { Connector } from "../lib/elements/elements";
import { mathSource } from "../lib/elements/math";
import type { BoardStore } from "../lib/sync/store";

type TextBearing = TextElement | StickyElement | Connector;

interface TextEditingOptions {
  store: BoardStore;
  elements: BoardElement[];
  zone: Zone;
  readOnly: boolean;
  keepInZone: <T extends BoardElement>(element: T) => T | null;
}

export function textEditTarget(
  edit: TextEdit,
  current: BoardElement | undefined,
  zone: Zone,
  readOnly: boolean,
): TextBearing | null {
  if (readOnly) return null;
  const element = edit.isNew ? edit.element : current;
  if (!element || element.type !== edit.element.type || (!edit.isNew && !canChange(element, zone))) return null;
  return element.type === "text" || element.type === "sticky" || isConnector(element) ? element : null;
}

export function useTextEditing({ store, elements, zone, readOnly, keepInZone }: TextEditingOptions) {
  const [active, setEditing] = useState<TextEdit | null>(null);
  const edited =
    active &&
    textEditTarget(
      active,
      elements.find((element) => element.id === active.element.id),
      zone,
      readOnly,
    );
  const editing = edited ? active : null;
  if (active && !editing) setEditing(null);

  const editText = useCallback(
    (edit: TextEdit) => {
      if (textEditTarget(edit, store.getElement(edit.element.id), zone, readOnly)) setEditing(edit);
    },
    [store, zone, readOnly],
  );

  // `base` is the text as the board had it when the editor last took in others' typing (see TextEditor.tsx).
  function commitText(text: string, base: string) {
    if (!editing) return;
    const { element, isNew } = editing;
    setEditing(null);
    const current = textEditTarget(editing, store.getElement(element.id), zone, readOnly);
    if (!current) return;
    const value = text.slice(0, MAX_TEXT_LENGTH).trimEnd(); // the same cut the server makes
    // An empty sticky note is still a note, and an arrow without a label still an arrow; empty text is nothing.
    const keepEmpty = element.type === "sticky" || isConnector(element);
    if (isNew) {
      // An equation left as $$ $$ is as empty as a text left blank.
      if (!(mathSource(value) ?? value).trim() && !keepEmpty) return;
      const created = keepInZone({ ...element, text: value });
      if (created) store.commit({ undo: { remove: [created.id] }, redo: { upsert: [created] } });
      return;
    }
    if (value === base || value === (current.text ?? "")) return;
    if (!value.trim() && !keepEmpty) {
      store.commit({ undo: { upsert: [current] }, redo: { remove: [current.id] } });
      return;
    }
    // Made from the text it was typed against, so typing that reached the board since is kept (see store.ts).
    const changed = keepInZone({ ...current, text: value });
    if (changed) store.commit({ undo: { upsert: [{ ...current, text: base }] }, redo: { upsert: [changed] } });
  }

  return { editing, setEditing, editText, commitText, edited };
}

export type TextEditing = ReturnType<typeof useTextEditing>;
