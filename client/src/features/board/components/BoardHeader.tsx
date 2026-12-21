import { ChevronRight } from "lucide-react";
import { useCallback } from "react";
import { Link } from "react-router";
import { LogoMark } from "../../../components/Logo";
import { api } from "../../../lib/api";
import type { AccountUser, BoardMeta } from "../../../lib/api";
import { BoardTitle } from "./BoardTitle";
import type { RenamedBoard } from "./BoardTitle";

export interface BoardHeaderProps {
  board: BoardMeta;
  user: AccountUser | null;
  local: boolean;
  readOnly: boolean;
  onRenamed: (updated: RenamedBoard) => void;
}

export function BoardHeader({ board, user, local, readOnly, onRenamed }: BoardHeaderProps) {
  const renameBoard = useCallback(
    async (title: string): Promise<RenamedBoard> =>
      local ? { title } : (await api.renameBoard(board.id, title)).board,
    [local, board.id],
  );

  return (
    <div className="flex min-w-0 flex-1 items-center gap-0.5 sm:gap-2">
      <Link
        to={user ? "/boards" : "/"}
        title={user ? "All boards" : "Home"}
        aria-label={user ? "All boards" : "Home"}
        className="flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg px-2 text-sm font-semibold text-graphite transition-colors hover:bg-accent-soft hover:text-signal max-md:size-11"
      >
        <LogoMark className="size-6" />
        <span className="hidden md:inline">{user ? "Boards" : "Home"}</span>
      </Link>
      <ChevronRight className="hidden size-4 shrink-0 text-graphite/65 md:block" aria-hidden />
      <BoardTitle board={board} rename={renameBoard} readOnly={readOnly} onRenamed={onRenamed} />
    </div>
  );
}
