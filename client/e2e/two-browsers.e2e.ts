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
import type { ServerInstance, TestUser } from "../../server/tests/helpers.ts";

const CLIENT = fileURLToPath(new URL("..", import.meta.url));
const VITE = fileURLToPath(new URL("../../node_modules/vite/bin/vite.js", import.meta.url));

describe("two people on one board, each in their own browser", { timeout: 120_000 }, () => {
  let dist: string;
  let app: ServerInstance;
  let browser: Browser;
  let ada: Page;
  let ben: Page;
  const pageErrors: string[] = [];

  before(async () => {
    dist = mkdtempSync(path.join(tmpdir(), "inkboard-e2e-"));
    // Blank, so a developer's client/.env can't point the page at another server.
    const env = { ...process.env, NODE_ENV: "production", VITE_API_URL: "" };
    execFileSync(process.execPath, [VITE, "build", "--outDir", dist, "--logLevel", "error"], { cwd: CLIENT, env });
    app = await startServer({ clientDist: dist });
    browser = await chromium.launch();

    const [owner, editor] = [await app.signUp("Ada"), await app.signUp("Ben")];
    const boardId = await app.createBoard(owner, "Plan");
    const body = { email: editor.email };
    await app.request(`/boards/${boardId}/collaborators`, { method: "POST", user: owner, body });
    [ada, ben] = await Promise.all([openBoard(owner, boardId), openBoard(editor, boardId)]);
  });

  after(async () => {
    await browser?.close();
    await app?.stop();
    if (dist) rmSync(dist, { recursive: true, force: true });
  });

  async function openBoard(user: TestUser, boardId: string) {
    const context = await browser.newContext({ viewport: { width: 1200, height: 750 } });
    context.setDefaultTimeout(10_000);
    await context.addInitScript((token) => localStorage.setItem("inkboard.token", token), user.token);
    const page = await context.newPage();
    page.on("pageerror", (error) => pageErrors.push(`${user.name}: ${error.message}`));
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

  it("shows each person the other", async () => {
    await ada.getByRole("button", { name: "Follow Ben" }).waitFor();
    await ben.getByRole("button", { name: "Follow Ada" }).waitFor();
  });

  it("brings what one person adds to the other, both ways", async () => {
    await addNote(ada, 300, 300, "From Ada");
    await inOutline(ben, "Sticky note: From Ada").waitFor();
    await addNote(ben, 600, 300, "From Ben");
    await inOutline(ada, "Sticky note: From Ben").waitFor();
  });

  it("undoes only your own change", async () => {
    await ada.keyboard.press("Control+z");
    await inOutline(ben, "Sticky note: From Ada").waitFor({ state: "detached" });
    await inOutline(ben, "Sticky note: From Ben").waitFor();
    await ada.keyboard.press("Control+Shift+z");
    await inOutline(ben, "Sticky note: From Ada").waitFor();
  });

  it("removes for both, and keeps the rest after a reload", async () => {
    await inOutline(ben, "Sticky note: From Ada").click();
    await ben.keyboard.press("Delete");
    await inOutline(ada, "Sticky note: From Ada").waitFor({ state: "detached" });

    await ada.reload();
    await ada.getByRole("button", { name: "Board outline" }).click();
    await inOutline(ada, "Sticky note: From Ben").waitFor();
    assert.equal(await inOutline(ada, "Sticky note: From Ada").count(), 0);
  });

  it("runs without a page error", () => assert.deepEqual(pageErrors, []));
});
