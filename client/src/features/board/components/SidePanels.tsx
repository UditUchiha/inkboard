import type { LinkedPanels } from "../hooks/useLinkedPanels";
import type { SuggestionsUi } from "../hooks/useSuggestionsUi";
import { SuggestionsPanel } from "./SuggestionsPanel";
import { VersionHistory } from "./VersionHistory";

export interface SidePanelsProps {
  boardId: string;
  isMember: boolean;
  linked: LinkedPanels;
  suggestions: SuggestionsUi;
}

export function SidePanels({ boardId, isMember, linked, suggestions }: SidePanelsProps) {
  const { review } = suggestions;

  return (
    <>
      {linked.historyOpen && isMember && (
        <VersionHistory boardId={boardId} onClose={() => linked.setHistoryOpen(false)} />
      )}
      {linked.suggestionsOpen && (
        <SuggestionsPanel
          groups={review.groups}
          getElement={suggestions.boardWithout}
          isOwn={suggestions.isOwnGroup}
          onWithdraw={suggestions.withdraw}
          canDecide={isMember}
          shown={suggestions.showSuggestions}
          onToggleShown={() => suggestions.setShowSuggestions((shown) => !shown)}
          onAccept={review.accept}
          onReject={review.reject}
          onHover={suggestions.setHoveredGroup}
          onFocus={suggestions.focusOn}
          onClose={() => linked.setSuggestionsOpen(false)}
        />
      )}
    </>
  );
}
