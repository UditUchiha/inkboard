import { SlidersHorizontal, X } from "lucide-react";
import type { Element as BoardElement, ElementType } from "@inkboard/shared/types";
import type { Dispatch, SetStateAction } from "react";
import { IconButton } from "../../../components/Button";
import type { Style, ToolId } from "../constants/board";
import type { BoardAccess } from "../lib/access";
import { isConnector } from "../lib/elements/connectors";
import type { BoardStore } from "../lib/sync/store";
import type { ClassroomZone } from "../hooks/useClassroomZone";
import type { EditorActions } from "../hooks/useEditorActions";
import type { StyleInspectorState } from "../hooks/useStyleInspector";
import { SelectionButtons } from "./SelectionButtons";
import { StylePanel } from "./StylePanel";

interface StyleInspectorProps {
  inspector: StyleInspectorState;
  store: BoardStore;
  panelType: ElementType | null;
  tool: ToolId;
  style: Style;
  setStyle: Dispatch<SetStateAction<Style>>;
  selected: BoardElement | null;
  selectedCount: number;
  actions: EditorActions;
  cropping: boolean;
  onToggleCrop: () => void;
  access: BoardAccess;
  classroomZone: ClassroomZone;
}

export function StyleInspector({
  inspector,
  store,
  panelType,
  tool,
  style,
  setStyle,
  selected,
  selectedCount,
  actions,
  cropping,
  onToggleCrop,
  access,
  classroomZone,
}: StyleInspectorProps) {
  const { selection, text, handwriting, classroomActions } = actions;
  const editableSelection =
    tool === "select" && selected && (selected.type === "text" || selected.type === "sticky" || isConnector(selected))
      ? selected
      : null;

  const several = selectedCount > 1;

  return (
    <aside
      id={inspector.id}
      aria-label="Style inspector"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        inspector.close();
      }}
      className="flex h-[min(16.5rem,36dvh)] shrink-0 flex-col border-t border-rule bg-surface max-md:pb-[env(safe-area-inset-bottom)] min-[1152px]:h-auto min-[1152px]:w-64 min-[1152px]:border-t-0 min-[1152px]:border-l"
    >
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-rule bg-surface-2 px-4 min-[1152px]:h-14">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <SlidersHorizontal className="size-4 text-signal" aria-hidden /> Style inspector
        </h2>
        <IconButton label="Close style inspector" icon={X} size="sm" onClick={inspector.close} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {text.editing && (
          <p className="p-4 text-sm text-graphite">Finish editing the text on the canvas to change its style.</p>
        )}
        {!text.editing && several && (
          <div className="space-y-3 p-4">
            <p className="text-sm">{selectedCount} elements selected</p>
            <SelectionButtons onDuplicate={selection.duplicateSelected} onDelete={selection.deleteSelected} />
          </div>
        )}
        {!text.editing && !panelType && !several && (
          <p className="p-4 text-sm leading-relaxed text-graphite">
            Select an object or choose a drawing tool to see its style options.
          </p>
        )}
        {!text.editing && panelType && (
          <StylePanel
            store={store}
            type={panelType}
            tool={tool}
            style={style}
            setStyle={setStyle}
            selected={selected}
            zone={classroomZone.zone}
            stackMoves={selection.stackMoves}
            cropping={cropping}
            onToggleCrop={onToggleCrop}
            onUncrop={selection.uncropSelected}
            onDuplicate={selection.duplicateSelected}
            onDelete={selection.deleteSelected}
            onEditText={
              editableSelection ? () => text.editText({ element: editableSelection, isNew: false }) : undefined
            }
            onMove={selection.moveSelected}
            onConvertToEquation={handwriting.convertToEquation}
            isMember={access.isMember}
            local={access.local}
            classroom={classroomZone.classroom}
            onReleaseFrame={(frameId) => void classroomActions.releaseFrame(frameId)}
            onCopyFrame={classroomActions.copyFrameForClass}
          />
        )}
      </div>
    </aside>
  );
}
