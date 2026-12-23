import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { TestContext } from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";
import { startServer } from "./helpers.ts";
import type { ServerInstance, TestClient } from "./helpers.ts";

let app: ServerInstance;
before(async () => {
  app = await startServer();
});
after(() => app.stop());

// JSON can carry an object whose toString isn't a function, so turning it into text or a number throws.
const HOSTILE = { toString: 1, valueOf: 1 };
const EVENTS: [event: string, fields: string[]][] = [
  ["board:join", ["boardId", "pass", "sync"]],
  ["board:op", ["boardId", "op", "group"]],
  ["board:image", ["boardId", "data"]],
  ["board:replay", ["boardId"]],
  ["cursor", ["x", "y", "laser"]],
  ["viewport", ["x", "y", "zoom", "width", "height", "source"]],
  ["viewport:request", ["socketId"]],
  ["present", ["on"]],
  ["guest:rename", ["name"]],
  ["vote", ["id", "action", "votes"]],
  ["countdown", ["action", "ms"]],
  ["private", ["on"]],
  ["classroom", ["action", "frameId"]],
  ["suggestion:put", ["boardId", "suggestions"]],
  ["suggestion:withdraw", ["boardId", "ids"]],
  ["suggestion:resolve", ["boardId", "ids", "outcome"]],
];

/** Counts what would have shut the real server down (see index.ts). */
function watchProcess(t: TestContext) {
  const fatal: unknown[] = [];
  const note = (error: unknown) => fatal.push(error);
  const events = ["uncaughtException", "unhandledRejection"] as const;
  const others = events.map((event) => [event, process.listeners(event as "uncaughtException")] as const);
  for (const event of events) process.removeAllListeners(event).on(event, note);
  t.after(() => {
    for (const [event, listeners] of others) {
      process.removeAllListeners(event);
      for (const listener of listeners) process.on(event as "uncaughtException", listener);
    }
  });
  return fatal;
}

async function sendAll(client: TestClient, boardId?: string) {
  for (const [event, fields] of EVENTS) {
    client.socket.emit(event, HOSTILE);
    client.socket.emit(event, Object.fromEntries(fields.map((field) => [field, HOSTILE])));
    if (boardId) client.socket.emit(event, { ...Object.fromEntries(fields.map((f) => [f, HOSTILE])), boardId });
  }
  await client.join("not-a-board"); // answered after everything sent before it
  await nextTurn(); // unhandled rejections are reported after the code that made them
}

describe("malformed socket events", () => {
  it("never bring the server down, whoever sends them", async (t) => {
    const owner = await app.signUp("Owner");
    const boardId = await app.createBoard(owner);
    const stranger = await app.connect();
    const member = await app.connect(owner);
    await member.join(boardId);

    const fatal = watchProcess(t);
    await sendAll(stranger);
    await sendAll(member, boardId);

    assert.deepEqual(fatal, []);
    assert.equal((await (await app.connect(owner)).join(boardId)).ok, true);
  });
});

describe("opening a board over and over", () => {
  it("is refused past the limit, and leaves other connections alone", async () => {
    const owner = await app.signUp("Owner");
    const boardId = await app.createBoard(owner);
    const eager = await app.connect(owner);
    const replies = await Promise.all(Array.from({ length: 30 }, () => eager.join(boardId)));
    const refused = replies.filter((reply) => !reply.ok);
    assert.ok(replies[0]!.ok);
    assert.ok(refused.length >= 5, `${refused.length} refused`);
    assert.ok(refused.every((reply) => reply.status === 429));
    assert.equal((await (await app.connect(owner)).join(boardId)).ok, true);
  });
});
