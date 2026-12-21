import clsx from "clsx";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Circle,
  Ellipsis,
  Eraser,
  Frame,
  Hand,
  ImagePlus,
  Keyboard,
  MessageSquarePlus,
  Minus,
  MousePointer2,
  Pencil,
  Shapes,
  Sigma,
  Sparkles,
  Square,
  StickyNote,
  Type,
  Vote,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { KeyboardEvent } from "react";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "../../../components/Menu";
import type { MenuTriggerProps } from "../../../components/Menu";
import { COMMENT_TOOL, NUMBERED_TOOLS, TOOLS } from "../constants/board";
import type { Tool, ToolId } from "../constants/board";

const ICONS: Record<ToolId, LucideIcon> = {
  comment: MessageSquarePlus,
  select: MousePointer2,
  hand: Hand,
  pen: Pencil,
  rectangle: Square,
  ellipse: Circle,
  arrow: ArrowUpRight,
  line: Minus,
  text: Type,
  sticky: StickyNote,
  frame: Frame,
  eraser: Eraser,
  vote: Vote,
};

const PRIMARY = [
  { id: "select", label: "Select" },
  { id: "hand", label: "Pan" },
  { id: "pen", label: "Pen" },
  { id: "text", label: "Text" },
  { id: "sticky", label: "Note" },
] as const;

const SHAPES = new Set<ToolId>(["rectangle", "ellipse", "arrow", "line", "frame"]);
const MENU_POSITION = "max-h-[min(22rem,45dvh)] overflow-y-auto md:top-full md:bottom-auto md:mt-2 md:mb-0";
const TOOL_BUTTON =
  "relative flex h-12 min-w-[2.375rem] shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg px-0.5 text-[11px] leading-4 font-semibold transition-colors max-md:w-full max-md:min-w-0 sm:min-w-14 sm:px-2";

function toolShortcuts(item: Tool) {
  const index = TOOLS.indexOf(item);
  return index >= 0 && index < NUMBERED_TOOLS ? [item.key.toUpperCase(), String(index + 1)] : [item.key.toUpperCase()];
}

function focusTool(event: KeyboardEvent<HTMLDivElement>) {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-drawing-tool]"));
  const at = buttons.indexOf(event.target as HTMLButtonElement);
  if (at === -1) return;
  event.preventDefault();
  const step = event.key === "ArrowLeft" ? -1 : 1;
  if (event.key === "Home") buttons[0].focus();
  else if (event.key === "End") buttons.at(-1)!.focus();
  else buttons[(at + step + buttons.length) % buttons.length].focus();
}

interface ToolbarProps {
  tool: ToolId;
  onToolChange: (tool: ToolId) => void;
  onAddImage?: (() => void) | undefined;
  onAddEquation?: (() => void) | undefined;
  onAiDraw?: (() => void) | undefined;
  onShortcuts: () => void;
  withComments?: boolean;
  withoutFrames?: boolean;
}

export function Toolbar({
  tool,
  onToolChange,
  onAddImage,
  onAddEquation,
  onAiDraw,
  onShortcuts,
  withComments = false,
  withoutFrames = false,
}: ToolbarProps) {
  const shapes = TOOLS.filter((item) => SHAPES.has(item.id) && !(withoutFrames && item.id === "frame"));
  const secondary = TOOLS.filter((item) => item.id === "eraser");
  if (withComments) secondary.push(COMMENT_TOOL);
  const actions = [
    { label: "Add image", icon: ImagePlus, key: "I", run: onAddImage },
    { label: "Add equation", icon: Sigma, run: onAddEquation },
    { label: "Draw with AI", icon: Sparkles, run: onAiDraw },
  ].filter((action) => action.run);

  const shape = shapes.find((item) => item.id === tool);
  const other = secondary.find((item) => item.id === tool);
  const shapeIcon = shape ? ICONS[shape.id] : Shapes;
  const moreIcon = other ? ICONS[other.id] : Ellipsis;
  const activeColor = (active: boolean) =>
    active ? "bg-accent text-on-accent shadow-sm" : "text-ink hover:bg-accent-soft hover:text-signal";

  return (
    <div
      role="toolbar"
      aria-label="Drawing tools"
      onKeyDown={focusTool}
      className="floating-panel flex items-center gap-0.5 rounded-[0.9rem] p-1 max-md:grid max-md:grid-cols-7 max-md:gap-0 max-md:rounded-t-none max-md:border-0 max-md:bg-transparent max-md:p-0.5 max-md:shadow-none max-md:*:min-w-0 max-[340px]:px-0 md:p-1.5"
    >
      {PRIMARY.map(({ id, label }) => {
        const item = TOOLS.find((candidate) => candidate.id === id)!;
        const Icon = ICONS[id];
        const shortcuts = toolShortcuts(item);
        const name = item.label + " (" + shortcuts.join(" or ") + ")";
        return (
          <button
            key={id}
            type="button"
            data-drawing-tool
            title={name}
            aria-label={name}
            aria-keyshortcuts={shortcuts.join(" ")}
            aria-pressed={tool === id}
            onClick={() => onToolChange(id)}
            className={clsx(TOOL_BUTTON, activeColor(tool === id))}
          >
            <Icon className="size-[17px]" strokeWidth={1.75} aria-hidden />
            {label}
          </button>
        );
      })}
      <Menu
        side="top"
        className={MENU_POSITION}
        trigger={(props) => (
          <ToolMenuButton
            label="Shapes"
            icon={shapeIcon}
            current={shape?.label}
            className={activeColor(Boolean(shape))}
            {...props}
          />
        )}
      >
        <MenuLabel>Draw a shape or connector</MenuLabel>
        {shapes.map((item) => (
          <ToolMenuItem key={item.id} item={item} active={tool === item.id} onSelect={() => onToolChange(item.id)} />
        ))}
      </Menu>
      <Menu
        side="top"
        className={MENU_POSITION}
        trigger={(props) => (
          <ToolMenuButton
            label="More"
            accessibleLabel="More drawing tools"
            icon={moreIcon}
            current={other?.label}
            className={activeColor(Boolean(other))}
            {...props}
          />
        )}
      >
        {secondary.map((item) => (
          <ToolMenuItem key={item.id} item={item} active={tool === item.id} onSelect={() => onToolChange(item.id)} />
        ))}
        {actions.length > 0 && <MenuSeparator />}
        {actions.map(({ label, icon, key, run }) => (
          <MenuItem key={label} icon={icon} onSelect={run} hint={key && <kbd>{key}</kbd>}>
            {label}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem icon={Keyboard} onSelect={onShortcuts} hint={<kbd>?</kbd>}>
          Keyboard shortcuts
        </MenuItem>
      </Menu>
    </div>
  );
}

interface ToolMenuButtonProps extends MenuTriggerProps {
  label: string;
  accessibleLabel?: string;
  icon: LucideIcon;
  current: string | undefined;
  className: string;
}

function ToolMenuButton({
  label,
  accessibleLabel = label,
  icon: Icon,
  current,
  className,
  ...props
}: ToolMenuButtonProps) {
  return (
    <button
      type="button"
      data-drawing-tool
      aria-label={accessibleLabel}
      aria-description={current ? current + " active" : undefined}
      title={current ?? accessibleLabel}
      className={clsx(TOOL_BUTTON, className)}
      {...props}
    >
      <Icon className="size-[17px]" strokeWidth={1.75} aria-hidden />
      <span className="flex items-center gap-0.5">
        {label}
        <ChevronDown className="hidden size-2.5 sm:block" aria-hidden />
      </span>
    </button>
  );
}

interface ToolMenuItemProps {
  item: Tool;
  active: boolean;
  onSelect: () => void;
}

function ToolMenuItem({ item, active, onSelect }: ToolMenuItemProps) {
  return (
    <MenuItem
      icon={ICONS[item.id]}
      onSelect={onSelect}
      hint={
        active ? (
          <Check className="size-4 text-signal" aria-label="Selected" />
        ) : (
          <kbd>{toolShortcuts(item).join(" / ")}</kbd>
        )
      }
    >
      {item.label}
    </MenuItem>
  );
}
