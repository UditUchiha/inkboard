import { cleanElement } from "@inkboard/shared/element-rules";
import type { Element as BoardElement } from "@inkboard/shared/types";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { getGuest } from "../../../../lib/guest";
import type { BoardMeta } from "../../../../lib/api";
import { noCursors } from "../render/cursors";
import { createEditorStore } from "./editorStore";
import { createBoardStore } from "./store";
import { noSuggestions } from "./suggestions";
import type { BoardSync, Peer } from "../../hooks/useBoardSync";

// A guest's board lives in this browser only (localStorage); signing up uploads it as their first board (see DrawPage).

const SCRATCH_KEY = "inkboard.scratch";
const SAVE_DELAY_MS = 400;
const FULL_WARNING_EVERY_MS = 20_000;

export type Scratch = { title: string; elements: BoardElement[] };

export interface ScratchDraft {
  id: string;
  initial: Scratch;
}

const UNTITLED = "Untitled board";
const storageKey = (draft?: ScratchDraft) => (draft ? `${SCRATCH_KEY}.${draft.id}` : SCRATCH_KEY);
const live = new Map<string, Scratch>();
const saveRequests = new Set<string>();

export function readScratch(draft?: ScratchDraft): Scratch {
  try {
    const stored: { title?: unknown; elements?: unknown } | null = JSON.parse(
      localStorage.getItem(storageKey(draft)) ?? "null",
    );
    if (stored && Array.isArray(stored.elements)) {
      return {
        title: typeof stored.title === "string" ? stored.title : (draft?.initial.title ?? UNTITLED),
        elements: stored.elements.map(cleanElement).filter(Boolean) as BoardElement[],
      };
    }
  } catch {
    // The board can still open when storage is blocked.
  }
  return draft?.initial ?? { title: UNTITLED, elements: [] };
}

function writeScratch(key: string, scratch: Scratch): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(scratch));
    live.delete(key);
    return true;
  } catch {
    // A failed write mustn't make an account import pick up the older drawing.
    live.set(key, scratch);
    return false;
  }
}

export function currentScratch(draft?: ScratchDraft): Scratch {
  return live.get(storageKey(draft)) ?? readScratch(draft);
}

export function requestScratchSave(draft: ScratchDraft) {
  const key = storageKey(draft);
  writeScratch(key, currentScratch(draft));
  saveRequests.add(key);
  try {
    sessionStorage.setItem(key, "save");
  } catch {
    // An in-app sign-in can still use the memory flag.
  }
}

export function scratchSaveRequested(draft: ScratchDraft): boolean {
  const key = storageKey(draft);
  if (saveRequests.has(key)) return true;
  try {
    return sessionStorage.getItem(key) === "save";
  } catch {
    return false;
  }
}

function storedValue(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return undefined;
  }
}

export function captureScratch(draft?: ScratchDraft) {
  const key = storageKey(draft);
  const stored = storedValue(key);
  const inMemory = live.get(key);
  return {
    scratch: inMemory ?? readScratch(draft),
    clearIfCurrent: () => clearScratch(draft, storedValue(key) === stored && live.get(key) === inMemory),
  };
}

export function clearScratch(draft?: ScratchDraft, clearDrawing = true) {
  const key = storageKey(draft);
  saveRequests.delete(key);
  if (clearDrawing) {
    live.delete(key);
    try {
      localStorage.removeItem(key);
    } catch {
      // Nothing to clear.
    }
  }
  if (draft) {
    try {
      sessionStorage.removeItem(key);
    } catch {
      // No stored intent to discard.
    }
  }
}

const NOOP = () => {};
const NO_PEERS: Peer[] = [];
// Nobody suggests on a scratch board, so there's no board underneath suggestions to keep.
const NOTHING_SUGGESTED_OVER = createBoardStore();
const CREATED_AT = new Date().toISOString();

export type ScratchSync = BoardSync & { unsaved: boolean };

export function useScratchBoard(draft?: ScratchDraft) {
  const key = storageKey(draft);
  const [initial] = useState(() => currentScratch(draft));
  const [store] = useState(() => {
    const store = createEditorStore();
    store.load(initial.elements);
    return store;
  });
  const [title, setTitle] = useState(initial.title);
  const [unsaved, setUnsaved] = useState(false); // the browser had no room to keep the latest changes
  const titleRef = useRef(title);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastWarning = 0;
    let adopting = false; // showing what another tab saved: not a change to save again

    const remember = () => {
      live.set(key, { title: titleRef.current, elements: store.getElements() });
    };
    const save = () => {
      clearTimeout(timer as ReturnType<typeof setTimeout> | undefined);
      timer = null;
      const kept = writeScratch(key, { title: titleRef.current, elements: store.getElements() });
      setUnsaved(!kept);
      if (!kept && Date.now() - lastWarning > FULL_WARNING_EVERY_MS) {
        lastWarning = Date.now();
        toast.error("This browser has no room left to keep your drawing. Save your board to your account to keep it.", {
          id: "scratch-full",
        });
      }
    };
    const unsubscribe = store.subscribe(() => {
      if (adopting) return;
      remember();
      timer ??= setTimeout(save, SAVE_DELAY_MS);
    });
    // Closing the tab can beat the debounce, so write out whatever is pending.
    const flush = () => timer && save();
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);

    // Another tab changed or uploaded the drawing: show that rather than overwrite it or upload it twice.
    const onStorage = (event: StorageEvent) => {
      if (event.key !== key && event.key !== null) return;
      // An upload in another tab only covered edits that had reached localStorage.
      if (event.newValue === null && live.has(key)) return;
      clearTimeout(timer as ReturnType<typeof setTimeout> | undefined);
      timer = null;
      live.delete(key);
      const scratch = readScratch(draft);
      titleRef.current = scratch.title;
      setTitle(scratch.title);
      adopting = true;
      store.load(scratch.elements);
      adopting = false;
    };
    window.addEventListener("storage", onStorage);

    return () => {
      unsubscribe();
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
      window.removeEventListener("storage", onStorage);
      flush();
    };
  }, [store, key, draft]);

  const sync = useMemo((): ScratchSync => {
    const guest = getGuest();
    const meta: BoardMeta = {
      id: draft?.id ?? "local",
      title,
      owner: { id: guest.id, name: guest.name, color: null, avatarUrl: null },
      collaborators: [],
      linkAccess: "restricted",
      linkPassword: false,
      linkExpiresAt: null,
      linkReplay: false,
      linkEmbedDraw: false,
      linkLocked: 0,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
    };
    return {
      phase: { name: "ready" },
      meta,
      setMeta: (update) => {
        const next = typeof update === "function" ? update(meta) : update;
        if (typeof next?.title !== "string" || next.title === title) return;
        titleRef.current = next.title;
        setTitle(next.title);
        setUnsaved(!writeScratch(key, { title: next.title, elements: store.getElements() }));
      },
      role: "owner",
      peers: NO_PEERS,
      cursors: noCursors,
      suggestions: noSuggestions,
      resolveSuggestions: NOOP,
      withdrawSuggestions: NOOP,
      voting: null,
      vote: NOOP,
      unlock: () => Promise.resolve(),
      suggestedOver: NOTHING_SUGGESTED_OVER,
      online: true,
      saving: false,
      unsaved,
      sendCursor: NOOP,
      sendViewport: NOOP,
      loadReplay: () => Promise.resolve({ ok: false as const, error: "A board in this browser has no replay." }),
      present: NOOP,
      timer: null,
      controlTimer: NOOP,
      privateMode: null,
      setPrivate: NOOP,
      classroom: null,
      changeClassroom: () => Promise.resolve(false),
      subscribeViewport: () => NOOP,
      requestViewport: NOOP,
      socket: null,
      socketId: undefined,
    };
  }, [title, unsaved, store, draft?.id, key]);

  return { store, sync };
}
