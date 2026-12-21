import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanElement } from "@inkboard/shared/element-rules";
import type { Element, Operation } from "@inkboard/shared/types";
import type { CreateBoardInput } from "../src/lib/api.ts";
import type { AppSocket } from "../src/providers/SocketProvider.tsx";
import type { ImportedBoard, ImportOptions } from "../src/features/board/lib/sync/scratchImport.ts";
import { editableExampleDraft, editableExamplePath } from "../src/features/landing/lib/editableExamples.ts";

// A stand-in for the browser's localStorage, which can be made to run out of room.
const storage = {
  data: new Map<string, string>(),
  full: false,
  getItem(key: string) {
    return this.data.get(key) ?? null;
  },
  setItem(key: string, value: unknown) {
    if (this.full) throw new Error("QuotaExceededError");
    this.data.set(key, String(value));
  },
  removeItem(key: string) {
    this.data.delete(key);
  },
};
globalThis.localStorage = storage as unknown as Storage;
const session = new Map<string, string>();
globalThis.sessionStorage = {
  getItem: (key: string) => session.get(key) ?? null,
  setItem: (key: string, value: string) => session.set(key, value),
  removeItem: (key: string) => session.delete(key),
} as unknown as Storage;

const { captureScratch, clearScratch, currentScratch, readScratch, requestScratchSave, scratchSaveRequested } =
  await import("../src/features/board/lib/sync/scratch.ts");
const { importScratch } = await import("../src/features/board/lib/sync/scratchImport.ts");

const rect = (id: string, extra: Record<string, unknown> = {}): Element =>
  ({ id, type: "rectangle", x1: 0, y1: 0, x2: 10, y2: 10, ...extra }) as unknown as Element;

describe("reading the saved scratch board", () => {
  it("leaves out anything that isn't a valid element, so it can't break drawing", () => {
    storage.setItem(
      "inkboard.scratch",
      JSON.stringify({
        title: "Mine",
        elements: [rect("a"), { id: "p", type: "pen" }, { id: "t", type: "text", text: 5 }],
      }),
    );
    const scratch = readScratch();
    assert.equal(scratch.title, "Mine");
    assert.deepEqual(
      scratch.elements.map((element: Element) => element.id),
      ["a"],
    );
    clearScratch();
    assert.deepEqual(currentScratch().elements, []);
  });
});

describe("making an editable board from a landing example", () => {
  it("starts from a valid editable scene for every example and rejects unknown ones", () => {
    for (const id of ["review", "classroom", "ai-signup", "ai-retro", "ai-system", "equations"] as const) {
      const path = editableExamplePath(id);
      const draft = editableExampleDraft(new URL(path, "https://inkboard.test").search);
      assert.ok(draft);
      assert.ok(draft.initial.elements.length > 0);
      assert.ok(draft.initial.elements.every(cleanElement));
    }
    assert.equal(editableExampleDraft(""), undefined);
    assert.equal(editableExampleDraft("?example=constructor"), null);
  });

  it("keeps the guest's edits, other drafts, and save intent separate", () => {
    const review = editableExampleDraft("?example=review")!;
    const classroom = editableExampleDraft("?example=classroom")!;
    storage.setItem("inkboard.scratch", JSON.stringify({ title: "Unrelated drawing", elements: [rect("blank")] }));
    storage.setItem(`inkboard.scratch.${review.id}`, JSON.stringify({ title: "My review", elements: [] }));

    assert.deepEqual(currentScratch(review), { title: "My review", elements: [] });
    assert.deepEqual(currentScratch(classroom), classroom.initial);
    assert.equal(scratchSaveRequested(review), false);
    requestScratchSave(review);
    assert.equal(scratchSaveRequested(review), true);
    assert.equal(scratchSaveRequested(classroom), false);
    assert.deepEqual(readScratch(review), { title: "My review", elements: [] });

    storage.setItem(`inkboard.scratch.${review.id}`, JSON.stringify({ title: "Edited in another tab", elements: [] }));
    assert.equal(currentScratch(review).title, "Edited in another tab");

    clearScratch(review);
    assert.equal(scratchSaveRequested(review), false);
    assert.deepEqual(currentScratch(review), review.initial);
    assert.equal(currentScratch().title, "Unrelated drawing");
    clearScratch();
  });

  it("can request a copy in this tab when browser storage is unavailable", () => {
    const draft = editableExampleDraft("?example=ai-system")!;
    storage.full = true;
    try {
      requestScratchSave(draft);
      assert.ok(scratchSaveRequested(draft));
      assert.deepEqual(currentScratch(draft), draft.initial);
    } finally {
      storage.full = false;
      clearScratch(draft);
    }
  });

  it("keeps changes written by another tab while the earlier draft was uploading", () => {
    const draft = editableExampleDraft("?example=review")!;
    const key = `inkboard.scratch.${draft.id}`;
    storage.setItem(key, JSON.stringify({ title: "First draft", elements: [] }));
    requestScratchSave(draft);
    const upload = captureScratch(draft);
    assert.equal(upload.scratch.title, "First draft");
    storage.setItem(key, JSON.stringify({ title: "Newer draft", elements: [rect("new")] }));
    upload.clearIfCurrent();
    assert.equal(currentScratch(draft).title, "Newer draft");
    assert.equal(scratchSaveRequested(draft), false);
    captureScratch(draft).clearIfCurrent();
    assert.equal(storage.getItem(key), null);
  });
});

/** A socket that answers like the server: joins and ops are acknowledged, and what was sent is kept. */
function fakeSocket({ refuseOps = false, pendingRevision }: { refuseOps?: boolean; pendingRevision?: number } = {}) {
  const sent: [string, { op: Operation }][] = [];
  let saved: ((value: { boardId: string; revision: number }) => void) | undefined;
  const socket = {
    connected: true,
    sent,
    timeout: () => socket,
    on: (_event: string, listener: typeof saved) => {
      saved = listener;
    },
    off: () => {
      saved = undefined;
    },
    saved: (revision: number) => saved?.({ boardId: "board1", revision }),
    emit(event: string, payload: unknown, reply?: (error: Error | null, response?: unknown) => void) {
      sent.push([event, payload as { op: Operation }]);
      reply?.(
        null,
        event === "board:op" && refuseOps ? { ok: false, reason: "tooLarge" } : { ok: true, pendingRevision },
      );
    },
  };
  return socket as unknown as AppSocket & { sent: [string, { op: Operation }][]; saved: (revision: number) => void };
}

describe("saving a scratch board to an account", () => {
  const big = (id: string) => rect(id, { text: "x".repeat(700_000) });

  it("sends a small drawing in the request that makes the board", async () => {
    const requests: CreateBoardInput[] = [];
    const socket = fakeSocket();
    const board = await importScratch({
      scratch: { title: "T", elements: [rect("a"), rect("b")] },
      createBoard: async (input: CreateBoardInput) => (requests.push(input), { board: { id: "board1" } }),
      socket,
    });
    assert.equal(board.id, "board1");
    assert.equal(requests[0]!.elements!.length, 2);
    assert.equal(socket.sent.length, 0);
  });

  it("sends what doesn't fit in the request over the socket, so a big drawing can be saved", async () => {
    const requests: CreateBoardInput[] = [];
    const socket = fakeSocket();
    await importScratch({
      scratch: { title: "T", elements: [big("a"), big("b"), big("c")] },
      createBoard: async (input: CreateBoardInput) => (requests.push(input), { board: { id: "board1" } }),
      socket,
    });
    assert.ok(JSON.stringify(requests[0]).length < 1_500_000, "the request stays under the server's 2 MB limit");
    const ops = socket.sent.filter(([event]) => event === "board:op");
    const ids = [...requests[0]!.elements!, ...ops.flatMap(([, { op }]) => op.upsert!)].map((element) => element.id);
    assert.deepEqual(ids.sort(), ["a", "b", "c"]);
    assert.equal(socket.sent[0]![0], "board:join");
    assert.equal(socket.sent.at(-1)![0], "board:leave");
  });

  it("fills in the board an earlier try made instead of making another", async () => {
    const socket = fakeSocket();
    let made = 0;
    const board = await importScratch({
      scratch: { title: "T", elements: [big("a"), big("b"), big("c")] },
      createBoard: (async () => (made += 1)) as unknown as ImportOptions["createBoard"],
      socket,
      created: { id: "board1" },
    });
    assert.equal(made, 0);
    assert.equal(board.id, "board1");
    assert.ok(socket.sent.some(([event]) => event === "board:op"));
  });

  it("fails, and leaves the board, if the server refuses the rest", async () => {
    const socket = fakeSocket({ refuseOps: true });
    await assert.rejects(
      importScratch({
        scratch: { title: "T", elements: [big("a"), big("b"), big("c")] },
        createBoard: async () => ({ board: { id: "board1" } }),
        socket,
      }),
      /couldn't be uploaded/,
    );
    assert.equal(socket.sent.at(-1)![0], "board:leave");
  });

  it("waits for the uploaded pieces to be saved before completing", async () => {
    const socket = fakeSocket({ pendingRevision: 2 });
    let complete = false;
    const upload = importScratch({
      scratch: { title: "T", elements: [big("a"), big("b")] },
      createBoard: async () => ({ board: { id: "board1" } }),
      socket,
    }).then(() => {
      complete = true;
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    socket.saved(1);
    assert.equal(complete, false);
    assert.equal(socket.sent.at(-1)?.[0], "board:op");
    socket.saved(2);
    await upload;
    assert.equal(socket.sent.at(-1)?.[0], "board:leave");
  });
});

describe("saving a scratch board again after a try that failed", () => {
  // A socket whose join answers `joined`, and which acknowledges every change.
  function boardSocket(joined: unknown) {
    const sent: [string, { op: Operation }][] = [];
    const socket = {
      connected: true,
      sent,
      timeout: () => socket,
      on: () => {},
      off: () => {},
      emit(event: string, payload: unknown, reply?: (error: Error | null, response?: unknown) => void) {
        sent.push([event, payload as { op: Operation }]);
        reply?.(null, event === "board:join" ? joined : { ok: true });
      },
    };
    return socket as unknown as AppSocket & { sent: [string, { op: Operation }][] };
  }
  const ops = (socket: ReturnType<typeof boardSocket>) =>
    socket.sent.filter(([event]) => event === "board:op").map(([, { op }]) => op);

  it("fills in the same board with the drawing as it is now, all of it, removing what was rubbed out", async () => {
    // The first try made the board with a, b and gone; then the person went back and changed the drawing.
    const elements = [rect("a"), rect("b"), rect("gone", { version: 4 })];
    const socket = boardSocket({ ok: true, board: { elements } });
    let made = 0;
    const board = await importScratch({
      scratch: { title: "T", elements: [rect("a", { x2: 50 }), rect("b"), rect("new")] },
      createBoard: (async () => (made += 1)) as unknown as ImportOptions["createBoard"],
      socket,
      created: { id: "board1" },
    });
    assert.equal(made, 0, "no second board");
    assert.equal(board.id, "board1");
    const sent = ops(socket);
    assert.deepEqual(sent.flatMap((op) => op.upsert!.map((element) => element.id)).sort(), ["a", "b", "new"]);
    assert.deepEqual(
      sent.flatMap((op) => op.remove!),
      [{ id: "gone", version: 5, versionNonce: 0 }],
    );
  });

  it("makes a new board when the one an earlier try made was deleted since", async () => {
    const socket = boardSocket({ ok: false, status: 404 });
    const made: (CreateBoardInput | string)[] = [];
    const board = await importScratch({
      scratch: { title: "T", elements: [rect("a")] },
      createBoard: async (input: CreateBoardInput) => (made.push(input), { board: { id: "board2" } }),
      socket,
      created: { id: "board1" },
      onCreated: (created: ImportedBoard) => made.push(created.id),
    });
    assert.equal(board.id, "board2");
    assert.deepEqual(made.at(-1), "board2");
  });
});
