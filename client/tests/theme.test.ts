import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const css = read("src/index.css");

function palette(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  const block = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries([...block.matchAll(/--([\w-]+): (#[0-9a-f]{6})/g)].map((match) => [match[1], match[2]]));
}
const light = palette(":root");
const themes = { light, dark: { ...light, ...palette('[data-theme="dark"]') } };

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string) {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

const TEXT_ON: [text: string, background: string][] = [
  ["ink", "paper"],
  ["ink", "surface"],
  ["ink-soft", "surface"],
  ["graphite", "paper"],
  ["graphite", "surface"],
  ["graphite", "surface-2"],
  ["signal", "surface"],
  ["signal", "accent-soft"],
  ["on-accent", "accent"],
  ["on-accent", "accent-hover"],
  ["on-ink", "ink"],
  ["on-ink-panel", "ink-panel"],
  ["ink-panel-muted", "ink-panel"],
  ["danger", "paper"],
  ["danger", "surface"],
];

describe("the theme", () => {
  for (const [name, colors] of Object.entries(themes)) {
    it(`keeps ${name} text readable on what it's shown on`, () => {
      for (const [text, background] of TEXT_ON) {
        const ratio = contrast(colors[text]!, colors[background]!);
        assert.ok(ratio >= 4.5, `${text} on ${background}: ${ratio.toFixed(2)}`);
      }
    });
  }

  it("gives the browser's own bars the page's color, before and after the app loads", () => {
    for (const file of ["index.html", "public/theme-init.js", "src/providers/ThemeProvider.tsx"]) {
      for (const { paper } of Object.values(themes)) assert.ok(read(file).includes(paper!), `${file}: ${paper}`);
    }
    const manifest = JSON.parse(read("public/manifest.webmanifest")) as Record<string, string>;
    assert.equal(manifest.background_color, light.paper);
    assert.equal(manifest.theme_color, light.accent);
  });
});
