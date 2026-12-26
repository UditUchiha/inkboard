import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { Element, FrameElement, PenElement } from "@inkboard/shared/types";
import { chromium } from "playwright";
import type { Browser, FrameLocator, Page } from "playwright";
import { eventually, startServer, upsert } from "../../server/tests/helpers.ts";
import type { ServerInstance, TestClient, TestUser } from "../../server/tests/helpers.ts";

const CLIENT = fileURLToPath(new URL("..", import.meta.url));
const VITE = fileURLToPath(new URL("../../node_modules/vite/bin/vite.js", import.meta.url));
const { elements: PAGE } = JSON.parse(
  readFileSync(new URL("../../docs/manga-page.inkboard.json", import.meta.url), "utf8"),
) as { elements: Element[] };
const PANELS = PAGE.filter((element): element is FrameElement => element.type === "frame");
// A line across the middle of the first panel, drawn by someone else.
const THEIRS: PenElement = {
  id: "theirs",
  type: "pen",
  points: Array.from({ length: 21 }, (_, step) => [160 + step * 10, 155, 0.5]),
  pressure: false,
  stroke: "#16213a",
  penSize: 8,
};

describe("a board visitors draw on, inside another page", { timeout: 120_000 }, () => {
  let dist: string;
  let app: ServerInstance;
  let browser: Browser;
  let owner: TestUser;
  let boardId: string;
  let watcher: TestClient;
  // The site around the board: another origin, on this computer too, or the browser won't let it frame a local server.
  let siteHtml = "";
  const site = http.createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html").end(siteHtml);
  });
  const pageErrors: string[] = [];

  before(async () => {
    dist = mkdtempSync(path.join(tmpdir(), "inkboard-embed-e2e-"));
    // Blank, so a developer's client/.env can't point the page at another server.
    const env = { ...process.env, NODE_ENV: "production", VITE_API_URL: "" };
    execFileSync(process.execPath, [VITE, "build", "--outDir", dist, "--logLevel", "error"], { cwd: CLIENT, env });
    app = await startServer({ clientDist: dist });
    await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
    browser = await chromium.launch();
    owner = await app.signUp("Owner");
  });

  after(async () => {
    await browser?.close();
    site.close();
    await app?.stop();
    if (dist) rmSync(dist, { recursive: true, force: true });
  });

  beforeEach(async () => {
    boardId = await app.createBoard(owner, "Manga page");
    const body = { linkAccess: "edit", linkEmbedDraw: true };
    await app.request(`/boards/${boardId}/link-access`, { method: "PATCH", user: owner, body });
    watcher = await app.connect(owner);
    await watcher.join(boardId);
    await watcher.op(boardId, upsert(...PAGE, THEIRS));
  });

  async function openEmbed(width: number, height: number, query = "") {
    const page = await browser.newPage({ viewport: { width: width + 40, height: height + 100 } });
    page.setDefaultTimeout(10_000);
    page.on("pageerror", (error) => pageErrors.push(error.message));
    const iframe = `<iframe src="${app.url}/embed/${boardId}${query}" title="Board" width="${width}" height="${height}" style="border:0;display:block"></iframe>`;
    const listener = `<script>addEventListener("message", (event) => (window.heard = event.data))</script>`;
    siteHtml = `<body style="margin:20px">${listener}${iframe}<div style="height:3000px"></div>`;
    await page.goto(`http://127.0.0.1:${(site.address() as AddressInfo).port}/`);
    const board = page.frameLocator("iframe");
    await board.getByRole("toolbar", { name: "Drawing tools" }).waitFor();
    // what the site waits for before it takes its placeholder away
    await page.waitForFunction(() => (window as { heard?: unknown }).heard === "inkboard:ready");
    return { page, board };
  }

  const press = (board: FrameLocator, name: string) => board.getByRole("button", { name, exact: true }).click();

  async function drag(page: Page, from: [number, number], to: [number, number]) {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(...to, { steps: 12 });
    await page.mouse.up();
  }

  // What the visitor has added to the board and not taken back, as the owner's own browser hears of it.
  function added() {
    const live = new Map<string, Element>();
    for (const { op } of watcher.of("board:op")) {
      for (const element of op.upsert ?? []) live.set(element.id, element);
      for (const removal of op.remove ?? []) live.delete(typeof removal === "string" ? removal : removal.id);
    }
    return [...live.values()];
  }
  const removedIds = () =>
    watcher.of("board:op").flatMap(({ op }) => (op.remove ?? []).map((r) => (typeof r === "string" ? r : r.id)));

  it("draws in the chosen color and width, and erases and undoes only the visitor's own drawing", async () => {
    const { page, board } = await openEmbed(1000, 620);
    await press(board, "Red");
    await press(board, "Thick pen");
    await drag(page, [200, 100], [200, 220]); // across the line someone else drew
    const stroke = (await eventually(() => added()[0], { message: "the stroke" })) as PenElement;
    assert.deepEqual([stroke.type, stroke.stroke, stroke.penSize], ["pen", "#e03131", 14]);

    await press(board, "Erase what you drew");
    await drag(page, [160, 155], [420, 155]);
    await eventually(() => removedIds().includes(stroke.id), { message: "the stroke to be erased" });
    assert.deepEqual(removedIds(), [stroke.id]);

    await press(board, "Undo");
    await eventually(() => added().some(({ id }) => id === stroke.id), { message: "the stroke to come back" });
    await press(board, "Undo");
    await eventually(() => added().length === 0, { message: "the stroke to be undone" });
    assert.ok(!removedIds().includes("theirs"));
    assert.ok(await board.getByRole("button", { name: "Undo", exact: true }).isDisabled());
    await page.close();
  });

  it("makes a speech bubble from what's typed, erased whole", async () => {
    const { page, board } = await openEmbed(1000, 620);
    await press(board, "Speech bubble");
    await page.mouse.click(520, 120);
    await board.getByRole("textbox", { name: "Text" }).fill("It works on my machine");
    await page.mouse.click(800, 480); // a press elsewhere finishes it, and draws nothing
    await eventually(() => added().length === 3, { message: "the bubble" });
    assert.deepEqual(
      added()
        .map(({ type }) => type)
        .toSorted(),
      ["ellipse", "text", "triangle"],
    );

    await press(board, "Erase what you drew");
    await page.mouse.click(540, 135);
    await eventually(() => added().length === 0, { message: "the whole bubble to be erased" });
    await page.close();
  });

  it("leaves the mouse wheel to the page around it, and zooms with Ctrl", async () => {
    const { page } = await openEmbed(1000, 620);
    const scrolled = () => page.evaluate(() => window.scrollY);
    await page.mouse.move(500, 300);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, 200);
    await page.keyboard.up("Control");
    assert.equal(await scrolled(), 0);
    await page.mouse.wheel(0, 200);
    await eventually(async () => (await scrolled()) > 0, { message: "the page to scroll" });
    await page.close();
  });

  it("opens on an empty panel when narrow, moves to the next one, and follows the site's theme", async () => {
    const { page, board } = await openEmbed(340, 420, "?theme=dark");
    assert.equal(await board.locator("html").getAttribute("data-theme"), "dark");
    for (const name of ["Ink", "Undo", "Next empty panel", "Open in Inkboard"]) {
      const { x, width, y } = (await board.getByLabel(name, { exact: true }).boundingBox())!;
      assert.ok(x >= 20 && x + width <= 360 && y > 340, `${name} is at ${x}, ${y}`); // in the bottom 100px of the frame
    }

    const drawInTheMiddle = async (count: number) => {
      await drag(page, [160, 160], [200, 190]);
      await eventually(() => added().length === count, { message: `stroke ${count}` });
      const [x, y] = (added().at(-1) as PenElement).points[0]!;
      return PANELS.findIndex((panel) => x > panel.x1 && x < panel.x2 && y > panel.y1 && y < panel.y2);
    };
    assert.equal(await drawInTheMiddle(1), 1); // someone has drawn in the first
    await press(board, "Next empty panel");
    assert.equal(await drawInTheMiddle(2), 2);
    await page.close();
  });

  it("runs without a page error", () => assert.deepEqual(pageErrors, []));
});
