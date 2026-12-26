import clsx from "clsx";
import { Check, Code, Globe, Link2, Lock, MessageSquarePlus, Pencil } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useState } from "react";
import type { FormEvent } from "react";
import { toast } from "sonner";
import { Avatar } from "../../../components/Avatar";
import { Button } from "../../../components/Button";
import { Dialog } from "../../../components/Dialog";
import { TextField } from "../../../components/Field";
import { api, errorMessage } from "../../../lib/api";
import type { BoardMeta, LinkAccess, Person, Role } from "../../../lib/api";
import { embedCode } from "../lib/files/embed";
import { LinkLockSettings } from "./LinkLockSettings";

type LinkOption = { value: LinkAccess; icon: LucideIcon; title: string; detail: string };

const LINK_OPTIONS: LinkOption[] = [
  {
    value: "restricted",
    icon: Lock,
    title: "Restricted",
    detail: "Only people you invite can open the link.",
  },
  {
    value: "view",
    icon: Globe,
    title: "Anyone with the link can view",
    detail: "No account needed. Only invited people can edit.",
  },
  {
    value: "suggest",
    icon: MessageSquarePlus,
    title: "Anyone with the link can suggest",
    detail: "No account needed. What they add, change or delete is a suggestion you and your editors accept or reject.",
  },
  {
    value: "edit",
    icon: Pencil,
    title: "Anyone with the link can edit",
    detail: "No account needed. Guests draw under a name they choose. Only invited people see version history.",
  },
];

const LINK_TOASTS: Record<LinkAccess, string> = {
  restricted: "Only invited people can open the link",
  view: "Anyone with the link can now view",
  suggest: "Anyone with the link can now suggest changes",
  edit: "Anyone with the link can now edit",
};

const DESCRIPTIONS: Record<Role, string> = {
  owner: "Invite people to draw with you, and choose what anyone with the link can do.",
  editor: "People you invite can draw, rename the board and see everyone's cursors.",
  contributor: "The link lets you draw on this board. Only people the owner invites can see who has access.",
  suggester: "The link lets you suggest changes, which the owner and editors accept or reject.",
  viewer: "You can view this board. Only people the owner invites can make changes.",
};

interface ShareDialogProps {
  open: boolean;
  onClose: () => void;
  board: BoardMeta;
  role: Role;
  currentUser: Person | null;
  initialEmail?: string;
  onBoardChange: (updated: BoardMeta) => void;
  onLeft: () => void;
}

export function ShareDialog({
  open,
  onClose,
  board,
  role,
  currentUser,
  initialEmail = "",
  onBoardChange,
  onLeft,
}: ShareDialogProps) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [inviting, setInviting] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null); // who Remove / Leave is waiting on a second click for
  const [savingAccess, setSavingAccess] = useState(false);
  const [copied, setCopied] = useState<"link" | "embed" | null>(null);

  const [shown, setShown] = useState({ open, initialEmail });
  if (shown.open !== open || shown.initialEmail !== initialEmail) {
    setShown({ open, initialEmail });
    if (open) {
      setEmail(initialEmail);
      setError("");
      setConfirmingId(null);
    }
  }

  const isOwner = role === "owner";
  const isViewer = role !== "owner" && role !== "editor"; // viewers and edit-link contributors
  const linkAccess = board.linkAccess ?? "restricted";
  const members = [{ ...board.owner, role: "Owner" }, ...board.collaborators.map((c) => ({ ...c, role: "Editor" }))];

  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setInviting(true);
    try {
      const { board: updated } = await api.inviteCollaborator(board.id, email.trim());
      onBoardChange(updated);
      toast.success(`Invited ${email.trim()}`);
      setEmail("");
    } catch (inviteError) {
      setError(errorMessage(inviteError));
    } finally {
      setInviting(false);
    }
  }

  async function remove(member: Person) {
    const leaving = member.id === currentUser?.id;
    setRemovingId(member.id);
    try {
      const { board: updated } = await api.removeCollaborator(board.id, leaving ? "me" : member.id);
      if (leaving) {
        onLeft();
        return;
      }
      onBoardChange(updated);
      toast.success(`Removed ${member.name}`);
    } catch (removeError) {
      toast.error(errorMessage(removeError));
    } finally {
      setRemovingId(null);
      setConfirmingId(null);
    }
  }

  async function changeLinkAccess(next: LinkAccess) {
    if (next === linkAccess) return;
    setSavingAccess(true);
    try {
      const { board: updated } = await api.setLinkAccess(board.id, next);
      onBoardChange(updated);
      toast.success(LINK_TOASTS[next]);
    } catch (accessError) {
      toast.error(errorMessage(accessError));
    } finally {
      setSavingAccess(false);
    }
  }

  async function copy(text: string, which: "link" | "embed") {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(which);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      toast.error(
        which === "link"
          ? "Couldn't copy the link. Copy it from the address bar instead."
          : "Couldn't copy the embed code.",
      );
    }
  }
  function copyLink() {
    // Without ?thread=, which only makes sense to whoever had that comment open.
    const link = new URL(window.location.href);
    link.searchParams.delete("thread");
    return copy(link.href, "link");
  }

  // The assertion: the link access is one of the options.
  const current = LINK_OPTIONS.find((option) => option.value === linkAccess)!;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Share this board"
      description={DESCRIPTIONS[role] ?? DESCRIPTIONS.viewer}
    >
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rule bg-surface-2 p-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent-soft text-signal">
            <current.icon className="size-4" aria-hidden />
          </span>
          <div>
            <p className="text-sm font-semibold">Board link</p>
            <p className="text-xs text-graphite">{current.title}</p>
          </div>
        </div>
        <Button size="sm" icon={copied === "link" ? Check : Link2} onClick={copyLink}>
          {copied === "link" ? "Link copied" : "Copy link"}
        </Button>
      </div>
      {isOwner && (
        <form onSubmit={invite} className="flex items-start gap-2">
          <TextField
            label="Invite to edit"
            type="email"
            placeholder="teammate@example.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            error={error}
            required
            className="flex-1"
          />
          <Button type="submit" loading={inviting} className="mt-[1.6875rem] h-11">
            Invite
          </Button>
        </form>
      )}

      {!isViewer && (
        <div className={isOwner ? "mt-6" : ""}>
          <h3 className="text-sm font-semibold">People with access</h3>
          <ul className="mt-2 divide-y divide-rule">
            {members.map((member) => {
              const isYou = member.id === currentUser?.id;
              const canRemove = member.role !== "Owner" && (isOwner || isYou);
              return (
                <li key={member.id} className="flex items-center gap-3 py-2.5">
                  <Avatar id={member.id} name={member.name} color={member.color} src={member.avatarUrl} size="md" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {member.name}
                      {isYou && <span className="font-normal text-graphite"> (you)</span>}
                    </p>
                    <p className="truncate text-sm text-graphite">{member.email}</p>
                  </div>
                  {canRemove && confirmingId === member.id ? (
                    <span className="flex items-center gap-1">
                      <Button variant="ghost" size="sm" autoFocus onClick={() => setConfirmingId(null)}>
                        Cancel
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        loading={removingId === member.id}
                        onClick={() => remove(member)}
                        aria-label={isYou ? "Confirm leaving this board" : `Confirm removing ${member.name}`}
                      >
                        {isYou ? "Leave" : "Remove"}
                      </Button>
                    </span>
                  ) : canRemove ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setConfirmingId(member.id)}
                      className="text-danger"
                    >
                      {isYou ? "Leave" : "Remove"}
                    </Button>
                  ) : (
                    <span className="text-sm text-graphite">{member.role}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {isOwner ? (
        <fieldset disabled={savingAccess} className="mt-6">
          <legend className="text-sm font-semibold">Link access</legend>
          <div className="mt-2 grid gap-2">
            {LINK_OPTIONS.map(({ value, icon: Icon, title, detail }) => (
              <label
                key={value}
                className={clsx(
                  "flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors has-focus-visible:ring-3 has-focus-visible:ring-signal/20 has-disabled:cursor-wait has-disabled:opacity-70",
                  linkAccess === value ? "border-signal bg-signal/5" : "border-rule hover:border-graphite/60",
                )}
              >
                <input
                  type="radio"
                  name="link-access"
                  value={value}
                  checked={linkAccess === value}
                  onChange={() => changeLinkAccess(value)}
                  className="sr-only"
                />
                <Icon className="mt-0.5 size-4 shrink-0 text-graphite" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{title}</span>
                  <span className="block text-sm text-graphite">{detail}</span>
                </span>
                {linkAccess === value && <Check className="mt-0.5 size-4 shrink-0 text-signal" aria-hidden />}
              </label>
            ))}
          </div>
          {linkAccess !== "restricted" && (
            <details className="mt-3 rounded-lg border border-rule px-3 py-2.5">
              <summary className="cursor-pointer rounded-sm text-sm font-semibold">
                Password, expiration and locking
                {(board.linkPassword || board.linkExpiresAt || board.linkLocked > 0) && (
                  <span className="ml-2 text-xs font-medium text-signal">Set</span>
                )}
              </summary>
              <LinkLockSettings board={board} onBoardChange={onBoardChange} />
            </details>
          )}
        </fieldset>
      ) : (
        !isViewer && (
          <p className="mt-5 flex items-center gap-2 text-sm text-graphite">
            <current.icon className="size-4 shrink-0" aria-hidden />
            {current.detail}
          </p>
        )
      )}

      {linkAccess !== "restricted" && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-4">
          <p className="text-sm text-graphite">Embed the live board on a website.</p>
          <Button
            variant="secondary"
            size="sm"
            icon={copied === "embed" ? Check : Code}
            onClick={() => copy(embedCode(window.location.origin, board), "embed")}
          >
            {copied === "embed" ? "Copied" : "Copy embed code"}
          </Button>
        </div>
      )}
    </Dialog>
  );
}
