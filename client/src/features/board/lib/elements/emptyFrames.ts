import type { Element as BoardElement, FrameElement } from "@inkboard/shared/types";
import { pointInside } from "./classroom";
import { getBounds, isFrame } from "./elements";
import { rectCenter } from "./geometry";

/** The next frame after `afterId` (round to the first) that nobody has drawn in; a rectangle is only its border. */
export function nextEmptyFrame(elements: BoardElement[], afterId?: string): FrameElement | undefined {
  const drawn = elements
    .filter((element) => !isFrame(element) && element.type !== "rectangle")
    .map((element) => rectCenter(getBounds(element)));
  const frames = elements.filter(isFrame);
  const next = frames.findIndex((frame) => frame.id === afterId) + 1;
  return [...frames.slice(next), ...frames.slice(0, next)].find(
    (frame) => !drawn.some((middle) => pointInside(middle, frame)),
  );
}
