import { useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { toast } from "sonner";
import { Button, ButtonLink } from "../components/Button";
import { FullPageLoader, FullPageMessage, RequireAuth } from "../components/RouteGuards";
import { APP_NAME } from "../config";
import { BoardEditor } from "../features/board/components/BoardEditor";
import {
  captureScratch,
  currentScratch,
  requestScratchSave,
  scratchSaveRequested,
  useScratchBoard,
} from "../features/board/lib/sync/scratch";
import type { ScratchDraft } from "../features/board/lib/sync/scratch";
import { importScratch } from "../features/board/lib/sync/scratchImport";
import { useBoardSnapshot } from "../features/board/lib/sync/store";
import { editableExampleDraft } from "../features/landing/lib/editableExamples";
import { api, errorMessage } from "../lib/api";
import type { AccountUser } from "../lib/api";
import { useAuth } from "../providers/AuthProvider";
import { useSocket } from "../providers/SocketProvider";

// /draw is the no-account whiteboard, kept in this browser; signing up sends them back here and the drawing becomes
// their first board.

type CreatedBoard = { id: string };

interface ScratchEditorProps {
  draft: ScratchDraft | undefined;
  path: string;
  user: AccountUser | null;
  onSave?: () => void;
}

interface ImportScratchProps {
  draft: ScratchDraft | undefined;
  onKeep: () => void;
  created: RefObject<CreatedBoard | null>;
}

function ScratchEditor({ draft, path, user, onSave }: ScratchEditorProps) {
  const navigate = useNavigate();
  const { store, sync } = useScratchBoard(draft);
  const { elements } = useBoardSnapshot(store);
  const hadDrawing = useRef(false);
  const saveNotice = useRef<string | number | null>(null);
  const [restored] = useState(() => currentScratch(draft).elements.length > 0);

  useEffect(() => {
    document.title = `${draft?.initial.title ?? "Draw"} · ${APP_NAME}`;
    return () => {
      document.title = APP_NAME;
      if (saveNotice.current !== null) toast.dismiss(saveNotice.current);
    };
  }, [draft]);

  const save = () => {
    if (!draft && store.getElements().length === 0) {
      toast("Draw something first, then save it.");
      return;
    }
    if (draft) requestScratchSave(draft);
    if (onSave) onSave();
    else navigate(`/register?next=${encodeURIComponent(path)}`);
  };

  // Once, after the first mark: say where the drawing is and how to keep it.
  useEffect(() => {
    if (elements.length === 0 || hadDrawing.current || user) return;
    hadDrawing.current = true;
    if (restored) return;
    saveNotice.current = toast("Your board is saved in this browser.", {
      description: "Create a free account to keep it safe and share it.",
      action: { label: "Save board", onClick: save },
      duration: 8000,
    });
  });

  return (
    <BoardEditor
      store={store}
      sync={sync}
      user={user}
      local={{ onSave: save }}
      initialTool={draft ? "select" : "pen"}
    />
  );
}

// If importing fails the drawing is still here (`onKeep`), so nothing is lost. The page keeps `created` so an earlier
// try's board is filled in rather than remade.
function ImportScratch({ draft, onKeep, created }: ImportScratchProps) {
  const navigate = useNavigate();
  const socket = useSocket();
  const transfer = useRef<{ attempt: number; board: Promise<CreatedBoard>; clearIfCurrent: () => void } | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!socket) return; // a big drawing is partly uploaded over the socket
    const { scratch, clearIfCurrent } = captureScratch(draft);
    if (!draft && scratch.elements.length === 0) {
      navigate("/boards", { replace: true });
      return;
    }
    if (transfer.current?.attempt !== attempt) {
      transfer.current = {
        attempt,
        clearIfCurrent,
        board: importScratch({
          scratch,
          createBoard: api.createBoard,
          socket,
          created: created.current,
          onCreated: (board) => {
            created.current = board;
          },
        }),
      };
    }
    let active = true;
    const upload = transfer.current;
    void upload.board
      .then(({ id }) => {
        if (!active) return;
        upload.clearIfCurrent();
        if (!draft) toast.success("Your drawing is saved to your boards.");
        navigate(`/board/${id}`, { replace: true, state: draft ? { startInSelect: true } : undefined });
      })
      .catch((importError: unknown) => {
        if (active) setError(errorMessage(importError));
      });
    return () => {
      active = false;
    };
  }, [navigate, socket, attempt, created, draft]);

  if (error) {
    return (
      <FullPageMessage
        title="Your drawing couldn't be saved"
        action={
          <>
            <Button
              onClick={() => {
                setError("");
                setAttempt((count) => count + 1);
              }}
            >
              Try again
            </Button>
            <Button variant="secondary" onClick={onKeep}>
              Back to the drawing
            </Button>
            <ButtonLink to="/boards" variant="secondary">
              Go to your boards
            </ButtonLink>
          </>
        }
      >
        {error} Your drawing is still on this device.
      </FullPageMessage>
    );
  }
  return <FullPageLoader label={draft ? "Opening your editable board" : "Saving your drawing"} />;
}

interface DrawRouteProps {
  draft: ScratchDraft | undefined;
  path: string;
  openExample: boolean;
}

function DrawRoute({ draft, path, openExample }: DrawRouteProps) {
  const { status, user } = useAuth();
  const [copy, setCopy] = useState(() => !draft || openExample || scratchSaveRequested(draft));
  const created = useRef<CreatedBoard | null>(null);
  if (status === "authenticated" && copy) {
    return <ImportScratch draft={draft} onKeep={() => setCopy(false)} created={created} />;
  }
  if (status === "anonymous" || status === "authenticated") {
    return <ScratchEditor draft={draft} path={path} user={user} onSave={user ? () => setCopy(true) : undefined} />;
  }
  return <Navigate to="/" replace />;
}

export default function DrawPage() {
  const { pathname, search, state } = useLocation();
  const draft = useMemo(() => editableExampleDraft(search), [search]);
  if (draft === null) {
    return (
      <FullPageMessage
        title="This board example isn’t available"
        action={<ButtonLink to="/#examples">Browse examples</ButtonLink>}
      >
        Choose an example to start with an editable board.
      </FullPageMessage>
    );
  }
  return (
    <RequireAuth optional>
      <DrawRoute
        key={draft?.id ?? "blank"}
        draft={draft}
        path={pathname + search}
        openExample={state?.openExample === true}
      />
    </RequireAuth>
  );
}
