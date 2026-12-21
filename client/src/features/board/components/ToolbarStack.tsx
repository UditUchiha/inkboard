import type { Element as BoardElement } from "@inkboard/shared/types";
import type { ReactNode } from "react";
import { useLocation } from "react-router";
import { api } from "../../../lib/api";
import type { AccountUser, Role } from "../../../lib/api";
import type { ToolId } from "../constants/board";
import { isFrame } from "../lib/elements/elements";
import type { BoardSync } from "../hooks/useBoardSync";
import { drawsOnBoard } from "../hooks/useBoardSync";
import { BoardTimer } from "./BoardTimer";
import { ClassroomNotice } from "./ClassroomPanels";
import { PrivateModeNotice, SuggestingNotice, ViewOnlyNotice } from "./StatusPanels";
import { Toolbar } from "./Toolbar";
import { VotingBar } from "./Voting";

export interface ToolbarStackProps {
  sync: BoardSync;
  boardId: string;
  user: AccountUser | null;
  role: Role;
  local: boolean;
  tool: ToolId;
  onToolChange: (tool: ToolId) => void;
  readOnly: boolean;
  suggesting: boolean;
  student: boolean;
  isMember: boolean;
  canComment: boolean;
  onAddImage?: (() => void) | undefined;
  onAddEquation: () => void;
  onAiDraw?: (() => void) | undefined;
  onShortcuts: () => void;
  elements: BoardElement[];
  elementById: ReadonlyMap<string, BoardElement>;
  classroom: BoardSync["classroom"];
  classroomOn: boolean;
  myFrameName: string | null;
  onGoToMyFrame: () => void;
  controls: ReactNode;
  children?: ReactNode;
}

// Tools: top centre on wide screens, bottom on phones.
export function ToolbarStack({
  sync,
  boardId,
  user,
  role,
  local,
  tool,
  onToolChange,
  readOnly,
  suggesting,
  student,
  isMember,
  canComment,
  onAddImage,
  onAddEquation,
  onAiDraw,
  onShortcuts,
  elements,
  elementById,
  classroom,
  classroomOn,
  myFrameName,
  onGoToMyFrame,
  controls,
  children,
}: ToolbarStackProps) {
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
            onAddImage={onAddImage}
            onAddEquation={onAddEquation}
            onAiDraw={onAiDraw}
            onShortcuts={onShortcuts}
            withComments={canComment}
            withoutFrames={student}
          />
        )}
        {controls}
      </div>
      {classroomOn && isMember && (
        <ClassroomNotice
          teacher
          claimed={classroom!.claims.filter((claim) => elementById.get(claim.frameId)).length}
          frames={elements.filter(isFrame).length}
          onEnd={() => void sync.changeClassroom({ action: "stop" })}
        />
      )}
      {student && <ClassroomNotice teacher={false} frameName={myFrameName} onGoTo={onGoToMyFrame} />}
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
      {children}
    </div>
  );
}
