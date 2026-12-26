import { eventually, rect, remove, startServer, upsert } from "./helpers.ts"; // first: it sets up the environment
import type { ServerInstance, TestClient, TestOpReply } from "./helpers.ts";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import type { ApiTokenCreatedReply, BoardMeta } from "@inkboard/shared/api";
import type { Element, ShapeElement } from "@inkboard/shared/types";
import { getSession } from "../src/realtime/sessions.ts";

let app: ServerInstance;
before(async () => {
  app = await startServer();
});
after(() => app.stop());

type Reply = TestOpReply & { restored?: Element[]; locked?: true; cleaned?: Element[]; dropped?: string[] };
type Join = { board: { elements: ShapeElement[]; linkLocked: number } };

/** An edit-link board with a panel and a box its owner locked, and a guest on it by the link. */
async function lockedBoard() {
  const owner = await app.signUp("Owner");
  const id = await app.createBoard(owner);
  const setLink = (body: object, user: { token: string } = owner) =>
    app.request<{ board: BoardMeta }>(`/boards/${id}/link-access`, { method: "PATCH", user, body });
  await setLink({ linkAccess: "edit" });
  const host = await app.connect(owner);
  await host.join(id);
  await host.op(id, upsert(rect("panel"), rect("box", 500)));
  const { data } = await setLink({ linkLocked: true });
  assert.equal(data.board.linkLocked, 2);
  const guest = await app.connect(null, { guest: { id: "g_asha01", name: "Asha" } });
  await guest.join(id);
  return { owner, id, setLink, host, guest };
}

const op = (client: TestClient, id: string, change: unknown) => client.op(id, change) as Promise<Reply>;
const board = async (client: TestClient, id: string) => ((await client.join(id)) as unknown as Join).board;
/** Where each element is, by id. */
const places = async (client: TestClient, id: string) =>
  Object.fromEntries((await board(client, id)).elements.map((element) => [element.id, element.x1]));

describe("what the owner locked", () => {
  it("can't be moved or removed by someone with the link, who is given it back and can still draw", async () => {
    const { id, host, guest } = await lockedBoard();
    const moved = await op(guest, id, upsert(rect("panel", 99), rect("mine", 200)));
    assert.equal(moved.ok, true);
    assert.equal(moved.locked, true);
    assert.deepEqual(
      moved.cleaned?.map((element) => [element.id, (element as ShapeElement).x1]),
      [["panel", 0]],
    );
    const removed = await op(guest, id, remove("panel", "box", "mine"));
    assert.equal(removed.locked, true);
    assert.deepEqual(removed.restored?.map((element) => element.id).sort(), ["box", "panel"]);
    assert.deepEqual(await places(guest, id), { panel: 0, box: 500 }, "only their own is gone");
    for (const { op: heard } of host.of("board:op")) {
      const ids = [...(heard.upsert ?? []), ...(heard.remove ?? [])].map((each) => (each as { id: string }).id);
      assert.deepEqual([...new Set(ids)], ["mine"], "nobody else sees it flicker");
    }
    assert.deepEqual(await op(guest, id, upsert(rect("later", 300))), { ok: true }, "drawn after the lock: theirs");
  });

  it("comes back once to someone who moved and removed it in one go", async () => {
    const { id, guest } = await lockedBoard();
    const [panel] = (await board(guest, id)).elements.filter((element) => element.id === "panel");
    const [version, versionNonce] = [panel!.version! + 1, 1];
    const reply = await op(guest, id, {
      upsert: [{ ...panel!, x1: 9, version, versionNonce }],
      remove: [{ id: "panel", version: version + 1, versionNonce }],
    });
    assert.deepEqual([reply.locked, reply.restored?.map((element) => element.id)], [true, ["panel"]]);
    assert.deepEqual(await places(guest, id), { panel: 0, box: 500 });
  });

  it("stays the owner's and invited people's to change", async () => {
    const { owner, id, host } = await lockedBoard();
    const editor = await app.signUp("Editor");
    await app.request(`/boards/${id}/collaborators`, { method: "POST", user: owner, body: { email: editor.email } });
    const invited = await app.connect(editor);
    await invited.join(id);
    assert.equal((await op(invited, id, upsert(rect("panel", 40)))).locked, undefined);
    assert.equal((await op(host, id, remove("box"))).locked, undefined);
    assert.deepEqual(await places(host, id), { panel: 40 });
  });

  it("is still locked after everyone left, and can't be brought back changed once the owner removed it", async () => {
    const { id, host, guest } = await lockedBoard();
    await host.op(id, remove("box"));
    host.leave();
    guest.leave();
    await eventually(() => !getSession(id), { message: "the board to be saved and closed" });
    assert.equal((await board(guest, id)).linkLocked, 2);
    assert.equal((await op(guest, id, remove("panel"))).locked, true);
    const back = await op(guest, id, upsert({ ...rect("box", 7), version: 50, versionNonce: 1 }));
    assert.deepEqual([back.locked, back.dropped], [true, ["box"]]);
    assert.deepEqual(await places(guest, id), { panel: 0 });
  });

  it("is only the owner's to lock and unlock", async () => {
    const { owner, id, setLink, guest } = await lockedBoard();
    const editor = await app.signUp("Editor");
    await app.request(`/boards/${id}/collaborators`, { method: "POST", user: owner, body: { email: editor.email } });
    assert.equal((await setLink({ linkLocked: false }, editor)).status, 403);
    assert.ok((await setLink({ linkLocked: false }, await app.signUp("Stranger"))).status >= 403);
    assert.equal((await op(guest, id, remove("panel"))).locked, true);
    await setLink({ linkEmbedDraw: true }); // another setting leaves it as it is
    assert.equal((await op(guest, id, remove("panel"))).locked, true);
    assert.equal((await setLink({ linkLocked: false })).data.board.linkLocked, 0);
    assert.equal((await op(guest, id, remove("panel"))).locked, undefined);
    assert.deepEqual(await places(guest, id), { box: 500 });
  });

  it("refuses a non-member's change through the API whole", async () => {
    const { id } = await lockedBoard();
    const visitor = await app.signUp("Visitor");
    const created = await app.request<ApiTokenCreatedReply>("/tokens", {
      method: "POST",
      user: visitor,
      body: { name: "script", scope: "write" },
    });
    const elements = (method: string, body: object) =>
      app.request<{ error?: string }>(`/v1/boards/${id}/elements`, { method, user: created.data, body });
    const made = { type: "rectangle", x: 10, y: 10, width: 20, height: 20 };
    assert.equal((await elements("POST", { elements: [made] })).status, 200, "drawing is fine");
    const mixed = await elements("POST", { elements: [made, { id: "panel", x: 80 }] });
    assert.equal(mixed.status, 403);
    assert.match(mixed.data.error!, /locked/);
    assert.equal((await elements("DELETE", { ids: ["panel"] })).status, 403);
  });
});
