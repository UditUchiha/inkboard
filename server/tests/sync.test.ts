import { eventually, rect, remove, roundTrip, startServer, upsert } from "./helpers.ts"; // first: it sets up the environment
import type { ServerInstance, TestClient, TestOpReply, TestUser } from "./helpers.ts";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { applyOperation, groupStamps, withStamps } from "@inkboard/shared/board-merge";
import type {
  Countdown,
  CountdownMessage,
  OpMessage,
  OpReply,
  Peer,
  RemovedStamp,
  ResetMessage,
} from "@inkboard/shared/socket";
import { spliceOf } from "@inkboard/shared/text-merge";
import type { Element, Point, ShapeElement, Stamp, StickyElement, Tombstone } from "@inkboard/shared/types";
import mongoose from "mongoose";
import { Board } from "../src/models/board.model.ts";
import {
  elementBytes,
  holdPiece,
  MAX_BOARD_BYTES,
  MAX_ELEMENT_BYTES,
  MAX_ELEMENTS_PER_BOARD,
  MAX_TYPED_PER_CHANGE,
  prepareOperation,
  RESTORE_LEAD,
  sanitizeOperation,
  SYNC_FORMAT,
} from "../src/realtime/operations.ts";
import { readRemoved, REMOVED_LIMITS } from "../src/realtime/sessions.ts";
import { flushAllSessions } from "../src/realtime/index.ts";
import type { PrivateModeMessage, SuggestionsMessage, VotingMessage } from "@inkboard/shared/socket";

let app: ServerInstance;
before(async () => {
  app = await startServer();
});
after(() => app.stop());

const stored = async (boardId: string) => (await Board.findById(boardId).lean())!.elements.map((element) => element.id);
const invite = (owner: TestUser, id: string, person: TestUser) =>
  app.request(`/boards/${id}/collaborators`, { method: "POST", user: owner, body: { email: person.email } });

/** An owner and one invited editor, both on a fresh board (on an older app unless `sync` says otherwise). */
async function pair({ sync }: { sync?: typeof SYNC_FORMAT } = {}) {
  const owner = await app.signUp("Owner");
  const editor = await app.signUp("Editor");
  const id = await app.createBoard(owner);
  await invite(owner, id, editor);
  const a = await app.connect(owner);
  const b = await app.connect(editor);
  await a.join(id, { sync });
  await b.join(id, { sync });
  return { owner, editor, id, a, b };
}

describe("live drawing", () => {
  it("sends each change to everyone else on the board, but not back to the sender", async () => {
    const { id, a, b } = await pair();
    assert.deepEqual(await a.op(id, upsert(rect("one"), rect("two"))), { ok: true });

    const received = await eventually(() => b.of("board:op")[0], { message: "the operation" });
    assert.deepEqual(
      received.op.upsert.map((element) => element.id),
      ["one", "two"],
    );
    await roundTrip(a);
    assert.equal(a.of("board:op").length, 0);
  });

  it("applies upserts in place and removals by id", async () => {
    const { owner, id, a, b } = await pair();
    await a.op(id, upsert(rect("x", 0), rect("y", 200)));
    await b.op(id, upsert({ ...rect("x", 50), stroke: "#ff0000" })); // replaces x without moving it in the order
    await a.op(id, remove("y"));

    const returning = await app.connect(owner);
    const joined = await returning.join(id);
    assert.deepEqual(
      joined.board.elements.map((element) => element.id),
      ["x"],
    );
    assert.equal((joined.board.elements[0] as ShapeElement).stroke, "#ff0000");
    assert.equal((joined.board.elements[0] as ShapeElement).x1, 50);
  });

  it("gives someone who joins late the board as it is right now, before it is saved", async () => {
    const { owner, id, a } = await pair();
    await a.op(id, upsert(rect("fresh")));
    const second = await app.connect(owner);
    const joined = await second.join(id);
    assert.deepEqual(
      joined.board.elements.map((element) => element.id),
      ["fresh"],
    );
  });

  it("ignores changes sent without joining, or aimed at another board", async () => {
    const { owner, id, a } = await pair();
    const otherId = await app.createBoard(owner, "Other");
    const loner = await app.connect(owner);
    assert.deepEqual(await loner.op(id, upsert(rect("no-join"))), { ok: false, reason: "noSession" });
    assert.deepEqual(await a.op(otherId, upsert(rect("wrong-room"))), { ok: false, reason: "noSession" });
    await flushAllSessions(); // whatever was going to be saved
    assert.equal((await Board.findById(id).lean())!.elements.length, 0);
  });

  it("drops malformed elements and empty operations", async () => {
    const { id, a, b } = await pair();
    assert.deepEqual(await a.op(id, { upsert: [], remove: [] }), { ok: false, reason: "invalid" });
    assert.deepEqual(await a.op(id, null), { ok: false, reason: "invalid" });
    assert.deepEqual(await a.op(id, "nonsense"), { ok: false, reason: "invalid" });
    assert.deepEqual(await a.op(id, upsert({ id: "x", type: "not-a-shape" }, { type: "pen" }, null, 5)), {
      ok: false,
      reason: "invalid",
    });

    await a.op(id, upsert(rect("gone")));
    await eventually(() => b.of("board:op").length === 1, { message: "the first element" });
    assert.deepEqual(await a.op(id, { upsert: [rect("good"), { id: "", type: "pen" }], remove: ["", 7, "gone"] }), {
      ok: true,
    });
    const received = await eventually(() => b.of("board:op")[1], { message: "the sanitised operation" });
    assert.deepEqual(
      received.op.upsert.map((element) => element.id),
      ["good"],
    );
    // A plain id (from an older browser) is stamped as the newest removal.
    assert.deepEqual(
      received.op.remove.map((removal) => removal.id),
      ["gone"],
    );
    assert.equal(received.op.remove[0].version, 2, "one past the element it removes");
  });
});

describe("changes that cross", () => {
  const at = (version: number, versionNonce: number, extra: Record<string, unknown> = {}) => ({
    ...rect("x"),
    index: "a0",
    version,
    versionNonce,
    ...extra,
  });
  // `element` with the groups in `changed` stamped as a newer edit, as the current app sends it.
  const edit = (element: Element, changed: string[], stamp: Stamp, fields: Record<string, unknown>) =>
    withStamps(
      { ...element, ...fields },
      { ...groupStamps(element), ...Object.fromEntries(changed.map((group) => [group, stamp])) },
    );

  it("keep both a move and a recolor made at the same time, and everyone ends up with both", async () => {
    const { id, a, b } = await pair({ sync: SYNC_FORMAT });
    const start = at(1, 0);
    await a.op(id, upsert(start));
    await eventually(() => b.of("board:op").length === 1, { message: "the shape reaching b" });

    const moved = edit(start, ["shape"], { version: 2, versionNonce: 5 }, { x1: 500, x2: 600 });
    const recolored = edit(start, ["stroke"], { version: 2, versionNonce: 9 }, { stroke: "#e03131" });
    const [fromA, fromB] = await Promise.all([a.op(id, upsert(moved)), b.op(id, upsert(recolored))]);
    assert.equal(fromA.ok && fromB.ok, true);
    await flushAllSessions();
    const [saved] = (await Board.findById(id).lean())!.elements as ShapeElement[];
    assert.deepEqual([saved.x1, saved.x2, saved.stroke], [500, 600, "#e03131"]);

    // Each screen: its own change, plus what it was sent.
    await Promise.all([roundTrip(a), roundTrip(b)]); // everything the server passed on has arrived
    const screen = (own: Element, client: TestClient) =>
      client.of("board:op").reduce((board, { op }) => applyOperation(board, op), applyOperation([start], upsert(own)));
    assert.deepEqual(screen(moved, a), [saved]);
    assert.deepEqual(screen(recolored, b), [saved]);
  });

  it("pass on a change to a removed element, so whoever brings it back brings back the same thing", async () => {
    const { id, a, b } = await pair({ sync: SYNC_FORMAT });
    const start = at(1, 0);
    await a.op(id, upsert(start));
    await a.op(id, { upsert: [], remove: [{ id: "x", version: 3, versionNonce: 0 }] });
    await eventually(() => b.of("board:op").length === 2, { message: "the removal reaching b" });

    const late = edit(start, ["stroke"], { version: 2, versionNonce: 1 }, { stroke: "#2f9e44" });
    assert.equal((await b.op(id, upsert(late))).ok, true, "a color picked before the removal arrived");
    await eventually(() => a.of("board:op").length === 1, { message: "the late color reaching a" });
    assert.equal(((a.last("board:op") as OpMessage).op.upsert[0] as ShapeElement).stroke, "#2f9e44");
    await flushAllSessions();
    assert.deepEqual((await Board.findById(id).lean())!.elements, [], "it stays removed");
  });

  it("keep a late change to a removed element hidden on a screen that opened the board after the removal", async () => {
    const { editor, id, a, b } = await pair({ sync: SYNC_FORMAT });
    const start = at(1, 0);
    await a.op(id, upsert(start));
    await a.op(id, { upsert: [], remove: [{ id: "x", version: 3, versionNonce: 0 }] });
    const late = await app.connect(editor);
    const joined = await late.join(id, { sync: SYNC_FORMAT });
    assert.deepEqual(joined.removed, [{ id: "x", version: 3, versionNonce: 0 }], "it's told what was removed");

    const stale = edit(start, ["stroke"], { version: 2, versionNonce: 1 }, { stroke: "#2f9e44" });
    assert.equal((await b.op(id, upsert(stale))).ok, true, "a color picked before the removal arrived");
    await eventually(() => late.of("board:op").length === 1, { message: "the late color reaching the new screen" });
    const { op } = late.last("board:op") as OpMessage;
    const tombstones = new Map(joined.removed.map(({ id: removedId, ...stamp }) => [removedId, stamp as Tombstone]));
    assert.deepEqual(applyOperation(joined.board.elements, op, tombstones), [], "it stays hidden");
    assert.deepEqual(applyOperation([], op, new Map()), [], "even on a screen that knows nothing of the removal");
  });

  it("settle on the same winner for everyone, whichever reaches the server first", async () => {
    const { id, a, b } = await pair();
    await a.op(id, upsert(at(1, 0)));
    await eventually(() => b.of("board:op").length === 1, { message: "the shape reaching b" });

    // Both change the shape from version 1 at the same moment; the lower nonce wins.
    const [fromA, fromB] = await Promise.all([
      a.op(id, upsert(at(2, 5, { stroke: "#e03131" }))),
      b.op(id, upsert(at(2, 9, { x1: 500 }))),
    ]);
    assert.equal(fromA.ok && fromB.ok, true);
    await flushAllSessions();
    const saved = (await Board.findById(id).lean())!.elements;
    assert.deepEqual(saved, [at(2, 5, { stroke: "#e03131" })]);

    // b must have been sent a's change; a's own change needs nothing from b.
    await eventually(() => b.of("board:op").some((message) => message.op.upsert[0]?.versionNonce === 5), {
      message: "a's change reaching b",
    });
    assert.ok(
      !a.of("board:op").some((message) => message.op.upsert[0]?.versionNonce === 9),
      "b's losing change isn't passed on",
    );
  });

  it("keep a removal over an older edit that arrives after it, and let a newer edit bring the element back", async () => {
    const { id, a, b } = await pair();
    await a.op(id, upsert(at(1, 0)));
    assert.equal((await a.op(id, { upsert: [], remove: [{ id: "x", version: 2, versionNonce: 1 }] })).ok, true);
    assert.equal((await b.op(id, upsert(at(2, 7, { x1: 300 })))).ok, true, "an edit made before seeing the removal");
    await flushAllSessions();
    assert.deepEqual((await Board.findById(id).lean())!.elements, [], "the late, older edit doesn't bring it back");

    assert.equal((await b.op(id, upsert(at(3, 4)))).ok, true, "a newer edit (an undo, say)");
    await flushAllSessions();
    assert.deepEqual((await Board.findById(id).lean())!.elements, [at(3, 4)]);
  });

  // A sticky note saying "hello", as the board stores one.
  const note = () =>
    ({
      id: "x",
      type: "sticky",
      x1: 0,
      y1: 0,
      x2: 100,
      y2: 100,
      text: "hello",
      fill: "#ffec99",
      font: "hand",
      index: "a0",
      version: 1,
      versionNonce: 0,
    }) as StickyElement;

  it("keep both people's typing in the same note, and tell the second what it was merged into", async () => {
    const { id, a, b } = await pair({ sync: SYNC_FORMAT });
    const start = note();
    await a.op(id, upsert(start));
    await eventually(() => b.of("board:op").length === 1, { message: "the note reaching b" });

    // Both type from "hello": a at the end, b at the start. Each change says what the text was on its screen.
    const typed = (text: string, versionNonce: number) => ({
      ...edit(start, ["text"], { version: 2, versionNonce }, { text }),
      base: { text: spliceOf("hello", text) },
    });
    assert.deepEqual(await a.op(id, upsert(typed("hello world", 5))), { ok: true });
    const reply = await b.op(id, upsert(typed("Hey, hello", 9)));
    const merged = reply.ok && (reply.cleaned?.[0] as StickyElement);
    assert.ok(merged, "b is sent the merged text");
    assert.equal(merged.text, "Hey, hello world");
    assert.equal("base" in merged, false);
    await eventually(() => a.of("board:op").some(({ op }) => (op.upsert[0] as StickyElement)?.text === merged.text), {
      message: "the merged text reaching a",
    });
    await flushAllSessions();
    assert.deepEqual((await Board.findById(id).lean())!.elements, [merged]);
  });

  it("take typing from browsers running the older app whole, the newer text winning, as before", async () => {
    const { owner, id, a } = await pair({ sync: SYNC_FORMAT });
    const older = await app.connect(owner);
    await older.join(id);
    const start = note();
    await a.op(id, upsert(start));
    const typed = (text: string) => ({ ...start, text, version: 2, versionNonce: 0 });
    await a.op(id, upsert(edit(start, ["text"], { version: 2, versionNonce: 5 }, { text: "hello world" })));
    await older.op(id, upsert({ ...typed("Hey, hello"), base: { text: spliceOf("hello", "Hey, hello") } }));
    await flushAllSessions();
    const [saved] = (await Board.findById(id).lean())!.elements as StickyElement[];
    assert.equal(saved!.text, "Hey, hello", "its base is ignored");
  });

  it("still take changes from browsers running the older app, as the newest edit", async () => {
    const { id, a } = await pair();
    await a.op(id, upsert(at(5, 0)));
    await a.op(id, upsert(rect("x")));
    await flushAllSessions();
    const [saved] = (await Board.findById(id).lean())!.elements;
    assert.equal(saved.version, 6);
  });
});

describe("stacking order", () => {
  it("gives a board saved before elements had places in the stack places, in the order it was saved", async () => {
    const owner = await app.signUp("Owner");
    const { data } = await app.request<{ board: { id: string } }>("/boards", {
      method: "POST",
      user: owner,
      body: { elements: [rect("c"), rect("a"), rect("b")] },
    });
    const joined = await (await app.connect(owner)).join(data.board.id, { sync: SYNC_FORMAT });
    const { elements } = joined.board;
    assert.deepEqual(
      elements.map((element) => element.id),
      ["c", "a", "b"],
    );
    const keys = elements.map((element) => element.index);
    assert.deepEqual([...keys].sort(), keys);
  });

  it("puts a new element from a browser on an older app on top", async () => {
    const { id, a } = await pair();
    await a.op(id, upsert(rect("first"), rect("second")));
    await a.op(id, upsert(rect("third")));
    await flushAllSessions();
    assert.deepEqual(await stored(id), ["first", "second", "third"]);
  });
});

describe("removals that outlast the board being open", () => {
  const at = (version: number, versionNonce: number, extra: Record<string, unknown> = {}) => ({
    ...rect("x"),
    index: "a0",
    version,
    versionNonce,
    ...extra,
  });

  it("keep an edit made before a removal out, even when it arrives after everyone left", async () => {
    const { editor, id, a, b } = await pair({ sync: SYNC_FORMAT });
    await a.op(id, upsert(at(1, 0)));
    await a.op(id, { upsert: [], remove: [{ id: "x", version: 3, versionNonce: 0 }] });
    a.close();
    b.close();
    await eventually(async () => (await Board.findById(id).select("+removed").lean())!.removed!.length === 1, {
      message: "the removal saved",
    });

    // Someone who was offline the whole time comes back with an edit they made before it.
    const back = await app.connect(editor);
    await back.join(id, { sync: SYNC_FORMAT });
    assert.equal((await back.op(id, upsert(at(2, 0, { x1: 300 })))).ok, true);
    await flushAllSessions();
    assert.deepEqual(await stored(id), [], "it stays removed");

    assert.equal((await back.op(id, upsert(at(4, 0)))).ok, true, "a newer edit (an undo) still brings it back");
    await flushAllSessions();
    assert.deepEqual(await stored(id), ["x"]);
  });

  it("are forgotten after a while, and past a number", () => {
    const now = Date.now();
    const old = { id: "old", version: 1, versionNonce: 0, at: now - REMOVED_LIMITS.ageMs - 1000 };
    const live = { id: "on-board", version: 1, versionNonce: 0, at: now };
    const broken = { id: "broken", version: -1, versionNonce: 0, at: now };
    const many = Array.from({ length: REMOVED_LIMITS.count + 5 }, (_, n) => ({
      id: `r${n}`,
      version: 2,
      versionNonce: 1,
      at: now - 1000 + n,
    }));
    const { tombstones, removedAt } = readRemoved([old, live, broken, ...many], [rect("on-board")]);
    assert.equal(tombstones.size, REMOVED_LIMITS.count);
    assert.equal(tombstones.has("r0"), false, "the oldest go first");
    assert.equal(tombstones.has(`r${REMOVED_LIMITS.count + 4}`), true);
    for (const id of ["old", "on-board", "broken"]) assert.equal(removedAt.has(id), false, id);
  });
});

describe("restoring a version", () => {
  it("wins over edits made before it that arrive after it", async () => {
    const { owner, id, a } = await pair({ sync: SYNC_FORMAT });
    await a.op(id, upsert({ ...rect("kept"), index: "a0", version: 1, versionNonce: 0 }));
    await flushAllSessions();
    const saved = await app.request<{ version: { id: string } }>(`/boards/${id}/versions`, {
      method: "POST",
      user: owner,
      body: { label: "Start" },
    });
    await a.op(id, upsert({ ...rect("added"), index: "a1", version: 1, versionNonce: 0 }));

    const restored = await app.request<{ elements: Element[] }>(
      `/boards/${id}/versions/${saved.data.version.id}/restore`,
      {
        method: "POST",
        user: owner,
      },
    );
    assert.deepEqual(
      restored.data.elements.map((element) => element.id),
      ["kept"],
    );
    assert.ok(restored.data.elements[0]!.version! >= RESTORE_LEAD, "stamped well ahead");
    await eventually(() => a.of("board:reset").length === 1, { message: "the restore reaching the screen" });
    assert.deepEqual(
      (a.last("board:reset") as ResetMessage).removed.map((removal: RemovedStamp) => removal.id),
      ["added"],
      "with what it removed",
    );

    // Edits from before the restore, still on their way.
    await a.op(id, upsert({ ...rect("kept", 999), index: "a0", version: 40, versionNonce: 0 }));
    await a.op(id, upsert({ ...rect("added", 999), index: "a1", version: 40, versionNonce: 0 }));
    await flushAllSessions();
    const [kept, ...rest] = (await Board.findById(id).lean())!.elements as ShapeElement[];
    assert.equal(kept.x1, 0);
    assert.deepEqual(rest, [], "what the restore removed stays removed");
  });

  it("works the same on a board nobody has open", async () => {
    const owner = await app.signUp("Owner");
    const id = await app.createBoard(owner);
    const a = await app.connect(owner);
    await a.join(id, { sync: SYNC_FORMAT });
    await a.op(id, upsert({ ...rect("kept"), index: "a0", version: 1, versionNonce: 0 }));
    await flushAllSessions();
    const saved = await app.request<{ version: { id: string } }>(`/boards/${id}/versions`, {
      method: "POST",
      user: owner,
      body: { label: "Start" },
    });
    await a.op(id, upsert({ ...rect("added"), index: "a1", version: 1, versionNonce: 0 }));
    a.close();
    await eventually(async () => (await stored(id)).length === 2, { message: "the board saved as everyone left" });

    await app.request(`/boards/${id}/versions/${saved.data.version.id}/restore`, { method: "POST", user: owner });
    const board = (await Board.findById(id).select("+removed").lean())!;
    assert.deepEqual(
      board.elements.map((element) => element.id),
      ["kept"],
    );
    assert.ok(board.elements[0]!.version! >= RESTORE_LEAD);
    assert.deepEqual(
      board.removed!.map((entry) => entry.id),
      ["added"],
    );
  });
});

describe("saving", () => {
  it("reports the saved revision only after MongoDB accepts the drawing", async () => {
    const { id, a, b } = await pair({ sync: SYNC_FORMAT });
    const db = mongoose.connection.db!;
    const collection = Board.collection.name;
    await db.command({ collMod: collection, validator: { "elements.id": { $ne: "confirmed" } } });
    let pendingRevision: number;
    try {
      const reply: OpReply = await a.socket.emitWithAck("board:op", {
        boardId: id,
        op: upsert(rect("confirmed")),
        confirmSaved: true,
      });
      assert.ok(reply.ok && reply.pendingRevision);
      pendingRevision = reply.pendingRevision;
      await eventually(() => b.of("board:op")[0], { message: "the change broadcast" });
      await flushAllSessions();
      await roundTrip(a);
      assert.deepEqual(a.of("board:saved"), []);
      assert.deepEqual(await stored(id), []);
    } finally {
      await db.command({ collMod: collection, validator: {} });
    }
    await flushAllSessions();
    const saved = await eventually(() => a.of("board:saved")[0], { message: "confirmation of the save" });
    assert.deepEqual(saved, { boardId: id, revision: pendingRevision });
    assert.deepEqual(await stored(id), ["confirmed"]);
  });

  it("writes the board to the database soon after a change, while people are still on it", async () => {
    const { id, a } = await pair();
    await a.op(id, upsert(rect("soon")));
    await eventually(async () => (await stored(id)).includes("soon"), { timeout: 3000, message: "the periodic save" });
  });

  it("saves a small board within 700 ms, so a crash loses very little", async () => {
    const { id, a } = await pair();
    const startedAt = Date.now();
    await a.op(id, upsert(rect("quick")));
    await eventually(async () => (await stored(id)).includes("quick"), {
      timeout: 700,
      interval: 20,
      message: "a quick save",
    });
    assert.ok(Date.now() - startedAt < 700);
  });

  it("moves the board's last-modified time forward when it saves", async () => {
    const { id, a } = await pair();
    const before = new Date(Date.now() - 60_000);
    await Board.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { updatedAt: before } });
    await a.op(id, upsert(rect("touch")));
    await eventually(async () => (await Board.findById(id).lean())!.updatedAt! > before, {
      message: "updatedAt to move",
    });
  });

  it("saves everything when the last person leaves", async () => {
    const { id, a, b } = await pair();
    await a.op(id, upsert(rect("a-1")));
    await b.op(id, upsert(rect("b-1")));
    a.leave();
    b.close();
    await eventually(
      async () => {
        const ids = await stored(id);
        return ids.includes("a-1") && ids.includes("b-1");
      },
      { message: "the save on leaving" },
    );
  });

  it("saves when someone just closes the tab", async () => {
    const { id, a, b } = await pair();
    await a.op(id, upsert(rect("abrupt")));
    a.close();
    b.close();
    await eventually(async () => (await stored(id)).includes("abrupt"), { message: "the save after disconnect" });
  });

  it("saves open boards when the server is asked to flush (shutdown)", async () => {
    const { id, a } = await pair();
    await a.op(id, upsert(rect("on-shutdown")));
    await flushAllSessions();
    assert.ok((await stored(id)).includes("on-shutdown"));
  });

  it("keeps what a board contained across everyone leaving and coming back", async () => {
    const { owner, id, a, b } = await pair();
    await a.op(id, upsert(rect("persisted")));
    a.close();
    b.close();
    await eventually(async () => (await stored(id)).includes("persisted"), { message: "save" });

    const returning = await app.connect(owner);
    const joined = await returning.join(id);
    assert.deepEqual(
      joined.board.elements.map((element: Element) => element.id),
      ["persisted"],
    );
  });
});

describe("size limits", () => {
  // A pen stroke that takes roughly `bytes` to store. Real coordinates are fractional, which
  // MongoDB stores as 8-byte numbers: about 44 bytes per point.
  const stroke = (id: string, bytes: number) => ({
    id,
    type: "pen" as const,
    points: Array.from({ length: Math.ceil(bytes / 44) }, (_, i) => [i + 0.25, i + 0.5, 0.5] as Point),
  });

  it("measures size the way MongoDB stores it, which is bigger than the JSON", () => {
    const element = stroke("measured", 100_000);
    const stored = elementBytes(element as unknown as Element);
    assert.ok(stored > 90_000 && stored < 115_000, `about 100 KB, got ${stored}`);
    assert.ok(stored > Buffer.byteLength(JSON.stringify(element)) * 1.5, "BSON is well over the JSON size for strokes");
  });

  async function guestOnEditableLink() {
    const owner = await app.signUp("Owner");
    const id = await app.createBoard(owner);
    await app.request(`/boards/${id}/link-access`, { method: "PATCH", user: owner, body: { linkAccess: "edit" } });
    const guest = await app.connect(null);
    await guest.join(id);
    const watcher = await app.connect(owner);
    await watcher.join(id);
    return { owner, id, guest, watcher };
  }

  it("accepts a long, ordinary freehand stroke", async () => {
    const { id, guest } = await guestOnEditableLink();
    assert.equal((await guest.op(id, upsert(stroke("long", 100_000) as unknown as Element))).ok, true);
  });

  it("rejects a single oversized element, and nobody else sees or saves it", async () => {
    const { id, guest, watcher } = await guestOnEditableLink();
    const result = await guest.op(
      id,
      upsert(rect("small"), stroke("huge", MAX_ELEMENT_BYTES + 50_000) as unknown as Element),
    );
    assert.deepEqual(result, { ok: false, reason: "tooLarge", tooLarge: true });
    await roundTrip(watcher);
    await flushAllSessions();
    assert.equal(watcher.of("board:op").length, 0, "the whole operation was refused, including the small element");
    assert.equal((await Board.findById(id).lean())!.elements.length, 0);
  });

  it("rejects an oversized change to a removed element, though it wouldn't be on the board", async () => {
    const { id, guest, watcher } = await guestOnEditableLink();
    await guest.op(id, upsert({ ...stroke("gone", 1_000), version: 1, versionNonce: 0 } as unknown as Element));
    await guest.op(id, { upsert: [], remove: [{ id: "gone", version: 5, versionNonce: 0 }] });
    await eventually(() => watcher.of("board:op").length === 2, { message: "the stroke and its removal" });
    const result = await guest.op(
      id,
      upsert({ ...stroke("gone", MAX_ELEMENT_BYTES + 50_000), version: 2, versionNonce: 0 } as unknown as Element),
    );
    assert.deepEqual(result, { ok: false, reason: "tooLarge", tooLarge: true });
    await roundTrip(watcher);
    assert.equal(watcher.of("board:op").length, 2, "nobody is sent it");
  });

  it("stops a board growing past what the database can store, and keeps saving what it has", async () => {
    const { id, guest, watcher } = await guestOnEditableLink();
    const nearLimit = MAX_ELEMENT_BYTES - 10_000;
    let accepted = 0;
    let refused: TestOpReply | null = null;
    for (let index = 0; index < Math.ceil(MAX_BOARD_BYTES / nearLimit) + 3; index += 1) {
      const result = await guest.op(id, upsert(stroke(`s${index}`, nearLimit) as unknown as Element));
      if (result.ok) accepted += 1;
      else {
        refused = result;
        break;
      }
    }
    assert.deepEqual(refused, { ok: false, reason: "tooLarge", tooLarge: true });
    assert.ok(accepted > 10, "a good amount fits");

    // Everyone else's work still saves: nothing was left in a state the database refuses.
    await watcher.op(id, upsert(rect("still-works")));
    await eventually(async () => (await stored(id)).includes("still-works"), {
      timeout: 15000,
      message: "the later save",
    });
    assert.equal((await stored(id)).length, accepted + 1);
  });

  it("always lets people shrink a full board, and counts replaced elements once", async () => {
    const { id, guest } = await guestOnEditableLink();
    const nearLimit = MAX_ELEMENT_BYTES - 10_000;
    let index = 0;
    while ((await guest.op(id, upsert(stroke(`f${index}`, nearLimit) as unknown as Element))).ok) index += 1;

    assert.equal(
      (await guest.op(id, upsert(stroke("another", nearLimit) as unknown as Element))).ok,
      false,
      "still full",
    );
    assert.equal(
      (await guest.op(id, upsert(stroke("f0", 1_000) as unknown as Element))).ok,
      true,
      "shrinking one element in place is fine",
    );
    assert.equal((await guest.op(id, { upsert: [], remove: ["f1", "f2"] })).ok, true, "removing is fine");
    assert.equal(
      (await guest.op(id, upsert(stroke("another", nearLimit) as unknown as Element))).ok,
      true,
      "there is room again",
    );
    assert.equal(
      (await guest.op(id, upsert(stroke("f3", nearLimit) as unknown as Element))).ok,
      true,
      "replacing with the same size doesn't count twice",
    );
  });

  it("keeps the same limits after a board is restored from a version", async () => {
    const { owner, id, guest } = await guestOnEditableLink();
    const nearLimit = MAX_ELEMENT_BYTES - 10_000;
    const saved = await app.request<{ version: { id: string } }>(`/boards/${id}/versions`, {
      method: "POST",
      user: owner,
      body: { label: "Empty" },
    });
    let filled = 0;
    while ((await guest.op(id, upsert(stroke(`g${filled}`, nearLimit) as unknown as Element))).ok) filled += 1;

    await app.request(`/boards/${id}/versions/${saved.data.version.id}/restore`, { method: "POST", user: owner });
    assert.equal(
      (await guest.op(id, upsert(stroke("after-restore", nearLimit) as unknown as Element))).ok,
      true,
      "the restored (empty) board has room again",
    );
  });
});

describe("moving between boards", () => {
  it("leaves the first board when joining another, so changes stop flowing", async () => {
    const owner = await app.signUp("Owner");
    const first = await app.createBoard(owner, "First");
    const second = await app.createBoard(owner, "Second");
    const mover = await app.connect(owner);
    const watcher = await app.connect(owner);
    await mover.join(first);
    await watcher.join(first);
    await mover.join(second);

    await watcher.op(first, upsert(rect("on-first")));
    await roundTrip(mover);
    assert.equal(mover.of("board:op").length, 0);
  });
});

describe("cursors and views", () => {
  const pointers = (client: TestClient) => client.of("cursors").flat();

  it("relay to others on the board and never to the sender", async () => {
    const { a, b } = await pair();
    a.socket.emit("cursor", { x: 10, y: 20 });
    const cursor = await eventually(() => pointers(b)[0], { message: "the cursor" });
    assert.deepEqual({ x: cursor.x, y: cursor.y, socketId: cursor.socketId }, { x: 10, y: 20, socketId: a.socket.id });

    a.socket.emit("cursor", {}); // pointer left the canvas
    await eventually(() => pointers(b).length === 2, { message: "the hide event" });
    assert.equal(pointers(b).at(-1)!.x, undefined);
    assert.equal(a.of("cursors").length, 0);
  });

  it("pass on a laser pointer only when it says so", async () => {
    const { a, b } = await pair();
    a.socket.emit("cursor", { x: 1, y: 2, laser: true });
    await eventually(() => pointers(b).length === 1, { message: "the laser" });
    a.socket.emit("cursor", { x: 3, y: 4, laser: "yes" }); // cursors are volatile: one at a time, or one may drop
    await eventually(() => pointers(b).length === 2, { message: "the plain cursor" });
    assert.deepEqual(
      pointers(b).map((cursor) => cursor.laser),
      [true, undefined],
    );
  });

  it("show who is presenting, also after they join again, until they stop", async () => {
    const { owner, id, a, b } = await pair();
    const presenting = () => (b.last("presence") as Peer[] | undefined)?.filter((peer) => peer.presenting);
    a.socket.emit("present", { on: true });
    await eventually(() => presenting()?.[0]?.socketId === a.socket.id, { message: "the presenter" });

    a.socket.emit("present", { on: false });
    await eventually(() => presenting()?.length === 0, { message: "no presenter" });

    const again = await app.connect(owner); // a reconnect says it presents as it joins
    await new Promise((resolve) => again.socket.emit("board:join", { boardId: id, presenting: true }, resolve));
    await eventually(() => presenting()?.[0]?.socketId === again.socket.id, { message: "the rejoined presenter" });
  });

  it("share the board's timer, with anyone who joins later, until it is stopped", async () => {
    const { owner, id, a, b } = await pair();
    const timer = () => (b.last("countdown") as CountdownMessage | undefined)?.countdown;
    a.socket.emit("countdown", { action: "start", seconds: 60 });
    await eventually(() => timer()?.running, { message: "the started timer" });
    assert.equal(timer()!.total, 60_000);
    assert.ok(timer()!.left > 59_000 && timer()!.left <= 60_000);

    b.socket.emit("countdown", { action: "pause" }); // an editor may too
    await eventually(() => timer()?.running === false, { message: "the paused timer" });
    const late = await app.connect(owner);
    const reply = (await late.join(id)) as { countdown?: Countdown | null };
    assert.deepEqual(reply.countdown, timer());

    a.socket.emit("countdown", { action: "stop" });
    await eventually(() => timer() === null, { message: "the stopped timer" });
  });

  it("let only those who can edit set the timer", async () => {
    const owner = await app.signUp("Owner");
    const id = await app.createBoard(owner);
    await app.request(`/boards/${id}/link-access`, { method: "PATCH", user: owner, body: { linkAccess: "view" } });
    const viewer = await app.connect(null);
    await viewer.join(id);
    viewer.socket.emit("countdown", { action: "start", seconds: 60 });
    await roundTrip(viewer);
    assert.equal(viewer.of("countdown").length, 0);
  });

  it("only pass on a view when every number is real", async () => {
    const { a, b } = await pair();
    a.socket.emit("viewport", { x: 1, y: 2, zoom: 0, width: 800, height: 600 }); // zoom must be positive
    a.socket.emit("viewport", { x: "far", y: 2, zoom: 1, width: 800, height: 600 });
    a.socket.emit("viewport", { x: 1, y: 2, zoom: 1.5, width: 800, height: 600 });
    const view = (await eventually(() => b.of("viewport")[0], { message: "the valid view" }))!;
    assert.equal(view.zoom, 1.5);
    await roundTrip(b);
    assert.equal(b.of("viewport").length, 1);
  });
});

describe("operation rules", () => {
  const prepare = (
    elements: Element[],
    op: Parameters<typeof prepareOperation>[1],
    tombstones = new Map<string, Tombstone>(),
    options: Parameters<typeof prepareOperation>[3] = {},
  ) => prepareOperation(elements, op, tombstones, options);
  const board = [
    { ...rect("a"), index: "a0", version: 4, versionNonce: 0 },
    { ...rect("b"), index: "a1", version: 2, versionNonce: 0 },
  ] as Element[];

  it("stamp a change from a browser on an older app without versions as the newest edit, whole", () => {
    const [element] = prepare(board, upsert({ ...rect("a"), stroke: "#e03131" }), new Map(), { legacy: true }).upsert;
    assert.equal(element.version, 5);
    assert.equal("stamps" in element, false, "every group gets the new stamp");
    assert.equal(element.index, "a0", "and it stays where it was in the stack");
  });

  it("take a change from the previous app at its version, as a whole, ignoring stamps it copied along", () => {
    const sent = { ...board[0], x1: 9, version: 7, versionNonce: 3, stamps: { stroke: [1, 1] } };
    const [element] = prepare(board, upsert(sent as Element), new Map(), { legacy: true }).upsert;
    assert.deepEqual([element.version, element.versionNonce, "stamps" in element], [7, 3, false]);
  });

  it("put a new element without a place in the stack on top, and one coming back where it was", () => {
    const tombstones = new Map<string, Tombstone>([
      ["gone", { version: 3, versionNonce: 0, element: { ...rect("gone"), index: "Zz" } as Element }],
    ]);
    const {
      upsert: [fresh, back],
    } = prepare(board, upsert(rect("new"), rect("gone")), tombstones, { legacy: true });
    assert.ok(fresh.index! > "a1");
    assert.equal(back.index, "Zz");
  });

  it("stamp removals without one as the newest edit", () => {
    assert.deepEqual(
      prepare(board, sanitizeOperation(remove("b"))!).remove.map((removal) => removal.version),
      [3],
    );
  });

  it("stop growing a board past the element cap", () => {
    const full = Array.from({ length: MAX_ELEMENTS_PER_BOARD }, (_, index) => ({
      ...rect(`e${index}`),
      version: 1,
    })) as Element[];
    const next = applyOperation(
      full,
      {
        upsert: [
          { ...rect("one-too-many"), version: 1 },
          { ...rect("e0"), stroke: "#e03131", version: 2 },
        ],
        remove: [],
      },
      new Map(),
      { limit: MAX_ELEMENTS_PER_BOARD },
    );
    assert.equal(next.length, MAX_ELEMENTS_PER_BOARD);
    assert.equal(
      (next.find((element) => element.id === "e0") as ShapeElement).stroke,
      "#e03131",
      "existing elements can still be edited",
    );
    assert.equal(
      next.some((element) => element.id === "one-too-many"),
      false,
    );
  });

  it("are rejected when there is nothing valid in them", () => {
    assert.equal(sanitizeOperation({ upsert: [{ id: "x" }], remove: [] }), null);
    assert.deepEqual(sanitizeOperation({ upsert: [rect("ok")], remove: ["a"] }), {
      upsert: [rect("ok")],
      remove: [{ id: "a" }],
      changed: [],
      refused: [],
    });
    assert.deepEqual(
      sanitizeOperation({
        upsert: [],
        remove: [
          { id: "b", version: 3, versionNonce: 9, extra: 1 },
          { id: "c", version: -1 },
          { id: "d", version: 2 ** 53 - 1, versionNonce: 0 },
        ],
      })!.remove,
      [{ id: "b", version: 3, versionNonce: 9 }, { id: "c" }, { id: "d" }],
    );
    assert.equal(sanitizeOperation({ upsert: "x", remove: 5 }), null);
  });

  it("keep what typing was typed against where it fits, for at most MAX_TYPED_PER_CHANGE elements", () => {
    const typed = (id: string, base: unknown) => ({ ...rect(id), type: "arrow", text: "yes", base });
    const kept = sanitizeOperation({ upsert: [typed("a", { text: [3, 0, "!"] }), typed("b", { text: [9, 9, ""] })] })!;
    assert.deepEqual(kept.upsert[0]!.base, { text: [3, 0, "!"] });
    assert.equal("base" in kept.upsert[1]!, false, "a base that doesn't fit the text is dropped");
    const many = Array.from({ length: MAX_TYPED_PER_CHANGE + 5 }, (_, n) => typed(`t${n}`, { text: [0, 0, ""] }));
    const some = sanitizeOperation({ upsert: many })!.upsert.filter((element) => element.base);
    assert.equal(some.length, MAX_TYPED_PER_CHANGE);
  });
});

describe("a change sent in pieces", () => {
  const piece = (client: TestClient, boardId: string, op: unknown, group: unknown) =>
    new Promise<TestOpReply>((resolve) => client.socket.emit("board:op", { boardId, op, group }, resolve));

  it("takes effect only when the last piece arrives, all together", async () => {
    const { id, a, b } = await pair({ sync: SYNC_FORMAT });
    const group = (index: number) => ({ id: "g1", index, total: 3 });
    assert.deepEqual(await piece(a, id, upsert(rect("p1")), group(0)), { ok: true });
    assert.deepEqual(await piece(a, id, upsert(rect("p2")), group(1)), { ok: true });
    await roundTrip(b);
    assert.equal(b.of("board:op").length, 0, "nothing is shown to others while the group is incomplete");
    assert.equal((await piece(a, id, upsert(rect("p3")), group(2))).ok, true);
    const received = await eventually(() => b.of("board:op")[0], { message: "the whole change" });
    assert.deepEqual(received.op.upsert.map((element: Element) => element.id).sort(), ["p1", "p2", "p3"]);
  });

  it("discards the whole group when a piece is refused or out of order", async () => {
    const { id, a, b } = await pair({ sync: SYNC_FORMAT });
    await piece(a, id, upsert(rect("q1")), { id: "g2", index: 0, total: 3 });
    const skipped = await piece(a, id, upsert(rect("q3")), { id: "g2", index: 2, total: 3 });
    assert.deepEqual(skipped, { ok: false, reason: "invalid" });
    // The group is gone: a later piece 1 has nothing to join.
    assert.deepEqual(await piece(a, id, upsert(rect("q2")), { id: "g2", index: 1, total: 3 }), {
      ok: false,
      reason: "invalid",
    });
    await roundTrip(b);
    await flushAllSessions();
    assert.equal(b.of("board:op").length, 0);
    assert.deepEqual(await stored(id), []);
  });

  it("forgets a group when the connection leaves the board", async () => {
    const { id, a, b } = await pair({ sync: SYNC_FORMAT });
    await piece(a, id, upsert(rect("r1")), { id: "g3", index: 0, total: 2 });
    a.leave(); // the server forgets what the socket held as soon as it gets this, before it reads the join
    await a.join(id, { sync: SYNC_FORMAT });
    assert.equal((await piece(a, id, upsert(rect("r2")), { id: "g3", index: 1, total: 2 })).ok, false);
    await roundTrip(b);
    assert.equal(b.of("board:op").length, 0);
  });
});

describe("holdPiece", () => {
  it("joins pieces in order and refuses everything else", () => {
    const op = (id: string) => ({ upsert: [rect(id)], remove: [] });
    const first = holdPiece(null, { id: "x", index: 0, total: 2 }, op("a"));
    assert.ok(first.held && !first.op);
    assert.deepEqual(
      (holdPiece(first.held!, { id: "x", index: 1, total: 2 }, op("b")).op!.upsert as Element[]).map(
        (element: Element) => element.id,
      ),
      ["a", "b"],
    );
    assert.equal(holdPiece(first.held!, { id: "other", index: 1, total: 2 }, op("b")).error, "invalid");
    assert.equal(holdPiece(null, { id: "x", index: 1, total: 2 }, op("b")).error, "invalid");
    assert.equal(holdPiece(null, { id: "x", index: 0, total: 1 }, op("b")).error, "invalid");
    assert.equal(holdPiece(null, { id: "x", index: 0, total: 2 }, null).error, "invalid");
  });
});

describe("dot voting", () => {
  it("shows each person only their own votes until the round ends, then everyone the results", async () => {
    const { owner, id, a, b } = await pair();
    await a.op(id, upsert(rect("x"), rect("y")));
    const seen = (client: TestClient) => (client.last("voting") as VotingMessage | undefined)?.voting;
    a.socket.emit("vote", { action: "start", votes: 2 });
    await eventually(() => seen(b)?.open, { message: "the open round" });

    a.socket.emit("vote", { action: "cast", id: "x" });
    await eventually(() => seen(a)?.mine.length === 1, { message: "the owner's vote" });
    b.socket.emit("vote", { action: "cast", id: "x" });
    b.socket.emit("vote", { action: "cast", id: "y" });
    await eventually(() => seen(a)?.voters === 2 && seen(b)?.mine.length === 2, { message: "the editor's votes" });
    assert.deepEqual(seen(a)!.mine, ["x"]);
    assert.equal(seen(a)!.results, null);

    a.socket.emit("vote", { action: "end" });
    await eventually(() => seen(b)?.open === false, { message: "the ended round" });
    assert.deepEqual(seen(b)!.results, { x: 2, y: 1 });

    const late = await app.connect(owner);
    await late.join(id);
    await eventually(() => seen(late)?.results?.x === 2, { message: "the results for someone who joins later" });
  });
});

describe("a board's timer and voting, when everyone leaves", () => {
  it("are saved with the board and still there when someone comes back", async () => {
    const { owner, id, a, b } = await pair();
    await a.op(id, upsert(rect("x")));
    a.socket.emit("countdown", { action: "start", seconds: 600 });
    a.socket.emit("vote", { action: "start", votes: 2 });
    await eventually(() => (b.last("voting") as VotingMessage | undefined)?.voting?.open, { message: "the round" });
    b.socket.emit("vote", { action: "cast", id: "x" });
    await eventually(() => (b.last("voting") as VotingMessage | undefined)?.voting?.mine.length === 1, {
      message: "the vote",
    });
    a.close();
    b.close();
    await eventually(async () => (await Board.findById(id).select("+voting").lean())?.voting, {
      message: "the round saved",
    });
    await flushAllSessions();

    const back = await app.connect(owner);
    const reply = (await back.join(id)) as { countdown?: { total: number; left: number; running: boolean } | null };
    assert.equal(reply.countdown?.total, 600_000);
    assert.equal(reply.countdown?.running, true, "it kept counting");
    back.socket.emit("vote", { action: "end" });
    await eventually(() => (back.last("voting") as VotingMessage | undefined)?.voting?.results?.x === 1, {
      message: "the editor's vote, counted after they all came back",
    });
  });
});

describe("private mode", () => {
  it("makes the others suggest, shows each only their own until it ends, then everyone everything", async () => {
    const { owner, editor, id, a, b } = await pair();
    const mode = (client: TestClient) => (client.last("private") as PrivateModeMessage | undefined)?.privateMode;
    const role = (client: TestClient) => (client.last("board:role") as { role?: string } | undefined)?.role;
    const seenIds = (client: TestClient) =>
      client.of("suggestion:upsert").flatMap((message) => (message as SuggestionsMessage).suggestions.map((s) => s.id));

    b.socket.emit("private", { on: true });
    await eventually(() => role(a) === "suggester" && mode(a)?.canEnd === true, { message: "the owner suggests" });
    assert.equal(mode(b)?.by, "Editor");
    assert.equal(role(b), undefined, "whoever turned it on still edits");

    const other = await app.connect(owner); // the owner's second screen sees their own suggestions only
    const joined = (await other.join(id)) as { board: { role: string }; privateMode?: { by: string } };
    assert.equal(joined.board.role, "suggester");
    assert.equal(joined.privateMode?.by, "Editor");
    const reply = (await a.suggest(id, [{ kind: "add", element: rect("idea") }])) as { ok: boolean };
    assert.equal(reply.ok, true);
    await eventually(() => seenIds(other).length === 1, { message: "the owner's other screen" });
    assert.deepEqual(seenIds(b), [], "hidden from the editor");
    const later = await app.connect(editor);
    assert.deepEqual(((await later.join(id)) as { suggestions: unknown[] }).suggestions, [], "and from a later join");

    b.socket.emit("private", { on: false });
    await eventually(() => seenIds(b).length === 1 && role(a) === "owner", { message: "everything shown" });
    assert.equal(mode(a), null);
  });

  it("is run by members only, not a guest on an edit link, and is saved with the board", async () => {
    const { owner, id, a } = await pair();
    await app.request(`/boards/${id}/link-access`, { method: "PATCH", user: owner, body: { linkAccess: "edit" } });
    const guest = await app.connect(null);
    await guest.join(id);
    guest.socket.emit("private", { on: true });
    await roundTrip(guest);
    assert.equal(guest.last("private"), undefined, "the guest can't turn it on");
    a.socket.emit("private", { on: true });
    await eventually(() => (a.last("private") as PrivateModeMessage | undefined)?.privateMode, { message: "on" });
    a.close();
    await eventually(async () => (await Board.findById(id).select("+privateMode").lean())?.privateMode, {
      message: "saved",
    });
    await flushAllSessions();
    const back = await app.connect(owner);
    assert.equal(((await back.join(id)) as { privateMode?: { by: string } }).privateMode?.by, "Owner");
  });
});
