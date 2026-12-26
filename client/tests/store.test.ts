import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FIELD_GROUPS, MAX_VERSION } from "@inkboard/shared/board-merge";
import type { Effect, Element, ShapeElement, StackMove, StickyElement, Tombstones } from "@inkboard/shared/types";
import type { Style } from "../src/features/board/constants/board.ts";
import { createElement, createImage, createNote, duplicate } from "../src/features/board/lib/elements/elements.ts";
import { stackKey } from "../src/features/board/lib/elements/order.ts";
import { applyOperation, createBoardStore } from "../src/features/board/lib/sync/store.ts";
import type { BoardStore } from "../src/features/board/lib/sync/store.ts";

const rect = (id: string, x = 0): ShapeElement =>
  ({
    id,
    type: "rectangle",
    x1: x,
    y1: 0,
    x2: x + 10,
    y2: 10,
    stroke: "#000000",
    fill: null,
  }) as unknown as ShapeElement;
const ids = (store: BoardStore) => store.getElements().map((element: Element) => element.id);
const stamped = <T extends Element>(element: T, version: number, versionNonce = 0): T =>
  ({ ...element, version, versionNonce }) as unknown as T;

/** Two stores that pass every change straight to each other, like two people on a board. */
function pair() {
  const [a, b] = [createBoardStore(), createBoardStore()];
  const outbox: { a: Effect[]; b: Effect[] } = { a: [], b: [] };
  a.setBroadcaster((op: Effect) => outbox.a.push(op));
  b.setBroadcaster((op: Effect) => outbox.b.push(op));
  const deliver = () => {
    for (const op of outbox.a.splice(0)) b.applyRemote(op);
    for (const op of outbox.b.splice(0)) a.applyRemote(op);
  };
  return { a, b, deliver };
}

describe("applyOperation", () => {
  it("replaces in place, adds new elements and removes by id", () => {
    const next = applyOperation([stamped(rect("a"), 1), stamped(rect("b"), 1)], {
      upsert: [stamped(rect("a", 5), 2), stamped(rect("c"), 1)],
      remove: [{ id: "b", version: 2, versionNonce: 0 }],
    });
    assert.deepEqual(
      next.map((element: Element) => element.id),
      ["a", "c"],
    );
    assert.equal((next[0] as ShapeElement).x1, 5);
  });

  it("returns the same array when there is nothing to do", () => {
    const board = [rect("a")];
    assert.equal(applyOperation(board, {}), board);
    assert.equal(applyOperation(board, { upsert: [], remove: [] }), board);
  });
});

describe("a board store", () => {
  it("undoes and redoes a change", () => {
    const store = createBoardStore();
    store.commit({ undo: { remove: ["a"] }, redo: { upsert: [rect("a")] } });
    assert.deepEqual(ids(store), ["a"]);
    assert.equal(store.getSnapshot().canUndo, true);

    store.undo();
    assert.deepEqual(ids(store), []);
    assert.equal(store.getSnapshot().canRedo, true);

    store.redo();
    assert.deepEqual(ids(store), ["a"]);
    assert.equal(store.getSnapshot().canRedo, false);
  });

  it("only undoes your own changes, leaving what collaborators drew in the meantime", () => {
    const store = createBoardStore();
    store.commit({ undo: { remove: ["mine"] }, redo: { upsert: [rect("mine")] } });
    store.applyRemote({ upsert: [{ ...stamped(rect("theirs"), 1), index: "b0" }], remove: [] });

    store.undo();
    assert.deepEqual(ids(store), ["theirs"]);
  });

  it("forgets the redo history after a new change", () => {
    const store = createBoardStore();
    store.commit({ undo: { remove: ["a"] }, redo: { upsert: [rect("a")] } });
    store.undo();
    assert.equal(store.getSnapshot().canRedo, true);
    store.commit({ undo: { remove: ["b"] }, redo: { upsert: [rect("b")] } });
    assert.equal(store.getSnapshot().canRedo, false);
  });

  it("merges rapid changes that share a key into one undo step", () => {
    const store = createBoardStore();
    store.apply({ upsert: [rect("a", 0)] });
    for (const x of [1, 2, 3]) {
      const current = store.getElement("a") as ShapeElement;
      store.commit({ undo: { upsert: [current] }, redo: { upsert: [{ ...current, x1: x }] } }, { mergeKey: "nudge:a" });
    }
    assert.equal((store.getElements()[0] as ShapeElement).x1, 3);
    store.undo();
    assert.equal((store.getElements()[0] as ShapeElement).x1, 0, "one undo reverts the whole nudge");
    assert.equal(store.getSnapshot().canUndo, false);
  });

  it("tells the broadcaster about every live change, including undo", () => {
    const store = createBoardStore();
    const sent: Effect[] = [];
    store.setBroadcaster((op: Effect) => sent.push(op));
    store.commit({ undo: { remove: ["a"] }, redo: { upsert: [rect("a")] } });
    store.undo();
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[1].upsert, []);
    assert.deepEqual(
      sent[1].remove.map((removal: { id: string; version: number }) => [removal.id, removal.version]),
      [["a", 2]],
      "the undo is the element's second edit",
    );
  });

  it("doesn't broadcast changes that came from collaborators, the first load or a reconnect", () => {
    const store = createBoardStore();
    const sent: Effect[] = [];
    store.setBroadcaster((op: Effect) => sent.push(op));
    store.load([rect("loaded")]);
    store.applyRemote({ upsert: [stamped(rect("remote"), 1)], remove: [] });
    store.rejoin([rect("rejoined")]);
    assert.equal(sent.length, 0);
  });

  it("doesn't broadcast a change that changes nothing", () => {
    const store = createBoardStore();
    const sent: Effect[] = [];
    store.setBroadcaster((op: Effect) => sent.push(op));
    store.apply({ upsert: [rect("a")] });
    const current = store.getElement("a")!;
    store.commit({ undo: { upsert: [current] }, redo: { upsert: [{ ...current }] } });
    assert.equal(sent.length, 1);
  });

  it("load forgets history, while a reconnect keeps it and puts unsent changes on top of the server's board", () => {
    const store = createBoardStore();
    store.commit({ undo: { remove: ["a"] }, redo: { upsert: [rect("a")] } });
    const unsent = { upsert: [store.getElement("a")!], remove: [] };

    store.rejoin([{ ...stamped(rect("server-side"), 1), index: "a0" }], unsent);
    assert.equal(store.getSnapshot().canUndo, true);
    assert.deepEqual(ids(store).sort(), ["a", "server-side"]);

    store.load([rect("fresh")]);
    assert.equal(store.getSnapshot().canUndo, false);
    assert.deepEqual(ids(store), ["fresh"]);
  });

  it("undoes a removal after a reconnect: the undo wins over the removal, and the element goes back where it was", () => {
    const store = createBoardStore();
    const sent: Effect[] = [];
    store.setBroadcaster((op: Effect) => sent.push(op));
    for (const id of ["a", "b", "c"]) store.commit({ undo: { remove: [id] }, redo: { upsert: [rect(id)] } });
    const a = store.getElement("a")!;
    store.commit({ undo: { upsert: [a] }, redo: { remove: ["a"] } });
    const [removal] = sent.at(-1)!.remove;

    // The server has the removal; the connection drops and comes back.
    const server = store.getElements();
    store.rejoin(server, undefined, [removal]);
    store.undo();
    const [back] = sent.at(-1)!.upsert;
    assert.ok(back.version! > removal.version, "stamped past the removal, so the server takes it too");
    assert.deepEqual(ids(store), ["a", "b", "c"]);
    const tombstones: Tombstones = new Map([["a", { version: removal.version, versionNonce: removal.versionNonce }]]);
    assert.deepEqual(
      applyOperation(server, sent.at(-1)!, tombstones).map((element: Element) => element.id),
      ["a", "b", "c"],
    );
  });

  it("keeps something removed while this screen was offline removed, even with an unsent change to it", () => {
    const store = createBoardStore();
    const sent: Effect[] = [];
    store.setBroadcaster((op: Effect) => sent.push(op));
    store.load([{ ...stamped(rect("x"), 1), index: "a0" }]);
    const x = store.getElement("x") as ShapeElement;
    store.commit({ undo: { upsert: [x] }, redo: { upsert: [{ ...x, stroke: "#ff0000" }] } });

    // Meanwhile someone else removed it, after the version this change was made from.
    store.rejoin([], sent.at(-1)!, [{ id: "x", version: 5, versionNonce: 0 }]);
    assert.deepEqual(ids(store), []);
  });

  it("notifies subscribers when something changes, and stops after unsubscribing", () => {
    const store = createBoardStore();
    let calls = 0;
    const unsubscribe = store.subscribe(() => {
      calls += 1;
    });
    store.apply({ upsert: [rect("a")] });
    assert.equal(calls, 1);
    unsubscribe();
    store.apply({ upsert: [rect("b")] });
    assert.equal(calls, 1);
  });
});

describe("stacking order", () => {
  it("puts each new element on top, with a key that says so", () => {
    const store = createBoardStore();
    for (const id of ["a", "b", "c"]) store.commit({ undo: { remove: [id] }, redo: { upsert: [rect(id)] } });
    assert.deepEqual(ids(store), ["a", "b", "c"]);
    const keys = store.getElements().map((element) => element.index);
    assert.deepEqual([...keys].sort(), keys);
    assert.equal(new Set(keys).size, 3);
  });

  it("gives a board saved without keys some, in the order it was saved", () => {
    const store = createBoardStore();
    store.load([rect("z"), rect("y"), rect("x")]);
    assert.deepEqual(ids(store), ["z", "y", "x"]);
    assert.ok(store.getElements().every((element) => typeof element.index === "string"));
  });

  it("puts an element brought back by undo where it was, not on top", () => {
    const store = createBoardStore();
    for (const id of ["a", "b", "c"]) store.commit({ undo: { remove: [id] }, redo: { upsert: [rect(id)] } });
    const a = store.getElement("a")!;
    store.commit({ undo: { upsert: [a] }, redo: { remove: ["a"] } });
    assert.deepEqual(ids(store), ["b", "c"]);
    store.undo();
    assert.deepEqual(ids(store), ["a", "b", "c"]);
  });

  it("stacks two elements added at the same moment the same way for both people", () => {
    const { a, b, deliver } = pair();
    a.commit({ undo: { remove: ["from-a"] }, redo: { upsert: [rect("from-a")] } });
    b.commit({ undo: { remove: ["from-b"] }, redo: { upsert: [rect("from-b")] } });
    deliver();
    assert.deepEqual(ids(a), ids(b));
  });

  /** Moves element `id` in the stack the way the editor does: one undo step changing only its key. */
  function moveInStack(store: BoardStore, id: string, where: StackMove) {
    const element = store.getElement(id)!;
    const index = stackKey(store.getElements(), element, where);
    if (index) store.commit({ undo: { upsert: [element] }, redo: { upsert: [{ ...element, index }] } });
    return index;
  }

  it("brings an element to the front and sends it back, one undo step each", () => {
    const store = createBoardStore();
    for (const id of ["a", "b", "c"]) store.commit({ undo: { remove: [id] }, redo: { upsert: [rect(id)] } });
    moveInStack(store, "a", "front");
    assert.deepEqual(ids(store), ["b", "c", "a"]);
    moveInStack(store, "c", "back");
    assert.deepEqual(ids(store), ["c", "b", "a"]);
    store.undo();
    assert.deepEqual(ids(store), ["b", "c", "a"]);
    store.undo();
    assert.deepEqual(ids(store), ["a", "b", "c"]);
    store.redo();
    assert.deepEqual(ids(store), ["b", "c", "a"]);
  });

  it("steps forward past the next element it overlaps, not one far away", () => {
    const store = createBoardStore();
    for (const [id, x] of [
      ["a", 0],
      ["far", 500],
      ["b", 5],
    ] as const) {
      store.commit({ undo: { remove: [id] }, redo: { upsert: [{ ...rect(id, x), strokeWidth: 2 }] } });
    }
    moveInStack(store, "a", "forward");
    assert.deepEqual(ids(store), ["far", "b", "a"]);
    assert.equal(moveInStack(store, "far", "forward"), null, "nothing above it overlaps");
  });

  it("keeps a reorder and a recolor made at the same time, and the same order for both people", () => {
    const { a, b, deliver } = pair();
    for (const id of ["x", "y"]) a.commit({ undo: { remove: [id] }, redo: { upsert: [rect(id)] } });
    deliver();
    moveInStack(a, "x", "front");
    const fromB = b.getElement("x") as ShapeElement;
    b.commit({ undo: { upsert: [fromB] }, redo: { upsert: [{ ...fromB, stroke: "#ff0000" }] } });
    deliver();
    for (const store of [a, b]) {
      assert.deepEqual(ids(store), ["y", "x"]);
      assert.equal((store.getElement("x") as ShapeElement).stroke, "#ff0000");
    }

    a.undo();
    deliver();
    for (const store of [a, b]) {
      assert.deepEqual(ids(store), ["x", "y"], "the reorder is undone");
      assert.equal((store.getElement("x") as ShapeElement).stroke, "#ff0000", "the other person's color stays");
    }
  });
});

describe("changes that cross", () => {
  function shared() {
    const { a, b, deliver } = pair();
    a.commit({ undo: { remove: ["s"] }, redo: { upsert: [rect("s")] } });
    deliver();
    return { a, b, deliver };
  }

  it("keep both a move and a recolor made at the same time", () => {
    const { a, b, deliver } = shared();
    const fromA = a.getElement("s") as ShapeElement;
    a.commit({ undo: { upsert: [fromA] }, redo: { upsert: [{ ...fromA, x1: 50, x2: 60 }] } });
    const fromB = b.getElement("s") as ShapeElement;
    b.commit({ undo: { upsert: [fromB] }, redo: { upsert: [{ ...fromB, stroke: "#ff0000" }] } });
    deliver();
    for (const store of [a, b]) {
      assert.equal((store.getElement("s") as ShapeElement).x1, 50, "the move is kept");
      assert.equal((store.getElement("s") as ShapeElement).stroke, "#ff0000", "and so is the color");
    }
    assert.deepEqual(a.getElement("s"), b.getElement("s"));
  });

  it("keep a recolor made while someone is still dragging", () => {
    const { a, b, deliver } = shared();
    const original = a.getElement("s") as ShapeElement;
    let previous: ShapeElement | null = null;
    for (const dx of [10, 20, 30]) {
      const moved: ShapeElement = { ...original, x1: original.x1 + dx, x2: original.x2 + dx };
      a.apply({ upsert: [moved] }, { base: [previous ?? original] });
      previous = moved;
      if (dx === 10) {
        const fromB = b.getElement("s") as ShapeElement;
        b.commit({ undo: { upsert: [fromB] }, redo: { upsert: [{ ...fromB, stroke: "#00ff00" }] } });
      }
      deliver();
    }
    a.record({ undo: { upsert: [original] }, redo: { upsert: [previous!] } });
    deliver();
    for (const store of [a, b]) {
      assert.equal((store.getElement("s") as ShapeElement).x1, 30);
      assert.equal((store.getElement("s") as ShapeElement).stroke, "#00ff00");
    }
  });

  it("let an undo put back only what it changed", () => {
    const { a, b, deliver } = shared();
    const before = a.getElement("s") as ShapeElement;
    a.commit({ undo: { upsert: [before] }, redo: { upsert: [{ ...before, x1: 99, x2: 109 }] } });
    deliver();
    const fromB = b.getElement("s") as ShapeElement;
    b.commit({ undo: { upsert: [fromB] }, redo: { upsert: [{ ...fromB, fill: "#0000ff" }] } });
    deliver();

    a.undo();
    deliver();
    for (const store of [a, b]) {
      assert.equal((store.getElement("s") as ShapeElement).x1, 0, "the move is undone");
      assert.equal((store.getElement("s") as ShapeElement).fill, "#0000ff", "the other person's fill stays");
    }
  });

  it("pick one winner for both people when they change the same thing", () => {
    const { a, b, deliver } = shared();
    const fromA = a.getElement("s") as ShapeElement;
    a.commit({ undo: { upsert: [fromA] }, redo: { upsert: [{ ...fromA, stroke: "#111111" }] } });
    const fromB = b.getElement("s") as ShapeElement;
    b.commit({ undo: { upsert: [fromB] }, redo: { upsert: [{ ...fromB, stroke: "#222222" }] } });
    deliver();
    assert.equal((a.getElement("s") as ShapeElement).stroke, (b.getElement("s") as ShapeElement).stroke);
  });
});

describe("property groups", () => {
  it("cover every field the editor gives an element, so none is lost when changes merge", () => {
    const style = {
      stroke: "#000000",
      fill: "#ffffff",
      strokeWidth: 2,
      sketchy: true,
      penSize: 8,
      fontSize: 32,
      font: "hand",
      noteFill: "#ffec99",
    } as unknown as Style;
    const grouped = new Set(Object.values(FIELD_GROUPS).flat());
    const kinds = (["pen", "text", "line", "arrow", "rectangle", "ellipse", "frame"] as const).map((type) =>
      createElement(type, { x: 0, y: 0 }, style, 0.5),
    );
    for (const element of [
      ...kinds,
      createImage("a".repeat(32), { x: 0, y: 0 }, { width: 10, height: 10 }),
      createNote({ x: 0, y: 0 }, style),
      duplicate(kinds[4]),
    ]) {
      for (const field of Object.keys({ ...element, angle: 1, index: "a0" })) {
        assert.ok(field === "id" || grouped.has(field), `${element.type}.${field} isn't in a group`);
      }
    }
  });
});

describe("what the server answers to a change", () => {
  it("shows an element as the server stored it, unless it changed since", () => {
    const store = createBoardStore();
    store.commit({ undo: { remove: ["a", "b"] }, redo: { upsert: [rect("a"), rect("b")] } });
    const [a, b] = store.getElements() as ShapeElement[];
    store.reconcile({
      cleaned: [
        { ...a, stroke: "#111111" },
        { ...b, stroke: "#222222" },
      ],
    });
    assert.equal((store.getElement("a") as ShapeElement).stroke, "#111111");
    assert.equal((store.getElement("b") as ShapeElement).stroke, "#222222");

    store.commit({
      undo: { upsert: [store.getElement("b")!] },
      redo: { upsert: [{ ...(store.getElement("b") as ShapeElement), x1: 5 }] },
    });
    // An older version of b: its move is the change since, and stays.
    store.reconcile({ cleaned: [{ ...b, x1: 0, stroke: "#222222" }] });
    assert.equal((store.getElement("b") as ShapeElement).stroke, "#222222");
    assert.equal((store.getElement("b") as ShapeElement).x1, 5);
  });

  it("takes away the elements the server refused because the board is full", () => {
    const store = createBoardStore();
    store.commit({ undo: { remove: ["a", "b"] }, redo: { upsert: [rect("a"), rect("b")] } });
    store.reconcile({ dropped: ["b"] });
    assert.deepEqual(ids(store), ["a"]);
    assert.equal(store.getElement("b"), undefined);
  });
});

describe("the element limit", () => {
  it("leaves out new elements past maxElements and says how many", () => {
    const refused: number[] = [];
    const store = createBoardStore({ maxElements: 2, onFull: (count: number) => refused.push(count) });
    const sent: Effect[] = [];
    store.setBroadcaster((op: Effect) => sent.push(op));
    store.commit({ undo: { remove: ["a", "b", "c"] }, redo: { upsert: [rect("a"), rect("b"), rect("c")] } });
    assert.deepEqual(ids(store), ["a", "b"]);
    assert.deepEqual(refused, [1]);
    assert.deepEqual(
      sent[0].upsert.map((element: Element) => element.id),
      ["a", "b"],
    );
    // Changing what is there is always fine.
    store.apply({ upsert: [{ ...(store.getElement("a") as ShapeElement), x1: 5 }] });
    assert.equal((store.getElement("a") as ShapeElement).x1, 5);
    assert.deepEqual(refused, [1]);
  });
});

describe("looking elements up", () => {
  it("finds elements by id after every kind of change", () => {
    const store = createBoardStore();
    store.load([stamped(rect("a"), 1)]);
    assert.equal(store.getElement("a")!.id, "a");
    store.applyRemote({ upsert: [stamped(rect("b"), 1)], remove: [{ id: "a", version: 2, versionNonce: 0 }] });
    assert.equal(store.getElement("a"), undefined);
    assert.equal(store.getElement("b")!.id, "b");
    store.rejoin([stamped(rect("c"), 1)]);
    assert.equal(store.getElement("b"), undefined);
    assert.equal(store.getElement("c")!.id, "c");
  });
});

describe("changes to what someone else has removed", () => {
  function shared() {
    const { a, b, deliver } = pair();
    a.commit({ undo: { remove: ["s"] }, redo: { upsert: [rect("s")] } });
    deliver();
    return { a, b, deliver };
  }

  it("do not bring it back: not an edit made from what it was, not an undo of a move", () => {
    const { a, b, deliver } = shared();
    const s = a.getElement("s") as ShapeElement;
    a.commit({ undo: { upsert: [s] }, redo: { upsert: [{ ...s, x1: 50, x2: 60 }] } });
    deliver();
    b.commit({ undo: { upsert: [b.getElement("s")!] }, redo: { remove: ["s"] } });
    deliver();
    assert.deepEqual(ids(a), []);

    // A note being typed into, committed when it loses focus.
    a.commit({ undo: { upsert: [s] }, redo: { upsert: [{ ...s, stroke: "#ff0000" }] } });
    deliver();
    assert.deepEqual([ids(a), ids(b)], [[], []], "the edit is dropped");

    a.undo();
    deliver();
    assert.deepEqual([ids(a), ids(b)], [[], []], "undoing the move does not put the shape back");
    a.redo();
    deliver();
    assert.deepEqual([ids(a), ids(b)], [[], []], "nor does redoing it");
  });

  it("keep the undo and redo buttons right when a step has nothing left to change", () => {
    const { a, b, deliver } = shared();
    a.forgetHistory();
    const s = a.getElement("s") as ShapeElement;
    a.commit({ undo: { upsert: [s] }, redo: { upsert: [{ ...s, x1: 50, x2: 60 }] } });
    deliver();
    b.commit({ undo: { upsert: [b.getElement("s")!] }, redo: { remove: ["s"] } });
    deliver();
    const buttons = () => ({ undo: a.getSnapshot().canUndo, redo: a.getSnapshot().canRedo });
    a.undo();
    assert.deepEqual(buttons(), { undo: false, redo: true });
    a.redo();
    assert.deepEqual(buttons(), { undo: true, redo: false });
  });

  it("still let undo put back what the step itself removed, and redo what it made", () => {
    const { a, b, deliver } = shared();
    a.commit({ undo: { upsert: [a.getElement("s")!] }, redo: { remove: ["s"] } });
    deliver();
    a.undo();
    deliver();
    assert.deepEqual([ids(a), ids(b)], [["s"], ["s"]]);
    a.undo();
    a.redo();
    deliver();
    assert.deepEqual([ids(a), ids(b)], [["s"], ["s"]], "redo makes it again");
  });
});

describe("a store's stamps", () => {
  it("never go past the largest version others accept", () => {
    const store = createBoardStore();
    const sent: Effect[] = [];
    store.setBroadcaster((op: Effect) => sent.push(op));
    store.load([{ ...stamped(rect("a"), MAX_VERSION - 1), index: "a0" }]);
    for (const stroke of ["#111111", "#222222", "#333333"]) {
      const a = store.getElement("a") as ShapeElement;
      store.commit({ undo: { upsert: [a] }, redo: { upsert: [{ ...a, stroke }] } });
    }
    assert.ok(sent.length > 0);
    assert.ok(sent.every((op: Effect) => op.upsert.every((element: Element) => element.version! <= MAX_VERSION)));
  });
});

describe("history marks", () => {
  it("change when anything is committed, undone or redone, so a toast's Undo can tell it is stale", () => {
    const store = createBoardStore();
    store.commit({ undo: { remove: ["a"] }, redo: { upsert: [rect("a")] } });
    const mark = store.historyMark();
    assert.equal(store.historyMark(), mark);
    store.commit({ undo: { remove: ["b"] }, redo: { upsert: [rect("b")] } });
    assert.notEqual(store.historyMark(), mark);
    store.undo();
    assert.equal(store.historyMark(), mark);
  });
});

describe("lines and arrows saved before they had every field", () => {
  // As boards saved them before every line and arrow had a label, a route, a label font and arrowheads.
  const oldArrow = (): ShapeElement =>
    ({
      ...stamped(rect("c"), 3, 7),
      type: "arrow",
      seed: 1,
      strokeWidth: 2.5,
      sketchy: true,
      index: "a0",
    }) as unknown as ShapeElement;

  it("can have a label, a route and a start head undone back to none, here and for everyone", () => {
    const store = createBoardStore();
    const sent: Effect[] = [];
    store.setBroadcaster((op: Effect) => sent.push(op));
    store.load([oldArrow()]);
    const before = store.getElement("c") as ShapeElement;
    store.commit({
      undo: { upsert: [before] },
      redo: { upsert: [{ ...before, text: "yes", route: "elbow" as const, startHead: true }] },
    });
    store.undo();
    const after = store.getElement("c") as ShapeElement;
    assert.deepEqual([after.text, after.route, after.startHead], ["", "straight", false]);
    // Someone else, or the server, who had the arrow as it was saved.
    let elsewhere: Element[] = [oldArrow()];
    for (const op of sent) elsewhere = applyOperation(elsewhere, op);
    assert.deepEqual(
      [
        (elsewhere[0] as ShapeElement).text,
        (elsewhere[0] as ShapeElement).route,
        (elsewhere[0] as ShapeElement).startHead,
      ],
      ["", "straight", false],
    );
  });
});

describe("undoing a removal", () => {
  it("stamps the element newer than the removal, even once the board forgot the removal", () => {
    const store = createBoardStore();
    const sent: Effect[] = [];
    store.setBroadcaster((op: Effect) => sent.push(op));
    store.load([{ ...stamped(rect("a"), 5), index: "a0" }]);
    const a = store.getElement("a")!;
    store.commit({ undo: { upsert: [a] }, redo: { remove: ["a"] } });
    const removal = sent.at(-1)!.remove[0];
    // Reconnected: the server's list of removals doesn't have it (it sends what it still keeps).
    store.rejoin([], { upsert: [], remove: [] }, []);
    store.undo();
    const back = sent.at(-1)!.upsert[0];
    assert.ok(back.version! > removal.version, `${back.version} after ${removal.version}`);
    const tombstones: Tombstones = new Map([["a", { version: removal.version, versionNonce: removal.versionNonce }]]);
    assert.deepEqual(
      applyOperation([], { upsert: [back] }, tombstones).map((element: Element) => element.id),
      ["a"],
      "the server, which still has the removal, brings it back too",
    );
  });
});

describe("a change the server refused", () => {
  it("puts back the server's copy of an element it has, older than what was sent", () => {
    const store = createBoardStore();
    store.load([{ ...stamped(rect("a"), 2), index: "a0" }]);
    const stored = store.getElement("a") as ShapeElement;
    store.commit({ undo: { upsert: [stored] }, redo: { upsert: [{ ...stored, x2: 99 }] } });
    const sent = store.getElement("a")!;
    store.reconcile({
      cleaned: [stored],
      sent: new Map([["a", { version: sent.version!, versionNonce: sent.versionNonce! }]]),
    });
    assert.equal((store.getElement("a") as ShapeElement).x2, 10);
  });

  it("keeps a group someone else changed since, while putting back the groups that were sent", () => {
    const store = createBoardStore();
    store.load([{ ...stamped(rect("a"), 3), index: "a0" }]);
    const stored = store.getElement("a") as ShapeElement;
    // Moved here (stroke keeps its older stamp), and the server hands its own copy back.
    store.commit({ undo: { upsert: [stored] }, redo: { upsert: [{ ...stored, x2: 99 }] } });
    const sent = store.getElement("a")!;
    // Someone's recolor is merged in before the reply: newer than the stroke it replaces, not than the move.
    store.applyRemote({
      upsert: [
        {
          ...stored,
          stroke: "#ff0000",
          version: sent.version,
          versionNonce: 2 ** 31 - 1,
          stamps: { shape: [0, 0] },
        } as unknown as ShapeElement,
      ],
      remove: [],
    });
    assert.equal((store.getElement("a") as ShapeElement).stroke, "#ff0000");
    store.reconcile({
      cleaned: [stored],
      sent: new Map([["a", { version: sent.version!, versionNonce: sent.versionNonce! }]]),
    });
    assert.equal((store.getElement("a") as ShapeElement).x2, 10, "the refused move is put back");
    assert.equal((store.getElement("a") as ShapeElement).stroke, "#ff0000", "the recolor isn't undone with it");
  });
});

describe("typing into a text someone else is typing into", () => {
  const note = (text: string): StickyElement =>
    ({ id: "n", type: "sticky", x1: 0, y1: 0, x2: 9, y2: 9, text, fill: "#ffec99", font: "hand" }) as StickyElement;
  const textOf = (store: BoardStore) => (store.getElement("n") as StickyElement).text;
  // A store holding the note, with `text` typed into it here (as the editor commits it), and what it sent.
  function typedHere(text: string) {
    const store = createBoardStore();
    store.load([{ ...stamped(note("hello"), 1), index: "a0" }]);
    const sent: Effect[] = [];
    store.setBroadcaster((op: Effect) => sent.push(op));
    const current = store.getElement("n") as StickyElement;
    store.commit({ undo: { upsert: [current] }, redo: { upsert: [{ ...current, text }] } });
    return { store, sent, current };
  }

  it("sends what the text was here along with the change, in a few letters", () => {
    const { store, sent } = typedHere("hello world");
    assert.deepEqual(sent[0]!.upsert[0]!.base, { text: [5, 0, ""] });
    assert.equal("base" in store.getElement("n")!, false, "the board here keeps no base");
  });

  it("undoes only its own typing, keeping what someone else typed since", () => {
    const { store } = typedHere("hello world");
    const typed = store.getElement("n") as StickyElement;
    store.applyRemote({ upsert: [{ ...typed, text: "Hey, hello world", version: 9, versionNonce: 0 }] });
    store.undo();
    assert.equal(textOf(store), "Hey, hello");
  });

  it("keeps typing the server hasn't answered while others' text arrives, then shows what the server merged", () => {
    const { store, current } = typedHere("hello world");
    const typing = new Map([["n", new Set(["text" as const])]]);
    store.applyRemote({ upsert: [{ ...current, text: "Hey, hello", version: 9, versionNonce: 0 }] }, typing);
    assert.equal(textOf(store), "hello world", "what was just typed doesn't disappear");
    const merged = { ...current, text: "Hey, hello world", version: 10, versionNonce: 3 };
    store.reconcile({ cleaned: [merged], sent: new Map() });
    assert.equal(textOf(store), "Hey, hello world");
    store.reconcile({ cleaned: [{ ...merged, text: "older", version: 9 }], sent: new Map() });
    assert.equal(textOf(store), "Hey, hello world", "but not over something newer");
  });

  it("brings back a note removed here when the server's merged copy outranks that, as it does for everyone", () => {
    const { store, current } = typedHere("hello world");
    store.apply({ remove: ["n"] });
    store.reconcile({ cleaned: [{ ...current, text: "Hey, hello world", version: 9, versionNonce: 0 }] });
    assert.equal(textOf(store), "Hey, hello world");
  });
});

describe("a picture's description", () => {
  it("can be undone when it was the first", () => {
    const store = createBoardStore();
    store.load([stamped({ ...createImage("a".repeat(32), { x: 0, y: 0 }, { width: 10, height: 10 }), id: "p" }, 1)]);
    const picture = store.getElement("p")!;
    store.commit({ undo: { upsert: [picture] }, redo: { upsert: [{ ...picture, alt: "A cat" } as Element] } });
    store.undo();
    assert.equal((store.getElement("p") as { alt?: string }).alt, "");
  });
});

describe("elements the server put back", () => {
  it("come back once, as the board has them, when they were moved and then removed here", () => {
    const store = createBoardStore();
    const locked = stamped(rect("a"), 1);
    store.load([locked]);
    store.apply({ upsert: [{ ...store.getElement("a")!, x1: 5 } as Element] });
    const sent = new Map([["a", { version: 2, versionNonce: store.getElement("a")!.versionNonce! }]]);
    store.apply({ remove: ["a"] });
    store.reconcile({ cleaned: [locked], restored: [locked], sent });
    assert.deepEqual(
      store.getElements().map((element) => [element.id, (element as ShapeElement).x1]),
      [["a", 0]],
    );
  });

  it("don't count as removed any more, so removing a lot later still works", () => {
    const store = createBoardStore();
    const long = (id: string) =>
      stamped({ ...createNote({ x: 0, y: 0 }, {} as Style), id, text: "x".repeat(19_000) } as Element, 1);
    const notes = Array.from({ length: 230 }, (_, index) => long(`n${index}`));
    store.load(notes);
    store.apply({ remove: ["n0"] });
    store.reconcile({ restored: [notes[0]!] });
    store.apply({ remove: notes.slice(1).map((note) => note.id) });
    assert.deepEqual(ids(store), ["n0"]);
  });
});

describe("showing others' changes", () => {
  function onFrames() {
    const frames: (() => void)[] = [];
    const store = createBoardStore({ schedule: (publish) => frames.push(publish) });
    store.load([stamped(rect("a"), 1)]);
    let shown = 0;
    store.subscribe(() => (shown += 1));
    const nextFrame = () => frames.splice(0).forEach((publish) => publish());
    return { store, nextFrame, shown: () => shown };
  }
  const move = (version: number): Effect => ({ upsert: [stamped(rect("a", version), version)], remove: [] });

  it("takes each at once but publishes them together, on the next frame", () => {
    const { store, nextFrame, shown } = onFrames();
    for (const version of [2, 3, 4]) store.applyRemote(move(version));
    assert.equal((store.getElement("a") as ShapeElement).x1, 4);
    assert.equal(shown(), 0);
    nextFrame();
    assert.equal(shown(), 1);
    assert.equal((store.getSnapshot().elements[0] as ShapeElement).x1, 4);
    store.applyRemote(move(5));
    nextFrame();
    assert.equal(shown(), 2);
  });

  it("shows them with this person's own change, which doesn't wait", () => {
    const { store, nextFrame, shown } = onFrames();
    store.applyRemote(move(2));
    store.commit({ undo: { remove: ["b"] }, redo: { upsert: [rect("b")] } });
    assert.deepEqual(store.getSnapshot().elements, store.getElements());
    assert.equal((store.getSnapshot().elements[0] as ShapeElement).x1, 2);
    const before = shown();
    nextFrame();
    assert.equal(shown(), before, "nothing is left to show");
  });
});
