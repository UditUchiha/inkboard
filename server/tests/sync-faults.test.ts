import { rect } from "./helpers.ts"; // first: it sets up the environment
import assert from "node:assert/strict";
import { register } from "node:module";
import { describe, it } from "node:test";
import { commitPlan, effectOf, groupsOf, planOperation, withStamps } from "@inkboard/shared/board-merge";
import type { RemovedStamp } from "@inkboard/shared/socket";
import type { Effect, Element, FrameElement, ShapeElement, StickyElement, Tombstones } from "@inkboard/shared/types";
import type { AckReply, Outbox, Piece } from "../../client/src/features/board/lib/sync/outbox.ts";
import { createBoardStore } from "../../client/src/features/board/lib/sync/store.ts";
import type { BoardStore } from "../../client/src/features/board/lib/sync/store.ts";
import { mergedForSender, prepareOperation, restoreOver, sanitizeOperation } from "../src/realtime/operations.ts";
import { addChange, nothing } from "../src/realtime/outgoing.ts";
import { removedStamps } from "../src/realtime/sessions.ts";

// The client's modules import each other without file endings, as Vite allows.
register("../../client/tests/resolve-hooks.js", import.meta.url);
const { createOutbox } = await import("../../client/src/features/board/lib/sync/outbox.ts");

// People working on one board over connections that fail: messages are lost when a connection drops, replies come too
// late, versions are restored while changes are on their way, and the server sends several people's changes together.
// The real store, outbox and merge rules; only the wires are made up. Each connection keeps its order, as a socket does.

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

type Join = { elements: Element[]; removed: RemovedStamp[] };
type ToServer = Piece | "join";
type ToPerson = { op: Effect } | { seq: number; reply: AckReply } | { joined: Join } | { reset: Join };

interface Person {
  letter: string;
  store: BoardStore;
  outbox: Outbox;
  online: boolean;
  joined: boolean;
  sent: ToServer[];
  inbox: ToPerson[];
  typed: number;
}

interface Session {
  // what can happen, besides everyone editing
  faults: { drops?: boolean; timeouts?: boolean; restores?: boolean };
  removals?: boolean;
  // only the first person types, so nothing they type may be lost
  soloTyping?: boolean;
}

const firstEdit = (element: Element): Element =>
  withStamps(element, Object.fromEntries(groupsOf(element).map((group) => [group, { version: 1, versionNonce: 7 }])));
const START = [
  firstEdit({ ...rect("box"), index: "a0" }),
  firstEdit({
    id: "note",
    type: "sticky",
    x1: 0,
    y1: 0,
    x2: 9,
    y2: 9,
    text: "",
    fill: "#ffec99",
    font: "hand",
    index: "a1",
  }),
  firstEdit({ id: "frame", type: "frame", x1: 0, y1: 0, x2: 9, y2: 9, name: "", index: "a2" }),
];

function play(seed: number, session: Session) {
  // stamps' nonces too, so a session that fails can be played again
  const { random: unseeded } = Math;
  Math.random = random(seed + 1_000_000);
  try {
    return playSession(random(seed), session);
  } finally {
    Math.random = unseeded;
  }
}

function playSession(next: () => number, { faults, removals = true, soloTyping = false }: Session) {
  const pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]!;
  const server: { elements: Element[]; tombstones: Tombstones } = { elements: START, tombstones: new Map() };
  let outgoing = nothing();
  let made = 0;

  const people: Person[] = ["a", "b", "c"].map((letter) => {
    const store = createBoardStore();
    store.load(START);
    const outbox = createOutbox();
    store.setBroadcaster((op) => outbox.add(op));
    return { letter, store, outbox, online: true, joined: true, sent: [], inbox: [], typed: 0 };
  });
  const board = (): Join => ({ elements: server.elements, removed: removedStamps(server.tombstones) });

  // As outgoing.ts sends them: together, to everyone unless they are all one person's.
  function sendTogether() {
    const { upsert, remove, senders } = outgoing;
    outgoing = nothing();
    if (upsert.size === 0 && remove.size === 0) return;
    const op = { upsert: [...upsert.values()], remove: [...remove.values()] };
    for (const person of people) {
      if (person.online && !(senders.size === 1 && senders.has(person.letter))) person.inbox.push({ op });
    }
  }

  function serverReceives(from: Person) {
    const message = from.sent.shift()!;
    if (message === "join") return from.inbox.push({ joined: board() });
    const op = prepareOperation(
      server.elements,
      sanitizeOperation(JSON.parse(JSON.stringify(message.op)))!,
      server.tombstones,
    );
    const plan = planOperation(server.elements, op, server.tombstones, { remember: false });
    addChange(outgoing, effectOf(plan), from.letter);
    const back = new Set([...plan.added].filter((id) => server.tombstones.has(id)));
    server.elements = commitPlan(plan, server.tombstones).elements;
    const cleaned = mergedForSender(op.upsert, (id) => server.elements.find((element) => element.id === id), back);
    from.inbox.push({ seq: message.seq, reply: { ok: true, ...(cleaned.length > 0 && { cleaned }) } });
  }

  // As useOutboxSender and useBoardSync act on what they hear.
  function settle(person: Person, seq: number, error: Error | null, reply?: AckReply) {
    const { store, outbox } = person;
    const result = outbox.settle(seq, error, reply);
    if (result.kind === "ok" && result.cleaned.length > 0) store.reconcile({ ...result, typing: outbox.typing() });
    if (result.kind === "retry" || result.kind === "rejoin") store.applyRemote(result.again);
    if (result.kind === "rejoin" && person.joined) {
      person.joined = false;
      person.sent.push("join");
    }
  }

  function hear(person: Person) {
    const { store, outbox } = person;
    const message = person.inbox.shift()!;
    if ("op" in message) store.applyRemote(message.op, outbox.typing());
    else if ("seq" in message) settle(person, message.seq, null, message.reply);
    else if ("reset" in message) {
      outbox.restored();
      store.load(message.reset.elements, message.reset.removed);
    } else {
      store.rejoin(message.joined.elements, outbox.unsent(), message.joined.removed);
      person.joined = true;
    }
  }

  function drop(person: Person) {
    // some of what was sent got there; no reply will
    for (let arrived = Math.floor(next() * (person.sent.length + 1)); arrived > 0; arrived -= 1) serverReceives(person);
    Object.assign(person, { online: false, joined: false, sent: [], inbox: [] });
    person.outbox.requeueSent();
  }

  function reconnect(person: Person) {
    person.online = true;
    person.sent.push("join");
  }

  function deliverOne() {
    const ready = [];
    for (const person of people) {
      if (person.joined && person.outbox.hasPending()) ready.push(() => person.sent.push(person.outbox.take()!));
      if (person.sent.length > 0) ready.push(() => serverReceives(person));
      if (person.inbox.length > 0) ready.push(() => hear(person));
    }
    if (outgoing.senders.size > 0) ready.push(sendTogether);
    if (ready.length === 0) return false;
    pick(ready)();
    return true;
  }

  function fail(person: Person) {
    const roll = next();
    if (faults.drops && roll < 0.5) return person.online ? drop(person) : reconnect(person);
    if (faults.timeouts && roll < 0.8) {
      // the reply is on its way, or the change is, but this browser stops waiting for it
      const waiting = [...person.sent, ...person.inbox].filter(
        (message): message is Piece => typeof message === "object" && "seq" in message,
      );
      if (waiting.length > 0) settle(person, pick(waiting).seq, new Error("timeout"));
      return;
    }
    if (faults.restores && roll > 0.95) {
      Object.assign(server, restoreOver(server.elements, server.tombstones, START));
      outgoing = nothing();
      for (const each of people) if (each.online) each.inbox.push({ reset: board() });
    }
  }

  function act(person: Person) {
    const { store, letter } = person;
    const edit = (element: Element, change: object) =>
      store.commit({ undo: { upsert: [element] }, redo: { upsert: [{ ...element, ...change } as Element] } });
    const roll = next();
    const note = store.getElement("note") as StickyElement | undefined;
    const frame = store.getElement("frame") as FrameElement | undefined;
    if (roll < 0.4 && !(soloTyping && letter !== "a")) {
      const typeInto = (text: string) => {
        const at = Math.floor(next() * (text.length + 1));
        person.typed += 1;
        return text.slice(0, at) + letter + text.slice(at);
      };
      if (note && roll < 0.2) return edit(note, { text: typeInto(note.text) });
      if (frame) return edit(frame, { name: typeInto(frame.name) });
    }
    if (removals && roll < 0.5) return next() < 0.7 ? store.undo() : store.redo();
    const target = pick(store.getElements());
    if (!target || roll < 0.6) {
      made += 1;
      const id = `${letter}${made}`;
      return store.commit({ undo: { remove: [id] }, redo: { upsert: [rect(id, made)] } });
    }
    if (removals && roll < 0.7) return store.commit({ undo: { upsert: [target] }, redo: { remove: [target.id] } });
    if (target.type === "rectangle") return edit(target, { x1: (target as ShapeElement).x1 + 5 });
    if (note) edit(note, { fill: pick(["#ff0000", "#00ff00"]) });
  }

  for (let step = 0; step < 160; step += 1) {
    const roll = next();
    if (roll < 0.35) act(pick(people));
    else if (roll < 0.42) fail(pick(people));
    else deliverOne();
  }
  for (const person of people) if (!person.online) reconnect(person);
  while (deliverOne());

  const letters = server.elements.map((element) =>
    "text" in element ? element.text : "name" in element ? element.name : "",
  );
  return {
    server: server.elements,
    people: people.map(({ store }) => store.getElements()),
    typed: people[0]!.typed,
    kept: letters.join("").length,
  };
}

function agree(seeds: number, session: Session) {
  for (let seed = 1; seed <= seeds; seed += 1) {
    const { server, people } = play(seed, session);
    people.forEach((elements, index) => {
      assert.deepEqual(elements, server, `person ${index + 1} disagrees with the server in session ${seed}`);
    });
  }
}

describe("everyone ends up with the same board, over connections that fail", () => {
  it("when changes are sent together (300 sessions)", () => agree(300, { faults: {} }));
  it("when connections drop (300 sessions)", () => agree(300, { faults: { drops: true } }));
  it("when replies come too late (300 sessions)", () => agree(300, { faults: { timeouts: true } }));
  it("when versions are restored (300 sessions)", () => agree(300, { faults: { restores: true } }));
  it("when all of it happens (300 sessions)", () =>
    agree(300, { faults: { drops: true, timeouts: true, restores: true } }));

  it("and nothing someone typed alone is lost when their connection drops or replies come late (300 sessions)", () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const { typed, kept } = play(seed, {
        faults: { drops: true, timeouts: true },
        removals: false,
        soloTyping: true,
      });
      assert.equal(kept, typed, `session ${seed}: letters kept of those typed`);
    }
  });
});
