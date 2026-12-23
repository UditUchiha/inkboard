import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Element, FrameElement, ShapeElement } from "@inkboard/shared/types";
import { idsInside, selectionGroup, toggled } from "../src/features/board/lib/elements/selection.ts";
import { placeElements } from "../src/features/board/lib/files/boardFile.ts";
import { readClipboard, writeClipboard } from "../src/features/board/lib/files/clipboard.ts";

const rect = (id: string, x: number, extra: object = {}) =>
  ({
    id,
    type: "rectangle",
    seed: 1,
    x1: x,
    y1: 0,
    x2: x + 100,
    y2: 60,
    stroke: "#16213a",
    fill: null,
    strokeWidth: 2,
    sketchy: true,
    ...extra,
  }) as ShapeElement;
const arrow = (id: string, startId: string, endId: string) =>
  rect(id, 100, { type: "arrow", y1: 30, x2: 300, y2: 30, startId, endId });
const frame = { id: "f", type: "frame", name: "One", x1: -20, y1: -20, x2: 140, y2: 100 } as FrameElement;
const ids = (elements: Element[]) => elements.map((element) => element.id);

function clipboard() {
  const data = new Map<string, string>();
  return {
    data,
    getData: (type: string) => data.get(type) ?? "",
    setData: (type: string, value: string) => void data.set(type, value),
  };
}

describe("selecting several elements", () => {
  it("adds with Shift, and takes out what's already selected", () => {
    assert.deepEqual(toggled(["a"], "b"), ["a", "b"]);
    assert.deepEqual(toggled(["a", "b"], "a"), ["b"]);
  });

  it("takes in only what's wholly inside the box", () => {
    const board = [rect("a", 0), rect("b", 200), rect("c", 400)];
    assert.deepEqual(idsInside(board, { x: -20, y: -20, width: 400, height: 200 }, undefined), ["a", "b"]);
    assert.deepEqual(idsInside(board, { x: 50, y: -20, width: 100, height: 200 }, undefined), []);
  });

  it("brings what's in a selected frame, once, in stacking order", () => {
    const board = [rect("out", 400), rect("in", 0), frame];
    assert.deepEqual(ids(selectionGroup(board, ["f", "in", "gone"], undefined)), ["in", "f"]);
  });

  it("leaves out what a student can't change", () => {
    const board = [frame, rect("in", 0), rect("out", 400)];
    assert.deepEqual(ids(selectionGroup(board, ["in", "out"], frame)), ["in"]);
    assert.deepEqual(idsInside(board, { x: -500, y: -500, width: 2000, height: 2000 }, frame), ["in"]);
    assert.deepEqual(selectionGroup(board, ["in"], null), []);
  });
});

describe("copying and pasting elements", () => {
  it("pastes copies with new ids, connected to each other and not to the originals", () => {
    const board = [rect("a", 0), rect("b", 300), arrow("ab", "a", "b"), rect("c", 600), arrow("bc", "b", "c")];
    const to = clipboard();
    writeClipboard(to, board, selectionGroup(board, ["a", "b", "ab", "bc"], undefined), "board-1");
    const copied = readClipboard(to)!;
    assert.equal(copied.boardId, "board-1");

    const placed = placeElements(copied.file.elements, { x: 1000, y: 1000 }) as ShapeElement[];
    assert.equal(placed.length, 4);
    assert.ok(placed.every((element) => !board.some(({ id }) => id === element.id)));
    const [a, b, ab, bc] = placed as [ShapeElement, ShapeElement, ShapeElement, ShapeElement];
    assert.deepEqual([ab.startId, ab.endId], [a.id, b.id]);
    assert.deepEqual([bc.startId, bc.endId], [b.id, undefined], "what it led to wasn't copied");
  });

  it("gives other apps the text, and nothing to paste as text when there is none", () => {
    const note = rect("n", 0, { type: "sticky", text: "Plan the week", fill: "#ffec99", font: "hand" });
    const [withText, without] = [clipboard(), clipboard()];
    writeClipboard(withText, [note], [note], "b");
    writeClipboard(without, [rect("a", 0)], [rect("a", 0)], "b");
    assert.equal(withText.getData("text/plain"), "Plan the week");
    assert.equal(without.data.has("text/plain"), false);
  });

  it("ignores what isn't from Inkboard, or has been made up", () => {
    const from = (value: string) => {
      const made = clipboard();
      if (value) made.setData("application/x-inkboard", value);
      return readClipboard(made);
    };
    for (const value of ["", "not json", "null", '{"type":"other"}']) assert.equal(from(value), null);
    assert.equal(from(JSON.stringify({ type: "inkboard", version: 1, elements: [{ id: "x", type: "script" }] })), null);
  });
});
