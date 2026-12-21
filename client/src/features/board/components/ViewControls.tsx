import clsx from "clsx";
import {
  Fullscreen,
  ListTree,
  Maximize,
  Minus,
  Plus,
  Redo2,
  RotateCcw,
  Shrink,
  SlidersHorizontal,
  Undo2,
} from "lucide-react";
import { IconButton } from "../../../components/Button";
import { Menu, MenuItem } from "../../../components/Menu";
import type { RefObject } from "react";
import type { BoardStore } from "../lib/sync/store";

export interface ViewControlsProps {
  store: BoardStore;
  readOnly: boolean;
  canUndo: boolean;
  canRedo: boolean;
  zoom: number;
  canFit: boolean;
  onZoomBy: (factor: number) => void;
  onResetZoom: () => void;
  onFit: () => void;
  showStyleButton: boolean;
  styleOpen: boolean;
  onToggleStyle: () => void;
  inspectorId: string;
  styleButtonRef: RefObject<HTMLButtonElement | null>;
  outlineOpen: boolean;
  onToggleOutline: () => void;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
}

export function ViewControls({
  store,
  readOnly,
  canUndo,
  canRedo,
  zoom,
  canFit,
  onZoomBy,
  onResetZoom,
  onFit,
  showStyleButton,
  styleOpen,
  onToggleStyle,
  inspectorId,
  styleButtonRef,
  outlineOpen,
  onToggleOutline,
  fullscreen,
  onToggleFullscreen,
}: ViewControlsProps) {
  return (
    <div className="absolute bottom-[4.25rem] left-3 flex items-center gap-2 md:bottom-3">
      {!readOnly && (
        <div className="floating-panel flex items-center rounded-xl p-1">
          <IconButton label="Undo" icon={Undo2} onClick={store.undo} disabled={!canUndo} />
          <IconButton label="Redo" icon={Redo2} onClick={store.redo} disabled={!canRedo} />
        </div>
      )}
      <div className="floating-panel hidden items-center rounded-xl p-1 @min-[56rem]/editor:flex">
        <IconButton label="Zoom out" icon={Minus} onClick={() => onZoomBy(0.8)} />
        <button
          type="button"
          onClick={onResetZoom}
          title="Reset zoom"
          className="h-10 min-w-14 rounded-lg px-1 text-sm font-medium tabular-nums transition-colors hover:bg-ink/6"
        >
          {Math.round(zoom * 100)}%
        </button>
        <IconButton label="Zoom in" icon={Plus} onClick={() => onZoomBy(1.25)} />
        <IconButton label="Fit drawing to screen" icon={Maximize} onClick={onFit} disabled={!canFit} />
        <IconButton
          label={fullscreen ? "Exit full screen" : "Full screen"}
          icon={fullscreen ? Shrink : Fullscreen}
          active={fullscreen}
          onClick={onToggleFullscreen}
        />
      </div>
      <div className="floating-panel rounded-xl p-1 @min-[56rem]/editor:hidden">
        <Menu
          side="top"
          align="start"
          trigger={(props) => (
            <button
              type="button"
              aria-label="Zoom and view options"
              className="h-10 rounded-lg px-2 text-xs font-semibold tabular-nums hover:bg-ink/6"
              {...props}
            >
              {Math.round(zoom * 100)}%
            </button>
          )}
        >
          <MenuItem icon={Plus} onSelect={() => onZoomBy(1.25)}>
            Zoom in
          </MenuItem>
          <MenuItem icon={Minus} onSelect={() => onZoomBy(0.8)}>
            Zoom out
          </MenuItem>
          <MenuItem icon={RotateCcw} onSelect={onResetZoom}>
            Reset zoom
          </MenuItem>
          <MenuItem icon={Maximize} onSelect={onFit} disabled={!canFit}>
            Fit drawing to screen
          </MenuItem>
          <MenuItem icon={fullscreen ? Shrink : Fullscreen} onSelect={onToggleFullscreen}>
            {fullscreen ? "Exit full screen" : "Full screen"}
          </MenuItem>
        </Menu>
      </div>
      <div className="floating-panel rounded-xl p-1">
        <IconButton label="Board outline" icon={ListTree} active={outlineOpen} onClick={onToggleOutline} />
      </div>
      {showStyleButton && (
        <div className="floating-panel rounded-xl p-1">
          <button
            ref={styleButtonRef}
            type="button"
            aria-expanded={styleOpen}
            aria-controls={styleOpen ? inspectorId : undefined}
            title="Style"
            onClick={onToggleStyle}
            className={clsx(
              "flex h-10 min-w-10 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors",
              styleOpen ? "bg-accent-soft text-signal" : "text-ink hover:bg-accent-soft",
            )}
          >
            <SlidersHorizontal className="size-4" strokeWidth={1.75} aria-hidden />
            Style
          </button>
        </div>
      )}
    </div>
  );
}
