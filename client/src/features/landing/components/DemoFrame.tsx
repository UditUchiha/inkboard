import { PenLine, PencilRuler } from "lucide-react";
import type { ReactNode } from "react";

interface DemoFrameProps {
  children: ReactNode;
  action?: ReactNode;
}

export function DemoFrame({ children, action }: DemoFrameProps) {
  return (
    <figure className="min-w-0 rounded-[1.25rem] border border-rule bg-surface shadow-[0_18px_55px_-32px_color-mix(in_oklab,var(--signal)_45%,transparent)]">
      <div className="flex items-center justify-between gap-2 px-3 py-3 sm:px-4">
        <span className="flex items-center gap-2 text-sm font-semibold">
          <span className="grid size-7 place-items-center rounded-md bg-accent-soft text-signal">
            <PencilRuler className="size-3.5" aria-hidden />
          </span>
          Launch workshop
        </span>
        <span className="rounded-md bg-surface-2 px-2 py-1 text-xs font-medium text-graphite">Sample board</span>
      </div>
      <div className="border-y border-rule">{children}</div>
      <figcaption className="flex min-h-12 flex-wrap items-center justify-between gap-x-2 gap-y-1 px-3 py-2 text-sm text-graphite sm:px-4">
        <span className="inline-flex items-center gap-2">
          <PenLine className="size-4 shrink-0 text-signal" aria-hidden />
          Try drawing on the sample board
        </span>
        {action}
      </figcaption>
    </figure>
  );
}
