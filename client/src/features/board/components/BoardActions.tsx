import { MessageSquarePlus, Save, UserPlus } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../../components/Button";
import type { AccountUser } from "../../../lib/api";
import type { AppSocket } from "../../../providers/SocketProvider";
import type { Peer } from "../hooks/useBoardSync";
import { GuestIdentity } from "./GuestIdentity";
import { PresenceStack } from "./PresenceStack";

export interface BoardActionsProps {
  people: Peer[];
  followingId: string | null;
  onFollow: (socketId: string | null) => void;
  user: AccountUser | null;
  local: { onSave: () => void } | null;
  guestVersion: number;
  socket: AppSocket | null;
  suggestionCount: number;
  showSuggestionsButton: boolean;
  suggestionsOpen: boolean;
  onToggleSuggestions: () => void;
  onShare: () => void;
  // The board's "..." menu.
  children: ReactNode;
}

// Top right: people, share, menu.
export function BoardActions({
  people,
  followingId,
  onFollow,
  user,
  local,
  guestVersion,
  socket,
  suggestionCount,
  showSuggestionsButton,
  suggestionsOpen,
  onToggleSuggestions,
  onShare,
  children,
}: BoardActionsProps) {
  return (
    <div className="flex shrink-0 items-center gap-1 sm:gap-2">
      {people.length > 0 && <PresenceStack people={people} followingId={followingId} onFollow={onFollow} />}
      {!user && !local && <GuestIdentity key={guestVersion} socket={socket} />}
      {showSuggestionsButton && (
        <Button
          variant="secondary"
          icon={MessageSquarePlus}
          onClick={onToggleSuggestions}
          aria-pressed={suggestionsOpen}
          className="max-sm:px-3"
        >
          <span className="max-sm:sr-only">Suggestions</span>
          {suggestionCount > 0 && (
            <span className="rounded-full bg-accent px-1.5 text-xs leading-5 font-semibold text-on-accent">
              {suggestionCount}
            </span>
          )}
        </Button>
      )}
      {local ? (
        <Button
          icon={Save}
          onClick={local.onSave}
          aria-label="Save board"
          className="max-md:h-11 max-md:gap-1.5 max-md:px-2.5"
        >
          <span className="md:hidden">Save</span>
          <span className="hidden md:inline">Save board</span>
        </Button>
      ) : (
        <Button icon={UserPlus} onClick={onShare} className="max-sm:px-3">
          <span className="max-[400px]:sr-only">Share</span>
        </Button>
      )}
      {children}
    </div>
  );
}
