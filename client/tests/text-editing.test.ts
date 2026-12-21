import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { StickyElement } from "@inkboard/shared/types";
import { textEditTarget } from "../src/features/board/hooks/useTextEditing.ts";

const note: StickyElement = {
  id: "note",
  type: "sticky",
  x1: 0,
  y1: 0,
  x2: 100,
  y2: 100,
  text: "First draft",
  fill: "#fff4b0",
  font: "hand",
};

describe("editing board text while the board changes", () => {
  it("uses the latest visible note and closes if it was removed or edit access was lost", () => {
    const edit = { element: note, isNew: false };
    const updated = { ...note, text: "Another person's edit" };
    assert.equal(textEditTarget(edit, updated, undefined, false), updated);
    assert.equal(textEditTarget(edit, undefined, undefined, false), null);
    assert.equal(textEditTarget(edit, updated, undefined, true), null);
    assert.equal(textEditTarget(edit, updated, null, false), null);
  });

  it("still edits a new note before it has been added to the board", () => {
    const draft = { element: note, isNew: true };
    assert.equal(textEditTarget(draft, undefined, undefined, false), note);
    assert.equal(textEditTarget(draft, undefined, undefined, true), null);
  });
});
