import { rect, startServer } from "./helpers.ts"; // first: it sets up the environment
import type { ServerInstance } from "./helpers.ts";
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { planOperation } from "@inkboard/shared/board-merge";
import { keyAbove, topKey } from "@inkboard/shared/board-order";
import type { Element, Operation } from "@inkboard/shared/types";
import mongoose from "mongoose";
import { Board } from "../src/models/board.model.ts";
import { boardBytes, elementChanges } from "../src/realtime/board-save.ts";
import { replaceElements } from "../src/realtime/hooks.ts";
import { elementBytes } from "../src/realtime/operations.ts";
import { acquireSession, admit, closeSession, flushAllSessions, updateSession } from "../src/realtime/sessions.ts";
import type { Session } from "../src/realtime/sessions.ts";
import { drawingBytes } from "../src/services/boards.ts";

let app: ServerInstance;
before(async () => {
  app = await startServer();
});
after(() => app.stop());

type Update = { $set: Record<string, unknown>; $pull?: unknown };
const updateOne = Board.collection.updateOne;
let writes: Update[] = [];
let onWrite: ((write: () => Promise<unknown>) => Promise<unknown>) | null = null;
beforeEach(() => {
  writes = [];
  onWrite = null;
  Board.collection.updateOne = ((...args: Parameters<typeof updateOne>) => {
    writes.push(args[1] as Update);
    const write = () => updateOne.apply(Board.collection, args);
    return onWrite ? onWrite(write) : write();
  }) as typeof updateOne;
});
afterEach(() => {
  Board.collection.updateOne = updateOne;
});

const kind = (update: Update) => {
  if ("elements" in update.$set) return "whole";
  return update.$pull ? "removed" : "changed";
};

const placed = (id: string, index: string, x = 0): Element => ({ ...rect(id, x), index, version: 1, versionNonce: 1 });
const newer = (element: Element, change: Partial<Element> = {}) =>
  ({ ...element, ...change, version: element.version! + 1 }) as Element;
const removal = ({ id, version }: Element) => ({ id, version: version! + 1, versionNonce: 1 });

function take(session: Session, { upsert = [], remove = [] }: Partial<Operation>) {
  const plan = planOperation(session.elements, { upsert, remove } as Operation, session.tombstones, {
    index: session.index,
  });
  const removed = [...plan.hidden].map(([id, stamp]) => ({ id, ...stamp }));
  assert.equal(admit(session, { upsert: [...plan.shown.values()], remove: removed }), null);
  updateSession(session, plan);
}

async function openBoard(elements: Element[] = []) {
  const id = await app.createBoard(await app.signUp("Owner"));
  const session = await acquireSession(id);
  if (elements.length > 0) take(session, { upsert: elements });
  await flushAllSessions();
  writes = [];
  return { id, session };
}

async function assertStored(session: Session, message?: string) {
  const saved = (await Board.collection.findOne({ _id: new mongoose.Types.ObjectId(session.boardId) }))!;
  assert.deepEqual(saved.elements, session.elements, message);
  assert.equal(saved.bytes, drawingBytes(session.elements), message);
  assert.deepEqual(
    new Set(saved.removed.map((entry: { id: string }) => entry.id)),
    new Set(session.removedAt.keys()),
    message,
  );
}

describe("saving only what changed", { timeout: 60_000 }, () => {
  const three = () => [placed("a", "a0"), placed("b", "a1"), placed("c", "a2")];

  it("sends a changed element and a new one, not the rest of the board", async () => {
    const { session } = await openBoard(three());
    take(session, { upsert: [newer(session.elements[1], { stroke: "#ff0000" }), placed("d", "a3")] });
    await flushAllSessions();
    assert.deepEqual(Object.keys(writes[0].$set).sort(), ["bytes", "elements.1", "elements.3", "updatedAt"]);
    assert.equal(writes.length, 1);
    await assertStored(session);
  });

  it("sends only the ids of what was removed", async () => {
    const { session } = await openBoard(three());
    take(session, { remove: [removal(session.elements[0]), removal(session.elements[2])] });
    await flushAllSessions();
    assert.deepEqual(writes.map(kind), ["removed"]);
    await assertStored(session);
  });

  it("saves the whole board when elements move in the stack, or a removal comes with a change", async () => {
    const { session } = await openBoard(three());
    take(session, { upsert: [newer(session.elements[0], { index: "a5" })] });
    await flushAllSessions();
    take(session, {
      upsert: [newer(session.elements[0], { stroke: "#ff0000" })],
      remove: [removal(session.elements[1])],
    });
    await flushAllSessions();
    assert.deepEqual(writes.map(kind), ["whole", "whole"]);
    await assertStored(session);
  });

  it("saves the whole board over one something else wrote meanwhile", async () => {
    const { session } = await openBoard(three());
    const _id = new mongoose.Types.ObjectId(session.boardId);
    await updateOne.call(
      Board.collection,
      { _id },
      { $set: { elements: [placed("z", "a0")], updatedAt: new Date(1) } },
    );
    take(session, { upsert: [newer(session.elements[1])] });
    await flushAllSessions();
    assert.deepEqual(writes.map(kind), ["changed", "whole"]);
    await assertStored(session);
  });

  it("saves the whole board after a save that failed, whether or not it was written", async () => {
    const log = console.error;
    for (const written of [true, false]) {
      const { session } = await openBoard(three());
      console.error = () => {};
      onWrite = async (write) => {
        if (written) await write();
        throw new Error("the connection dropped");
      };
      try {
        take(session, { remove: [removal(session.elements[0])] });
        await flushAllSessions();
      } finally {
        onWrite = null;
        console.error = log;
      }
      take(session, { upsert: [placed("d", "a3")] });
      await flushAllSessions();
      assert.deepEqual(writes.map(kind), ["removed", "whole"]);
      await assertStored(session, `written: ${written}`);
    }
  });

  it("keeps a change made while a save is on its way", async () => {
    const { session } = await openBoard(three());
    onWrite = async (write) => {
      onWrite = null;
      take(session, { upsert: [newer(session.elements[0], { stroke: "#00ff00" }), placed("d", "a3")] });
      return write();
    };
    take(session, { upsert: [newer(session.elements[0], { stroke: "#ff0000" })] });
    await flushAllSessions();
    assert.deepEqual(writes.map(kind), ["changed", "changed"]);
    await assertStored(session);
  });

  it("doesn't put a deleted board back", async () => {
    const { id, session } = await openBoard(three());
    await Board.deleteOne({ _id: id });
    take(session, { upsert: [newer(session.elements[0])] });
    await flushAllSessions();
    assert.equal(await Board.countDocuments({ _id: id }), 0);
    assert.equal(session.dirty, false);
  });

  it("stores exactly the open board through 600 random changes, removals, undos and restores", async () => {
    const { id } = await openBoard();
    let session = await acquireSession(id);
    let seed = 7;
    const next = (below: number) => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return Math.floor((seed / 2 ** 32) * below);
    };
    const gone: Element[] = [];
    let made = 0;
    let snapshot: Element[] = [];
    const add = () => placed(`n${made++}`, keyAbove(topKey(session.elements)), next(500));

    for (let round = 0; round < 600; round += 1) {
      for (let step = next(3); step >= 0; step -= 1) {
        const some = session.elements.filter(() => next(session.elements.length) < 2);
        const what = next(20);
        if (what < 7 || some.length === 0) take(session, { upsert: [add(), add()] });
        else if (what < 13)
          take(session, { upsert: some.map((element) => newer(element, { stroke: `#0000${10 + next(80)}` })) });
        else if (what < 17) {
          gone.push(...some);
          take(session, { remove: some.map(removal) });
        } else if (what === 17 && gone.length > 0) {
          const back = gone.pop()!;
          take(session, { upsert: [{ ...back, version: back.version! + 5 }] });
        } else if (what === 18)
          take(session, { upsert: [newer(some[0], { index: keyAbove(topKey(session.elements)) })] });
        else if (round % 10 === 0) await replaceElements(id, snapshot);
        else snapshot = session.elements;
        session = await acquireSession(id);
      }
      await flushAllSessions();
      await assertStored(session, `round ${round}`);
      if (round % 100 === 99) {
        await closeSession(id);
        session = await acquireSession(id);
      }
    }
    const kinds = writes.map(kind);
    for (const each of ["whole", "changed", "removed"]) {
      const count = kinds.filter((name) => name === each).length;
      assert.ok(count > 30, `${count} ${each} saves`);
    }
  });
});

describe("what changed", () => {
  const many = (count: number) => Array.from({ length: count }, (_, place) => placed(`e${place}`, `a${place}`));

  it("is the whole board past 100 places", () => {
    const board = many(300);
    const change = (count: number) => board.map((element, place) => (place < count ? newer(element) : element));
    assert.equal(Object.keys(elementChanges(board, change(100))!.$set!).length, 100);
    assert.equal(elementChanges(board, change(101)), null);
  });

  it("measures a board as drawingBytes does, whatever its length", () => {
    for (const count of [0, 1, 9, 10, 11, 99, 100, 101, 1000, 1001, 5000]) {
      const board = many(count);
      const sum = board.reduce((total, element) => total + elementBytes(element), 0);
      assert.equal(boardBytes(sum, count), drawingBytes(board), `${count} elements`);
    }
  });
});
