import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import type { Element, FrameElement, TextElement } from "@inkboard/shared/types";

// Text is measured with a canvas, which Node doesn't have: every character is 10 units wide.
(globalThis as unknown as { document: unknown }).document ??= {
  createElement: () => ({
    getContext: () => ({ font: "", measureText: (text: string) => ({ width: text.length * 10 }) }),
  }),
};

const { nextEmptyFrame } = await import("../src/features/board/lib/elements/emptyFrames.ts");
const { getBounds, measureText } = await import("../src/features/board/lib/elements/elements.ts");
const { bubbleParts, speechBubble } = await import("../src/features/board/lib/elements/speechBubble.ts");
const { parseBoardFile } = await import("../src/features/board/lib/files/boardFile.ts");
const { createBoardStore } = await import("../src/features/board/lib/sync/store.ts");

const page = parseBoardFile(readFileSync(new URL("../../docs/manga-page.inkboard.json", import.meta.url), "utf8"));
const frames = page.elements.filter((element): element is FrameElement => element.type === "frame");

const dot = (id: string, x: number, y: number): Element => ({
  id,
  type: "pen",
  points: [[x, y, 0.5]],
  pressure: false,
  stroke: "#16213a",
  penSize: 4,
});
const dotIn = (frame: FrameElement) => dot(`in-${frame.id}`, (frame.x1 + frame.x2) / 2, (frame.y1 + frame.y2) / 2);

describe("the manga page to import (docs/manga-page.inkboard.json)", () => {
  it("is six named panels, each with a border, and nothing in it is refused", () => {
    assert.equal(page.skipped, 0);
    assert.equal(frames.length, 6);
    assert.ok(frames.every((frame) => frame.name.length > 0));
    assert.equal(page.elements.length, 12);
  });
});

describe("the next empty panel", () => {
  it("goes round the frames, not counting borders as drawing", () => {
    const visited = [nextEmptyFrame(page.elements)!];
    while (visited.length < 7) visited.push(nextEmptyFrame(page.elements, visited.at(-1)!.id)!);
    assert.deepEqual(
      visited.map(({ id }) => id),
      [...frames, frames[0]!].map(({ id }) => id),
    );
  });

  it("skips the ones drawn in, and finds none once all are", () => {
    const elements = [...page.elements, dotIn(frames[0]!), dotIn(frames[2]!)];
    assert.equal(nextEmptyFrame(elements)!.id, frames[1]!.id);
    assert.equal(nextEmptyFrame(elements, frames[1]!.id)!.id, frames[3]!.id);
    assert.equal(nextEmptyFrame([...page.elements, ...frames.map(dotIn)]), undefined);
  });
});

describe("a speech bubble", () => {
  const typed: TextElement = {
    id: "words",
    type: "text",
    x1: 50,
    y1: 80,
    text: " it works on my machine, I promise ",
    stroke: "#e03131",
    fontSize: 32,
    font: "hand",
  };

  it("wraps the text and goes all the way around it, with the text on top", () => {
    const [tail, bubble, text] = speechBubble(typed) as [Element, Element, TextElement];
    assert.equal(text.text, "it works on my\nmachine, I promise");
    assert.deepEqual([tail.type, bubble.type], ["triangle", "ellipse"]);
    const { width, height } = measureText(text);
    const around = getBounds(bubble);
    const [rx, ry] = [around.width / 2, around.height / 2];
    assert.ok(Math.hypot(width / 2 / rx, height / 2 / ry) < 1, "a corner of the text sticks out");
    assert.ok(getBounds(tail).y + getBounds(tail).height > around.y + around.height, "the tail doesn't show");
  });

  it("is known whole from any of its parts, so it's erased whole", () => {
    const ids = speechBubble(typed).map(({ id }) => id);
    for (const id of ids) assert.deepEqual(bubbleParts(id).toSorted(), ids.toSorted());
  });
});

describe("a board that visitors draw on", () => {
  it("lets them change only what they made, also after taking it back", () => {
    const store = createBoardStore({ onlyOwn: true });
    store.load([dot("theirs", 0, 0)]);
    const mine = dot("mine", 10, 10);
    store.commit({ undo: { remove: ["mine"] }, redo: { upsert: [mine] } });
    store.applyRemote({ upsert: [{ ...dot("later", 20, 20), version: 1, versionNonce: 1 }] });
    store.undo();
    store.redo();
    assert.deepEqual(
      ["theirs", "mine", "later"].map((id) => store.mayChange(id)),
      [false, true, false],
    );
    assert.equal(createBoardStore().mayChange("theirs"), true);
  });
});
