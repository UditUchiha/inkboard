import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FrameElement, StickyElement } from "@inkboard/shared/types";

// Text is measured with a canvas, which Node doesn't have: every character is 10 units wide.
(globalThis as unknown as { document: unknown }).document ??= {
  createElement: () => ({
    getContext: () => ({ font: "", measureText: (text: string) => ({ width: text.length * 10 }) }),
  }),
};

const { copyOffset, fitEditorViewport } = await import("../src/features/board/lib/elements/placement.ts");
const { copyGroup } = await import("../src/features/board/lib/elements/connectors.ts");
const { getSceneBounds } = await import("../src/features/board/lib/elements/elements.ts");
const { rectsOverlap } = await import("../src/features/board/lib/elements/geometry.ts");

const frame = (id: string, x1: number, y1: number, x2: number, y2: number): FrameElement => ({
  id,
  type: "frame",
  x1,
  y1,
  x2,
  y2,
  name: "",
});

describe("where a copy of a frame goes", () => {
  it("goes to the right when that is free", () => {
    const only = frame("a", 0, 0, 300, 200);
    assert.deepEqual(copyOffset([only], [only]), [380, 0]);
  });

  it("does not land on the next column of a row of frames", () => {
    const columns = [frame("a", 0, 0, 300, 400), frame("b", 340, 0, 640, 400), frame("c", 680, 0, 980, 400)];
    const [dx, dy] = copyOffset(columns, [columns[0]!])!;
    const [copy] = copyGroup(columns, [columns[0]!], dx, dy);
    for (const other of columns) {
      assert.equal(rectsOverlap(getSceneBounds([copy!])!, getSceneBounds([other])!), false, `overlaps ${other.id}`);
    }
  });

  it("goes below when there is no room beside", () => {
    const row = [frame("a", 0, 0, 300, 200), frame("b", 340, 0, 640, 200), frame("c", -340, 0, -40, 200)];
    const [dx, dy] = copyOffset(row, [row[0]!])!;
    assert.equal(dx, 0);
    assert.ok(dy > 200, `moved down by ${dy}`);
  });

  it("takes what is inside the frame into account", () => {
    const outer = frame("a", 0, 0, 300, 200);
    const note: StickyElement = {
      id: "n",
      type: "sticky",
      x1: 250,
      y1: 50,
      x2: 450,
      y2: 150,
      text: "",
      fill: "#ffec99",
      font: "hand",
    };
    const [dx, dy] = copyOffset([outer, note], [outer, note])!;
    const [copy] = copyGroup([outer, note], [outer, note], dx, dy);
    assert.equal(rectsOverlap(getSceneBounds([copy!])!, getSceneBounds([outer, note])!), false);
  });
});

describe("bringing an element into view", () => {
  it("leaves the view alone when any of the element is showing, and centres it otherwise", async () => {
    const { viewToReveal } = await import("../src/features/board/lib/elements/placement.ts");
    const viewport = { x: 0, y: 0, zoom: 2 };
    const size = { width: 800, height: 600 }; // shows 400 x 300 units from the origin
    assert.equal(viewToReveal(viewport, size, { x: 390, y: 10, width: 100, height: 50 }), viewport);
    const next = viewToReveal(viewport, size, { x: 1000, y: 1000, width: 100, height: 60 });
    assert.equal(next.zoom, 2);
    assert.deepEqual([next.x, next.y], [200 - 1050, 150 - 1030]);
  });
});

describe("fitting the drawing around the editor controls", () => {
  it("keeps the drawing between the title and the view controls at desktop and phone sizes", () => {
    const bounds = { x: -200, y: 120, width: 350, height: 900 };
    for (const { width, height, top, bottom } of [
      { width: 1184, height: 960, top: 136, bottom: 64 },
      { width: 390, height: 844, top: 56, bottom: 164 },
    ]) {
      const view = fitEditorViewport(bounds, { width, height }, 2);
      assert.ok((bounds.y + view.y) * view.zoom >= top);
      assert.ok((bounds.y + bounds.height + view.y) * view.zoom <= height - bottom);
      assert.ok(view.zoom <= 2);
    }
  });
});
