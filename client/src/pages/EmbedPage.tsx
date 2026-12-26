import type { TextElement } from "@inkboard/shared/types";
import { FileQuestion, KeyRound, Lock, Maximize, SquareArrowRight, TimerOff } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router";
import { toast } from "sonner";
import { Button, buttonClass, IconButton } from "../components/Button";
import { LogoMark } from "../components/Logo";
import { FullPageLoader, FullPageMessage } from "../components/RouteGuards";
import { APP_NAME } from "../config";
import { BoardCanvas } from "../features/board/components/BoardCanvas";
import { EmbedToolbar } from "../features/board/components/EmbedToolbar";
import { TextEditor } from "../features/board/components/TextEditor";
import { DEFAULT_STYLE, PEN_SIZES } from "../features/board/constants/board";
import type { ToolId } from "../features/board/constants/board";
import type { TextEdit } from "../features/board/constants/editor";
import { NOTHING_SELECTED } from "../features/board/lib/elements/selection";
import { speechBubble } from "../features/board/lib/elements/speechBubble";
import { createEditorStore } from "../features/board/lib/sync/editorStore";
import { useBoardSnapshot } from "../features/board/lib/sync/store";
import { getBounds, getSceneBounds, isFrame } from "../features/board/lib/elements/elements";
import { nextEmptyFrame } from "../features/board/lib/elements/emptyFrames";
import { fitViewport } from "../features/board/lib/elements/geometry";
import type { Rect, Size, Viewport } from "../features/board/lib/elements/geometry";
import { drawsOnBoard, useBoardSync } from "../features/board/hooks/useBoardSync";
import { getGuest } from "../lib/guest";

const NOOP = () => {};
const NARROW = 640; // a frame narrower than this opens on one panel: a whole page of them is too small for a finger

// Embedded in an <iframe> on another site: live to look at, pan and zoom, without showing who's on the board, and edited
// only with a few tools, when the owner lets embeds of an edit link draw (the server enforces that, see roleFor; that
// visitors erase only what they drew is up to this page). Only boards with a shared link open, as a frame doesn't share
// the app's sign-in.
export default function EmbedPage() {
  const { boardId } = useParams<{ boardId: string }>();
  return <EmbeddedBoard key={boardId} boardId={boardId!} />;
}

function EmbeddedBoard({ boardId }: { boardId: string }) {
  const store = useMemo(() => createEditorStore({ onlyOwn: true }), []);
  const { elements } = useBoardSnapshot(store);
  const sync = useBoardSync(boardId, store, { selfId: getGuest().id, embed: true });
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, zoom: 1 });
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const boardUrl = `${window.location.origin}/board/${boardId}`;
  const ready = sync.phase.name === "ready";
  const [mode, setMode] = useState<ToolId>("pen");
  const [style, setStyle] = useState({ ...DEFAULT_STYLE, penSize: PEN_SIZES[0]!.value });
  const [typing, setTyping] = useState<TextElement | null>(null);
  // the server says whether this embed may draw, and says again if the owner changes it
  const draws = drawsOnBoard(sync.role);
  const tool = draws ? mode : "hand";

  const controls = useRef<HTMLDivElement>(null);
  const show = useCallback(
    (bounds: Rect | null, maxZoom: number) => {
      const height = size.height - (controls.current?.offsetHeight ?? 0);
      if (bounds) setViewport(fitViewport(bounds, { width: size.width, height }, { padding: 16, maxZoom }));
    },
    [size],
  );
  const fit = useCallback(() => show(getSceneBounds(store.getElements()), 1), [store, show]);
  const panel = useRef<string>(undefined);
  const showEmptyPanel = useCallback(() => {
    const next = nextEmptyFrame(store.getElements(), panel.current);
    if (!next) return false;
    panel.current = next.id;
    show(getBounds(next), 2);
    return true;
  }, [store, show]);
  // The whole drawing (or an empty panel) in view once it's there, then wherever the visitor pans and zooms.
  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || !ready || !size.width) return;
    fitted.current = true;
    if (!(draws && size.width < NARROW && showEmptyPanel())) fit();
  }, [ready, size, draws, fit, showEmptyPanel]);

  function startBubble({ element, isNew }: TextEdit) {
    // The cast: the text tool makes a text.
    if (isNew) setTyping(element as TextElement);
  }

  function finishBubble(text: string) {
    setTyping(null);
    setMode("pen");
    if (!typing || !draws || !text.trim()) return;
    const parts = speechBubble({ ...typing, text });
    store.commit({ undo: { remove: parts.map(({ id }) => id) }, redo: { upsert: parts } });
  }

  // Tells the page around the frame that there's something to see, the board or why it can't be shown, so that page can
  // keep a placeholder up until then. Nothing private in it, so any page may hear it.
  const settled = ready || sync.phase.name === "error";
  useEffect(() => {
    if (settled) window.parent.postMessage("inkboard:ready", "*");
  }, [settled]);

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
        style={style}
        viewport={viewport}
        onViewportChange={setViewport}
        selectedIds={NOTHING_SELECTED}
        onSelect={NOOP}
        editingId={typing?.id}
        onEditText={startBubble}
        spacePressed={false}
        wheelPans={false}
        onCursorMove={NOOP}
        onSizeChange={setSize}
      />
      {typing && <TextEditor key={typing.id} element={typing} viewport={viewport} onCommit={finishBubble} />}
      <div
        ref={controls}
        className="pointer-events-none absolute inset-x-2 bottom-2 flex flex-wrap items-end gap-1 *:pointer-events-auto"
      >
        {draws && <EmbedToolbar store={store} tool={tool} onTool={setMode} style={style} onStyle={setStyle} />}
        <div className="ml-auto flex items-center gap-1">
          <div className="floating-panel flex gap-1 rounded-xl p-1">
            {draws && elements.some(isFrame) && (
              <Button
                variant="ghost"
                size="sm"
                icon={SquareArrowRight}
                aria-label="Next empty panel"
                title="Next empty panel"
                className="max-sm:px-2"
                onClick={() => showEmptyPanel() || toast.info("Every panel has a drawing in it. Add to any of them.")}
              >
                <span className="max-sm:hidden">Next empty panel</span>
              </Button>
            )}
            <IconButton label="Fit drawing to screen" icon={Maximize} onClick={fit} size="sm" />
          </div>
          <a
            href={boardUrl}
            target="_blank"
            rel="noopener"
            aria-label={`Open in ${APP_NAME}`}
            title={`Open “${sync.meta?.title}” in ${APP_NAME}`}
            className="floating-panel flex h-10 items-center gap-1.5 rounded-xl px-2.5 text-sm font-medium transition-colors hover:bg-surface-2"
          >
            <LogoMark className="size-5" />
            <span className="max-sm:hidden">Open in {APP_NAME}</span>
          </a>
        </div>
      </div>
    </div>
  );
}
