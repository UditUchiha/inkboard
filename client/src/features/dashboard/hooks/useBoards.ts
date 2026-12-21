import type { Element as BoardElement } from "@inkboard/shared/types";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorMessage } from "../../../lib/api";
import type { BoardSummary } from "../lib/sections";

const PREVIEW_BATCH = 24;

// A preview belongs to one version of a board; one changed since it was asked for needs its own.
const previewKey = (board: BoardSummary) => `${board.id}@${board.updatedAt}`;

export function fillPreviews(list: BoardSummary[] | null | undefined, found: Map<string, BoardElement[]>) {
  return list?.map((board) =>
    found.has(previewKey(board)) ? { ...board, preview: found.get(previewKey(board)) } : board,
  );
}

const fetchLists = () => Promise.all([api.listBoards(), api.listTrash()]);

export function useBoards() {
  // A change landing while the list is null leaves it undefined, which only an update to a board that isn't there could
  // do.
  const [boards, setBoards] = useState<BoardSummary[] | null | undefined>(null);
  const [trash, setTrash] = useState<BoardSummary[] | undefined>([]);
  const [loadError, setLoadError] = useState("");
  const previews = useRef(new Map<string, { updatedAt: string; preview: BoardElement[] | undefined }>());
  const requested = useRef(new Map<string, BoardSummary>());
  const loadingPreviews = useRef(false);

  const withKnownPreview = (board: BoardSummary) => {
    const known = previews.current.get(board.id);
    return known && known.updatedAt === board.updatedAt ? { ...board, preview: known.preview } : board;
  };

  const apply = useCallback(([{ boards: list }, { boards: trashed }]: Awaited<ReturnType<typeof fetchLists>>) => {
    setBoards(list.map(withKnownPreview));
    setTrash(trashed.map(withKnownPreview));
  }, []);

  const refresh = useCallback(async () => apply(await fetchLists()), [apply]);

  useEffect(() => {
    let active = true;
    fetchLists()
      .then(apply)
      .catch((error: unknown) => active && setLoadError(errorMessage(error)));
    return () => {
      active = false;
    };
  }, [apply]);

  const patch = useCallback(
    (ids: string[], changes: Partial<BoardSummary>) =>
      setBoards((list) => list?.map((board) => (ids.includes(board.id) ? { ...board, ...changes } : board))),
    [],
  );
  const drop = useCallback(
    (ids: string[]) => setBoards((list) => list?.filter((board) => !ids.includes(board.id))),
    [],
  );

  const loadPreview = useCallback((board: BoardSummary) => {
    const key = previewKey(board);
    const known = previews.current.get(board.id);
    if (board.preview || known?.updatedAt === board.updatedAt || requested.current.has(key)) return;
    requested.current.set(key, board);
    if (loadingPreviews.current) return;
    loadingPreviews.current = true;
    // Intersection callbacks for a row can arrive together, so batch before starting the request.
    queueMicrotask(async () => {
      while (requested.current.size > 0) {
        const batch = [...requested.current.values()].slice(0, PREVIEW_BATCH);
        try {
          const { previews: found } = await api.boardPreviews(batch.map((item) => item.id));
          const byKey = new Map(batch.map((item) => [previewKey(item), found[item.id] ?? []]));
          for (const item of batch) {
            const current = previews.current.get(item.id);
            if (current && new Date(current.updatedAt) > new Date(item.updatedAt)) continue;
            previews.current.set(item.id, { updatedAt: item.updatedAt, preview: byKey.get(previewKey(item)) });
          }
          setBoards((list) => fillPreviews(list, byKey));
          setTrash((list) => fillPreviews(list, byKey));
        } catch {
          // A card can request its preview again when it renders.
        } finally {
          for (const item of batch) requested.current.delete(previewKey(item));
        }
      }
      loadingPreviews.current = false;
    });
  }, []);

  return { boards, trash, loadError, patch, drop, refresh, loadPreview };
}
