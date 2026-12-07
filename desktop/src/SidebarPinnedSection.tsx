import { Bookmark, ChevronDown, ChevronRight, FolderTree, Plus, SquareCheck, X } from "lucide-react";
import { CustomPageIcon as FileText } from "./CustomPageIcon";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { LibrarySummary, SearchResult } from "./SearchTypes";
import type { SmartCollection } from "./SmartCollections";
import { resultDisplayTitle } from "./SearchResultPresentation";
import { invoke } from "@tauri-apps/api/core";
import { providerName } from "./ProviderLabels";
import { userProfileStorage } from "./UserProfileStorage";

export const SIDEBAR_PINS_KEY = "hub.desktop.sidebar.pins.v1";
export const SIDEBAR_RECENT_COLLAPSED_KEY = "hub.desktop.sidebar.recent-collapsed.v1";

export type SidebarPinItem =
  | { id: string; kind: "library"; targetId: string; title: string }
  | { id: string; kind: "collection"; targetId: string; title: string }
  | { id: string; kind: "result"; targetId: string; title: string; result: SearchResult };

function isValidPinItem(value: unknown): value is SidebarPinItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  if (typeof item.id !== "string" || typeof item.targetId !== "string" || typeof item.title !== "string") {
    return false;
  }
  if (item.kind === "library" || item.kind === "collection") return true;
  if (item.kind === "result") {
    return Boolean(item.result && typeof item.result === "object" && typeof (item.result as SearchResult).entityKey === "string");
  }
  return false;
}

export function loadSidebarPins(): SidebarPinItem[] {
  try {
    const raw = userProfileStorage.getItem(SIDEBAR_PINS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isValidPinItem).slice(0, 24) : [];
  } catch {
    return [];
  }
}

export function saveSidebarPins(items: SidebarPinItem[]) {
  try {
    userProfileStorage.setItem(SIDEBAR_PINS_KEY, JSON.stringify(items.slice(0, 24)));
  } catch {
    // Ignore storage unavailability so sidebar navigation keeps working.
  }
}

export function loadSidebarRecentCollapsed(): boolean {
  try {
    return userProfileStorage.getItem(SIDEBAR_RECENT_COLLAPSED_KEY) !== "false";
  } catch {
    return true;
  }
}

type SidebarPinnedSectionProps = {
  spaces: LibrarySummary[];
  smartCollections: SmartCollection[];
  favoriteResults?: SearchResult[];
  viewHistory?: SearchResult[];
  historyCount?: number;
  historyActive?: boolean;
  onOpenHistory?: () => void;
  onApplySmartCollection: (collection: SmartCollection) => void;
  onOpenPinnedLibrary?: (libraryId: string) => void;
  onOpenPinnedResult?: (result: SearchResult) => void;
};

function recentProviderColor(provider: SearchResult["provider"]): string {
  if (provider === "craft") return "#D97706";
  if (provider === "obsidian") return "#7C3AED";
  if (provider === "feishu") return "#16A34A";
  if (provider === "dida365") return "#2563EB";
  return "var(--hub-text-tertiary)";
}

function formatRecentRelativeTime(modifiedAt?: number): string {
  if (!modifiedAt || !Number.isFinite(modifiedAt)) return "";
  const ms = modifiedAt < 10_000_000_000 ? modifiedAt * 1000 : modifiedAt;
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 120) return "刚刚";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  if (diffSec < 172800) return "昨天";
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export const SidebarPinnedSection = memo(function SidebarPinnedSection({
  spaces,
  smartCollections,
  favoriteResults = [],
  viewHistory = [],
  historyCount,
  historyActive = false,
  onOpenHistory,
  onApplySmartCollection,
  onOpenPinnedLibrary,
  onOpenPinnedResult,
}: SidebarPinnedSectionProps) {
  const [pins, setPins] = useState<SidebarPinItem[]>(loadSidebarPins);
  const [pinsCollapsed, setPinsCollapsed] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [recentCollapsed, setRecentCollapsed] = useState<boolean>(loadSidebarRecentCollapsed);
  const sectionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pickerOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!sectionRef.current?.contains(event.target as Node)) setPickerOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setPickerOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [pickerOpen]);

  const pinIdSet = useMemo(() => new Set(pins.map((item) => item.id)), [pins]);
  const spaceById = useMemo(() => new Map(spaces.map((space) => [space.id, space])), [spaces]);
  const collectionById = useMemo(() => new Map(smartCollections.map((item) => [item.id, item])), [smartCollections]);

  const candidateLibraries = useMemo(
    () => spaces.filter((space) => !pinIdSet.has(`library:${space.id}`)),
    [pinIdSet, spaces],
  );
  const candidateCollections = useMemo(
    () => smartCollections.filter((item) => !pinIdSet.has(`collection:${item.id}`)),
    [pinIdSet, smartCollections],
  );
  const candidateFavorites = useMemo(() => {
    const seen = new Set<string>();
    const items: SearchResult[] = [];
    for (const fav of favoriteResults) {
      if (fav.favoriteKind === "snippet") continue;
      if (seen.has(fav.entityKey) || pinIdSet.has(`result:${fav.entityKey}`)) continue;
      seen.add(fav.entityKey);
      items.push(fav);
      if (items.length >= 6) break;
    }
    return items;
  }, [favoriteResults, pinIdSet]);

  const recentItems = useMemo(() => viewHistory.slice(0, 6), [viewHistory]);
  const didaDocuments = useMemo(() => recentCollapsed ? [] : recentItems.filter((item) => {
    const provider = spaceById.get(item.libraryId || item.spaceId)?.provider ?? item.provider;
    return provider === "dida365" && !item.sourceItemId && !item.taskSourceId
      && (!item.contentType || item.contentType === "document" || item.contentType === "dida_task");
  }), [recentCollapsed, recentItems, spaceById]);
  const [nativeKinds, setNativeKinds] = useState<{ documents: SearchResult[]; kinds: (string | null)[] }>();
  useEffect(() => {
    if (didaDocuments.length === 0) return;
    let active = true;
    const items = didaDocuments.map(item => [item.libraryId || item.spaceId, item.documentId]);
    void invoke<(string | null)[]>("recent_dida_item_kinds", { items }).then(kinds => {
      if (active && Array.isArray(kinds) && kinds.length === items.length) setNativeKinds({ documents: didaDocuments, kinds });
    }).catch(() => { /* Unavailable source metadata keeps the ordinary page icon. */ });
    return () => { active = false; };
  }, [didaDocuments]);

  const addPin = (item: SidebarPinItem) => {
    setPins((current) => {
      if (current.some((existing) => existing.id === item.id)) return current;
      const next = [...current, item].slice(0, 24);
      saveSidebarPins(next);
      return next;
    });
    setPickerOpen(false);
  };

  const removePin = (id: string) => {
    setPins((current) => {
      const next = current.filter((item) => item.id !== id);
      saveSidebarPins(next);
      return next;
    });
  };

  const toggleRecent = () => {
    setRecentCollapsed((current) => {
      const next = !current;
      try {
        userProfileStorage.setItem(SIDEBAR_RECENT_COLLAPSED_KEY, String(next));
      } catch {
        // Ignore storage unavailability.
      }
      return next;
    });
  };

  const openPin = (item: SidebarPinItem) => {
    if (item.kind === "library") {
      onOpenPinnedLibrary?.(item.targetId);
      return;
    }
    if (item.kind === "collection") {
      const live = collectionById.get(item.targetId);
      if (live) onApplySmartCollection(live);
      return;
    }
    onOpenPinnedResult?.(item.result);
  };

  const hasCandidates = candidateLibraries.length > 0 || candidateCollections.length > 0 || candidateFavorites.length > 0;

  return (
    <div className="sidebar-plan-c" ref={sectionRef}>
      <section className="sidebar-pin-section" aria-label="置顶">
        <div className="sidebar-pin-header">
          <button
            type="button"
            className="sidebar-pin-header-label"
            onClick={() => setPinsCollapsed((v) => !v)}
            aria-expanded={!pinsCollapsed}
          >
            {pinsCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
            <span>置顶</span>
          </button>
          <button
            type="button"
            className="sidebar-pin-add-btn"
            onClick={() => setPickerOpen((open) => !open)}
            title="添加置顶项"
            aria-label="添加置顶项"
            aria-expanded={pickerOpen}
          >
            <Plus size={12} />
          </button>
        </div>

        {pickerOpen && (
          <div
            className="sidebar-pin-picker"
            role="dialog"
            aria-label="选择要置顶的项目"
            data-hub-keyboard-scope="sidebar-pin-picker"
            data-keyboard-open="true"
          >
            {candidateLibraries.length > 0 && (
              <div className="sidebar-pin-picker-group">
                <div className="sidebar-pin-picker-title">资料库</div>
                {candidateLibraries.map((space) => (
                  <button
                    key={space.id}
                    type="button"
                    className="sidebar-pin-picker-item"
                    onClick={() => addPin({ id: `library:${space.id}`, kind: "library", targetId: space.id, title: space.name })}
                  >
                    <FolderTree size={13} />
                    <span>{space.name}</span>
                  </button>
                ))}
              </div>
            )}
            {candidateCollections.length > 0 && (
              <div className="sidebar-pin-picker-group">
                <div className="sidebar-pin-picker-title">智能集合</div>
                {candidateCollections.map((collection) => (
                  <button
                    key={collection.id}
                    type="button"
                    className="sidebar-pin-picker-item"
                    onClick={() => addPin({ id: `collection:${collection.id}`, kind: "collection", targetId: collection.id, title: collection.name })}
                  >
                    <Bookmark size={13} />
                    <span>{collection.name}</span>
                  </button>
                ))}
              </div>
            )}
            {candidateFavorites.length > 0 && (
              <div className="sidebar-pin-picker-group">
                <div className="sidebar-pin-picker-title">收藏文档</div>
                {candidateFavorites.map((result) => {
                  const title = resultDisplayTitle(result);
                  return (
                    <button
                      key={result.entityKey}
                      type="button"
                      className="sidebar-pin-picker-item"
                      onClick={() => addPin({ id: `result:${result.entityKey}`, kind: "result", targetId: result.entityKey, title, result })}
                    >
                      <FileText size={13} />
                      <span>{title}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {!hasCandidates && (
              <div className="sidebar-pin-picker-empty">没有更多可置顶的项目</div>
            )}
          </div>
        )}

        {!pinsCollapsed && <div className="sidebar-pin-list">
          {pins.map((item) => {
            const label = item.kind === "library"
              ? spaceById.get(item.targetId)?.name ?? item.title
              : item.kind === "collection"
                ? collectionById.get(item.targetId)?.name ?? item.title
                : item.title;
            const icon = item.kind === "library"
              ? <FolderTree size={14} />
              : item.kind === "collection"
                ? <Bookmark size={14} />
                : <FileText size={14} style={{ color: recentProviderColor(item.result.provider) }} />;
            return (
              <div className="sidebar-pin-row" key={item.id}>
                <button
                  type="button"
                  className="sidebar-pin-open"
                  onClick={() => openPin(item)}
                  title={label}
                >
                  {icon}
                  <span>{label}</span>
                </button>
                <button
                  type="button"
                  className="sidebar-pin-remove"
                  onClick={() => removePin(item.id)}
                  title={`取消置顶 ${label}`}
                  aria-label={`取消置顶 ${label}`}
                >
                  <X size={12} />
                </button>
              </div>
            );
          })}
          {pins.length === 0 && (
            <div className="sidebar-pin-empty">点击右上角 + 置顶常用页或专题</div>
          )}
        </div>}
      </section>

      {(recentItems.length > 0 || onOpenHistory) && (
        <section className="sidebar-recent-section" aria-label="最近打开">
          <div className="sidebar-recent-header">
            <button
              type="button"
              className="sidebar-recent-toggle"
              onClick={toggleRecent}
              aria-expanded={!recentCollapsed}
            >
              {recentCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
              <span>最近打开</span>
              <small>{historyCount ?? recentItems.length}</small>
            </button>
            {onOpenHistory && (
              <button
                type="button"
                className={`sidebar-recent-all-btn${historyActive ? " active" : ""}`}
                onClick={onOpenHistory}
                title="查看完整最近浏览记录"
                aria-label="查看完整最近浏览"
                aria-current={historyActive ? "page" : undefined}
              >
                全部
              </button>
            )}
          </div>
          {!recentCollapsed && (
            <div className="sidebar-recent-list">
              {recentItems.map((result) => {
                const title = resultDisplayTitle(result);
                const library = spaceById.get(result.libraryId || result.spaceId);
                const libraryName = library?.name || result.libraryName || result.spaceName;
                const provider = library?.provider || result.provider;
                const sourceHint = [...new Set([libraryName, provider && providerName(provider)].filter(Boolean))].join(" · ");
                const nativeKind = nativeKinds?.documents === didaDocuments ? nativeKinds.kinds[didaDocuments.indexOf(result)] : undefined;
                const isTask = !result.sourceItemId && (nativeKind === "TEXT" || nativeKind === "CHECKLIST"
                  || result.contentType === "task" || !!result.taskSourceId
                  || result.sourceType === "craft_task" || result.sourceType === "obsidian_task");
                const RecentIcon = isTask ? SquareCheck : FileText;
                const relTime = formatRecentRelativeTime(result.modifiedAt);
                return (
                  <button
                    key={result.entityKey}
                    type="button"
                    className="sidebar-recent-open"
                    onClick={() => onOpenPinnedResult?.(result)}
                    aria-description={sourceHint || undefined}
                    title={title}
                  >
                    <RecentIcon className="sidebar-recent-icon" size={18} aria-hidden="true" />
                    <span>{title}</span>
                    {relTime && <time className="sidebar-recent-time">{relTime}</time>}
                  </button>
                );
              })}
              {recentItems.length === 0 && (
                <div className="sidebar-pin-empty">暂无最近打开记录</div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
});
