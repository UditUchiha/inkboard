import type { Element } from "@inkboard/shared/types";

// Each place written costs MongoDB a walk through the array, so past about this many the whole board is as quick.
const MAX_PLACES = 100;

export interface SavedCopy {
  elements: Element[];
  updatedAt: Date;
}

export interface ElementChanges {
  $set?: Record<string, Element>;
  $pull?: { elements: { id: { $in: string[] } } };
}

// What turns the stored `before` into `after` without sending the rest of the board, or null when only the whole board
// will do. Elements are never changed in place, so the same object means the same element.
export function elementChanges(before: Element[], after: Element[]): ElementChanges | null {
  if (after.length < before.length) return removalsOnly(before, after);
  const $set: Record<string, Element> = {};
  let places = 0;
  for (const [place, element] of after.entries()) {
    const old = before[place];
    if (old === element) continue;
    if (old && old.id !== element.id) return null;
    if (++places > MAX_PLACES) return null;
    $set[`elements.${place}`] = element;
  }
  return { $set };
}

function removalsOnly(before: Element[], after: Element[]): ElementChanges | null {
  const removed: string[] = [];
  let kept = 0;
  for (const element of before) {
    if (element === after[kept]) kept += 1;
    else removed.push(element.id);
  }
  // MongoDB can't take from an array and write to places in it in one update
  return kept === after.length ? { $pull: { elements: { id: { $in: removed } } } } : null;
}

// What drawingBytes (services/boards.ts) measures, from the sum of each element's elementBytes, without going through
// the board: elementBytes wraps an element in 14 bytes, the array in 2 and the digits of its place, the board in 20.
export function boardBytes(elementsSum: number, count: number): number {
  let digits = count;
  for (let power = 10; power < count; power *= 10) digits += count - power;
  return 20 + elementsSum - 12 * count + digits;
}
