import { FileQuestion, Hand, KeyRound, Lock, Maximize, Pencil, TimerOff } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router";
import { buttonClass, IconButton } from "../components/Button";
import { LogoMark } from "../components/Logo";
import { FullPageLoader, FullPageMessage } from "../components/RouteGuards";
import { APP_NAME } from "../config";
import { BoardCanvas } from "../features/board/components/BoardCanvas";
import { DEFAULT_STYLE } from "../features/board/constants/board";
import { NOTHING_SELECTED } from "../features/board/lib/elements/selection";
import { createEditorStore } from "../features/board/lib/sync/editorStore";
import { getSceneBounds } from "../features/board/lib/elements/elements";
import { fitViewport } from "../features/board/lib/elements/geometry";
import type { Size, Viewport } from "../features/board/lib/elements/geometry";
import { drawsOnBoard, useBoardSync } from "../features/board/hooks/useBoardSync";
import { getGuest } from "../lib/guest";

const NOOP = () => {};

// Embedded in an <iframe> on another site: live to look at, pan and zoom, without showing who's on the board, and edited
// only with a pen, when the owner lets embeds of an edit link draw (the server enforces all of it, see roleFor). Only boards with a shared link open, as a frame doesn't
// share the app's sign-in.
export default function EmbedPage() {
  const { boardId } = useParams<{ boardId: string }>();
  return <EmbeddedBoard key={boardId} boardId={boardId!} />;
}

function EmbeddedBoard({ boardId }: { boardId: string }) {
  const store = useMemo(createEditorStore, []);
  const sync = useBoardSync(boardId, store, { selfId: getGuest().id, embed: true });
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, zoom: 1 });
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const boardUrl = `${window.location.origin}/board/${boardId}`;
  const ready = sync.phase.name === "ready";
  const [mode, setMode] = useState<"pen" | "hand">("pen");
  // the server says whether this embed may draw, and says again if the owner changes it
  const tool = drawsOnBoard(sync.role) ? mode : "hand";

  const fit = useCallback(() => {
    const bounds = getSceneBounds(store.getElements());
    if (bounds) setViewport(fitViewport(bounds, size, { padding: 24, maxZoom: 1 }));
  }, [store, size]);
  // The whole drawing in view once it's there, then wherever the visitor pans and zooms.
  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || !ready || !size.width) return;
    fitted.current = true;
    fit();
  }, [ready, size, fit]);

  useEffect(() => {
    document.title = sync.meta ? `${sync.meta.title} · ${APP_NAME}` : APP_NAME;
  }, [sync.meta]);

  const open = (
    <a href={boardUrl} target="_blank" rel="noopener" className={buttonClass({ variant: "secondary" })}>
      Open in {APP_NAME}
    </a>
  );
  const { phase } = sync;
  if (phase.name === "error") {
    if (phase.locked === "password") {
      return (
        <FullPageMessage icon={KeyRound} title="This board needs a password" action={open}>
          Open it in {APP_NAME} to enter it.
        </FullPageMessage>
      );
    }
    if (phase.locked === "expired") {
      return <FullPageMessage icon={TimerOff} title="This board's link has expired" />;
    }
    if (phase.status === 401 || phase.status === 403) {
      return (
        <FullPageMessage icon={Lock} title="This board isn't shared" action={open}>
          Its owner hasn't shared its link, so it can't be shown here.
        </FullPageMessage>
      );
    }
    return <FullPageMessage icon={FileQuestion} title="This board doesn't exist" />;
  }
  if (phase.name === "deleted") return <FullPageMessage icon={FileQuestion} title="This board was deleted" />;
  if (phase.name === "revoked") {
    return (
      <FullPageMessage icon={Lock} title="This board isn't shared any more" action={open}>
        Its owner stopped sharing its link.
      </FullPageMessage>
    );
  }
  if (!ready) return <FullPageLoader label="Opening board" />;

  return (
    <div className="fixed inset-0 overflow-hidden select-none">
      <BoardCanvas
        store={store}
        tool={tool}
        style={DEFAULT_STYLE}
        viewport={viewport}
        onViewportChange={setViewport}
        selectedIds={NOTHING_SELECTED}
        onSelect={NOOP}
        onEditText={NOOP}
        spacePressed={false}
        onCursorMove={NOOP}
        onSizeChange={setSize}
      />
      {drawsOnBoard(sync.role) && (
        <div className="floating-panel absolute bottom-2 left-2 flex gap-1 rounded-xl p-1">
          <IconButton
            label="Draw"
            icon={Pencil}
            active={mode === "pen"}
            aria-pressed={mode === "pen"}
            onClick={() => setMode("pen")}
            size="sm"
          />
          <IconButton
            label="Move around"
            icon={Hand}
            active={mode === "hand"}
            aria-pressed={mode === "hand"}
            onClick={() => setMode("hand")}
            size="sm"
          />
        </div>
      )}
      <div className="absolute right-2 bottom-2 flex items-center gap-1">
        <div className="floating-panel rounded-xl p-1">
          <IconButton label="Fit drawing to screen" icon={Maximize} onClick={fit} size="sm" />
        </div>
        <a
          href={boardUrl}
          target="_blank"
          rel="noopener"
          title={`Open “${sync.meta?.title}” in ${APP_NAME}`}
          className="floating-panel flex h-10 items-center gap-1.5 rounded-xl px-3 text-sm font-medium transition-colors hover:bg-surface-2"
        >
          <LogoMark className="size-5" />
          Open in {APP_NAME}
        </a>
      </div>
    </div>
  );
}
