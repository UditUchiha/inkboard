import { toast } from "sonner";
import { MAX_ELEMENTS_PER_BOARD } from "../../constants/board";
import { releaseFrom } from "../elements/connectors";
import { createBoardStore } from "./store";
import type { BoardStoreOptions } from "./store";

export const onNextFrame = (publish: () => void) => {
  requestAnimationFrame(publish);
};

/** A store for a board someone draws on: connectors let go of shapes that go, and the board has a size limit. */
export function createEditorStore({ onlyOwn }: Pick<BoardStoreOptions, "onlyOwn"> = {}) {
  return createBoardStore({
    onlyOwn,
    release: releaseFrom,
    schedule: onNextFrame,
    maxElements: MAX_ELEMENTS_PER_BOARD,
    onFull: () =>
      toast.error(`A board holds up to ${MAX_ELEMENTS_PER_BOARD} elements. Delete something or start a new board.`, {
        id: "board-full",
      }),
  });
}
