import {
  CloudCheck,
  Eye,
  EyeOff,
  HardDrive,
  LoaderCircle,
  MessageSquare,
  MessageSquarePlus,
  WifiOff,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button, ButtonLink } from "../../../components/Button";
import { errorMessage } from "../../../lib/api";

export interface ViewOnlyNoticeProps {
  signedIn: boolean;
  loginHref: string;
  commenting?: boolean;
  onToggleComment?: () => void;
  onRequestEdit?: () => Promise<void>;
}

export function ViewOnlyNotice({
  signedIn,
  loginHref,
  commenting,
  onToggleComment,
  onRequestEdit,
}: ViewOnlyNoticeProps) {
  const [request, setRequest] = useState<"sending" | "sent">();
  async function requestEdit() {
    setRequest("sending");
    try {
      await onRequestEdit!();
      setRequest("sent");
      toast.success("Request sent. You'll get a notification when the owner invites you.");
    } catch (error) {
      setRequest(undefined);
      toast.error(errorMessage(error));
    }
  }
  return (
    <div className="floating-panel flex min-h-12 max-w-full flex-wrap items-center justify-center gap-2 rounded-xl px-2 py-1.5 text-sm max-md:border-0 max-md:bg-transparent max-md:shadow-none sm:gap-3 sm:pr-2 sm:pl-4">
      <Eye className="size-4 shrink-0 text-graphite" aria-hidden />
      <span className="font-medium">View only</span>
      <span className="text-graphite max-lg:hidden">
        {signedIn ? "Ask the owner to invite you to edit" : "Log in if you've been invited to edit"}
      </span>
      {signedIn && onRequestEdit && (
        <Button size="sm" loading={request === "sending"} disabled={request === "sent"} onClick={requestEdit}>
          {request === "sent" ? "Requested" : "Request to edit"}
        </Button>
      )}
      {!signedIn && (
        <ButtonLink to={loginHref} size="sm">
          Log in
        </ButtonLink>
      )}
      {commenting !== undefined && (
        <Button
          variant={commenting ? "primary" : "secondary"}
          size="sm"
          icon={MessageSquare}
          aria-pressed={commenting}
          onClick={onToggleComment}
          title="Click the board where your comment should go"
        >
          Comment
        </Button>
      )}
    </div>
  );
}

export function SuggestingNotice() {
  return (
    <div className="floating-panel flex h-8 items-center gap-2 rounded-full px-3 text-xs">
      <MessageSquarePlus className="size-3.5 shrink-0 text-signal" aria-hidden />
      <span className="font-medium">Suggesting</span>
      <span className="text-graphite max-md:hidden">What you change goes to the owner to accept or reject</span>
    </div>
  );
}

export interface PrivateModeNoticeProps {
  by: string;
  hidden: boolean;
  onReveal?: () => void;
}

export function PrivateModeNotice({ by, hidden, onReveal }: PrivateModeNoticeProps) {
  return (
    <div className="floating-panel flex h-8 items-center gap-2 rounded-full px-3 text-xs">
      <EyeOff className="size-3.5 shrink-0 text-signal" aria-hidden />
      <span className="font-medium">Private mode</span>
      <span className="text-graphite max-md:hidden">
        {hidden
          ? `Only you see what you add until it's revealed (started by ${by})`
          : "The others' work is hidden until it's revealed"}
      </span>
      {onReveal && (
        <button type="button" onClick={onReveal} className="font-medium text-signal underline-offset-2 hover:underline">
          Reveal
        </button>
      )}
    </div>
  );
}

export interface SyncStatusProps {
  online: boolean;
  saving: boolean;
  readOnly: boolean;
  local: boolean;
  compact?: boolean;
  // Only a scratch board knows this: the browser had no room to keep it.
  unsaved?: boolean;
}

export function SyncStatus({ online, saving, readOnly, local, compact, unsaved }: SyncStatusProps) {
  let icon = <CloudCheck className="size-4 text-[#2f9e44]" aria-hidden />;
  let label = readOnly ? "Up to date" : "Saved";
  if (local && unsaved) {
    icon = <WifiOff className="size-4 text-danger" aria-hidden />;
    label = "Not saved: this browser is full";
  } else if (local) {
    icon = <HardDrive className="size-4 text-graphite" aria-hidden />;
    label = "Saved on this device";
  } else if (!online) {
    icon = <WifiOff className="size-4 text-danger" aria-hidden />;
    label = saving && !readOnly ? "Offline · edits pending" : "Reconnecting…";
  } else if (saving && !readOnly) {
    icon = <LoaderCircle className="size-4 animate-spin text-graphite" aria-hidden />;
    label = "Saving…";
  }
  // "Saving…" flashes on every 40 ms flush, so screen readers only hear the states that last.
  const working = label === "Saving…";
  const [announced, setAnnounced] = useState(label);
  if (!working && announced !== label) setAnnounced(label);
  return (
    <div
      className={
        compact
          ? "grid size-6 shrink-0 place-items-center"
          : "floating-panel flex h-10 items-center gap-2 rounded-xl px-3 text-sm text-graphite"
      }
      title={label}
    >
      {icon}
      {!compact && (
        <span className={local ? "text-xs sm:text-sm" : "max-sm:sr-only"} aria-hidden>
          {label}
        </span>
      )}
      <span role="status" className="sr-only">
        {announced}
      </span>
    </div>
  );
}
