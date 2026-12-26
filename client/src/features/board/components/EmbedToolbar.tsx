import clsx from "clsx";
import { Eraser, Hand, MessageCircle, Pencil, Undo2 } from "lucide-react";
import { IconButton } from "../../../components/Button";
import { PEN_SIZES, STROKE_COLORS } from "../constants/board";
import type { Style, ToolId } from "../constants/board";
import { useBoardSnapshot } from "../lib/sync/store";
import type { BoardStore } from "../lib/sync/store";
import { Swatch } from "./PanelControls";

const TOOLS = [
  { id: "pen", label: "Draw", icon: Pencil },
  { id: "eraser", label: "Erase what you drew", icon: Eraser },
  { id: "text", label: "Speech bubble", icon: MessageCircle },
  { id: "hand", label: "Move around", icon: Hand },
] as const;
const COLORS = STROKE_COLORS.filter(({ name }) => ["Ink", "Red", "Green", "Blue"].includes(name));
const PENS = PEN_SIZES.filter(({ name }) => name === "Fine" || name === "Thick");

interface EmbedToolbarProps {
  store: BoardStore;
  tool: ToolId;
  onTool: (tool: ToolId) => void;
  style: Style;
  onStyle: (style: Style) => void;
}

export function EmbedToolbar({ store, tool, onTool, style, onStyle }: EmbedToolbarProps) {
  const { canUndo } = useBoardSnapshot(store);
  const choose = (change: Partial<Style>) => {
    onStyle({ ...style, ...change });
    if (tool !== "text") onTool("pen");
  };
  return (
    <>
      <div role="group" aria-label="Pen" className="floating-panel flex items-center gap-2 rounded-xl px-2 py-1">
        {COLORS.map(({ name, value }) => (
          <Swatch
            key={name}
            name={name}
            color={value}
            selected={style.stroke === value}
            onClick={() => choose({ stroke: value })}
          />
        ))}
        {PENS.map(({ name, value }) => (
          <button
            key={name}
            type="button"
            aria-label={`${name} pen`}
            title={`${name} pen`}
            aria-pressed={style.penSize === value}
            onClick={() => choose({ penSize: value })}
            className={clsx(
              "grid size-8 place-items-center rounded-lg",
              style.penSize === value ? "bg-accent-soft text-signal" : "hover:bg-ink/6",
            )}
          >
            <span className="w-4 rounded-full bg-current" style={{ height: value / 2 }} />
          </button>
        ))}
      </div>
      <div role="toolbar" aria-label="Drawing tools" className="floating-panel flex gap-1 rounded-xl p-1">
        {TOOLS.map(({ id, label, icon }) => (
          <IconButton
            key={id}
            label={label}
            icon={icon}
            active={tool === id}
            aria-pressed={tool === id}
            onClick={() => onTool(id)}
            size="sm"
          />
        ))}
        <IconButton label="Undo" icon={Undo2} disabled={!canUndo} onClick={store.undo} size="sm" />
      </div>
    </>
  );
}
