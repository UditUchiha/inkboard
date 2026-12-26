import type { Element as BoardElement, ShapeElement, TextElement } from "@inkboard/shared/types";
import { DEFAULT_STYLE, FRAME_FILL } from "../../constants/board";
import { createElement, measureText } from "./elements";
import type { Rect } from "./geometry";
import { wrapLines } from "./notes";

const TEXT_WIDTH = 220; // board units a line of a bubble can take
const PADDING = 10;
const TAIL = { width: 30, drop: 26 };

/** The ids of everything in the bubble `id` is part of (see speechBubble), so it can be erased whole. */
export function bubbleParts(id: string): string[] {
  const text = id.replace(/-(bubble|tail)$/, "");
  return [text, `${text}-bubble`, `${text}-tail`];
}

/** A speech bubble around `typed`: a filled ellipse over the base of a triangle turned to point down, under the text. */
export function speechBubble(typed: TextElement): BoardElement[] {
  const lines = wrapLines(typed.text.trim(), TEXT_WIDTH, (line) => measureText(typed, line).width);
  const text = { ...typed, text: lines.join("\n") };
  const { width, height } = measureText(text);
  // The smallest ellipse around a box is √2 times as wide and tall.
  const rx = (width / 2) * Math.SQRT2 + PADDING;
  const ry = (height / 2) * Math.SQRT2 + PADDING;
  const x = text.x1 + width / 2;
  const y = text.y1 + height / 2;

  const style = { ...DEFAULT_STYLE, stroke: text.stroke, fill: FRAME_FILL, sketchy: false };
  const [, bubbleId, tailId] = bubbleParts(text.id);
  const shape = (type: "ellipse" | "triangle", id: string, box: Rect): ShapeElement => ({
    // The cast: createElement makes a shape for these types.
    ...(createElement(type, box, style) as ShapeElement),
    id,
    x2: box.x + box.width,
    y2: box.y + box.height,
  });
  const tailTop = y + ry * 0.8;
  const tail = { x: x - rx * 0.45, y: tailTop, width: TAIL.width, height: y + ry + TAIL.drop - tailTop };
  return [
    { ...shape("triangle", tailId!, tail), angle: Math.PI },
    shape("ellipse", bubbleId!, { x: x - rx, y: y - ry, width: rx * 2, height: ry * 2 }),
    text,
  ];
}
