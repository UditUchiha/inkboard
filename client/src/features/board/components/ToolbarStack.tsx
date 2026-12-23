import type { Element as BoardElement } from "@inkboard/shared/types";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { useLocation } from "react-router";
import { api } from "../../../lib/api";
import type { AccountUser } from "../../../lib/api";
import type { ToolId } from "../constants/board";
import type { DialogName } from "../constants/editor";
import type { BoardAccess } from "../lib/access";
import { isFrame } from "../lib/elements/elements";
import type { BoardStore } from "../lib/sync/store";
import type { BoardSync, Peer } from "../hooks/useBoardSync";
import { drawsOnBoard } from "../hooks/useBoardSync";
import type { ClassroomZone } from "../hooks/useClassroomZone";
import type { EditorActions } from "../hooks/useEditorActions";
import type { EditorViewport } from "../hooks/useEditorViewport";
import type { StyleInspectorState } from "../hooks/useStyleInspector";
import { BoardCornerTools } from "./BoardCornerTools";
import { BoardTimer } from "./BoardTimer";
import { ClassroomNotice } from "./ClassroomPanels";
import { FollowingBanner } from "./FollowingBanner";
import { PrivateModeNotice, SuggestingNotice, ViewOnlyNotice } from "./StatusPanels";
import { Toolbar } from "./Toolbar";
import { ViewControls } from "./ViewControls";
import { VotingBar } from "./Voting";

export interface ToolbarStackProps {
  store: BoardStore;
  sync: BoardSync & { unsaved?: boolean };
  boardId: string;
  user: AccountUser | null;
  access: BoardAccess;
  classroomZone: ClassroomZone;
  tool: ToolId;
  onToolChange: (tool: ToolId) => void;
  elements: BoardElement[];
  elementById: ReadonlyMap<string, BoardElement>;
  others: Peer[];
  vp: EditorViewport;
  inspector: StyleInspectorState;
  outlineOpen: boolean;
  onToggleOutline: () => void;
  actions: EditorActions;
  imageInput: RefObject<HTMLInputElement | null>;
  setDialog: Dispatch<SetStateAction<DialogName | null>>;
}

// Tools: top centre on wide screens, bottom on phones.
export function ToolbarStack({
  store,
  sync,
  boardId,
  user,
  access,
  classroomZone,
  tool,
  onToolChange,
  elements,
  elementById,
  others,
  vp,
  inspector,
  outlineOpen,
  onToggleOutline,
  actions,
  imageInput,
  setDialog,
}: ToolbarStackProps) {
  const { role, local, readOnly, suggesting, student, isMember, canComment } = access;
  const { classroom, classroomOn, myFrame } = classroomZone;
  const { insertions, classroomActions } = actions;
  const followed = others.find((person) => person.socketId === vp.followingId);
  const showShortcuts = () => setDialog("shortcuts");
  const location = useLocation();

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-[max(.5rem,var(--editor-safe-bottom,env(safe-area-inset-bottom)))] z-10 flex flex-col-reverse items-center gap-1.5 px-2 *:pointer-events-auto max-[340px]:px-1 md:inset-y-0 md:flex-col md:gap-2 md:px-3 md:pt-17">
      <div className="floating-panel w-full max-w-96 rounded-2xl max-md:flex max-md:flex-col md:contents">
        {readOnly ? (
          <ViewOnlyNotice
            signedIn={Boolean(user)}
            loginHref={`/login?next=${encodeURIComponent(location.pathname + location.search)}`}
            commenting={canComment ? tool === "comment" : undefined}
            onToggleComment={() => onToolChange(tool === "comment" ? "hand" : "comment")}
            onRequestEdit={user && !local ? () => api.requestAccess(boardId) : undefined}
          />
        ) : (
          <Toolbar
            tool={tool}
            onToolChange={onToolChange}
            onAddImage={access.canAddImages ? () => imageInput.current?.click() : undefined}
            onAddEquation={insertions.addEquation}
            onAiDraw={student ? undefined : () => setDialog("ai")}
            onShortcuts={showShortcuts}
            withComments={canComment}
            withoutFrames={student}
          />
        )}
        <ViewControls
          store={store}
          readOnly={readOnly}
          vp={vp}
          inspector={inspector}
          outlineOpen={outlineOpen}
          onToggleOutline={onToggleOutline}
        />
      </div>
      {classroomOn && isMember && (
        <ClassroomNotice
          teacher
          claimed={classroom!.claims.filter((claim) => elementById.get(claim.frameId)).length}
          frames={elements.filter(isFrame).length}
          onEnd={() => void sync.changeClassroom({ action: "stop" })}
        />
      )}
      {student && (
        <ClassroomNotice
          teacher={false}
          frameName={myFrame ? myFrame.name || "Untitled frame" : null}
          onGoTo={classroomActions.goToMyFrame}
        />
      )}
      {sync.privateMode ? (
        <PrivateModeNotice
          by={sync.privateMode.by}
          hidden={suggesting}
          onReveal={sync.privateMode.canEnd ? () => sync.setPrivate(false) : undefined}
        />
      ) : (
        suggesting && <SuggestingNotice />
      )}
      {!local && <BoardTimer timer={sync.timer} canControl={drawsOnBoard(role)} onControl={sync.controlTimer} />}
      {sync.voting && (
        <VotingBar
          voting={sync.voting}
          canRun={drawsOnBoard(role)}
          voteToolOn={tool === "vote"}
          onVoteTool={() => onToolChange("vote")}
          onEnd={() => sync.vote({ action: "end" })}
          onClear={() => sync.vote({ action: "clear" })}
        />
      )}
      {followed && <FollowingBanner name={followed.name} onStop={vp.stopFollowing} />}
      <BoardCornerTools
        sync={sync}
        access={access}
        classroomOn={classroomOn}
        onStartClassroom={() => void classroomActions.startClassroom()}
        onShortcuts={showShortcuts}
      />
    </div>
  );
}
