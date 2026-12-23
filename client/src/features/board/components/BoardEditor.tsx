import clsx from "clsx";
import { PenLine } from "lucide-react";
import { memo, useCallback, useMemo, useRef, useState } from "react";
import { BoardCrashed, ErrorBoundary } from "../../../components/ErrorBoundary";
import type { AccountUser, BoardMeta } from "../../../lib/api";
import { getGuest } from "../../../lib/guest";
import { DEFAULT_STYLE } from "../constants/board";
import type { ToolId } from "../constants/board";
import type { DialogName } from "../constants/editor";
import { canChange } from "../lib/elements/classroom";
import { NOTHING_SELECTED } from "../lib/elements/selection";
import { useBoardSnapshot } from "../lib/sync/store";
import type { BoardStore } from "../lib/sync/store";
import type { BoardSync } from "../hooks/useBoardSync";
import { useBoardShortcuts } from "../hooks/useBoardShortcuts";
import { useClipboard } from "../hooks/useClipboard";
import { useClassroomZone } from "../hooks/useClassroomZone";
import { useCommentsUi } from "../hooks/useCommentsUi";
import { useEditorActions } from "../hooks/useEditorActions";
import { useEditorViewport, useRevealInView } from "../hooks/useEditorViewport";
import { useImageImport } from "../hooks/useImageImport";
import { useLinkedPanels } from "../hooks/useLinkedPanels";
import { useFullscreen } from "../hooks/useFullscreen";
import { useOtherPeople } from "../hooks/useOtherPeople";
import { usePresenting } from "../hooks/usePresenting";
import { useSelection } from "../hooks/useSelection";
import { useSuggestionsUi } from "../hooks/useSuggestionsUi";
import { useStyleInspector } from "../hooks/useStyleInspector";
import { useUndoToast } from "../hooks/useUndoToast";
import { useVotingTool } from "../hooks/useVotingTool";
import { BoardCanvas } from "./BoardCanvas";
import { BoardOverlays } from "./BoardOverlays";
import { EditorChrome } from "./EditorChrome";
import { HiddenUiPill } from "./HiddenUiPill";
import { EditorDialogs } from "./EditorDialogs";
import { ElementList } from "./ElementList";
import { FileInputs } from "./FileInputs";
import { Presenter } from "./Presenter";
import { RemoteCursors } from "./RemoteCursors";
import { ReplayPlayer } from "./ReplayPlayer";
import { SelectionAnnouncer } from "./SelectionAnnouncer";
import { StyleInspector } from "./StyleInspector";
import { styleTarget } from "./StylePanel";

// The canvas only redraws when its own props change, not for every pointer or cursor message elsewhere.
const MemoBoardCanvas = memo(BoardCanvas);

export interface BoardEditorProps {
  store: BoardStore;
  sync: BoardSync & { unsaved?: boolean };
  user: AccountUser | null;
  local?: { onSave: () => void } | null;
  initialTool?: ToolId;
}

// `local` is a guest's scratch board in the browser: no server, so sharing, history and comments give way to "Save
// board".
export function BoardEditor({ store, sync, user, local = null, initialTool = "pen" }: BoardEditorProps) {
  const { elements, canUndo, canRedo } = useBoardSnapshot(store);
  // The cast: the editor is only shown once the board's details are there (a scratch board has them from the start).
  const { meta: board, setMeta, role } = sync as BoardSync & { meta: BoardMeta };
  // Suggesters draw too, but what they do is sent as suggestions (see suggesting.ts), so the board's own settings
  // aren't theirs.
  const readOnly = role === "viewer";
  const suggesting = role === "suggester";
  const isMember = role === "owner" || role === "editor";
  // Comments are for signed-in people, viewers and suggesters included.
  const commentsEnabled = Boolean(user) && !local;
  const canComment = commentsEnabled;
  const selfId = user?.id ?? getGuest().id;

  const [tool, setTool] = useState(initialTool);
  const [style, setStyle] = useState(DEFAULT_STYLE);
  const [spacePressed, setSpacePressed] = useState(false);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [dialog, setDialog] = useState<DialogName | null>(null);
  const [uiHidden, setUiHidden] = useState(false);
  const { fullscreen, toggle: toggleFullscreen } = useFullscreen();
  const elementById = useMemo(() => new Map(elements.map((element) => [element.id, element])), [elements]);
  const picked = useSelection(elementById, setTool);
  const { selectedIds, selectedId, setSelectedIds, setSelectedId, changeTool, selectElement, croppingId } = picked;
  const fileInput = useRef<HTMLInputElement>(null);
  const boardFileInput = useRef<HTMLInputElement>(null);

  const vp = useEditorViewport(store, sync);
  const { viewport, canvasSize, changeViewport } = vp;
  const inspector = useStyleInspector(store, selectedId, vp);
  const linked = useLinkedPanels({ role, isMember, local: Boolean(local), board, setDialog });
  const selected = selectedId ? (store.getElement(selectedId) ?? null) : null;
  const getElement = useCallback((id: string) => elementById.get(id), [elementById]);
  const { classroom, classroomOn, student, myFrame, zone, frameClaims, keepInZone } = useClassroomZone({
    sync,
    store,
    local: Boolean(local),
    elementById,
  });
  // A guest's scratch board lives in the browser, with nowhere to keep files; pictures can't be suggested.
  const canAddImages = !readOnly && !local && !suggesting && !student;
  const suggestions = useSuggestionsUi({ sync, store, getElement, selfId, suggesting, canvasSize, changeViewport });
  const comments = useCommentsUi({
    sync,
    board,
    selfId,
    enabled: commentsEnabled,
    canvasSize,
    setViewport: vp.setViewport,
  });

  if (!canComment && tool === "comment") setTool("pen");

  const castVote = useVotingTool({ store, sync, readOnly, setTool, changeTool });
  const slideshow = usePresenting({
    sync,
    elements,
    selectedId,
    setSelectedId,
    canvasSize,
    changeViewport,
  });
  const { slides, presenting, shownFrame, setSlide, stopPresenting, sendLaser } = slideshow;
  const toastWithUndo = useUndoToast(store);

  const actions = useEditorActions({
    store,
    sync,
    board,
    elements,
    selected,
    selectedId,
    selectedIds,
    setSelectedIds,
    setSelectedId,
    selectMany: picked.selectMany,
    selectElement,
    setDialog,
    tool,
    style,
    zone,
    student,
    readOnly,
    keepInZone,
    classroom,
    myFrame,
    vp,
    toastWithUndo,
  });

  const { selection, text, insertions, classroomActions, connect } = actions;
  useRevealInView(store, vp.view, vp.setViewport, connect.connectTo?.id ?? selectedId);
  const { addImages, importBoardFile } = useImageImport({
    store,
    socket: sync.socket,
    boardId: board.id,
    local,
    readOnly: readOnly || suggesting || student, // nothing pasted, dropped or imported is suggested, or a student's
    view: vp.view,
    setTool,
    setSelectedId,
  });
  useClipboard({
    store,
    socket: sync.socket,
    boardId: board.id,
    readOnly,
    canAddImages,
    zone,
    view: vp.view,
    selectedGroup: selection.selectedGroup,
    deleteSelected: selection.deleteSelected,
    selectMany: picked.selectMany,
  });
  useBoardShortcuts({
    store,
    readOnly,
    canComment,
    canAddImages,
    selectedId,
    hasSelection: selectedIds.length > 0,
    connecting: Boolean(connect.connectTo),
    fileInput,
    actions: {
      ...selection,
      ...insertions,
      ...connect,
      ...vp,
      changeTool,
      toggleUi: () => setUiHidden((hidden) => !hidden),
    },
    setSpacePressed,
    setSelectedId,
    setDraft: comments.setDraft,
    setActiveThread: comments.setActiveThread,
    setEditing: text.editText,
    setDialog,
  });

  const panelType = readOnly || (selected && !canChange(selected, zone)) ? null : styleTarget(tool, selected);
  const showInspector = inspector.open && !readOnly && !uiHidden && !presenting;
  const others = useOtherPeople(sync, selfId);

  return (
    <div
      className={clsx(
        "fixed inset-0 flex flex-col overflow-hidden select-none min-[1152px]:flex-row",
        presenting && "laser-pointer",
      )}
    >
      <div
        className={clsx(
          "relative @container/editor min-h-0 min-w-0 flex-1",
          showInspector && "max-md:[--editor-safe-bottom:0px]",
        )}
      >
        <div className="absolute inset-0 overflow-hidden">
          <ErrorBoundary fallback={BoardCrashed}>
            <MemoBoardCanvas
              store={store}
              tool={presenting || (readOnly && tool !== "comment" && tool !== "vote") ? "hand" : tool}
              style={style}
              viewport={viewport}
              onViewportChange={changeViewport}
              // A student's selection of what they can't change (picked from the outline) has no handles to drag.
              selectedIds={selected && !canChange(selected, zone) ? NOTHING_SELECTED : selectedIds}
              onSelect={setSelectedIds}
              connectTargetId={connect.connectTo?.id}
              editingId={text.editing?.element.id}
              onEditText={text.editText}
              spacePressed={spacePressed}
              onCursorMove={presenting ? sendLaser : sync.sendCursor}
              onSizeChange={inspector.onCanvasResize}
              onPlaceComment={comments.placeComment}
              onVote={castVote}
              onFrameDrawn={selectElement}
              zone={zone}
              onOutsideZone={classroomActions.pressOutsideZone}
              frameClaims={frameClaims}
              suggestions={suggestions.suggestionLayer}
              croppingId={croppingId}
            />
          </ErrorBoundary>

          {elements.length === 0 &&
            tool === "pen" &&
            !readOnly &&
            !suggesting &&
            !classroomOn &&
            !uiHidden &&
            !presenting && (
              <div className="pointer-events-none absolute top-1/2 left-1/2 w-max max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 text-center text-graphite [@media(max-height:440px)]:hidden">
                <PenLine className="mx-auto mb-3 size-6 text-signal" strokeWidth={1.6} aria-hidden />
                <p className="text-lg font-semibold text-ink">Start with a stroke</p>
                <p className="mt-1 text-sm">Draw on the canvas or choose another tool.</p>
              </div>
            )}

          <RemoteCursors cursors={sync.cursors} peers={sync.peers} viewport={viewport} />
          {!presenting && (
            <BoardOverlays
              sync={sync}
              elements={elements}
              viewport={viewport}
              canvasSize={canvasSize}
              role={role}
              selfId={selfId}
              isMember={isMember}
              commentsEnabled={commentsEnabled}
              canComment={canComment}
              comments={comments}
              suggestions={suggestions}
              text={text}
              getElement={getElement}
            />
          )}
        </div>

        <FileInputs
          boardFileRef={boardFileInput}
          imageRef={fileInput}
          onBoardFile={importBoardFile}
          onImages={addImages}
        />
        <ElementList
          elements={elements}
          selectedIds={selectedIds}
          onSelect={selectElement}
          open={outlineOpen && !presenting && !uiHidden}
          onOpenChange={setOutlineOpen}
        />
        <SelectionAnnouncer
          selected={selected}
          selectedCount={selectedIds.length}
          connectTo={connect.connectTo}
          connectIndex={connect.connectIndex}
          connectCount={connect.connectOptions.length}
          getElement={getElement}
        />

        {/* While presenting, only the board and the presenter's bar: everything else comes back after. */}
        {shownFrame && (
          <Presenter slides={slides} index={slides.indexOf(shownFrame)} onIndex={setSlide} onExit={stopPresenting} />
        )}
        {!presenting && uiHidden && <HiddenUiPill onShow={() => setUiHidden(false)} />}
        {!presenting && !uiHidden && (
          <EditorChrome
            store={store}
            sync={sync}
            board={board}
            setMeta={setMeta}
            user={user}
            local={local}
            role={role}
            readOnly={readOnly}
            suggesting={suggesting}
            student={student}
            isMember={isMember}
            canComment={canComment}
            commentsEnabled={commentsEnabled}
            canAddImages={canAddImages}
            tool={tool}
            onToolChange={changeTool}
            elements={elements}
            elementById={elementById}
            panelOpen={showInspector}
            onTogglePanel={inspector.toggle}
            inspectorId={inspector.id}
            styleButtonRef={inspector.button}
            outlineOpen={outlineOpen}
            onToggleOutline={() => setOutlineOpen((open) => !open)}
            imageInput={fileInput}
            boardFileInput={boardFileInput}
            setDialog={setDialog}
            classroom={classroom}
            classroomOn={classroomOn}
            myFrame={myFrame}
            canUndo={canUndo}
            canRedo={canRedo}
            viewport={viewport}
            vp={vp}
            others={others}
            comments={comments}
            suggestions={suggestions}
            linked={linked}
            presenting={slideshow}
            actions={actions}
            fullscreen={fullscreen}
            onToggleFullscreen={toggleFullscreen}
            onHideUi={() => setUiHidden(true)}
          />
        )}
      </div>

      {showInspector && (
        <StyleInspector
          id={inspector.id}
          onClose={inspector.close}
          store={store}
          panelType={panelType}
          tool={tool}
          style={style}
          setStyle={setStyle}
          selected={selected}
          selectedCount={selectedIds.length}
          zone={zone}
          actions={actions}
          cropping={croppingId !== null}
          onToggleCrop={() => picked.setCroppingId((id) => (id ? null : selectedId))}
          isMember={isMember}
          local={Boolean(local)}
          classroom={classroom}
        />
      )}

      {linked.replayOpen && !local && (
        <ReplayPlayer title={board.title} load={sync.loadReplay} onClose={linked.closeReplay} />
      )}
      <EditorDialogs
        dialog={dialog}
        onClose={() => setDialog(null)}
        store={store}
        board={board}
        setMeta={setMeta}
        role={role}
        user={user}
        local={Boolean(local)}
        readOnly={readOnly}
        student={student}
        canComment={canComment}
        linkedInvite={linked.linkedInvite}
        visibleArea={vp.visibleArea}
        actions={actions}
      />
    </div>
  );
}
