import { compareStamps, stampOf } from "@inkboard/shared/board-merge";
import { spliceOf, TEXT_FIELDS, textBefore, withoutBase } from "@inkboard/shared/text-merge";
import type {
  Element as BoardElement,
  Effect,
  FieldGroup,
  Fields,
  MaybeStamped,
  Splice,
  Stamp,
  TextBases,
  TextField,
} from "@inkboard/shared/types";
import { newId } from "../elements/elements";
import { toOperation, toOperations } from "./store";
import type { PendingChange } from "./store";

export type { PendingChange };

// Changes made here that the server hasn't confirmed (see useBoardSync); no sockets or React, so replies can be tested
// alone. A big change goes out in pieces sharing a `group`, so the server takes them in together or not at all. Nothing
// else is sent meanwhile: the server holds one group per connection, so a removal sent mid-upload would be applied
// first, then undone.

// A stroke is sent whole each time, so a longer flush keeps its traffic flat instead of growing with every point.
const FLUSH_INTERVAL_MS = 40;
const FLUSH_MS_PER_POINT = 0.4;
const MAX_EXTRA_FLUSH_MS = 400;

// Retry delay by reason ("expired": the server stopped waiting for the rest of a big change).
export const RETRY_DELAY_MS: Record<string, number> = { timeout: 400, rate: 1000, expired: 0 };

// "rate" refusals back off exponentially up to MAX_RATE_DELAY_MS, with jitter so limited connections don't return
// together; after SLOW_AFTER in a row the retry sets `slow`, so the screen can say saving takes a while.
const MAX_RATE_DELAY_MS = 30_000;
const SLOW_AFTER = 3;

export type Piece = { seq: number; op: Effect; group?: { id: string; index: number; total: number } };

export type AckReply = {
  ok?: boolean;
  pendingRevision?: number;
  reason?: string;
  cleaned?: BoardElement[];
  // Ids of new elements it refused because the board is full (or, with `outside`, outside a student's frame).
  dropped?: string[];
  // Elements someone removed that weren't theirs to remove, as the board still has them: outside a student's frame, or
  // locked by the owner.
  restored?: BoardElement[];
  outside?: boolean;
  locked?: boolean;
};

export type SettleResult =
  | { kind: "ignore" }
  | {
      kind: "ok";
      cleaned: BoardElement[];
      dropped: string[];
      restored: BoardElement[];
      outside: boolean;
      locked: boolean;
      sent?: Map<string, Stamp>;
      next?: Piece;
    }
  | { kind: "retry"; delay: number; again: Effect; slow?: boolean }
  | { kind: "rejoin"; again: Effect }
  | { kind: "resync"; reason: string };

export type OutboxOptions = { onChange?: (busy: boolean) => void; random?: () => number };

export type Outbox = ReturnType<typeof createOutbox>;

type Batch = {
  group: { id: string; total: number } | null;
  started: number;
  sent: { op: Effect; seq: number }[];
  failed: boolean;
};

type Inflight = { op: Effect; rest: Effect[]; batch: Batch };
type AwaitingSave = { change: PendingChange; seq: number; revision: number };

// A text typed over a queued `earlier` was typed against what the server still has (see text-merge.ts).
function sinceUnsent(element: BoardElement, earlier: PendingChange | undefined): BoardElement {
  if (!earlier || earlier.removal || !earlier.base) return element;
  const base: TextBases = { ...element.base };
  for (const [field, splice] of Object.entries(earlier.base) as [TextField, Splice][]) {
    const was = (earlier as Fields)[field];
    const now = (element as Fields)[field];
    if (typeof was === "string" && typeof now === "string") base[field] = spliceOf(textBefore(was, splice), now);
  }
  return { ...element, base };
}

// Resent without knowing whether the server took it: sent without typing bases so it can't be merged twice.
const blind = (element: BoardElement): BoardElement => (element.base ? withoutBase(element) : element);

function blindChange(change: PendingChange): PendingChange {
  if (!change.removal) return blind(change);
  return change.before ? { removal: change.removal, before: blind(change.before) } : change;
}

// The changes to an element made here each have a higher version than the last.
const isOlder = (queued: PendingChange, change: MaybeStamped): boolean =>
  compareStamps(stampOf(queued.removal ?? queued), stampOf(change)) < 0;

function typedIn(elements: readonly BoardElement[]): Map<string, Set<FieldGroup>> {
  const typed = new Map<string, Set<FieldGroup>>();
  for (const element of elements) {
    if (!element.base) continue;
    const groups = typed.get(element.id) ?? new Set<FieldGroup>();
    for (const field of Object.keys(element.base) as TextField[]) groups.add(TEXT_FIELDS[field].group);
    typed.set(element.id, groups);
  }
  return typed;
}

function sentStamps(batch: Batch): Map<string, Stamp> {
  const stamps = new Map<string, Stamp>();
  for (const { op } of batch.sent) for (const element of op.upsert) stamps.set(element.id, stampOf(element));
  return stamps;
}

export function createOutbox({ onChange = () => {}, random = Math.random }: OutboxOptions = {}) {
  const pending = new Map<string, PendingChange>(); // id -> element | { removal }, not sent yet
  const lastSent = new Map<string, number>(); // id -> sequence number of the last piece that included it
  const inflight = new Map<number, Inflight>(); // sequence number -> { op, rest, batch }: sent, no reply yet
  const awaitingSave = new Map<string, AwaitingSave>();
  let savedThrough = 0;
  let recoveryChanged = () => {};
  let sequence = 0;
  let sending: Batch | null = null; // the batch of the change going out in pieces, until its last piece is answered
  let board: string | null = null;
  let longest = 0; // the most points in a stroke queued since the last take
  let limited = 0; // how many replies in a row were "rate" (see MAX_RATE_DELAY_MS)
  // queued over a change the server may never have had: their typing goes whole, as its base may not be on the board
  const unsure = new Set<string>();
  const crossedRestore = new Set<number>(); // sequence numbers of pieces in flight when a version was restored

  const busy = () => pending.size > 0 || inflight.size > 0 || awaitingSave.size > 0;
  const changed = () => {
    onChange(busy());
    recoveryChanged();
  };

  function start(op: Effect, rest: Effect[], batch: Batch): Piece {
    const seq = ++sequence;
    for (const element of op.upsert) lastSent.set(element.id, seq);
    for (const removal of op.remove) lastSent.set(removal.id, seq);
    inflight.set(seq, { op, rest, batch });
    const piece: Piece = { seq, op };
    if (batch.group) piece.group = { id: batch.group.id, index: batch.started, total: batch.group.total };
    batch.started += 1;
    return piece;
  }

  function takeAll() {
    const [first, ...rest] = toOperations(pending);
    pending.clear();
    unsure.clear();
    longest = 0;
    const group = rest.length > 0 ? { id: newId(), total: rest.length + 1 } : null;
    const batch: Batch = { group, started: 0, sent: [], failed: false };
    if (group) sending = batch;
    return { first, rest, batch };
  }

  function queue(element: BoardElement): BoardElement {
    const { id } = element;
    const change = unsure.has(id) ? blind(element) : sinceUnsent(element, pending.get(id));
    pending.set(id, change);
    return change;
  }

  function queueRemoval(removal: Effect["remove"][number]) {
    const queued = pending.get(removal.id);
    const before = queued?.removal ? queued.before : queued;
    pending.set(removal.id, { removal, ...(before && { before }) });
  }

  function fail(batch: Batch) {
    batch.failed = true;
    if (sending === batch) sending = null;
  }

  // Queues `op` again except what a newer change superseded. Typing queued over it is rebased on it (see sinceUnsent)
  // when the server certainly hasn't taken it (`taken` false), and goes whole when it may have.
  function restore(op: Effect, seq: number | undefined, taken: boolean): Effect {
    const again: Effect = { upsert: [], remove: [] };
    const current = (id: string) => seq === undefined || lastSent.get(id) === seq;
    for (const element of op.upsert) {
      if (!current(element.id)) continue;
      if (taken) unsure.add(element.id);
      const queued = pending.get(element.id);
      if (!queued || isOlder(queued, element)) {
        again.upsert.push(queue(element));
        continue;
      }
      const newer = queued.removal ? (queued.before ?? element) : queued;
      const change = unsure.has(element.id) ? blind(newer) : newer === element ? newer : sinceUnsent(newer, element);
      pending.set(element.id, queued.removal ? { removal: queued.removal, before: change } : change);
    }
    for (const removal of op.remove) {
      const queued = pending.get(removal.id);
      if (current(removal.id) && (!queued || isOlder(queued, removal))) {
        queueRemoval(removal);
        again.remove.push(removal);
      }
    }
    return again;
  }

  // The server holds a change's pieces until the last arrives, so after a failure the whole change is queued again as a
  // new group.
  function requeue({ op, rest, batch }: Inflight, seq: number | undefined, taken: boolean): Effect {
    const again = restore(op, seq, taken);
    for (const done of batch.sent) {
      // Held by the server with the piece that failed, and dropped with it.
      const earlier = restore(done.op, done.seq, taken);
      again.upsert.push(...earlier.upsert);
      again.remove.push(...earlier.remove);
    }
    for (const piece of rest) {
      const later = restore(piece, undefined, false);
      again.upsert.push(...later.upsert);
      again.remove.push(...later.remove);
    }
    return again;
  }

  function rememberAccepted(batch: Batch, response: AckReply) {
    const revision = response.pendingRevision ?? 0;
    if (revision <= savedThrough) return;
    const cleaned = new Map(response.cleaned?.map((element) => [element.id, element]));
    const dropped = new Set(response.dropped);
    const restored = new Set(response.restored?.map((element) => element.id));
    const remember = (id: string, change: PendingChange, seq: number) => {
      if ((awaitingSave.get(id)?.seq ?? 0) <= seq) awaitingSave.set(id, { change, seq, revision });
    };
    for (const { op, seq } of batch.sent) {
      for (const element of op.upsert) {
        if (!dropped.has(element.id)) remember(element.id, blind(cleaned.get(element.id) ?? element), seq);
      }
      for (const removal of op.remove) {
        if (!restored.has(removal.id)) remember(removal.id, { removal }, seq);
      }
    }
  }

  function reset(keepAccepted = false) {
    longest = 0;
    limited = 0;
    sending = null;
    pending.clear();
    unsure.clear();
    crossedRestore.clear();
    lastSent.clear();
    if (keepAccepted) {
      for (const [id, { seq }] of awaitingSave) lastSent.set(id, seq);
    } else {
      awaitingSave.clear();
      savedThrough = 0;
    }
    inflight.clear();
    changed();
  }

  return {
    busy,
    hasPending: () => pending.size > 0,

    flushDelay: () => FLUSH_INTERVAL_MS + Math.min(MAX_EXTRA_FLUSH_MS, longest * FLUSH_MS_PER_POINT),

    add(op: Partial<Effect>) {
      for (const element of op.upsert ?? []) {
        queue(element);
        longest = Math.max(longest, (element as { points?: unknown[] }).points?.length ?? 0);
      }
      for (const removal of op.remove ?? []) queueRemoval(removal);
      changed();
    },

    take() {
      if (pending.size === 0 || sending) return null;
      const { first, rest, batch } = takeAll();
      const piece = start(first, rest, batch);
      changed();
      return piece;
    },

    // For leaving a board: pieces go back to back, relying on in-order delivery before the leave message.
    drain() {
      const pieces = [];
      for (const entry of [...inflight.values()]) {
        for (const op of entry.rest) pieces.push(start(op, [], entry.batch));
        entry.rest = [];
      }
      if (pending.size > 0) {
        const { first, rest, batch } = takeAll();
        for (const op of [first, ...rest]) pieces.push(start(op, [], batch));
      }
      changed();
      return pieces;
    },

    // Results: ignore, ok (maybe a `next` piece), retry after `delay`, rejoin, or resync (can't be saved: show the
    // server's board).
    settle(seq: number, error: Error | null, response: AckReply | undefined): SettleResult {
      const entry = inflight.get(seq);
      if (!entry) {
        // it may have been taken in after the restore, which only the server's board can tell
        const unknown = crossedRestore.delete(seq) && (error !== null || response?.ok === true);
        return unknown ? { kind: "rejoin", again: { upsert: [], remove: [] } } : { kind: "ignore" };
      }
      inflight.delete(seq);
      let result: SettleResult;
      const { batch } = entry;
      if (!error && response?.ok) {
        limited = 0;
        batch.sent.push({ op: entry.op, seq });
        rememberAccepted(batch, response);
        result = {
          kind: "ok",
          cleaned: response.cleaned ?? [],
          dropped: response.dropped ?? [],
          restored: response.restored ?? [],
          outside: response.outside === true,
          locked: response.locked === true,
        };
        if (result.cleaned.length > 0) result.sent = sentStamps(batch);
        const [op, ...rest] = entry.rest;
        if (op) result.next = start(op, rest, batch);
        else if (sending === batch && batch.sent.length === batch.group!.total) sending = null;
      } else if (error || Object.hasOwn(RETRY_DELAY_MS, response?.reason as string) || batch.failed) {
        // A piece after a failed one in its group is refused too (the server dropped the group), so it is queued again.
        const why = error || batch.failed ? "timeout" : (response!.reason as string);
        // No reply: it may have been taken in (unless the server had dropped its group already).
        const taken = Boolean(error) && !batch.failed;
        const unanswered = [...batch.sent.map(({ op }) => op), entry.op, toOperation(pending)];
        const typed = taken && typedIn(unanswered.flatMap(({ upsert }) => upsert)).size > 0;
        fail(batch);
        let delay = RETRY_DELAY_MS[why];
        if (why === "rate") {
          delay = Math.min(MAX_RATE_DELAY_MS, delay * 2 ** limited) * (0.5 + random() / 2);
          limited += 1;
        }
        const again = requeue(entry, seq, taken);
        // others' typing was kept off this screen until that reply (see typing), so it's fetched again
        if (typed) result = { kind: "rejoin", again };
        else result = { kind: "retry", delay, again, ...(limited >= SLOW_AFTER && { slow: true }) };
      } else if (response?.reason === "noSession") {
        fail(batch);
        result = { kind: "rejoin", again: requeue(entry, seq, false) };
      } else {
        fail(batch);
        result = { kind: "resync", reason: response?.reason ?? "invalid" };
      }
      changed();
      return result;
    },

    requeueSent() {
      for (const [seq, entry] of inflight) requeue(entry, seq, true);
      for (const [id, { change, seq }] of awaitingSave) {
        if (lastSent.get(id) !== seq) continue;
        // not saved yet, so a server that crashed no longer has it
        unsure.add(id);
        pending.set(id, blindChange(pending.get(id) ?? change));
      }
      inflight.clear();
      awaitingSave.clear();
      crossedRestore.clear();
      savedThrough = 0;
      sending = null;
      changed();
    },

    restored() {
      const crossed = [...crossedRestore, ...inflight.keys()];
      reset();
      for (const seq of crossed) crossedRestore.add(seq);
    },

    saved(revision: number) {
      savedThrough = Math.max(savedThrough, revision);
      const size = awaitingSave.size;
      for (const [id, entry] of awaitingSave) {
        if (entry.revision <= savedThrough) awaitingSave.delete(id);
      }
      if (awaitingSave.size < size) changed();
    },

    watchRecovery(listener: () => void) {
      recoveryChanged = listener;
      return () => {
        recoveryChanged = () => {};
      };
    },

    recoverable(): Effect {
      const queued = new Map<string, PendingChange>();
      for (const [id, { change }] of awaitingSave) queued.set(id, change);
      const include = ({ upsert, remove }: Effect) => {
        for (const element of upsert) queued.set(element.id, blind(element));
        for (const removal of remove) queued.set(removal.id, { removal });
      };
      const pieces = new Map<number, Effect>();
      for (const [seq, { op, batch }] of inflight) {
        for (const sent of batch.sent) pieces.set(sent.seq, sent.op);
        pieces.set(seq, op);
      }
      for (const [seq, op] of [...pieces].sort(([a], [b]) => a - b)) {
        include({
          upsert: op.upsert.filter(({ id }) => lastSent.get(id) === seq),
          remove: op.remove.filter(({ id }) => lastSent.get(id) === seq),
        });
      }
      for (const { rest } of inflight.values()) for (const op of rest) include(op);
      for (const [id, change] of pending) queued.set(id, queued.has(id) ? blindChange(change) : change);
      return toOperation(queued);
    },

    // Typed-here text the server hasn't answered: others' changes don't replace it here; the server's answer merges
    // them (store.applyRemote).
    typing() {
      const elements: BoardElement[] = [];
      for (const { op, rest } of inflight.values()) for (const piece of [op, ...rest]) elements.push(...piece.upsert);
      for (const [, change] of pending) if (!change.removal) elements.push(change);
      return typedIn(elements);
    },

    unsent: () => toOperation(pending),

    reset,

    // Forgets queued changes when another board opens, so they can't be sent to it.
    switchTo(boardId: string) {
      if (board === boardId) return false;
      const switched = board !== null;
      board = boardId;
      if (switched) reset();
      return switched;
    },
  };
}
