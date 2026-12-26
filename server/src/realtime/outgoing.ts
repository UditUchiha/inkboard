import type { CursorMessage } from "@inkboard/shared/socket";
import type { Effect, Element } from "@inkboard/shared/types";
import { io } from "./hub.ts";

// Changes and pointers go to a board's people together, once a moment, instead of each on its own: every message goes to
// everyone, so one per change grows with the square of the people drawing (see docs/realtime-sync.md, "Many people").

// The more people, the longer a message can wait, which keeps what the server sends about level; two or three people
// wait next to nothing. Never longer than a change waits in the browser that made it, about.
const WAIT_MS_PER_PERSON = 1;
const MAX_WAIT_MS = 50;

type RemovalStamp = Effect["remove"][number];

export interface Outgoing {
  upsert: Map<string, Element>;
  remove: Map<string, RemovalStamp>;
  // whose changes these are; null for one that didn't come from a browser on the board
  senders: Set<string | null>;
  cursors: Map<string, CursorMessage>;
}

// a board is here from when something was sent to it until a wait passes with nothing more to send
const boards = new Map<string, Outgoing>();

export const nothing = (): Outgoing => ({
  upsert: new Map(),
  remove: new Map(),
  senders: new Set(),
  cursors: new Map(),
});

function send(boardId: string, { upsert, remove, senders, cursors }: Outgoing) {
  if (upsert.size > 0 || remove.size > 0) {
    // someone whose change is among others' gets it back, which changes nothing there
    const [only] = senders;
    const to = senders.size === 1 && only ? io.to(boardId).except(only) : io.to(boardId);
    to.emit("board:op", { boardId, op: { upsert: [...upsert.values()], remove: [...remove.values()] } });
  }
  const people = io.sockets.adapter.rooms.get(boardId);
  const moved = [...cursors.values()].filter(({ socketId }) => people?.has(socketId));
  if (moved.length > 0) {
    const to = moved.length === 1 ? io.to(boardId).except(moved[0].socketId) : io.to(boardId);
    to.volatile.emit("cursors", moved);
  }
}

// The first goes at once; what comes while the board waits goes together.
function sendSoon(boardId: string, add: (outgoing: Outgoing) => void) {
  const waiting = boards.get(boardId);
  if (waiting) return add(waiting);
  const first = nothing();
  add(first);
  boards.set(boardId, nothing());
  send(boardId, first);
  wait(boardId);
}

function wait(boardId: string) {
  const people = io.sockets.adapter.rooms.get(boardId)?.size ?? 0;
  setTimeout(
    () => {
      const outgoing = boards.get(boardId);
      if (!outgoing || (outgoing.senders.size === 0 && outgoing.cursors.size === 0)) {
        boards.delete(boardId);
        return;
      }
      boards.set(boardId, nothing());
      send(boardId, outgoing);
      wait(boardId);
    },
    Math.min(MAX_WAIT_MS, people * WAIT_MS_PER_PERSON),
  );
}

// An effect has each element as the server has it now, so of two for one element the later says everything.
export function addChange(outgoing: Outgoing, effect: Effect, sender: string | null) {
  for (const element of effect.upsert) outgoing.upsert.set(element.id, element);
  for (const removal of effect.remove) outgoing.remove.set(removal.id, removal);
  outgoing.senders.add(sender);
}

export function sendChange(boardId: string, effect: Effect, sender: string | null) {
  sendSoon(boardId, (outgoing) => addChange(outgoing, effect, sender));
}

export function sendCursor(boardId: string, cursor: CursorMessage) {
  sendSoon(boardId, (outgoing) => outgoing.cursors.set(cursor.socketId, cursor));
}

// Call before sending the whole board, which has these changes or replaces them.
export function dropChanges(boardId: string) {
  const outgoing = boards.get(boardId);
  if (outgoing) boards.set(boardId, { ...nothing(), cursors: outgoing.cursors });
}
