import { isNonce, isVersion } from "@inkboard/shared/board-merge";
import { cleanElement, isValidId } from "@inkboard/shared/element-rules";
import { cleanBases } from "@inkboard/shared/text-merge";
import type { Effect, Element, Removal } from "@inkboard/shared/types";
import type { Outbox } from "./outbox";

const WRITE_DELAY_MS = 250;
const keyOf = (scope: string) => `inkboard.pending.${scope}`;

function readRemoval(value: unknown): Effect["remove"] {
  if (!value || typeof value !== "object") return [];
  const { id, version, versionNonce } = value as Partial<Removal>;
  return isValidId(id) && isVersion(version) && isNonce(versionNonce) ? [{ id, version, versionNonce }] : [];
}

function readElement(value: unknown): Element[] {
  const element = cleanElement(value);
  if (!element || !isVersion(element.version)) return [];
  const base = cleanBases((value as { base?: unknown }).base, element);
  return [base ? { ...element, base } : element];
}

export function loadRecovery(scope: string): Effect {
  try {
    const saved: { upsert?: unknown; remove?: unknown } | null = JSON.parse(
      sessionStorage.getItem(keyOf(scope)) ?? "null",
    );
    return {
      upsert: Array.isArray(saved?.upsert) ? saved.upsert.flatMap(readElement) : [],
      remove: Array.isArray(saved?.remove) ? saved.remove.flatMap(readRemoval) : [],
    };
  } catch {
    return { upsert: [], remove: [] };
  }
}

export function watchRecovery(outbox: Outbox, scope: string, unavailable: () => void) {
  const key = keyOf(scope);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let changed = false;
  const save = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!changed) return;
    const op = outbox.recoverable();
    try {
      if (op.upsert.length || op.remove.length) sessionStorage.setItem(key, JSON.stringify(op));
      else sessionStorage.removeItem(key);
      changed = false;
    } catch {
      unavailable();
    }
  };
  const unwatch = outbox.watchRecovery(() => {
    changed = true;
    timer ??= setTimeout(save, WRITE_DELAY_MS);
  });
  window.addEventListener("pagehide", save);
  document.addEventListener("visibilitychange", save);
  return () => {
    unwatch();
    window.removeEventListener("pagehide", save);
    document.removeEventListener("visibilitychange", save);
    save();
  };
}
