import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import type { Browser, Page } from "playwright";
import { startServer } from "../../server/tests/helpers.ts";
import type { ServerInstance } from "../../server/tests/helpers.ts";

const CLIENT = fileURLToPath(new URL("..", import.meta.url));
const VITE = fileURLToPath(new URL("../../node_modules/vite/bin/vite.js", import.meta.url));

describe("locking what's on a board anyone can edit", { timeout: 120_000 }, () => {
  let dist: string;
  let app: ServerInstance;
  let browser: Browser;
  let owner: Page;
  let visitor: Page;
  const pageErrors: string[] = [];

  before(async () => {
    dist = mkdtempSync(path.join(tmpdir(), "inkboard-lock-e2e-"));
    // Blank, so a developer's client/.env can't point the page at another server.
    const env = { ...process.env, NODE_ENV: "production", VITE_API_URL: "" };
    execFileSync(process.execPath, [VITE, "build", "--outDir", dist, "--logLevel", "error"], { cwd: CLIENT, env });
    app = await startServer({ clientDist: dist });
    browser = await chromium.launch();
    const user = await app.signUp("Owner");
    const boardId = await app.createBoard(user, "Manga page");
    await app.request(`/boards/${boardId}/link-access`, { method: "PATCH", user, body: { linkAccess: "edit" } });
    [owner, visitor] = await Promise.all([openBoard(boardId, user.token), openBoard(boardId)]);
  });

  after(async () => {
    await browser?.close();
    await app?.stop();
    if (dist) rmSync(dist, { recursive: true, force: true });
  });

  async function openBoard(boardId: string, token?: string) {
    const context = await browser.newContext({ viewport: { width: 1200, height: 750 } });
    context.setDefaultTimeout(10_000);
    if (token) await context.addInitScript((value) => localStorage.setItem("inkboard.token", value), token);
    const page = await context.newPage();
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.goto(`${app.url}/board/${boardId}`);
    await page.getByRole("button", { name: "Board outline" }).click();
    return page;
  }

  const inOutline = (page: Page, name: string) =>
    page.getByRole("list", { name: "Board outline" }).getByRole("button", { name, exact: true });

  async function addNote(page: Page, x: number, y: number, text: string) {
    await page.keyboard.press("s");
    await page.mouse.click(x, y);
    await page.getByRole("textbox", { name: "Sticky note text" }).fill(text);
    await page.keyboard.press("Escape");
  }

  it("keeps a visitor from deleting it, and puts it back on their screen", async () => {
    await addNote(owner, 300, 300, "Panel one");
    await inOutline(visitor, "Sticky note: Panel one").waitFor();
    await owner.getByRole("button", { name: "Share" }).click();
    await owner.getByText("Password, expiration and locking").click();
    await owner.getByRole("button", { name: "Lock what’s on the board now" }).click();
    await owner.getByText("Locked 1 thing").waitFor();
    if (process.env.SHOTS) await owner.screenshot({ path: path.join(process.env.SHOTS, "lock-owner.png") });

    await inOutline(visitor, "Sticky note: Panel one").click();
    await visitor.keyboard.press("Delete");
    await visitor.getByText("The board's owner locked that, so it was put back.").waitFor();
    await inOutline(visitor, "Sticky note: Panel one").waitFor();
    if (process.env.SHOTS) await visitor.screenshot({ path: path.join(process.env.SHOTS, "lock-visitor.png") });
  });

  it("lets the visitor draw, and delete what they drew", async () => {
    await addNote(visitor, 600, 300, "From a visitor");
    await inOutline(owner, "Sticky note: From a visitor").waitFor();
    await inOutline(visitor, "Sticky note: From a visitor").click();
    await visitor.keyboard.press("Delete");
    await inOutline(owner, "Sticky note: From a visitor").waitFor({ state: "detached" });
  });

  it("lets them once the owner unlocks it", async () => {
    await owner.getByRole("button", { name: "Unlock" }).click();
    await owner.getByText("Unlocked.").waitFor();
    await inOutline(visitor, "Sticky note: Panel one").click();
    await visitor.keyboard.press("Delete");
    await inOutline(owner, "Sticky note: Panel one").waitFor({ state: "detached" });
  });

  it("runs without a page error", () => assert.deepEqual(pageErrors, []));
});
