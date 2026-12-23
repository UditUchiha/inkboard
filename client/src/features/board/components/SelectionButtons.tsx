import { CopyPlus, Trash2 } from "lucide-react";

interface SelectionButtonsProps {
  onDuplicate: () => void;
  onDelete: () => void;
}

export function SelectionButtons({ onDuplicate, onDelete }: SelectionButtonsProps) {
  return (
    <div className="flex gap-2">
      <button
        type="button"
        onClick={onDuplicate}
        className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border border-rule text-xs font-medium hover:bg-surface-2"
      >
        <CopyPlus className="size-3.5" aria-hidden /> Duplicate
      </button>
      <button
        type="button"
        onClick={onDelete}
        className="flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border border-rule text-xs font-medium text-danger hover:bg-surface-2"
      >
        <Trash2 className="size-3.5" aria-hidden /> Delete
      </button>
    </div>
  );
}
