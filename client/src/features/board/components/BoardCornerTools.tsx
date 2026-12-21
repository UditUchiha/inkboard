import clsx from "clsx";
import { EyeOff, GraduationCap, Keyboard } from "lucide-react";
import { IconButton } from "../../../components/Button";
import type { Role } from "../../../lib/api";
import { drawsOnBoard } from "../hooks/useBoardSync";
import type { BoardSync } from "../hooks/useBoardSync";
import { StartTimer } from "./BoardTimer";
import { SyncStatus } from "./StatusPanels";
import { StartVoting } from "./Voting";

export interface BoardCornerToolsProps {
  sync: BoardSync & { unsaved?: boolean };
  role: Role;
  local: boolean;
  readOnly: boolean;
  isMember: boolean;
  classroomOn: boolean;
  onStartClassroom: () => void;
  onShortcuts: () => void;
}

// Bottom right: save status, and the buttons that start a shared mode.
export function BoardCornerTools({
  sync,
  role,
  local,
  readOnly,
  isMember,
  classroomOn,
  onStartClassroom,
  onShortcuts,
}: BoardCornerToolsProps) {
  const canRun = !local && drawsOnBoard(role);
  const canManage = !local && isMember;
  const showTimer = canRun && !sync.timer;
  const showVoting = canRun && !sync.voting;
  const showClassroom = canManage && !classroomOn;
  const showPrivate = canManage && !sync.privateMode;
  const hasSessionTools = showTimer || showVoting || showClassroom || showPrivate;

  return (
    <div
      className={clsx(
        "flex items-center gap-2 md:absolute md:right-3 md:bottom-3",
        !hasSessionTools && "max-md:hidden",
      )}
    >
      <div className="max-md:hidden">
        <SyncStatus
          online={sync.online}
          saving={sync.saving}
          readOnly={readOnly}
          local={local}
          unsaved={sync.unsaved}
        />
      </div>
      <div className={clsx("floating-panel flex items-center rounded-xl p-1", !hasSessionTools && "max-md:hidden")}>
        {hasSessionTools && (
          <span className="hidden px-2 text-xs font-semibold text-graphite @min-[60rem]/editor:inline">
            Session tools
          </span>
        )}
        {showTimer && <StartTimer onStart={(seconds) => sync.controlTimer({ action: "start", seconds })} />}
        {showVoting && <StartVoting onStart={(votes) => sync.vote({ action: "start", votes })} />}
        {showClassroom && (
          <IconButton
            label="Classroom mode: each student draws only in a frame they claim"
            icon={GraduationCap}
            onClick={onStartClassroom}
          />
        )}
        {showPrivate && (
          <IconButton
            label="Private mode: hide what everyone adds until you reveal it"
            icon={EyeOff}
            onClick={() => sync.setPrivate(true)}
          />
        )}
        {hasSessionTools && <span className="mx-1 h-6 w-px bg-rule max-md:hidden" aria-hidden />}
        <IconButton label="Keyboard shortcuts" icon={Keyboard} className="max-md:hidden" onClick={onShortcuts} />
      </div>
    </div>
  );
}
