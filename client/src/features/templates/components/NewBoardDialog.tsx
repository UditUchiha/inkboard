import { FilePlus2, LoaderCircle, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { Button, IconButton } from "../../../components/Button";
import { Dialog } from "../../../components/Dialog";
import { api, errorMessage } from "../../../lib/api";
import type { CreateBoardInput, TemplateSummary } from "../../../lib/api";
import { BoardPreview } from "../../board/components/BoardPreview";
import { BUILTIN_TEMPLATES } from "../lib/builtin";
import type { BuiltinTemplate } from "../lib/builtin";

interface ChoiceProps {
  title: string;
  detail?: string;
  disabled?: boolean;
  onClick: () => void;
  children?: ReactNode;
  action?: ReactNode;
}

function Choice({ title, detail, disabled, onClick, children, action }: ChoiceProps) {
  return (
    <li className="group relative">
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className="flex h-full w-full flex-col overflow-hidden rounded-xl border border-rule bg-surface text-left transition-colors hover:border-signal/60 hover:bg-surface-2 focus-visible:border-signal disabled:opacity-60"
      >
        <span className="dot-paper block w-full border-b border-rule">{children}</span>
        <span className="block p-2.5 sm:p-3">
          <span className="block text-sm leading-tight font-bold wrap-anywhere">{title}</span>
          {detail && <span className="mt-1 block text-xs leading-snug text-graphite">{detail}</span>}
        </span>
      </button>
      {action}
    </li>
  );
}

interface BuiltinChoiceProps {
  template: BuiltinTemplate;
  disabled: boolean;
  onChoose: (input: CreateBoardInput) => void;
}

function BuiltinChoice({ template, disabled, onChoose }: BuiltinChoiceProps) {
  const elements = useMemo(() => template.build(), [template]);
  return (
    <Choice
      title={template.title}
      detail={template.detail}
      disabled={disabled}
      onClick={() => onChoose({ title: template.title, elements })}
    >
      <BoardPreview elements={elements} className="aspect-[16/10]" padding={10} />
    </Choice>
  );
}

interface NewBoardDialogProps {
  open: boolean;
  onClose: () => void;
  onCreate: (input: CreateBoardInput) => void;
  busy?: boolean;
}

export function NewBoardDialog({ open, onClose, onCreate, busy = false }: NewBoardDialogProps) {
  const [mine, setMine] = useState<TemplateSummary[] | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null); // the template Delete is waiting on a second click for
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    api
      .listTemplates()
      .then(({ templates }) => active && setMine(templates))
      .catch(() => active && setMine([]));
    return () => {
      active = false;
    };
  }, [open]);

  async function remove(template: TemplateSummary) {
    setDeletingId(template.id);
    try {
      await api.deleteTemplate(template.id);
      setMine((list) => list?.filter((item) => item.id !== template.id) ?? null);
      toast.success(`Deleted the “${template.title}” template`);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setDeletingId(null);
      setConfirmingId(null);
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title="New board" className="w-[min(46rem,calc(100vw-2rem))]">
      <button
        type="button"
        disabled={busy}
        onClick={() => onCreate({})}
        className="flex w-full items-center gap-3 rounded-xl border border-signal/25 bg-accent-soft px-3 py-2.5 text-left text-signal transition-colors hover:border-signal/60 disabled:opacity-60"
      >
        <span className="ink-panel grid size-10 shrink-0 place-items-center rounded-lg">
          {busy ? (
            <LoaderCircle className="size-5 motion-safe:animate-spin" aria-hidden />
          ) : (
            <FilePlus2 className="size-5" strokeWidth={1.7} aria-hidden />
          )}
        </span>
        <span className="font-bold">Blank board</span>
      </button>

      <h3 className="mt-6 mb-2.5 text-sm font-bold">Starter templates</h3>
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {BUILTIN_TEMPLATES.map((template) => (
          <BuiltinChoice key={template.id} template={template} disabled={busy} onChoose={onCreate} />
        ))}
      </ul>

      {mine && mine.length > 0 && (
        <>
          <h3 className="mt-6 mb-2.5 text-sm font-bold">Your templates</h3>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {mine.map((template) => (
              <Choice
                key={template.id}
                title={template.title}
                detail={`${template.elementCount} elements`}
                disabled={busy}
                onClick={() => onCreate({ templateId: template.id })}
                action={
                  confirmingId === template.id ? (
                    <span className="absolute top-1.5 right-1.5 flex gap-1 rounded-lg bg-surface/90 p-1 shadow-sm">
                      <Button variant="ghost" size="sm" autoFocus onClick={() => setConfirmingId(null)}>
                        Keep
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        loading={deletingId === template.id}
                        onClick={() => remove(template)}
                        aria-label={`Confirm deleting the ${template.title} template`}
                      >
                        Delete
                      </Button>
                    </span>
                  ) : (
                    <IconButton
                      label={`Delete the ${template.title} template`}
                      icon={Trash2}
                      size="sm"
                      onClick={() => setConfirmingId(template.id)}
                      className="absolute top-1.5 right-1.5 bg-surface/90 text-danger opacity-0 shadow-sm group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 [@media(pointer:coarse)]:opacity-100"
                    />
                  )
                }
              >
                <BoardPreview elements={template.preview ?? []} className="aspect-[16/10]" padding={10} />
              </Choice>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  );
}
