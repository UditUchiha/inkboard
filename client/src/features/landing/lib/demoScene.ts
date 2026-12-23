import type { Element as BoardElement, Point, ShapeElement, StickyElement, TextElement } from "@inkboard/shared/types";

export const SCENE_WIDTH = 640;
export const SCENE_HEIGHT = 386;

const INK = "#16213a";

const shape = (
  id: string,
  type: ShapeElement["type"],
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  extra: Partial<Pick<ShapeElement, "fill">> = {},
): ShapeElement => ({
  id,
  type,
  seed: id.length * 7919 + x1,
  x1,
  y1,
  x2,
  y2,
  stroke: INK,
  fill: null,
  strokeWidth: 2,
  sketchy: true,
  ...extra,
});

const text = (
  id: string,
  x1: number,
  y1: number,
  value: string,
  fontSize = 30,
  extra: Partial<Pick<TextElement, "stroke">> = {},
): TextElement => ({
  id,
  type: "text",
  x1,
  y1,
  text: value,
  stroke: INK,
  fontSize,
  font: "hand",
  ...extra,
});

function sticky(id: string, x1: number, y1: number, value: string, fill: string, angle: number): StickyElement {
  return {
    id,
    type: "sticky",
    x1,
    y1,
    x2: x1 + 131,
    y2: y1 + 114,
    text: value,
    fill,
    font: "hand",
    angle,
  };
}

export const DEMO_ELEMENTS: BoardElement[] = [
  text("title", 43, 32, "Let’s plan the launch", 48),
  shape("underline", "line", 44, 91, 370, 89),
  text("learn-label", 59, 131, "First, learn", 29),
  text("make-label", 253, 131, "Then, make", 29),
  text("ship-label", 452, 131, "Ready to ship?", 29),
  sticky("learn", 57, 183, "Talk to\n5 users", "#ffdf83", -0.075),
  sticky("make", 256, 185, "Sketch the\nfirst flow", "#cfe0ff", 0.065),
  sticky("ship", 455, 183, "Share a\nprototype", "#bce9d2", -0.045),
  shape("arrow-1", "arrow", 198, 238, 244, 236),
  shape("arrow-2", "arrow", 400, 238, 444, 236),
  text("note", 75, 319, "What should we test first?", 27, { stroke: "#55627a" }),
  {
    id: "check",
    type: "pen",
    pressure: false,
    stroke: "#2346c7",
    penSize: 4,
    points: [
      [373, 63, 0.5],
      [381, 73, 0.5],
      [388, 76, 0.5],
      [405, 53, 0.5],
    ],
  },
];

export function circleStroke() {
  const points: Point[] = [];
  const cx = 533;
  const cy = 149;
  const steps = 84;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const angle = -2.4 + t * (Math.PI * 2 + 0.7);
    const wobble = 1 + 0.035 * Math.sin(angle * 3 + 1) + t * 0.05;
    points.push([cx + Math.cos(angle) * 88 * wobble, cy + Math.sin(angle) * 23 * wobble, 0.5]);
  }
  return points;
}

export type Collaborator = { name: string; color: string; rest?: { x: number; y: number } };

// Maya draws the loop, so she has no resting place; Sam only waits, so his is always there.
export const COLLABORATORS: [Collaborator, Collaborator & Required<Pick<Collaborator, "rest">>] = [
  { name: "Maya", color: "#2346c7" },
  { name: "Sam", color: "#19735b", rest: { x: 170, y: 283 } },
];
