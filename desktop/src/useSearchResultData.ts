import { useCallback, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { SearchResult } from "./SearchTypes";
import { useLocalSearch } from "./useLocalSearch";
import { prepareQuickSearchResults } from "./QuickSearchGrouping";

/** Publish result order and its selected position atomically. A transient wrong
 * source would unmount the open assistant even if a later render corrected it. */
export function useSearchResultData({ selectionActive = true, ...options }: Omit<Parameters<typeof useLocalSearch>[0], "publishResults"> & { selectionActive?: boolean }) {
  const [{ results, selectedIndex }, setData] = useState({ results: [] as SearchResult[], selectedIndex: -1, choseIndex: false });
  const setSelectedIndex: Dispatch<SetStateAction<number>> = useCallback(value => {
    setData(current => {
      const index = typeof value === "function" ? value(current.selectedIndex) : value;
      if (typeof value === "function" && index === current.selectedIndex) return current;
      return { ...current, selectedIndex: index, choseIndex: true };
    });
  }, []);
  const selectionEnabled = useRef(selectionActive);
  useLayoutEffect(() => { selectionEnabled.current = selectionActive; }, [selectionActive]);
  const publishResults = useCallback((next: SearchResult[], keepSelection: boolean, visibleQuery?: string) => {
    setData(current => {
      if (!selectionEnabled.current) return { ...current, results: next };
      if (keepSelection && current.selectedIndex < 0) return { ...current, results: next };
      if (!keepSelection || (visibleQuery && !current.choseIndex)) return { results: next, selectedIndex: 0, choseIndex: false };
      const previous = visibleQuery ? prepareQuickSearchResults(current.results, visibleQuery) : current.results;
      const selected = previous[current.selectedIndex];
      const visible = selected && visibleQuery ? prepareQuickSearchResults(next, visibleQuery) : next;
      const preserved = selected ? visible.findIndex(result => result.libraryId === selected.libraryId && result.entityKey === selected.entityKey && result.id === selected.id) : -1;
      return { results: next, selectedIndex: preserved >= 0 ? preserved : 0, choseIndex: preserved >= 0 && current.choseIndex };
    });
  }, []);
  const query = useLocalSearch({ ...options, publishResults });
  return { ...query, results, selectedIndex, setSelectedIndex };
}
