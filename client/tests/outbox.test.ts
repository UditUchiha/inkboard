import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { spliceOf, textBefore } from "@inkboard/shared/text-merge";
import type { Effect, Element, Stamp } from "@inkboard/shared/types";
import { createCursorStore } from "../src/features/board/lib/render/cursors.ts";
import { createOutbox } from "../src/features/board/lib/sync/outbox.ts";
import type { Piece } from "../src/features/board/lib/sync/outbox.ts";

interface SettleRetry {
  kind: "retry";
  delay: number;
  again: Effect;
  slow?: boolean;
}

interface SettleOk {
  kind: "ok";
  cleaned: Element[];
  dropped: string[];
  sent: Map<string, Stamp>;
  next?: Piece;
}

const rect = (id: string, version = 1): Element =>
  ({ id, type: "rectangle", x1: 0, y1: 0, x2: 10, y2: 10, version, versionNonce: 1 }) as unknown as Element;
const ids = (op: { upsert: { id: string }[]; remove: (string | { id: string })[] }) => [
  ...op.upsert.map((element: { id: string }) => element.id),
  ...(op.remove as { id: string }[]).map((removal) => removal.id),
];
const ok = { ok: true as const };

describe("outbox", () => {
  it("keeps accepted edits recoverable until their saved revision arrives", () => {
    const outbox = createOutbox();
    outbox.add({ upsert: [rect("a")] });
    outbox.settle(outbox.take()!.seq, null, { ...ok, pendingRevision: 5 });
    outbox.saved(4);
    assert.equal(outbox.busy(), true);
    assert.deepEqual(ids(outbox.recoverable()), ["a"]);
    outbox.saved(5);
    assert.equal(outbox.busy(), false);
    assert.deepEqual(ids(outbox.recoverable()), []);
  });

  it("requeues accepted edits after a disconnect and leaves newer local edits on top", () => {
    const outbox = createOutbox();
    outbox.add({ upsert: [rect("a"), rect("b")] });
    outbox.settle(outbox.take()!.seq, null, { ...ok, pendingRevision: 5 });
    outbox.add({ upsert: [rect("a", 2)] });
    outbox.requeueSent();
    assert.deepEqual(
      outbox
        .unsent()
        .upsert.map(({ id, version }) => [id, version])
        .sort(),
      [
        ["a", 2],
        ["b", 1],
      ],
    );
    outbox.saved(6);
    outbox.settle(outbox.take()!.seq, null, { ...ok, pendingRevision: 6 });
    assert.equal(outbox.busy(), false);
  });

  it("sends what was queued as one piece, and is busy until it is confirmed", () => {
    const states: boolean[] = [];
    const outbox = createOutbox({ onChange: (busy) => states.push(busy) });
    outbox.add({ upsert: [rect("a"), rect("b")], remove: [{ id: "c", version: 2, versionNonce: 1 }] });
    assert.equal(outbox.busy(), true);
    const piece = outbox.take()!;
    assert.deepEqual(ids(piece.op), ["a", "b", "c"]);
    assert.equal(outbox.take(), null);
    assert.equal(outbox.busy(), true); // sent, not confirmed
    assert.equal((outbox.settle(piece.seq, null, ok) as SettleOk).kind, "ok");
    assert.equal(outbox.busy(), false);
    assert.equal(states.at(-1), false);
  });

  it("queues a change again after a timeout or a rate limit, unless a newer change replaced it", () => {
    const outbox = createOutbox();
    outbox.add({ upsert: [rect("a"), rect("b")] });
    const first = outbox.take()!;
    outbox.add({ upsert: [rect("b", 2)] });
    const second = outbox.take()!; // b again, newer
    const retry = outbox.settle(first.seq, new Error("timeout"), undefined) as SettleRetry;
    assert.equal(retry.kind, "retry");
    assert.deepEqual(ids(retry.again), ["a"]); // b was superseded by the second piece
    assert.equal(retry.delay, 400);
    const limited = outbox.settle(second.seq, null, { ok: false, reason: "rate" }) as SettleRetry;
    assert.equal(limited.kind, "retry");
    assert.ok(limited.delay > retry.delay);
    assert.deepEqual(ids(outbox.unsent()).sort(), ["a", "b"]);
  });

  it("waits longer each time the server turns a change away as rate limited, then starts over", () => {
    const outbox = createOutbox({ random: () => 1 }); // no jitter: the longest wait
    outbox.add({ upsert: [rect("a")] });
    const delays: number[] = [];
    let last: SettleRetry;
    for (let round = 0; round < 8; round += 1) {
      last = outbox.settle(outbox.take()!.seq, null, { ok: false, reason: "rate" }) as SettleRetry;
      assert.equal(last.kind, "retry");
      delays.push(last.delay);
    }
    assert.deepEqual(delays.slice(0, 5), [1000, 2000, 4000, 8000, 16000]);
    assert.deepEqual(delays.slice(5), [30_000, 30_000, 30_000], "never past half a minute");
    assert.equal(last!.slow, true, "it says so once it keeps happening");
    assert.equal((outbox.settle(outbox.take()!.seq, null, ok) as SettleOk).kind, "ok");

    outbox.add({ upsert: [rect("a", 2)] });
    const again = outbox.settle(outbox.take()!.seq, null, { ok: false, reason: "rate" }) as SettleRetry;
    assert.equal(again.delay, 1000, "a change going through starts the wait over");
    assert.equal(again.slow, undefined);

    const jittered = createOutbox({ random: () => 0 });
    jittered.add({ upsert: [rect("b")] });
    assert.equal(
      (jittered.settle(jittered.take()!.seq, null, { ok: false, reason: "rate" }) as SettleRetry).delay,
      500,
    );
  });

  it("asks to join again, keeping the change, when the server has no session", () => {
    const outbox = createOutbox();
    outbox.add({ upsert: [rect("a")] });
    const piece = outbox.take()!;
    const result = outbox.settle(piece.seq, null, { ok: false, reason: "noSession" });
    assert.equal(result.kind, "rejoin");
    assert.deepEqual(ids(outbox.unsent()), ["a"]);
  });

  it("never retries a change the server refused for good", () => {
    for (const reason of ["invalid", "tooLarge", "forbidden", undefined]) {
      const outbox = createOutbox();
      outbox.add({ upsert: [rect("a")] });
      const piece = outbox.take()!;
      const result = outbox.settle(piece.seq, null, { ok: false, reason });
      assert.equal(result.kind, "resync");
      assert.equal(outbox.hasPending(), false);
    }
  });

  it("passes on the elements the server cleaned and the ids it dropped", () => {
    const outbox = createOutbox();
    outbox.add({ upsert: [rect("a")] });
    const piece = outbox.take()!;
    const result = outbox.settle(piece.seq, null, { ok: true, cleaned: [rect("a")], dropped: ["z"] }) as SettleOk;
    assert.deepEqual(result.dropped, ["z"]);
    assert.equal(result.cleaned.length, 1);
  });

  it("sends a big change as one group of pieces, one after the other, and drops the group at the first refusal", () => {
    const outbox = createOutbox();
    const big = (id: string) => ({ ...rect(id), text: "x".repeat(400_000) }) as unknown as Element;
    outbox.add({ upsert: [big("a"), big("b"), big("c")] });
    const first = outbox.take()!;
    assert.deepEqual(ids(first.op), ["a", "b"]);
    assert.equal(first.group!.total, 2);
    assert.equal(first.group!.index, 0);
    assert.equal(outbox.take(), null); // the rest waits for the first piece's reply
    const afterFirst = outbox.settle(first.seq, null, ok) as SettleOk;
    assert.deepEqual(ids(afterFirst.next!.op), ["c"]);
    assert.deepEqual(afterFirst.next!.group, { id: first.group!.id, index: 1, total: 2 });
    const refused = outbox.settle(afterFirst.next!.seq, null, { ok: false, reason: "tooLarge" });
    assert.equal(refused.kind, "resync"); // the server drops the group, so nothing of it was saved
  });

  it("sends a small change without a group", () => {
    const outbox = createOutbox();
    outbox.add({ upsert: [rect("a")] });
    assert.equal(outbox.take()!.group, undefined);
  });

  it("queues a whole group again, pieces already answered included, when a later piece fails to arrive", () => {
    const outbox = createOutbox();
    const big = (id: string) => ({ ...rect(id), text: "x".repeat(400_000) }) as unknown as Element;
    outbox.add({ upsert: [big("a"), big("b"), big("c")] });
    const first = outbox.take()!;
    const second = (outbox.settle(first.seq, null, ok) as SettleOk).next!;
    const retry = outbox.settle(second.seq, new Error("timeout"), undefined);
    assert.equal(retry.kind, "retry");
    assert.deepEqual(ids(outbox.unsent()).sort(), ["a", "b", "c"]);
    const again = outbox.take()!;
    assert.notEqual(again.group!.id, first.group!.id, "a new group, the server dropped the old one");
  });

  it("does the same when the connection drops between pieces", () => {
    const outbox = createOutbox();
    const big = (id: string) => ({ ...rect(id), text: "x".repeat(400_000) }) as unknown as Element;
    outbox.add({ upsert: [big("a"), big("b"), big("c")] });
    const first = outbox.take()!;
    outbox.settle(first.seq, null, ok);
    outbox.requeueSent();
    assert.deepEqual(ids(outbox.unsent()).sort(), ["a", "b", "c"]);
  });

  it("sends a growing stroke less often, so its traffic does not grow with every point", () => {
    const outbox = createOutbox();
    const stroke = (count: number) =>
      ({ id: "s", type: "pen", points: Array.from({ length: count }, () => [0, 0, 0.5]) }) as unknown as Element;
    outbox.add({ upsert: [rect("a")] });
    assert.equal(outbox.flushDelay(), 40);
    outbox.take();
    outbox.add({ upsert: [stroke(100)] });
    const short = outbox.flushDelay();
    outbox.add({ upsert: [stroke(1000)] });
    const long = outbox.flushDelay();
    assert.ok(short > 40 && long > short, `${short} then ${long}`);
    outbox.add({ upsert: [stroke(100_000)] });
    assert.ok(outbox.flushDelay() <= 440, "but never far behind");
    outbox.take();
    assert.equal(outbox.flushDelay(), 40, "a new stroke starts quick again");
  });

  it("puts sent but unconfirmed changes back when the connection drops", () => {
    const outbox = createOutbox();
    outbox.add({ upsert: [rect("a")] });
    const piece = outbox.take()!;
    outbox.add({ upsert: [rect("b")] });
    assert.deepEqual(ids(outbox.unsent()), ["b"]);
    outbox.requeueSent();
    assert.deepEqual(ids(outbox.unsent()).sort(), ["a", "b"]);
    assert.equal(outbox.settle(piece.seq, new Error("timeout"), undefined).kind, "ignore"); // a late reply is ignored
  });

  it("forgets unsent changes when another board is opened, so they are never sent to it", () => {
    const outbox = createOutbox();
    assert.equal(outbox.switchTo("A"), false);
    outbox.add({ upsert: [rect("secret")] });
    const piece = outbox.take()!;
    outbox.add({ upsert: [rect("later")] });
    assert.equal(outbox.switchTo("A"), false); // same board: nothing happens
    assert.equal(outbox.hasPending(), true);
    assert.equal(outbox.switchTo("B"), true);
    assert.equal(outbox.hasPending(), false);
    assert.equal(outbox.busy(), false);
    assert.equal(outbox.take(), null);
    assert.equal(outbox.settle(piece.seq, null, { ok: false, reason: "noSession" }).kind, "ignore");
  });
});

describe("outbox and removals", () => {
  const removal = { id: "a", version: 3, versionNonce: 1 };

  it("sends a change made just before a removal with it, as this screen remembers it", () => {
    const outbox = createOutbox();
    outbox.add({ upsert: [rect("a", 2)] });
    outbox.add({ remove: [removal] });
    const { op } = outbox.take()!;
    assert.deepEqual([op.upsert.map(({ version }) => version), op.remove], [[2], [removal]]);
    outbox.requeueSent();
    assert.deepEqual(outbox.take()!.op, op, "and again after a dropped connection");
  });
});

describe("outbox and a restored version", () => {
  it("joins again once a change that was on its way is answered, however many restores there were", () => {
    const outbox = createOutbox();
    outbox.add({ upsert: [rect("a")] });
    const [first] = [outbox.take()!];
    outbox.add({ upsert: [rect("b")] });
    const second = outbox.take()!;
    outbox.restored();
    outbox.restored();
    assert.equal(outbox.busy(), false);
    assert.equal(outbox.settle(first.seq, null, ok).kind, "rejoin");
    assert.equal(outbox.settle(second.seq, null, { ok: false, reason: "invalid" }).kind, "ignore", "not taken in");
  });
});

describe("outbox and changes sent in pieces", () => {
  const big = (id: string, version = 1) => ({ ...rect(id, version), text: "x".repeat(400_000) }) as unknown as Element;
  const removal = (id: string) => ({ id, version: 9, versionNonce: 1 });

  it("keeps the newer of two changes when the connection drops with one sent and one waiting in a group", () => {
    const outbox = createOutbox();
    outbox.add({ upsert: [rect("c")] });
    outbox.take();
    outbox.add({ upsert: [big("a"), big("b"), big("c", 2)] });
    outbox.take();
    outbox.requeueSent();
    assert.equal(outbox.unsent().upsert.find(({ id }) => id === "c")?.version, 2);
  });

  it("sends nothing else while a change in pieces is going out, then what was made meanwhile", () => {
    const outbox = createOutbox();
    outbox.add({ upsert: [big("a"), big("b"), big("c")] });
    const first = outbox.take()!;
    // A second big change (the drag goes on), and a removal, made while the first is uploading.
    outbox.add({ upsert: [big("a", 2), big("b", 2), big("c", 2)] });
    outbox.add({ remove: [removal("d")] });
    assert.equal(outbox.take(), null, "a second group would make the server drop the first");
    const second = (outbox.settle(first.seq, null, ok) as SettleOk).next!;
    assert.equal(outbox.take(), null, "the removal would be taken in before the upload, then undone by it");
    const done = outbox.settle(second.seq, null, ok) as SettleOk;
    assert.equal(done.kind, "ok");
    assert.equal(done.next, undefined);
    const after = outbox.take()!;
    assert.notEqual(after.group!.id, first.group!.id);
    assert.deepEqual(ids(after.op), ["a", "b"]);
    assert.deepEqual(ids((outbox.settle(after.seq, null, ok) as SettleOk).next!.op), ["c", "d"]);
  });

  it("lets other changes go once a change in pieces fails", () => {
    const outbox = createOutbox();
    outbox.add({ upsert: [big("a"), big("b"), big("c")] });
    const first = outbox.take()!;
    outbox.add({ remove: [removal("d")] });
    assert.equal(outbox.settle(first.seq, new Error("timeout"), undefined).kind, "retry");
    assert.deepEqual(ids(outbox.unsent()).sort(), ["a", "b", "c", "d"], "all of it again, with what came meanwhile");
    assert.ok(outbox.take(), "and it can go now");
  });

  it("sends a change again, whole, when the server stopped waiting for its pieces", () => {
    const outbox = createOutbox();
    outbox.add({ upsert: [big("a"), big("b"), big("c")] });
    const first = outbox.take()!;
    const second = (outbox.settle(first.seq, null, ok) as SettleOk).next!;
    const late = outbox.settle(second.seq, null, { ok: false, reason: "expired" });
    assert.equal(late.kind, "retry");
    assert.deepEqual(ids(outbox.unsent()).sort(), ["a", "b", "c"]);
  });

  it("gives everything left to send at once when leaving, the rest of a change in pieces first", () => {
    const outbox = createOutbox();
    outbox.add({ upsert: [big("a"), big("b"), big("c"), big("d"), big("e")] });
    const first = outbox.take()!; // pieces of 2, 2 and 1
    outbox.add({ remove: [removal("z")] });
    const rest = outbox.drain();
    assert.deepEqual(
      rest.map((piece) => piece.group && [piece.group.id === first.group!.id, piece.group.index]),
      [[true, 1], [true, 2], undefined],
    );
    assert.deepEqual(ids(rest[2]!.op), ["z"]);
    assert.equal(outbox.hasPending(), false);
    // The replies still settle them.
    assert.equal((outbox.settle(first.seq, null, ok) as SettleOk).next, undefined, "already sent");
    for (const piece of rest) assert.equal(outbox.settle(piece.seq, null, ok).kind, "ok");
    assert.equal(outbox.busy(), false);
  });

  it("queues again, rather than giving up, a piece refused because one before it failed", () => {
    const outbox = createOutbox();
    outbox.add({ upsert: [big("a"), big("b"), big("c"), big("d"), big("e")] });
    const first = outbox.take()!;
    const [second, third] = outbox.drain();
    assert.equal(outbox.settle(first.seq, null, ok).kind, "ok");
    assert.equal(outbox.settle(second!.seq, new Error("timeout"), undefined).kind, "retry");
    const after = outbox.settle(third!.seq, null, { ok: false, reason: "invalid" });
    assert.equal(after.kind, "retry");
    assert.deepEqual(ids(outbox.unsent()).sort(), ["a", "b", "c", "d", "e"]);
  });

  it("says which stamps cleaned elements were sent with", () => {
    const outbox = createOutbox();
    outbox.add({ upsert: [rect("a", 4)] });
    const piece = outbox.take()!;
    const result = outbox.settle(piece.seq, null, { ok: true, cleaned: [rect("a", 2)] }) as SettleOk;
    assert.deepEqual(result.sent.get("a"), { version: 4, versionNonce: 1 });
  });
});

describe("outbox and typing", () => {
  // A note typed into: `text` now, typed against `was` (see text-merge.ts).
  const typed = (text: string, was: string, version = 2): Element =>
    ({ ...rect("n", version), type: "sticky", text, base: { text: spliceOf(was, text) } }) as unknown as Element;
  const baseOf = (element: Element) => textBefore((element as { text: string }).text, element.base!.text!);

  it("sends typing queued twice as one change, typed against what the text was before both", () => {
    const outbox = createOutbox();
    outbox.add({ upsert: [typed("ab", "a")] });
    outbox.add({ upsert: [typed("abc", "ab", 3)] });
    const [sent] = outbox.take()!.op.upsert;
    assert.equal(baseOf(sent!), "a");
    assert.deepEqual([...outbox.typing()], [["n", new Set(["text"])]], "unanswered until the reply");
  });

  it("sends typing again without its base when it may have been taken in already", () => {
    const outbox = createOutbox();
    outbox.add({ upsert: [typed("ab", "a")] });
    const piece = outbox.take()!;
    const result = outbox.settle(piece.seq, new Error("timeout"), undefined) as unknown as SettleRetry;
    assert.equal("base" in result.again.upsert[0]!, false);
    assert.equal(outbox.typing().size, 0);
  });

  it("sends typing over a change that may be lost whole, whether it was typed before or after the drop", () => {
    for (const before of [true, false]) {
      const outbox = createOutbox();
      outbox.add({ upsert: [typed("ab", "a")] });
      outbox.take();
      if (before) outbox.add({ upsert: [typed("abc", "ab", 3)] });
      assert.equal(outbox.recoverable().upsert.length, 1);
      assert.equal("base" in outbox.recoverable().upsert[0]!, false, "after a reload too");
      outbox.requeueSent();
      if (!before) outbox.add({ upsert: [typed("abc", "ab", 3)] });
      const [sent] = outbox.take()!.op.upsert;
      assert.equal((sent as { text?: string }).text, "abc");
      assert.equal("base" in sent!, false, "the board may not have what it was typed over");
    }
  });

  it("joins again when typing gets no reply, as others' typing was kept off this screen until then", () => {
    const outbox = createOutbox();
    outbox.add({ upsert: [typed("ab", "a")] });
    assert.equal(outbox.settle(outbox.take()!.seq, new Error("timeout"), undefined).kind, "rejoin");
    outbox.add({ upsert: [rect("a")] });
    assert.equal(outbox.settle(outbox.take()!.seq, new Error("timeout"), undefined).kind, "retry", "nothing typed");
  });

  it("puts typing the server turned away under newer typing queued meanwhile", () => {
    const outbox = createOutbox();
    outbox.add({ upsert: [typed("ab", "a")] });
    const piece = outbox.take()!;
    outbox.add({ upsert: [typed("abc", "ab", 3)] });
    outbox.settle(piece.seq, null, { ok: false, reason: "rate" });
    const [sent] = outbox.take()!.op.upsert;
    assert.equal(baseOf(sent!), "a", "the server never had the first");
  });
});

describe("cursor store", () => {
  it("tracks pointers and only tells subscribers when something changed", () => {
    const cursors = createCursorStore();
    let calls = 0;
    cursors.subscribe(() => (calls += 1));
    cursors.move([
      { socketId: "s1", x: 1, y: 2 },
      { socketId: "s2", x: 3, y: 4 },
    ]);
    assert.equal(calls, 1, "once for all that moved together");
    assert.deepEqual(Object.keys(cursors.getSnapshot()), ["s1", "s2"]);
    cursors.move([{ socketId: "s1" }]);
    cursors.keepOnly(["s2"]);
    cursors.move([{ socketId: "gone" }]);
    assert.equal(calls, 2);
    cursors.clear();
    assert.deepEqual(cursors.getSnapshot(), {});
  });
});
