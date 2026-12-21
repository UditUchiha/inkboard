import clsx from "clsx";
import { PenLine } from "lucide-react";
import { Link } from "react-router";
import { AvatarStack } from "../../../components/Avatar";
import { timeAgo } from "../../../lib/format";
import { useMinute } from "../../../hooks/useMinute";
import { BoardPreview } from "../../board/components/BoardPreview";
import { BoardMenu, RoleBadge, StarButton } from "./BoardParts";
import type { BoardActions } from "./BoardParts";
import { daysLeft, isMember, ROLES } from "../lib/sections";
import type { BoardSummary } from "../lib/sections";

function subtitle(board: BoardSummary, trashed: boolean) {
  if (trashed) {
    // A board in the trash has both dates; the list it came from is what `trashed` says.
    const left = daysLeft(board.purgeAt!);
    return `Deleted ${timeAgo(board.deletedAt!)} · ${left === 1 ? "1 day" : `${left} days`} left`;
  }
  if (board.role === "owner") return `Edited ${timeAgo(board.updatedAt)}`;
  return `${board.owner.name} · ${ROLES[board.role]?.label ?? "View only"}`;
}

interface BoardCardProps {
  board: BoardSummary;
  trashed?: boolean;
  actions: BoardActions;
  loadPreview: (board: BoardSummary) => void;
}

export function BoardCard({ board, trashed = false, actions, loadPreview }: BoardCardProps) {
  useMinute();
  const members = [board.owner, ...board.collaborators];
  return (
    <li className="group relative min-w-0 rounded-xl border border-rule bg-surface transition-colors hover:border-signal/45 focus-within:border-signal/55">
      <div className="dot-paper relative overflow-hidden rounded-t-xl border-b border-rule">
        <BoardPreview
          elements={board.preview ?? []}
          className={clsx("aspect-[8/5]", (trashed || board.archived) && "opacity-70")}
          padding={14}
          maxZoom={1.35}
          onVisible={board.preview ? undefined : () => loadPreview(board)}
        >
          {board.preview?.length === 0 && (
            <span className="absolute inset-0 grid place-content-center justify-items-center gap-2 text-xs text-graphite">
              <PenLine className="size-5 text-signal" strokeWidth={1.5} aria-hidden />
              Empty board
            </span>
          )}
        </BoardPreview>
        {!trashed && board.role !== "owner" && (
          <RoleBadge role={board.role} className="absolute bottom-2.5 left-2.5 border border-rule bg-surface" />
        )}
      </div>

      <div className="flex min-h-[4.5rem] items-center gap-1.5 px-3.5 py-3">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[15px] font-bold" title={board.title}>
            {trashed ? (
              board.title
            ) : (
              <Link
                to={`/board/${board.id}`}
                className="after:absolute after:inset-0 after:rounded-xl after:content-[''] group-hover:text-signal focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-signal"
              >
                {board.title}
              </Link>
            )}
          </h2>
          <p className="mt-0.5 truncate text-xs text-graphite">{subtitle(board, trashed)}</p>
        </div>
        {!trashed && members.length > 1 && isMember(board) && <AvatarStack people={members} size="xs" max={3} />}
        <div className="relative -mr-1 flex shrink-0 items-center gap-0.5">
          {!trashed && isMember(board) && <StarButton board={board} onToggle={actions.toggleStar} />}
          <BoardMenu board={board} trashed={trashed} actions={actions} />
        </div>
      </div>
    </li>
  );
}
