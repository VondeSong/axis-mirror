import { invoke } from "@tauri-apps/api/core";
import { userProfileStorage } from "./UserProfileStorage";
import { LibraryStatusIcon } from "./LibraryStatusIcon";
import { providerUnavailableHint } from "./ProviderLabels";
import { GlobalExclusionReviewNotice } from "./GlobalExclusionReviewReminder";
import {
  BarChart3,
  Check,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Clock3,
  Folder,
  FolderOpen,
  FolderTree,
  Hash,
  Bookmark,
  BookOpenCheck,
  ImagePlus,
  MoreHorizontal,
  ListTodo,
  PanelLeft,
  PanelLeftClose,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Tags,
  Trash2,
  Type,
  X,
} from "lucide-react";
import { CustomPageIcon as FileText } from "./CustomPageIcon";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { createPortal } from "react-dom";
import type { LibrarySummary, SearchResult } from "./SearchTypes";
import { buildLibraryRootResult, groupBrowseContents, type LibraryContents } from "./LibraryBrowse";
import { SidebarPinnedSection } from "./SidebarPinnedSection";
import { smartCollectionSourceLabel, type SmartCollection } from "./SmartCollections";
import { CollectionNavigation } from "./CollectionNavigation";
import { useOptionalCollectionViews } from "./CollectionViews";
import { resolveTagColor, type TagUserPropertyMap } from "./TagProperties";
import { JournalNavigation } from "./JournalNavigation";
import {
  buildSidebarTagNavigation,
  filterSidebarTags,
  type SidebarTagGroup,
  type SidebarTagSummary,
} from "./DesktopSidebarPresentation";

export { tagCleanupReason } from "./DesktopSidebarPresentation";
export type { SidebarTagGroup, SidebarTagSummary } from "./DesktopSidebarPresentation";

const SIDEBAR_LIBRARIES_COLLAPSED_KEY = "hub.desktop.sidebar.libraries-collapsed";

function loadLibrariesCollapsed(): boolean {
  try {
    return userProfileStorage.getItem(SIDEBAR_LIBRARIES_COLLAPSED_KEY) === "true";
  } catch {
    return false;
  }
}

type InlineLibraryTree = ReturnType<typeof groupBrowseContents>;
type CachedInlineLibrary = {
  version: string;
  contents?: LibraryContents;
  tree?: InlineLibraryTree;
  error?: string;
};

type LibraryContextMenuState = {
  space: LibrarySummary;
  x: number;
  y: number;
};

type SidebarLibraryPanelProps = Pick<DesktopSidebarProps,
  | "spaces"
  | "libraryFacetCounts"
  | "facetCountsTruncated"
  | "selectedLibraryIds"
  | "renderLibraryIcon"
  | "onToggleLibrary"
  | "onToggleAllLibraries"
  | "onSelectLibraryOnly"
  | "onSelectAllLibrariesOnly"
  | "onSelectLibraries"
  | "onManageLibraries"
  | "onOpenPinnedLibrary"
  | "onOpenLibraryLocation"
  | "onChangeLibraryIcon"
  | "onResetLibraryIcon"
> & {
  isLibrariesViewActive?: boolean;
  isSearchViewActive?: boolean;
  hasActiveSearchConstraint?: boolean;
  activeLibraryId?: string;
  activeFolderId?: string;
  onOpenLibrariesBrowser?: () => void;
};

function libraryCacheVersion(space: LibrarySummary) {
  return `${space.lastSync ?? ""}:${space.documentCount}`;
}

function findRootAncestorFolderId(tree: InlineLibraryTree | undefined, folderId: string | undefined): string {
  if (!tree || !folderId) return "";
  let cursor = folderId;
  const seen = new Set<string>();
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    const parent = tree.parents.get(cursor) ?? "";
    if (!parent) return tree.nodes.has(cursor) ? cursor : "";
    cursor = parent;
  }
  return "";
}

const SidebarLibraryPanel = memo(function SidebarLibraryPanel({
  spaces,
  libraryFacetCounts,
  facetCountsTruncated = false,
  selectedLibraryIds,
  activeLibraryId,
  activeFolderId,
  renderLibraryIcon,
  onToggleLibrary,
  onToggleAllLibraries,
  onSelectLibraryOnly,
  onSelectAllLibrariesOnly,
  onSelectLibraries,
  onManageLibraries,
  onOpenPinnedLibrary,
  onOpenLibraryLocation,
  onChangeLibraryIcon,
  onResetLibraryIcon,
  isLibrariesViewActive = false,
  isSearchViewActive = false,
  hasActiveSearchConstraint = false,
  onOpenLibrariesBrowser,
}: SidebarLibraryPanelProps) {
  const [librariesCollapsed, setLibrariesCollapsed] = useState(loadLibrariesCollapsed);
  const [scopeMode, setScopeMode] = useState(false);
  const [libraryMenuOpen, setLibraryMenuOpen] = useState(false);
  const [expandedLibIds, setExpandedLibIds] = useState<Record<string, boolean>>({});
  const [inlineCache, setInlineCache] = useState<Record<string, CachedInlineLibrary>>({});
  const [contextMenu, setContextMenu] = useState<LibraryContextMenuState | null>(null);
  const [iconTargetSpace, setIconTargetSpace] = useState<LibrarySummary | null>(null);
  const iconInputRef = useRef<HTMLInputElement>(null);
  const libraryMenuRef = useRef<HTMLDivElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const requestedInlineRef = useRef(new Map<string, string>());

  const selectedLibraryIdSet = useMemo(
    () => selectedLibraryIds === null ? null : new Set(selectedLibraryIds),
    [selectedLibraryIds],
  );
  const selectedLibraryCount = selectedLibraryIdSet === null
    ? spaces.length
    : spaces.filter((space) => selectedLibraryIdSet.has(space.id)).length;
  const allLibrariesSelected = spaces.length > 0 && selectedLibraryIds === null;

  const updateLibrariesCollapsed = (next: boolean) => {
    setLibrariesCollapsed(next);
    if (next) setScopeMode(false);
    setLibraryMenuOpen(false);
    setContextMenu(null);
    try {
      userProfileStorage.setItem(SIDEBAR_LIBRARIES_COLLAPSED_KEY, String(next));
    } catch {
      // The sidebar still works when persistent browser storage is unavailable.
    }
  };

  const restoreAllLibraries = useCallback(() => {
    if (onSelectAllLibrariesOnly) onSelectAllLibrariesOnly();
    else if (!allLibrariesSelected) onToggleAllLibraries();
  }, [allLibrariesSelected, onSelectAllLibrariesOnly, onToggleAllLibraries]);

  const selectOnly = useCallback((libraryId: string) => {
    if (onSelectLibraryOnly) {
      onSelectLibraryOnly(libraryId);
      return;
    }
    if (onSelectLibraries) {
      onSelectLibraries([libraryId]);
      return;
    }
    onToggleLibrary(libraryId);
  }, [onSelectLibraries, onSelectLibraryOnly, onToggleLibrary]);

  const toggleLibrarySafe = useCallback((libraryId: string) => {
    const isCurrentlySelected = selectedLibraryIdSet === null || selectedLibraryIdSet.has(libraryId);
    if (isCurrentlySelected && selectedLibraryCount <= 1) {
      return;
    }
    onToggleLibrary(libraryId);
  }, [onToggleLibrary, selectedLibraryCount, selectedLibraryIdSet]);

  const applyPreset = useCallback((preset: "all" | "docs" | "tasks") => {
    if (preset === "all") {
      restoreAllLibraries();
      return;
    }
    const targetIds = spaces
      .filter((space) => (preset === "tasks" ? space.provider === "dida365" : space.provider !== "dida365"))
      .map((space) => space.id);
    if (targetIds.length === 0) return;
    if (targetIds.length === spaces.length) {
      restoreAllLibraries();
      return;
    }
    if (onSelectLibraries) {
      onSelectLibraries(targetIds);
    } else if (targetIds.length === 1) {
      selectOnly(targetIds[0]);
    }
  }, [restoreAllLibraries, selectOnly, onSelectLibraries, spaces]);

  // Fetch inline folder structure lazily when libraries are expanded in sidebar
  useEffect(() => {
    for (const space of spaces) {
      if (!expandedLibIds[space.id]) continue;
      const version = libraryCacheVersion(space);
      if (requestedInlineRef.current.get(space.id) === version) continue;
      requestedInlineRef.current.set(space.id, version);
      void Promise.resolve(invoke<LibraryContents>("library_contents", { libraryId: space.id }))
        .then((contents) => {
          if (requestedInlineRef.current.get(space.id) !== version) return;
          if (!contents || !Array.isArray(contents.folders) || !Array.isArray(contents.documents)) {
            setInlineCache((current) => ({ ...current, [space.id]: { version, error: "目录结构不可用" } }));
            return;
          }
          setInlineCache((current) => ({
            ...current,
            [space.id]: { version, contents, tree: groupBrowseContents(contents) },
          }));
        })
        .catch((reason) => {
          if (requestedInlineRef.current.get(space.id) !== version) return;
          setInlineCache((current) => ({
            ...current,
            [space.id]: { ...current[space.id], version, error: String(reason) },
          }));
        });
    }
  }, [expandedLibIds, spaces]);

  // Listen for external "open library scope mode" trigger (e.g. from Search scope bar)
  useEffect(() => {
    const onOpenScopeMode = () => {
      setLibrariesCollapsed(false);
      setLibraryMenuOpen(false);
      setContextMenu(null);
      setScopeMode(true);
    };
    window.addEventListener("hub:open-library-scope-mode", onOpenScopeMode);
    return () => window.removeEventListener("hub:open-library-scope-mode", onOpenScopeMode);
  }, []);

  useEffect(() => {
    if (!libraryMenuOpen) return;
    const closeOnOutsidePress = (event: PointerEvent) => {
      if (!libraryMenuRef.current?.contains(event.target as Node)) setLibraryMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setLibraryMenuOpen(false);
      libraryMenuRef.current?.querySelector<HTMLButtonElement>(".sidebar-library-more")?.focus();
    };
    document.addEventListener("pointerdown", closeOnOutsidePress);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePress);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [libraryMenuOpen]);

  useEffect(() => {
    if (!contextMenu) return;
    const closeOnOutsidePress = (event: PointerEvent) => {
      if (!contextMenuRef.current?.contains(event.target as Node)) setContextMenu(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setContextMenu(null);
    };
    const closeOnScroll = () => setContextMenu(null);
    document.addEventListener("pointerdown", closeOnOutsidePress);
    document.addEventListener("keydown", closeOnEscape);
    window.addEventListener("scroll", closeOnScroll, true);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePress);
      document.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("scroll", closeOnScroll, true);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (!scopeMode) return;
    const exitScopeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || libraryMenuOpen || contextMenu) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      event.preventDefault();
      setScopeMode(false);
    };
    document.addEventListener("keydown", exitScopeOnEscape);
    return () => document.removeEventListener("keydown", exitScopeOnEscape);
  }, [contextMenu, libraryMenuOpen, scopeMode]);

  const hasExpandedAny = spaces.some((space) => expandedLibIds[space.id]);
  const docSpaceIds = useMemo(
    () => spaces.filter((space) => space.provider !== "dida365").map((space) => space.id),
    [spaces],
  );
  const taskSpaceIds = useMemo(
    () => spaces.filter((space) => space.provider === "dida365").map((space) => space.id),
    [spaces],
  );
  const hasMixedCategories = docSpaceIds.length > 0 && taskSpaceIds.length > 0;
  const isOnlyDocs = hasMixedCategories && selectedLibraryCount === docSpaceIds.length && docSpaceIds.every((id) => selectedLibraryIdSet?.has(id));
  const isOnlyTasks = hasMixedCategories && selectedLibraryCount === taskSpaceIds.length && taskSpaceIds.every((id) => selectedLibraryIdSet?.has(id));

  const openLibrary = (libraryId: string) => {
    setScopeMode(false);
    setContextMenu(null);
    setLibraryMenuOpen(false);
    onOpenPinnedLibrary?.(libraryId);
  };

  const openInlineNode = (space: LibrarySummary, folderId: string, documentId?: string, previewResult?: SearchResult) => {
    setScopeMode(false);
    setContextMenu(null);
    setLibraryMenuOpen(false);
    if (onOpenLibraryLocation) {
      onOpenLibraryLocation(space.id, folderId, documentId, previewResult);
    } else {
      onOpenPinnedLibrary?.(space.id);
    }
  };

  const renderRowItem = (space: LibrarySummary) => {
    const isSelected = selectedLibraryIdSet === null || selectedLibraryIdSet.has(space.id);
    const isOnlySelected = isSelected && selectedLibraryCount === 1;
    const isExpanded = !scopeMode && Boolean(expandedLibIds[space.id]);
    const cached = inlineCache[space.id];
    const activeRootFolderId = isLibrariesViewActive && activeLibraryId === space.id
      ? findRootAncestorFolderId(cached?.tree, activeFolderId)
      : "";
    const rootFolders = cached?.tree?.children.get("") ?? [];
    const rootDocs = cached?.tree?.pages.get("") ?? [];
    const inlineRowsActive = isExpanded && isLibrariesViewActive && activeLibraryId === space.id && Boolean(activeRootFolderId);
    const isCurrentSpace = !scopeMode && isLibrariesViewActive && activeLibraryId === space.id && !inlineRowsActive;
    const isExcluded = !allLibrariesSelected && !isSelected;

    const providerLabel = space.provider === "obsidian" ? "Obsidian" : space.provider === "craft" ? "Craft" : space.provider === "feishu" ? "飞书" : "滴答";
    const libraryLabel = `${space.name} · ${providerLabel}`;
    const nameKey = space.name.trim().toLowerCase();
    const hasCrossProviderName = spaces.some((other) => other.provider !== space.provider && other.name.trim().toLowerCase() === nameKey);
    const facetValue = libraryFacetCounts ? libraryFacetCounts[space.id] : undefined;
    const showFacetBadge = isSearchViewActive && hasActiveSearchConstraint && facetValue !== undefined;
    const displayCount = showFacetBadge ? facetValue : (space.documentCount ?? 0);
    const countText = `${displayCount}${showFacetBadge && facetCountsTruncated ? "+" : ""}`;
    const countClassName = showFacetBadge
      ? (displayCount > 0 ? "sidebar-library-count is-facet-hit" : "sidebar-library-count is-facet-zero")
      : "sidebar-library-count";

    if (scopeMode) {
      return (
        <div
          key={space.id}
          className={`sidebar-library-row is-scope-mode${isSelected ? " selected is-scope-checked" : ""}`}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setLibraryMenuOpen(false);
            setContextMenu({ space, x: event.clientX, y: event.clientY });
          }}
        >
          <button
            type="button"
            className={`sidebar-library-open${isSelected ? " selected" : ""}`}
            onClick={(event) => {
              if (event.altKey) {
                selectOnly(space.id);
              } else {
                toggleLibrarySafe(space.id);
              }
            }}
            aria-pressed={isSelected}
            aria-label={isSelected ? `取消勾选 ${space.name}` : `勾选 ${space.name} 纳入范围`}
            aria-description={providerLabel}
            title={isOnlySelected ? `当前仅选 ${libraryLabel}（点击「全选」恢复全部）` : isSelected ? `取消勾选 ${libraryLabel}` : `勾选 ${libraryLabel} 纳入范围`}
          >
            <span className={`lib-check-circle${isSelected ? " checked" : ""}`} aria-hidden="true">
              {isSelected && <Check size={10} strokeWidth={2.8} />}
            </span>
            <LibraryStatusIcon space={space}>{renderLibraryIcon(space)}</LibraryStatusIcon>
            <span className="sidebar-library-copy">
              <strong>
                <span className="sidebar-library-name">{space.name}</span>
                <em className="sidebar-provider-label is-required"> · {providerLabel}</em>
              </strong>
            </span>
          </button>
          <span className="lib-right-meta">
            <small className={countClassName}>{countText}</small>
          </span>
          <div className="lib-hover-dock">
            {isOnlySelected ? (
              <button
                type="button"
                className="lib-micro-btn"
                onClick={(event) => {
                  event.stopPropagation();
                  restoreAllLibraries();
                }}
                title={`恢复全部 ${spaces.length} 个资料库`}
              >
                全部
              </button>
            ) : (
              <button
                type="button"
                className="lib-micro-btn"
                onClick={(event) => {
                  event.stopPropagation();
                  selectOnly(space.id);
                }}
                title={`仅选 ${space.name}`}
              >
                仅选
              </button>
            )}
            {onOpenPinnedLibrary && (
              <button
                type="button"
                className="lib-micro-btn is-icon-only"
                onClick={(event) => {
                  event.stopPropagation();
                  openLibrary(space.id);
                }}
                title={`退出筛选并浏览 ${space.name} 目录`}
                aria-label={`浏览 ${space.name} 目录`}
              >
                <FolderOpen size={11} />
              </button>
            )}
          </div>
        </div>
      );
    }

    const previewDocsLimit = Math.max(0, 6 - rootFolders.length);
    const visibleRootDocs = rootDocs.slice(0, previewDocsLimit);

    return (
      <div key={space.id} className="lib-item-group">
        <div
          className={`sidebar-library-row${isSelected ? " selected" : ""}${isCurrentSpace ? " active-space" : ""}${inlineRowsActive ? " is-active-parent" : ""}${isExcluded ? " is-excluded" : ""}`}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setLibraryMenuOpen(false);
            setContextMenu({ space, x: event.clientX, y: event.clientY });
          }}
        >
          <span className="lib-row-accent" aria-hidden="true" />
          <button
            type="button"
            className={`lib-disclosure${isExpanded ? " is-expanded" : ""}`}
            aria-expanded={isExpanded}
            aria-label={`${isExpanded ? "收起" : "展开"} ${space.name} 目录`}
            title={`${isExpanded ? "收起" : "展开"} ${space.name} 目录`}
            onClick={(event) => {
              event.stopPropagation();
              setExpandedLibIds((current) => ({ ...current, [space.id]: !current[space.id] }));
            }}
          >
            <ChevronRight size={11} />
          </button>
          <button
            type="button"
            className={`sidebar-library-open${isCurrentSpace ? " active" : ""}`}
            disabled={!onOpenPinnedLibrary}
            onClick={(event) => {
              if (event.altKey) {
                event.preventDefault();
                selectOnly(space.id);
                return;
              }
              if (event.metaKey || event.ctrlKey) {
                event.preventDefault();
                toggleLibrarySafe(space.id);
                return;
              }
              openLibrary(space.id);
            }}
            title={`点击浏览 ${libraryLabel}（${countText} 篇${space.connected ? "" : ` · ${providerUnavailableHint(space.provider)}`}）· ⌘+点击多选 · ⌥+点击仅选`}
            aria-label={libraryLabel}
            aria-current={isCurrentSpace ? "page" : undefined}
          >
            <LibraryStatusIcon space={space}>{renderLibraryIcon(space)}</LibraryStatusIcon>
            <span className="sidebar-library-copy">
              <strong>
                <span className="sidebar-library-name">{space.name}</span>
                <em className={`sidebar-provider-label${hasCrossProviderName ? " is-required" : ""}`}> · {providerLabel}</em>
              </strong>
            </span>
          </button>
          <span className="lib-right-meta">
            {!allLibrariesSelected && isSelected && (
              <span className="lib-scope-dot" title="已纳入当前筛选范围" aria-hidden="true" />
            )}
            <small className={countClassName}>{countText}</small>
          </span>
          <div className="lib-hover-dock">
            {allLibrariesSelected ? (
              <button
                type="button"
                className="lib-micro-btn"
                onClick={(event) => {
                  event.stopPropagation();
                  selectOnly(space.id);
                }}
                title={isSearchViewActive ? `仅在 ${space.name} 中搜索（⌥+点击）` : `将范围限定为仅 ${space.name}（⌥+点击）`}
              >
                {isSearchViewActive ? "仅搜" : "仅看"}
              </button>
            ) : isOnlySelected ? (
              <button
                type="button"
                className="lib-micro-btn"
                onClick={(event) => {
                  event.stopPropagation();
                  restoreAllLibraries();
                }}
                title={`恢复全部 ${spaces.length} 个资料库`}
              >
                全部
              </button>
            ) : isSelected ? (
              <>
                <button
                  type="button"
                  className="lib-micro-btn"
                  onClick={(event) => {
                    event.stopPropagation();
                    selectOnly(space.id);
                  }}
                  title={`缩小为仅选 ${space.name}`}
                >
                  仅
                </button>
                <button
                  type="button"
                  className="lib-micro-btn is-icon-only is-included"
                  onClick={(event) => {
                    event.stopPropagation();
                    toggleLibrarySafe(space.id);
                  }}
                  title={`从搜索范围排除 ${space.name}`}
                  aria-label={`从搜索范围排除 ${space.name}`}
                  aria-pressed={true}
                >
                  <Check size={11} strokeWidth={2.5} />
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="lib-micro-btn"
                  onClick={(event) => {
                    event.stopPropagation();
                    selectOnly(space.id);
                  }}
                  title={`切换为仅选 ${space.name}`}
                >
                  仅
                </button>
                <button
                  type="button"
                  className="lib-micro-btn is-icon-only"
                  onClick={(event) => {
                    event.stopPropagation();
                    toggleLibrarySafe(space.id);
                  }}
                  title={`将 ${space.name} 纳入搜索范围`}
                  aria-label={`将 ${space.name} 纳入搜索范围`}
                  aria-pressed={false}
                >
                  <Plus size={11} strokeWidth={2.3} />
                </button>
              </>
            )}
          </div>
        </div>

        {isExpanded && (
          <div className="lib-inline-tree" role="group" aria-label={`${space.name} 目录`}>
            {!cached ? (
              <div className="lib-inline-empty">正在读取目录…</div>
            ) : cached.error && !cached.tree ? (
              <div className="lib-inline-empty">{cached.error}</div>
            ) : rootFolders.length === 0 && visibleRootDocs.length === 0 ? (
              <button
                type="button"
                className="lib-inline-row"
                onClick={() => openLibrary(space.id)}
              >
                <Folder size={13} />
                <span className="lib-inline-row-title">打开 {space.name} 浏览全部内容</span>
              </button>
            ) : (
              <>
                {rootFolders.slice(0, 12).map((folder) => {
                  const childFolderCount = cached.tree?.children.get(folder.id)?.length ?? 0;
                  const childPageCount = cached.tree?.pages.get(folder.id)?.length ?? 0;
                  const itemCount = childFolderCount + childPageCount;
                  const isFolderActive = isLibrariesViewActive && activeLibraryId === space.id && activeRootFolderId === folder.id;
                  const ownPageId = cached.contents?.pageFolders?.[folder.id];
                  const ownDoc = ownPageId ? cached.contents?.documents.find((doc) => doc.id === ownPageId) : undefined;
                  return (
                    <button
                      key={folder.id}
                      type="button"
                      className={`lib-inline-row${isFolderActive ? " is-active" : ""}`}
                      title={folder.name}
                      onClick={() => openInlineNode(space, folder.id, ownDoc?.id, ownDoc ? buildLibraryRootResult(space, ownDoc) : undefined)}
                    >
                      {isFolderActive ? <FolderOpen size={13} /> : ownDoc ? <FileText size={13} /> : <Folder size={13} />}
                      <span className="lib-inline-row-title">{folder.name}</span>
                      {itemCount > 0 && <span className="lib-inline-row-count">{itemCount}</span>}
                    </button>
                  );
                })}
                {visibleRootDocs.map((doc) => (
                  <button
                    key={doc.id}
                    type="button"
                    className="lib-inline-row"
                    title={doc.title}
                    onClick={() => openInlineNode(space, "", doc.id, buildLibraryRootResult(space, doc))}
                  >
                    <FileText size={13} />
                    <span className="lib-inline-row-title">{doc.title}</span>
                  </button>
                ))}
                {(rootFolders.length > 12 || rootDocs.length > previewDocsLimit) && (
                  <button
                    type="button"
                    className="lib-inline-row lib-inline-more"
                    onClick={() => openLibrary(space.id)}
                  >
                    <FolderTree size={13} />
                    <span className="lib-inline-row-title">查看全部目录…</span>
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className={`sidebar-library-panel${librariesCollapsed ? " collapsed" : ""}`}>
      {onChangeLibraryIcon && (
        <input
          ref={iconInputRef}
          type="file"
          accept="image/*,.svg"
          className="lib-hidden-file-input"
          aria-hidden="true"
          tabIndex={-1}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file && iconTargetSpace) onChangeLibraryIcon(iconTargetSpace, file);
            setIconTargetSpace(null);
          }}
        />
      )}
      <div className="sidebar-section-heading sidebar-library-heading">
        <button
          type="button"
          className="sidebar-library-disclosure"
          onClick={() => updateLibrariesCollapsed(!librariesCollapsed)}
          title={`${librariesCollapsed ? "展开" : "折叠"}我的资料库（范围：${selectedLibraryCount}/${spaces.length}）`}
          aria-expanded={!librariesCollapsed}
        >
          {librariesCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
          <span>我的资料库</span>
        </button>
        <span className="sidebar-library-heading-actions">
          {scopeMode ? (
            <button
              type="button"
              className="lib-header-filter-btn is-done"
              onClick={() => setScopeMode(false)}
              title="完成范围选择 (Esc)"
            >
              完成
            </button>
          ) : !allLibrariesSelected ? (
            <span className="lib-scope-pill" role="group" aria-label="已限定资料库范围">
              <button
                type="button"
                className="lib-scope-pill-main"
                onClick={() => {
                  setLibrariesCollapsed(false);
                  setScopeMode(true);
                }}
                title={`点击调整多选范围（当前已选 ${selectedLibraryCount}/${spaces.length}）`}
              >
                {selectedLibraryCount}/{spaces.length}
              </button>
              <button
                type="button"
                className="lib-scope-pill-clear"
                onClick={restoreAllLibraries}
                title={`恢复全部 ${spaces.length} 个资料库`}
                aria-label="恢复全部资料库"
              >
                <X size={10} />
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="lib-header-filter-btn"
              onClick={() => {
                setLibrariesCollapsed(false);
                setScopeMode(true);
              }}
              title="进入范围多选模式（也可悬停行点击「仅搜/仅看」或 ⌘+点击）"
            >
              <SlidersHorizontal size={11} aria-hidden="true" />
              <span>筛选</span>
            </button>
          )}
          <div className="sidebar-library-menu-wrap" ref={libraryMenuRef}>
            <button
              type="button"
              className={`sidebar-library-more${libraryMenuOpen ? " active" : ""}`}
              onClick={() => setLibraryMenuOpen((open) => !open)}
              title="更多资料库操作"
              aria-label="更多资料库操作"
              aria-haspopup="menu"
              aria-expanded={libraryMenuOpen}
            >
              <MoreHorizontal size={14} />
            </button>
            {libraryMenuOpen && (
              <div className="sidebar-library-menu" role="menu" aria-label="资料库操作" data-hub-keyboard-scope="sidebar-library-menu" data-keyboard-open="true">
                <button
                  type="button"
                  role="menuitem"
                  disabled={spaces.length === 0}
                  onClick={() => {
                    setLibrariesCollapsed(false);
                    setScopeMode((current) => !current);
                    setLibraryMenuOpen(false);
                  }}
                >
                  <SlidersHorizontal size={14} aria-hidden="true" />
                  <span>{scopeMode ? "完成范围多选" : "多选筛选范围"}</span>
                </button>
                {!allLibrariesSelected && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={spaces.length === 0}
                    onClick={() => {
                      restoreAllLibraries();
                      setLibraryMenuOpen(false);
                    }}
                  >
                    <Check size={14} aria-hidden="true" />
                    <span>恢复全部资料库 ({spaces.length})</span>
                  </button>
                )}
                {(onOpenLibrariesBrowser || spaces.length > 0) && <div className="sidebar-library-menu-separator" role="separator" />}
                {onOpenLibrariesBrowser && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onOpenLibrariesBrowser();
                      setLibraryMenuOpen(false);
                    }}
                  >
                    <FolderTree size={14} aria-hidden="true" />
                    <span>浏览资料库目录</span>
                  </button>
                )}
                {spaces.length > 0 && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setLibrariesCollapsed(false);
                      setScopeMode(false);
                      if (hasExpandedAny) {
                        setExpandedLibIds({});
                      } else {
                        setExpandedLibIds(Object.fromEntries(spaces.map((space) => [space.id, true])));
                      }
                      setLibraryMenuOpen(false);
                    }}
                  >
                    {hasExpandedAny ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                    <span>{hasExpandedAny ? "收起侧栏目录" : "展开侧栏目录"}</span>
                  </button>
                )}
                <div className="sidebar-library-menu-separator" role="separator" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onManageLibraries();
                    setLibraryMenuOpen(false);
                  }}
                >
                  <SlidersHorizontal size={14} aria-hidden="true" />
                  <span>管理资料库…</span>
                </button>
              </div>
            )}
          </div>
        </span>
      </div>

      {!librariesCollapsed && (
        <div className="sidebar-library-list">
          {scopeMode ? (
            <div className="lib-scope-card" role="region" aria-label="资料库范围多选">
              <div className="lib-scope-card-head">
                <span className="lib-scope-card-head-title">
                  <span className="lib-scope-dot" aria-hidden="true" />
                  <span>范围多选 · <span className="lib-mono-num">{selectedLibraryCount}/{spaces.length}</span></span>
                </span>
                <button
                  type="button"
                  className="lib-scope-card-select-all"
                  disabled={allLibrariesSelected}
                  onClick={restoreAllLibraries}
                >
                  全选
                </button>
              </div>
              <div className="lib-list-stack">
                {spaces.map(renderRowItem)}
              </div>
              <div className="lib-scope-card-foot">
                <div className="lib-scope-presets">
                  <button
                    type="button"
                    className={`lib-scope-preset-btn${allLibrariesSelected ? " active" : ""}`}
                    onClick={() => applyPreset("all")}
                  >
                    全部
                  </button>
                  {hasMixedCategories && (
                    <>
                      <button
                        type="button"
                        className={`lib-scope-preset-btn${isOnlyDocs ? " active" : ""}`}
                        onClick={() => applyPreset("docs")}
                      >
                        知识库
                      </button>
                      <button
                        type="button"
                        className={`lib-scope-preset-btn${isOnlyTasks ? " active" : ""}`}
                        onClick={() => applyPreset("tasks")}
                      >
                        任务
                      </button>
                    </>
                  )}
                </div>
                <span className="lib-scope-live-hint">实时生效</span>
              </div>
            </div>
          ) : (
            <div className="lib-list-stack">
              {spaces.map(renderRowItem)}
            </div>
          )}
        </div>
      )}

      {contextMenu && typeof document !== "undefined" && createPortal(
        <div
          ref={contextMenuRef}
          className="lib-context-menu"
          role="menu"
          aria-label={`${contextMenu.space.name} 快捷操作`}
          data-hub-keyboard-scope="sidebar-library-context-menu"
          data-keyboard-open="true"
          style={{
            left: `${Math.min((typeof window !== "undefined" ? window.innerWidth : 1200) - 216, Math.max(10, contextMenu.x))}px`,
            top: `${Math.min((typeof window !== "undefined" ? window.innerHeight : 800) - 280, Math.max(10, contextMenu.y))}px`,
          }}
        >
          <div className="lib-menu-caption">
            {renderLibraryIcon(contextMenu.space)}
            <span>{contextMenu.space.name}</span>
          </div>
          <div className="sidebar-library-menu-separator" role="separator" />
          <button
            type="button"
            role="menuitem"
            disabled={!onOpenPinnedLibrary}
            onClick={() => openLibrary(contextMenu.space.id)}
          >
            <FolderOpen size={14} aria-hidden="true" />
            <span>进入文件夹浏览</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const id = contextMenu.space.id;
              setLibrariesCollapsed(false);
              setScopeMode(false);
              setExpandedLibIds((current) => ({ ...current, [id]: !current[id] }));
              setContextMenu(null);
            }}
          >
            {expandedLibIds[contextMenu.space.id] ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
            <span>{expandedLibIds[contextMenu.space.id] ? "收起侧栏目录" : "展开侧栏目录"}</span>
          </button>
          <div className="sidebar-library-menu-separator" role="separator" />
          {(() => {
            const checked = selectedLibraryIdSet === null || selectedLibraryIdSet.has(contextMenu.space.id);
            const isOnly = checked && selectedLibraryCount === 1;
            return (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className={isOnly ? undefined : "is-accent"}
                  disabled={isOnly}
                  onClick={() => {
                    selectOnly(contextMenu.space.id);
                    setContextMenu(null);
                  }}
                >
                  <SlidersHorizontal size={14} aria-hidden="true" />
                  <span>{isOnly ? "当前已仅选此库" : "仅筛选此资料库"}</span>
                  <span className="lib-menu-kbd">⌥点击</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  disabled={isOnly}
                  onClick={() => {
                    toggleLibrarySafe(contextMenu.space.id);
                    setContextMenu(null);
                  }}
                >
                  {checked ? <X size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
                  <span>{checked ? "从范围中移出" : "纳入当前范围"}</span>
                  <span className="lib-menu-kbd">⌘点击</span>
                </button>
                {!allLibrariesSelected && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      restoreAllLibraries();
                      setContextMenu(null);
                    }}
                  >
                    <Check size={14} aria-hidden="true" />
                    <span>恢复全部资料库</span>
                  </button>
                )}
              </>
            );
          })()}
          <div className="sidebar-library-menu-separator" role="separator" />
          {onChangeLibraryIcon && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setIconTargetSpace(contextMenu.space);
                setContextMenu(null);
                iconInputRef.current?.click();
              }}
            >
              <ImagePlus size={14} aria-hidden="true" />
              <span>更换资料库图标…</span>
            </button>
          )}
          {onResetLibraryIcon && contextMenu.space.iconSvg && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const space = contextMenu.space;
                setContextMenu(null);
                onResetLibraryIcon(space);
              }}
            >
              <RotateCcw size={14} aria-hidden="true" />
              <span>恢复默认图标</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setContextMenu(null);
              onManageLibraries();
            }}
          >
            <SlidersHorizontal size={14} aria-hidden="true" />
            <span>管理资料库…</span>
          </button>
        </div>,
        document.body,
      )}
    </div>
  );
});

export type DesktopSidebarView = "home" | "tasks" | "journals" | "favorites" | "history" | "tags" | "flashcards" | "collections" | "insights" | "libraries";

export const STANDARD_SIDEBAR_NAV_VIEWS: readonly DesktopSidebarView[] = [
  "home",
  "favorites",
  "collections",
  "tasks",
  "journals",
  "flashcards",
  "insights",
  "tags",
];

type DesktopSidebarProps = {
  contextualTitle?: string;
  hideTagNavigation?: boolean;
  hideJournalNavigation?: boolean;
  activeView: DesktopSidebarView;
  smartCollections: SmartCollection[];
  activeSmartCollectionId: string;
  currentSearchCanBeSaved: boolean;
  spaces: LibrarySummary[];
  libraryFacetCounts?: Record<string, number>;
  facetCountsTruncated?: boolean;
  selectedLibraryIds: string[] | null;
  activeLibraryId?: string;
  activeFolderId?: string;
  hasActiveSearchConstraint?: boolean;
  renderLibraryIcon: (space: LibrarySummary) => ReactNode;
  onSelectView: (view: DesktopSidebarView) => void;
  onToggleLibrary: (libraryId: string) => void;
  onToggleAllLibraries: () => void;
  onSelectLibraryOnly?: (libraryId: string) => void;
  onSelectAllLibrariesOnly?: () => void;
  onSelectLibraries?: (libraryIds: string[] | null) => void;
  onManageLibraries: () => void;
  favoriteCount: number;
  favoriteResults?: SearchResult[];
  viewHistory?: SearchResult[];
  onOpenPinnedLibrary?: (libraryId: string) => void;
  onOpenLibraryLocation?: (libraryId: string, folderId: string, documentId?: string, previewResult?: SearchResult) => void;
  onChangeLibraryIcon?: (space: LibrarySummary, file: File) => void;
  onResetLibraryIcon?: (space: LibrarySummary) => void;
  onOpenPinnedResult?: (result: SearchResult) => void;
  taskOpenCount: number;
  journalCount: number;
  journalDates: Array<{ date: string; sources: number }>;
  selectedJournalDate: string;
  onSelectJournalDate: (date: string) => void;
  historyCount: number;
  flashcardDueCount: number;
  tags: SidebarTagSummary[];
  selectedTag: string;
  tagOverviewMode: "all" | "cleanup";
  favoriteTags: string[];
  recentTags: string[];
  customTagGroups: SidebarTagGroup[];
  tagProperties: TagUserPropertyMap;
  tagsLoading: boolean;
  onSelectTagsOverview: () => void;
  onSelectCleanupTags: () => void;
  onSelectTag: (tag: SidebarTagSummary) => void;
  onToggleFavoriteTag: (normalizedName: string) => void;
  onCreateTagGroup: (name: string) => void;
  onDeleteTagGroup: (groupId: string) => void;
  onAssignTagToGroup: (normalizedName: string, groupId: string | null) => void;
  onCreateSmartCollection: (name: string) => boolean;
  onApplySmartCollection: (collection: SmartCollection) => void;
  onRenameSmartCollection: (id: string, name: string) => boolean;
  onDeleteSmartCollection: (id: string) => void;
  onCollapse: () => void;
  onOpenCommandPalette?: () => void;
  onOpenSettings?: () => void;
};

export const DesktopSidebar = memo(function DesktopSidebar({
  activeView,
  smartCollections,
  activeSmartCollectionId,
  currentSearchCanBeSaved,
  spaces,
  libraryFacetCounts,
  facetCountsTruncated = false,
  selectedLibraryIds,
  activeLibraryId,
  activeFolderId,
  hasActiveSearchConstraint = false,
  renderLibraryIcon,
  onSelectView,
  onToggleLibrary,
  onToggleAllLibraries,
  onSelectLibraryOnly,
  onSelectAllLibrariesOnly,
  onSelectLibraries,
  onManageLibraries,
  favoriteCount,
  favoriteResults,
  viewHistory,
  onOpenPinnedLibrary,
  onOpenLibraryLocation,
  onChangeLibraryIcon,
  onResetLibraryIcon,
  onOpenPinnedResult,
  taskOpenCount,
  journalCount,
  journalDates,
  selectedJournalDate,
  onSelectJournalDate,
  historyCount,
  flashcardDueCount,
  tags,
  selectedTag,
  tagOverviewMode,
  favoriteTags,
  recentTags,
  customTagGroups,
  tagProperties,
  tagsLoading,
  onSelectTagsOverview,
  onSelectCleanupTags,
  onSelectTag,
  onToggleFavoriteTag,
  onCreateTagGroup,
  onDeleteTagGroup,
  onAssignTagToGroup,
  onCreateSmartCollection,
  onApplySmartCollection,
  onRenameSmartCollection,
  onDeleteSmartCollection,
  onCollapse,
  onOpenCommandPalette,
  onOpenSettings,
  contextualTitle,
  hideTagNavigation,
  hideJournalNavigation,
}: DesktopSidebarProps) {
  const collectionViews = useOptionalCollectionViews();
  const readingCount = collectionViews?.counts.all ?? 0;
  const [readingSerif, setReadingSerif] = useState<boolean>(() => {
    try { return userProfileStorage.getItem("hub.reading.serif.v1") === "true"; } catch { return false; }
  });
  useEffect(() => {
    if (readingSerif) document.documentElement.dataset.readingSerif = "true";
    else delete document.documentElement.dataset.readingSerif;
  }, [readingSerif]);
  const toggleReadingSerif = () => {
    setReadingSerif((current) => {
      const next = !current;
      try { userProfileStorage.setItem("hub.reading.serif.v1", String(next)); } catch { /* ignore */ }
      return next;
    });
  };
  const openLibrariesBrowser = useCallback(() => onSelectView("libraries"), [onSelectView]);
  const openHistoryView = useCallback(() => onSelectView("history"), [onSelectView]);
  const [tagFilter, setTagFilter] = useState("");
  const [commonOpen, setCommonOpen] = useState(true);
  const [recentOpen, setRecentOpen] = useState(true);
  const [customGroupsOpen, setCustomGroupsOpen] = useState(true);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [openTagMenu, setOpenTagMenu] = useState("");
  const [tagSection, setTagSection] = useState<"fixed" | "hierarchy" | "custom">("fixed");
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [creatingSmartCollection, setCreatingSmartCollection] = useState(false);
  const [smartCollectionName, setSmartCollectionName] = useState("");
  const [openSmartCollectionMenu, setOpenSmartCollectionMenu] = useState("");
  const [renamingSmartCollectionId, setRenamingSmartCollectionId] = useState("");
  const [smartCollectionNameDraft, setSmartCollectionNameDraft] = useState("");
  const libraryNameById = useMemo(() => new Map(spaces.map((space) => [space.id, space.name])), [spaces]);
  const {
    favoriteTagSet,
    customGroupByTag,
    customGroupTagItems,
    favoriteTagItems,
    tagGroups,
    commonTags,
    recentTagItems,
  } = useMemo(
    () => buildSidebarTagNavigation(tags, favoriteTags, recentTags, customTagGroups),
    [customTagGroups, favoriteTags, recentTags, tags],
  );
  const visibleTags = useMemo(() => filterSidebarTags(tags, tagFilter), [tagFilter, tags]);

  const selectTag = (tag: SidebarTagSummary) => {
    setTagFilter("");
    onSelectTag(tag);
  };
  const toggleFavorite = (event: MouseEvent<HTMLButtonElement>, normalizedName: string) => {
    event.stopPropagation();
    onToggleFavoriteTag(normalizedName);
  };
  const submitNewGroup = () => {
    const name = newGroupName.trim();
    if (!name) return;
    onCreateTagGroup(name);
    setNewGroupName("");
    setCreatingGroup(false);
  };
  const submitSmartCollection = () => {
    if (!onCreateSmartCollection(smartCollectionName)) return;
    setSmartCollectionName("");
    setCreatingSmartCollection(false);
  };
  const submitSmartCollectionRename = () => {
    if (!renamingSmartCollectionId || !onRenameSmartCollection(renamingSmartCollectionId, smartCollectionNameDraft)) return;
    setRenamingSmartCollectionId("");
    setSmartCollectionNameDraft("");
  };
  const smartCollectionSummary = (collection: SmartCollection) => {
    const details = [collection.query ? `“${collection.query}”` : "无关键词"];
    details.push(smartCollectionSourceLabel(collection.sourceFilters));
    if (collection.dateFilter !== "any") details.push(`近 ${collection.dateFilter} 天`);
    if (collection.folderLabel) details.push(collection.folderLabel);
    if (collection.libraryIds !== null) {
      const names = collection.libraryIds.flatMap((id) => libraryNameById.get(id) ?? []);
      details.push(names.length === 1 ? names[0] : `${names.length || collection.libraryIds.length} 个资料库`);
    }
    return details.join(" · ");
  };
  const renderTagRow = (tag: SidebarTagSummary, label = tag.name, instanceKey = tag.normalizedName) => {
    const favorite = favoriteTagSet.has(tag.normalizedName);
    const currentGroupId = customGroupByTag.get(tag.normalizedName);
    const color = resolveTagColor(tagProperties, tag.normalizedName);
    return (
      <div
        className={`sidebar-tag-row ${selectedTag === tag.normalizedName ? "selected" : ""}`}
        draggable onDragStart={event=>{event.dataTransfer.setData("application/x-hub-tag",JSON.stringify({tagId:tag.normalizedName,label:tag.name}));event.dataTransfer.effectAllowed="copy";}}
        key={instanceKey}
        style={{ "--tag-color": color } as CSSProperties}
      >
        <button className="sidebar-tag-open" onClick={() => selectTag(tag)} title={`#${tag.name} · ${tag.count}${facetCountsTruncated ? "+" : ""} 项`}>
          <i className="sidebar-tag-dot" aria-hidden="true" />
          <span className="sidebar-tag-name">{label}</span>
          <small>{tag.count}{facetCountsTruncated ? "+" : ""}</small>
        </button>
        <button
          className={`sidebar-tag-favorite ${favorite ? "active" : ""}`}
          onClick={(event) => toggleFavorite(event, tag.normalizedName)}
          aria-label={favorite ? `取消收藏 ${tag.name}` : `收藏 ${tag.name}`}
          title={favorite ? "取消收藏标签" : "收藏标签"}
        >
          <Star size={13} fill={favorite ? "currentColor" : "none"} />
        </button>
        <button
          className={`sidebar-tag-more ${openTagMenu === instanceKey ? "active" : ""}`}
          onClick={(event) => {
            event.stopPropagation();
            setOpenTagMenu((current) => current === instanceKey ? "" : instanceKey);
          }}
          aria-label={`整理 ${tag.name}`}
          title="整理标签"
        >
          <MoreHorizontal size={14} />
        </button>
        {openTagMenu === instanceKey && (
          <div className="sidebar-tag-menu" role="menu" aria-label={`整理 ${tag.name}`}>
            <strong>移动到分组</strong>
            {customTagGroups.map((group) => (
              <button
                key={group.id}
                role="menuitem"
                onClick={() => {
                  onAssignTagToGroup(tag.normalizedName, currentGroupId === group.id ? null : group.id);
                  setOpenTagMenu("");
                }}
              >
                <span>{group.name}</span>
                {currentGroupId === group.id && <Check size={13} />}
              </button>
            ))}
            {customTagGroups.length === 0 && <small>还没有自定义分组</small>}
            <button
              role="menuitem"
              className="sidebar-tag-menu-create"
              onClick={() => {
                setCreatingGroup(true);
                setCustomGroupsOpen(true);
                setOpenTagMenu("");
              }}
            >
              <Plus size={13} /><span>新建分组…</span>
            </button>
          </div>
        )}
      </div>
    );
  };
  const renderSectionHeading = (
    label: string,
    count: number,
    open: boolean,
    onToggle: () => void,
    icon?: ReactNode,
    title?: string,
  ) => (
    <button className="sidebar-tag-section-heading" onClick={onToggle} aria-expanded={open} title={title}>
      {icon}
      <span>{label}</span>
      {count > 0 && <small>{count}</small>}
      {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
    </button>
  );

  if (activeView === "collections" && contextualTitle) return (
    <aside className="desktop-sidebar view-collections" aria-label="阅读导航">
      <div className="desktop-sidebar-brand">
        <div className="sidebar-home"><strong>阅读</strong></div>
        <button className="sidebar-collapse workspace-panel-toggle" onClick={onCollapse} title="收起左侧边栏" aria-label="收起左侧边栏"><PanelLeftClose size={17} /></button>
      </div>
      <CollectionNavigation libraries={spaces} />
    </aside>
  );

  return (
    <aside className={`desktop-sidebar view-${activeView}`} aria-label="桌面侧边栏" onContextMenu={(event) => event.preventDefault()}>
      <div className={`desktop-sidebar-brand${onOpenCommandPalette && !contextualTitle ? " has-palette-trigger" : ""}`}>
        {onOpenCommandPalette && !contextualTitle ? (
          <button
            type="button"
            className="sidebar-palette-trigger"
            onClick={onOpenCommandPalette}
            title="快速搜索、跳转空间或执行命令（Ctrl+P）"
            aria-label="打开命令面板"
          >
            <Search size={14} aria-hidden="true" />
            <span>搜索或跳转...</span>
            <kbd>Ctrl+P</kbd>
          </button>
        ) : (
          <button className="sidebar-home" onClick={() => onSelectView("home")} aria-label="返回首页">
            <strong>{contextualTitle ?? "axis"}</strong>
          </button>
        )}
        <button className="sidebar-collapse workspace-panel-toggle" onClick={onCollapse} title="收起左侧边栏" aria-label="收起左侧边栏">
          {onOpenCommandPalette && !contextualTitle ? <PanelLeft size={16} /> : <PanelLeftClose size={17} />}
        </button>
      </div>

      <div className="sidebar-context-scroll">
      <nav className="sidebar-primary-nav" aria-label="浏览视图">
        <div className="sidebar-nav-section-label"><span>工作区</span><small>axis · Base White</small></div>
        {([
          { id: "home", label: "搜索与全部", icon: <Search size={16} />, badge: 0 },
          { id: "favorites", label: "收藏", icon: <Star size={16} />, badge: favoriteCount },
          { id: "collections", label: "稍后阅读", icon: <Bookmark size={16} />, badge: readingCount },
          { id: "tasks", label: "任务", icon: <ListTodo size={16} />, badge: taskOpenCount },
          { id: "journals", label: "每日日志", icon: <CalendarDays size={16} />, badge: 0 },
          { id: "flashcards", label: "闪卡复习", icon: <BookOpenCheck size={16} />, badge: flashcardDueCount },
          { id: "insights", label: "洞察", icon: <BarChart3 size={16} />, badge: 0 },
          { id: "tags", label: "标签", icon: <Tags size={16} />, badge: tags.length },
        ] as const).map((item) => (
          <button
            key={item.id}
            type="button"
            data-nav={item.id}
            className={activeView === item.id ? "active" : ""}
            title={item.id === "journals" && journalCount > 0 ? `每日日志 · ${journalCount} 篇` : undefined}
            aria-current={activeView === item.id ? "page" : undefined}
            onClick={() => onSelectView(item.id)}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.badge > 0 && (
              <small className="sidebar-nav-badge">{item.badge}</small>
            )}
          </button>
        ))}
      </nav>

      {activeView === "journals" && !hideJournalNavigation && <section className="sidebar-journal-navigation">
        <JournalNavigation
          dates={journalDates}
          selectedDate={selectedJournalDate}
          onSelectDate={onSelectJournalDate}
        />
      </section>}

      <SidebarLibraryPanel
        spaces={spaces}
        libraryFacetCounts={libraryFacetCounts}
        facetCountsTruncated={facetCountsTruncated}
        selectedLibraryIds={selectedLibraryIds}
        renderLibraryIcon={renderLibraryIcon}
        onToggleLibrary={onToggleLibrary}
        onToggleAllLibraries={onToggleAllLibraries}
        onSelectLibraryOnly={onSelectLibraryOnly}
        onSelectAllLibrariesOnly={onSelectAllLibrariesOnly}
        onSelectLibraries={onSelectLibraries}
        onManageLibraries={onManageLibraries}
        onOpenPinnedLibrary={onOpenPinnedLibrary}
        onOpenLibraryLocation={onOpenLibraryLocation}
        onChangeLibraryIcon={onChangeLibraryIcon}
        onResetLibraryIcon={onResetLibraryIcon}
        isLibrariesViewActive={activeView === "libraries"}
        isSearchViewActive={activeView === "home"}
        hasActiveSearchConstraint={hasActiveSearchConstraint}
        activeLibraryId={activeLibraryId}
        activeFolderId={activeFolderId}
        onOpenLibrariesBrowser={openLibrariesBrowser}
      />

      {(!contextualTitle || (activeView !== "tags" && activeView !== "flashcards")) && (
        <SidebarPinnedSection
          spaces={spaces}
          smartCollections={smartCollections}
          favoriteResults={favoriteResults}
          viewHistory={viewHistory}
          historyCount={historyCount}
          historyActive={activeView === "history"}
          onOpenHistory={openHistoryView}
          onApplySmartCollection={onApplySmartCollection}
          onOpenPinnedLibrary={onOpenPinnedLibrary}
          onOpenPinnedResult={onOpenPinnedResult}
        />
      )}

      {activeView === "tags" && !hideTagNavigation && (
        <section className="sidebar-tags" aria-label="标签导航">
          <div className="sidebar-tags-heading">
            <strong>标签管理</strong>
            <button
              onClick={() => {
                setTagSection("custom");
                setCreatingGroup(true);
                setCustomGroupsOpen(true);
              }}
              title="新建标签分组"
              aria-label="新建标签分组"
            >
              <Plus size={15} />
            </button>
          </div>
          <div className="sidebar-tag-modes" role="tablist" aria-label="标签分类">
            <button className={tagSection === "fixed" ? "active" : ""} onClick={() => setTagSection("fixed")} role="tab" aria-selected={tagSection === "fixed"}>
              固定<small>{favoriteTagItems.length}</small>
            </button>
            <button className={tagSection === "hierarchy" ? "active" : ""} onClick={() => setTagSection("hierarchy")} role="tab" aria-selected={tagSection === "hierarchy"}>
              层级<small>{tagGroups.length}</small>
            </button>
            <button className={tagSection === "custom" ? "active" : ""} onClick={() => setTagSection("custom")} role="tab" aria-selected={tagSection === "custom"}>
              分组<small>{customTagGroups.length}</small>
            </button>
          </div>
          <label className="sidebar-tag-search">
            <Search size={14} />
            <input
              value={tagFilter}
              onChange={(event) => setTagFilter(event.target.value)}
              placeholder="搜索标签…"
              aria-label="搜索标签"
            />
            {tagFilter && <small>{visibleTags.length}</small>}
          </label>

          <div className="sidebar-tag-list">
            {tagsLoading && tags.length === 0 && <div className="sidebar-tag-empty">正在整理标签…</div>}
            {!tagsLoading && tags.length === 0 && <div className="sidebar-tag-empty">所选资料库中没有标签</div>}
            {tagFilter && tags.length > 0 && (
              <>
                <div className="sidebar-tag-search-summary">搜索结果</div>
                {visibleTags.map((tag) => renderTagRow(tag, tag.name, `search:${tag.normalizedName}`))}
                {visibleTags.length === 0 && <div className="sidebar-tag-empty">没有匹配标签</div>}
              </>
            )}
            {!tagFilter && tags.length > 0 && (
              <>
                  <div className="sidebar-tag-quick-links">
                    <button className={`sidebar-all-tags ${!selectedTag && tagOverviewMode === "all" ? "selected" : ""}`} onClick={onSelectTagsOverview}>
                      <Tags size={14} /><span>全部标签</span><small>{tags.length}</small>
                    </button>
                    <button className={`sidebar-cleanup-tags ${!selectedTag && tagOverviewMode === "cleanup" ? "selected" : ""}`} onClick={onSelectCleanupTags} title="用 Codex 检查全部标签，并审核整理建议">
                      <ShieldCheck size={14} /><span>全局健康检查</span>
                    </button>
                  </div>
                {tagSection === "fixed" && <>
                  <div className="sidebar-tag-static-heading"><Star size={13} /><span>固定标签</span><small>{favoriteTagItems.length}</small></div>
                  <div className="sidebar-tag-section pinned">
                    {favoriteTagItems.length > 0
                      ? favoriteTagItems.map((tag) => renderTagRow(tag, tag.name, `favorite:${tag.normalizedName}`))
                      : <div className="sidebar-tag-hint">点击标签属性中的星标可固定</div>}
                  </div>
                  {renderSectionHeading("常用标签", commonTags.length, commonOpen, () => setCommonOpen((value) => !value), <Hash size={13} />, "按当前资料库使用次数展示前 8 个")}
                  {commonOpen && <>
                    <div className="sidebar-tag-section">{commonTags.map((tag) => renderTagRow(tag, tag.name, `common:${tag.normalizedName}`))}</div>
                  </>}
                  {recentTagItems.length > 0 && <>
                    {renderSectionHeading("最近使用", recentTagItems.length, recentOpen, () => setRecentOpen((value) => !value), <Clock3 size={13} />)}
                    {recentOpen && <div className="sidebar-tag-section">{recentTagItems.map((tag) => renderTagRow(tag, tag.name, `recent:${tag.normalizedName}`))}</div>}
                  </>}
                </>}

                {tagSection === "hierarchy" && <div className="sidebar-tag-section sidebar-tag-groups">
                  {tagGroups.map((group) => {
                    const containsSelected = group.tags.some(({ tag }) => tag.normalizedName === selectedTag);
                    const expanded = expandedGroups[group.name] ?? containsSelected;
                    return <div className="sidebar-tag-group" key={group.name}>
                      <button className="sidebar-tag-group-heading" onClick={() => setExpandedGroups((current) => ({ ...current, [group.name]: !expanded }))} aria-expanded={expanded}>
                        {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}<span>{group.name}</span><small>{group.tags.length}</small>
                      </button>
                      {expanded && <div className="sidebar-tag-group-items">
                        {group.tags.map(({ tag, label }) => renderTagRow(tag, label, `path:${group.name}:${tag.normalizedName}`))}
                      </div>}
                    </div>;
                  })}
                  {tagGroups.length === 0 && <div className="sidebar-tag-hint">使用“父级 / 子级”命名即可形成层级标签</div>}
                </div>}

                {tagSection === "custom" && <>
                  <div className="sidebar-custom-groups-heading">
                    <span>自定义分组</span>
                    <button className="sidebar-add-tag-group" onClick={() => { setCreatingGroup(true); setCustomGroupsOpen(true); }} title="新建标签分组" aria-label="新建标签分组"><Plus size={14} /></button>
                  </div>
                  {customGroupsOpen && <div className="sidebar-tag-section sidebar-tag-groups">
                    {creatingGroup && <div className="sidebar-new-tag-group">
                      <input value={newGroupName} onChange={(event) => setNewGroupName(event.target.value)} onKeyDown={(event) => {
                        if (event.key === "Enter") submitNewGroup();
                        if (event.key === "Escape") { setCreatingGroup(false); setNewGroupName(""); }
                      }} placeholder="分组名称" aria-label="分组名称" autoFocus />
                      <button onClick={submitNewGroup} aria-label="创建分组"><Check size={13} /></button>
                      <button onClick={() => { setCreatingGroup(false); setNewGroupName(""); }} aria-label="取消"><X size={13} /></button>
                    </div>}
                    {customTagGroups.map((group) => {
                      const groupTags = customGroupTagItems.get(group.id) ?? [];
                      const containsSelected = group.tagIds.includes(selectedTag);
                      const expanded = expandedGroups[`custom:${group.id}`] ?? containsSelected;
                      return <div className="sidebar-tag-group" key={group.id}>
                        <div className="sidebar-tag-group-row">
                          <button className="sidebar-tag-group-heading" onClick={() => setExpandedGroups((current) => ({ ...current, [`custom:${group.id}`]: !expanded }))} aria-expanded={expanded}>
                            {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}<span>{group.name}</span><small>{groupTags.length}</small>
                          </button>
                          <button className="sidebar-delete-tag-group" onClick={() => onDeleteTagGroup(group.id)} title="删除分组，不会删除标签" aria-label={`删除分组 ${group.name}`}><Trash2 size={13} /></button>
                        </div>
                        {expanded && <div className="sidebar-tag-group-items">
                          {groupTags.length > 0 ? groupTags.map((tag) => renderTagRow(tag, tag.name, `custom:${group.id}:${tag.normalizedName}`)) : <div className="sidebar-tag-hint">从标签的 ··· 菜单加入</div>}
                        </div>}
                      </div>;
                    })}
                    {!creatingGroup && customTagGroups.length === 0 && <div className="sidebar-tag-hint">创建分组后，可从标签的 ··· 菜单加入</div>}
                  </div>}
                </>}
              </>
            )}
          </div>
        </section>
      )}

      <GlobalExclusionReviewNotice onOpen={onSelectCleanupTags} />
      <section className="sidebar-smart-collections" aria-label="智能集合">
        <div className="sidebar-smart-heading">
          <span><Bookmark size={13} /><strong>智能集合</strong>{smartCollections.length > 0 && <small>{smartCollections.length}</small>}</span>
          <button
            onClick={() => {
              setCreatingSmartCollection(true);
              setOpenSmartCollectionMenu("");
            }}
            disabled={!currentSearchCanBeSaved}
            title={currentSearchCanBeSaved ? "保存当前搜索和筛选" : "输入关键词或设置筛选后即可保存"}
            aria-label="保存当前搜索为智能集合"
          >
            <Plus size={14} />
          </button>
        </div>
        {creatingSmartCollection && (
          <div className="sidebar-smart-editor">
            <input
              autoFocus
              value={smartCollectionName}
              maxLength={60}
              placeholder="集合名称"
              aria-label="智能集合名称"
              onChange={(event) => setSmartCollectionName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") submitSmartCollection();
                if (event.key === "Escape") { setCreatingSmartCollection(false); setSmartCollectionName(""); }
              }}
            />
            <button onClick={submitSmartCollection} disabled={!smartCollectionName.trim()} aria-label="保存智能集合"><Check size={13} /></button>
            <button onClick={() => { setCreatingSmartCollection(false); setSmartCollectionName(""); }} aria-label="取消"><X size={13} /></button>
          </div>
        )}
        <div className="sidebar-smart-list">
          {smartCollections.map((collection) => (
            <div className={`sidebar-smart-row ${activeSmartCollectionId === collection.id ? "active" : ""}`} key={collection.id}>
              {renamingSmartCollectionId === collection.id ? (
                <div
                  className="sidebar-smart-editor rename"
                  data-hub-keyboard-scope="sidebar-smart-editor"
                  data-keyboard-open="true"
                >
                  <input
                    autoFocus
                    value={smartCollectionNameDraft}
                    maxLength={60}
                    aria-label={`重命名 ${collection.name}`}
                    onChange={(event) => setSmartCollectionNameDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") { event.preventDefault(); event.stopPropagation(); submitSmartCollectionRename(); }
                      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setRenamingSmartCollectionId(""); setSmartCollectionNameDraft(""); }
                    }}
                  />
                  <button onClick={submitSmartCollectionRename} disabled={!smartCollectionNameDraft.trim()} aria-label="保存名称"><Check size={13} /></button>
                  <button onClick={() => { setRenamingSmartCollectionId(""); setSmartCollectionNameDraft(""); }} aria-label="取消重命名"><X size={13} /></button>
                </div>
              ) : <>
                <button className="sidebar-smart-open" onClick={() => onApplySmartCollection(collection)} title={smartCollectionSummary(collection)}>
                  <Bookmark size={14} fill={activeSmartCollectionId === collection.id ? "currentColor" : "none"} />
                  <span><strong>{collection.name}</strong><small>{smartCollectionSummary(collection)}</small></span>
                </button>
                <button
                  className={`sidebar-smart-more ${openSmartCollectionMenu === collection.id ? "active" : ""}`}
                  onClick={() => setOpenSmartCollectionMenu((current) => current === collection.id ? "" : collection.id)}
                  title="管理智能集合"
                  aria-label={`管理 ${collection.name}`}
                ><MoreHorizontal size={14} /></button>
                {openSmartCollectionMenu === collection.id && (
                  <div
                    className="sidebar-smart-menu"
                    role="menu"
                    data-hub-keyboard-scope="sidebar-smart-menu"
                    data-keyboard-open="true"
                  >
                    <button role="menuitem" onClick={() => {
                      setRenamingSmartCollectionId(collection.id);
                      setSmartCollectionNameDraft(collection.name);
                      setOpenSmartCollectionMenu("");
                    }}><Pencil size={13} /><span>重命名</span></button>
                    <button className="danger" role="menuitem" onClick={() => {
                      onDeleteSmartCollection(collection.id);
                      setOpenSmartCollectionMenu("");
                    }}><Trash2 size={13} /><span>删除</span></button>
                  </div>
                )}
              </>}
            </div>
          ))}
          {!creatingSmartCollection && smartCollections.length === 0 && (
            <div className="sidebar-smart-empty">设置关键词或筛选后，点击＋保存</div>
          )}
        </div>
      </section>

      </div>
      {onOpenSettings && <div className="desktop-sidebar-footer">
        <button
          type="button"
          className="sidebar-settings-trigger"
          onClick={onOpenSettings}
          title="连接、MCP 与工作台设置"
          aria-label="打开设置"
        >
          <SlidersHorizontal size={14} aria-hidden="true" />
          <span>设置</span>
          <span className="sidebar-settings-dot" aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`sidebar-serif-toggle${readingSerif ? " active" : ""}`}
          onClick={toggleReadingSerif}
          aria-pressed={readingSerif}
          title={readingSerif ? "当前：衬线阅读字体（点击切回无衬线）" : "切换衬线/无衬线阅读字体"}
          aria-label="切换阅读字体"
        >
          <Type size={14} aria-hidden="true" />
        </button>
      </div>}
    </aside>
  );
});
