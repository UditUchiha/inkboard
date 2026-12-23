import type { Element as BoardElement } from "@inkboard/shared/types";
import { readyToMove } from "../elements/connectors";
import { makeBoardFile, parseBoardFile } from "./boardFile";
import type { ParsedBoardFile } from "./boardFile";

// Its own types, so other apps are given the text of what was copied, not a board file.
const ELEMENTS_TYPE = "application/x-inkboard";
const BOARD_TYPE = "application/x-inkboard-board";

type Clipboard = Pick<DataTransfer, "getData" | "setData">;

export function writeClipboard(clipboard: Clipboard, board: BoardElement[], group: BoardElement[], boardId: string) {
  const elements = readyToMove(board, group);
  clipboard.setData(ELEMENTS_TYPE, JSON.stringify(makeBoardFile({ title: "", elements })));
  clipboard.setData(BOARD_TYPE, boardId);
  const text = elements.flatMap((element) => ("text" in element && element.text ? [element.text] : []));
  if (text.length > 0) clipboard.setData("text/plain", text.join("\n"));
}

export type Copied = { file: ParsedBoardFile; boardId: string; source: string };

// Null when what was copied isn't from Inkboard. Any page can put anything there, so it's checked like a board file.
export function readClipboard(clipboard: Clipboard): Copied | null {
  const source = clipboard.getData(ELEMENTS_TYPE);
  if (!source) return null;
  try {
    return { file: parseBoardFile(source), boardId: clipboard.getData(BOARD_TYPE), source };
  } catch {
    return null;
  }
}
