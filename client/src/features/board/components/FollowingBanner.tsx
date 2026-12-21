import { X } from "lucide-react";

export interface FollowingBannerProps {
  name: string;
  onStop: () => void;
}

export function FollowingBanner({ name, onStop }: FollowingBannerProps) {
  return (
    <button
      type="button"
      onClick={onStop}
      className="floating-panel flex h-9 max-w-full items-center gap-2 rounded-full pr-2 pl-4 text-sm transition-colors hover:bg-surface-2"
    >
      Following <strong className="truncate font-semibold">{name}</strong>
      <span className="grid size-5 shrink-0 place-items-center rounded-full bg-ink/8" aria-hidden>
        <X className="size-3" />
      </span>
      <span className="sr-only">Stop following</span>
    </button>
  );
}
