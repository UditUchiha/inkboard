import type { Element as BoardElement } from "@inkboard/shared/types";
import { canChange } from "./classroom";
import type { Zone } from "./classroom";
import { resolveConnectors } from "./connectors";
import { getBounds, withContents } from "./elements";
import type { Rect } from "./geometry";

export type SelectedIds = readonly string[];
export const NOTHING_SELECTED: SelectedIds = [];

export const toggled = (ids: SelectedIds, id: string): SelectedIds =>
  ids.includes(id) ? ids.filter((each) => each !== id) : [...ids, id];

// What acting on a selection acts on, in stacking order: frames bring what's in them, and in classroom mode what a
// student can't change is left out.
export function selectionGroup(elements: BoardElement[], ids: SelectedIds, zone: Zone): BoardElement[] {
  const chosen = new Set(ids);
  const group = new Set<string>();
  for (const element of elements) {
    if (!chosen.has(element.id) || !canChange(element, zone)) continue;
    for (const { id } of withContents(elements, element)) group.add(id);
  }
  return elements.filter((element) => group.has(element.id));
}

export function idsInside(elements: BoardElement[], area: Rect, zone: Zone): string[] {
  return resolveConnectors(elements)
    .filter((element) => {
      const box = getBounds(element);
      return (
        canChange(element, zone) &&
        box.x >= area.x &&
        box.y >= area.y &&
        box.x + box.width <= area.x + area.width &&
        box.y + box.height <= area.y + area.height
      );
    })
    .map((element) => element.id);
}
