import type { Element as BoardElement } from "@inkboard/shared/types";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import { toast } from "sonner";
import type { AppSocket } from "../../../providers/SocketProvider";
import { MAX_ELEMENTS_PER_BOARD } from "../constants/board";
import { CLAIM_FIRST, CLASSROOM_TOAST } from "../constants/editor";
import { isOverlayKey, isTypingTarget } from "../lib/domTargets";
import { clampShift, staysInside } from "../lib/elements/classroom";
import type { Zone } from "../lib/elements/classroom";
import { translate } from "../lib/elements/elements";
import type { SelectedIds } from "../lib/elements/selection";
import { placeElements } from "../lib/files/boardFile";
import { uploadPictures } from "../lib/files/boardPictures";
import { readClipboard, writeClipboard } from "../lib/files/clipboard";
import type { Copied } from "../lib/files/clipboard";
import { pictureDataUrls } from "../lib/files/files";
import type { BoardStore } from "../lib/sync/store";
import type { ImportView } from "./useImageImport";

const PASTE_STEP = 24; // so pasting again doesn't land exactly on the last paste

interface ClipboardOptions {
  store: BoardStore;
  socket: AppSocket | null;
  boardId: string;
  readOnly: boolean;
  canAddImages: boolean;
  zone: Zone;
  view: RefObject<ImportView>;
  selectedGroup: () => BoardElement[];
  deleteSelected: () => void;
  selectMany: (ids: SelectedIds) => void;
}

type ClipboardHandlers = { onCopy: (event: ClipboardEvent) => void; onPaste: (event: ClipboardEvent) => void };

// Copying, cutting and pasting elements, on this board or another (pictures from outside: see useImageImport).
export function useClipboard({
  store,
  socket,
  boardId,
  readOnly,
  canAddImages,
  zone,
  view,
  selectedGroup,
  deleteSelected,
  selectMany,
}: ClipboardOptions) {
  const pasted = useRef({ source: "", times: 0 });

  function place(elements: BoardElement[], shift: number) {
    if (zone === null) {
      toast(CLAIM_FIRST, { id: CLASSROOM_TOAST });
      return;
    }
    if (store.getElements().length + elements.length > MAX_ELEMENTS_PER_BOARD) {
      toast.error(`That would put more than ${MAX_ELEMENTS_PER_BOARD} elements on this board.`);
      return;
    }
    const { viewport: vp, canvasSize: size } = view.current;
    let placed = placeElements(elements, {
      x: -vp.x + size.width / vp.zoom / 2 + shift,
      y: -vp.y + size.height / vp.zoom / 2 + shift,
    });
    if (zone) {
      const [dx, dy] = clampShift(placed, zone, 0, 0);
      placed = placed.map((element) => translate(element, dx, dy));
      if (!placed.every((element) => staysInside(element, zone))) {
        toast("What you copied doesn't fit inside your frame.", { id: CLASSROOM_TOAST });
        return;
      }
    }
    const ids = placed.map((element) => element.id);
    store.commit({ undo: { remove: ids }, redo: { upsert: placed } });
    selectMany(ids);
  }

  async function paste({ file, boardId: from, source }: Copied) {
    const times = pasted.current.source === source ? pasted.current.times + 1 : 0;
    pasted.current = { source, times };
    let { elements } = file;
    if (from !== boardId && elements.some((element) => element.type === "image")) {
      const pictures = canAddImages ? await pictureDataUrls(elements) : new Map<string, string>();
      const { kept, failures } = await uploadPictures(elements, pictures, socket, boardId);
      if (kept.length < elements.length) {
        const why = canAddImages ? failures[0] : "Pictures can't be added here.";
        toast.warning(["Some pictures weren't pasted.", why].filter(Boolean).join(" "));
      }
      elements = kept;
    }
    if (elements.length > 0) place(elements, times * PASTE_STEP);
  }

  const handlers = useRef({} as ClipboardHandlers);
  useLayoutEffect(() => {
    handlers.current = {
      onCopy(event) {
        if (isTypingTarget(event.target) || isOverlayKey(event.target)) return;
        if (!event.clipboardData || window.getSelection()?.isCollapsed === false) return; // text picked on the page
        const group = selectedGroup();
        if (group.length === 0) return;
        event.preventDefault();
        writeClipboard(event.clipboardData, store.getElements(), group, boardId);
        pasted.current = { source: "", times: 0 };
        if (event.type === "cut" && !readOnly) deleteSelected();
      },
      onPaste(event) {
        if (readOnly || !event.clipboardData || isTypingTarget(event.target) || isOverlayKey(event.target)) return;
        const copied = readClipboard(event.clipboardData);
        if (!copied) return;
        event.preventDefault();
        void paste(copied);
      },
    };
  });
  useEffect(() => {
    const onCopy = (event: ClipboardEvent) => handlers.current.onCopy(event);
    const onPaste = (event: ClipboardEvent) => handlers.current.onPaste(event);
    window.addEventListener("copy", onCopy);
    window.addEventListener("cut", onCopy);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("copy", onCopy);
      window.removeEventListener("cut", onCopy);
      window.removeEventListener("paste", onPaste);
    };
  }, []);
}
