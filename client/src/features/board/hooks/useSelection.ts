import type { Element as BoardElement } from "@inkboard/shared/types";
import { useCallback, useMemo, useState } from "react";
import type { ToolId } from "../constants/board";
import { NOTHING_SELECTED, toggled } from "../lib/elements/selection";
import type { SelectedIds } from "../lib/elements/selection";

const sameIds = (a: SelectedIds, b: SelectedIds) => a.length === b.length && a.every((id, i) => id === b[i]);

// `selectedId` is for what works on one element (its handles, style and label): null when several are selected.
export function useSelection(elementById: ReadonlyMap<string, BoardElement>, setTool: (tool: ToolId) => void) {
  const [ids, setIds] = useState(NOTHING_SELECTED);
  const selectedIds = useMemo(() => {
    const present = ids.filter((id) => elementById.has(id)); // someone may have removed some
    return present.length === ids.length ? ids : present;
  }, [ids, elementById]);
  const selectedId = selectedIds.length === 1 ? selectedIds[0]! : null;

  // The same selection again changes nothing, or the canvas would be drawn for it.
  const setSelectedIds = useCallback(
    (next: SelectedIds | ((current: SelectedIds) => SelectedIds)) =>
      setIds((current) => {
        const wanted = typeof next === "function" ? next(current) : next;
        return sameIds(current, wanted) ? current : wanted;
      }),
    [],
  );
  const setSelectedId = useCallback(
    (id: string | null) => setSelectedIds(id === null ? NOTHING_SELECTED : [id]),
    [setSelectedIds],
  );

  const changeTool = useCallback(
    (next: ToolId) => {
      setTool(next);
      if (next !== "select") setSelectedIds(NOTHING_SELECTED);
    },
    [setTool, setSelectedIds],
  );
  // Select tool, so the element's own panel shows (Delete, Duplicate) and Enter edits it.
  const selectMany = useCallback(
    (next: SelectedIds | ((current: SelectedIds) => SelectedIds)) => {
      setTool("select");
      setSelectedIds(next);
    },
    [setTool, setSelectedIds],
  );
  const selectElement = useCallback(
    (id: string, add = false) => selectMany((current) => (add ? toggled(current, id) : [id])),
    [selectMany],
  );

  // Cropping a picture: its handles crop instead of resize; selecting anything else ends it.
  const [croppingId, setCroppingId] = useState<string | null>(null);
  const [croppedSelection, setCroppedSelection] = useState(selectedId);
  if (selectedId !== croppedSelection) {
    setCroppedSelection(selectedId);
    setCroppingId(null);
  }

  return {
    selectedIds,
    selectedId,
    setSelectedIds,
    setSelectedId,
    changeTool,
    selectMany,
    selectElement,
    croppingId,
    setCroppingId,
  };
}
