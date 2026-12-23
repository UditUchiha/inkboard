import type { Dispatch, RefObject, SetStateAction } from "react";
import type { AccountUser, BoardMeta } from "../../../lib/api";
import type { DialogName } from "../constants/editor";
import type { BoardAccess } from "../lib/access";
import type { BoardSync, Peer } from "../hooks/useBoardSync";
import type { CommentsUi } from "../hooks/useCommentsUi";
import type { EditorActions } from "../hooks/useEditorActions";
import type { EditorViewport } from "../hooks/useEditorViewport";
import type { LinkedPanels } from "../hooks/useLinkedPanels";
import type { Presenting } from "../hooks/usePresenting";
import type { SuggestionsUi } from "../hooks/useSuggestionsUi";
import { BoardActions } from "./BoardActions";
import { BoardHeader } from "./BoardHeader";
import { BoardMenu } from "./BoardMenu";
import { SyncStatus } from "./StatusPanels";

export interface EditorHeaderProps {
  sync: BoardSync & { unsaved?: boolean };
  board: BoardMeta;
  user: AccountUser | null;
  local: { onSave: () => void } | null;
  access: BoardAccess;
  isEmpty: boolean;
  others: Peer[];
  vp: EditorViewport;
  comments: CommentsUi;
  suggestions: SuggestionsUi;
  linked: LinkedPanels;
  slideshow: Presenting;
  actions: EditorActions;
  boardFileInput: RefObject<HTMLInputElement | null>;
  setDialog: Dispatch<SetStateAction<DialogName | null>>;
  onHideUi: () => void;
}

export function EditorHeader({
  sync,
  board,
  user,
  local,
  access,
  isEmpty,
  others,
  vp,
  comments,
  suggestions,
  linked,
  slideshow,
  actions,
  boardFileInput,
  setDialog,
  onHideUi,
}: EditorHeaderProps) {
  const { classroomActions, commands } = actions;
  const suggestionCount = suggestions.review.suggestions.length;

  return (
    <header className="absolute inset-x-0 top-0 z-30 flex h-14 items-center justify-between gap-1 border-b border-rule bg-surface px-2 max-md:h-[calc(3.5rem+env(safe-area-inset-top))] max-md:pt-[env(safe-area-inset-top)] max-md:pr-[max(.5rem,env(safe-area-inset-right))] max-md:pl-[max(.5rem,env(safe-area-inset-left))] md:gap-4 md:px-4">
      <BoardHeader
        board={board}
        user={user}
        local={access.local}
        readOnly={access.readOnly || access.suggesting}
        onRenamed={(updated) => sync.setMeta((current) => ({ ...current, ...updated }) as BoardMeta)}
      />
      <div className="md:hidden">
        <SyncStatus
          online={sync.online}
          saving={sync.saving}
          readOnly={access.readOnly}
          local={access.local}
          unsaved={sync.unsaved}
          compact
        />
      </div>
      <BoardActions
        people={others}
        followingId={vp.followingId}
        onFollow={vp.follow}
        user={user}
        local={local}
        guestVersion={classroomActions.guestVersion}
        socket={sync.socket}
        suggestionCount={suggestionCount}
        showSuggestionsButton={suggestionCount > 0 || board.linkAccess === "suggest"}
        suggestionsOpen={linked.suggestionsOpen}
        onToggleSuggestions={linked.toggleSuggestions}
        onShare={() => setDialog("share")}
      >
        <BoardMenu
          user={user}
          local={local}
          readOnly={!access.canImport}
          isMember={access.isMember}
          commentsEnabled={access.canComment}
          showComments={comments.showComments}
          isEmpty={isEmpty}
          canPresent={slideshow.slides.length > 0}
          onPresent={slideshow.startPresenting}
          canReplay={linked.canReplay}
          onReplay={() => linked.setReplayOpen(true)}
          onExport={commands.exportAs}
          onImportFile={() => boardFileInput.current?.click()}
          onImportMermaid={() => setDialog("mermaid")}
          onCopy={commands.makeCopy}
          onHistory={linked.openHistory}
          onTemplate={() => setDialog("template")}
          onToggleComments={() => comments.setShowComments((shown) => !shown)}
          onShortcuts={() => setDialog("shortcuts")}
          onHideUi={onHideUi}
          onClear={() => setDialog("clear")}
        />
      </BoardActions>
    </header>
  );
}
