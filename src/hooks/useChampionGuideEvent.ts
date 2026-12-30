// Window-level event channel for opening the per-champion guide modal.
// DraftBoard fires `draft:show-champion-guide` from its right-click
// menu — we listen here and surface the champion key so App.tsx can
// render <ChampionGuideView championKey={...} />.
//
// Custom-event channel keeps DraftBoard free of prop-drilling — the
// modal lives 10 components up, and a callback prop would have to
// thread through every board cell.

import { useCallback, useEffect, useState } from "react";
import type { Role } from "../types/champion";

interface UseChampionGuideEvent {
  guideChampionKey: string | null;
  /** Lane the guide was opened from, when the caller knows it. */
  guideRole?: Role;
  setGuideChampionKey: (key: string | null, role?: Role) => void;
}

export function useChampionGuideEvent(): UseChampionGuideEvent {
  const [guide, setGuide] = useState<{ key: string | null; role?: Role }>({ key: null });
  const setGuideChampionKey = useCallback((key: string | null, role?: Role) => setGuide({ key, role }), []);
  useEffect(() => {
    const onShowGuide = (e: Event) => {
      const ce = e as CustomEvent<{ championKey: string }>;
      if (ce.detail?.championKey) {
        setGuideChampionKey(ce.detail.championKey);
      }
    };
    window.addEventListener("draft:show-champion-guide", onShowGuide);
    return () =>
      window.removeEventListener("draft:show-champion-guide", onShowGuide);
  }, [setGuideChampionKey]);
  return { guideChampionKey: guide.key, guideRole: guide.role, setGuideChampionKey };
}
