import { previewSourceTarget, PreviewEditableBody } from "./PreviewEditableBody";
import { HubEditorPages } from "./HubEditorPages";
import { AgentCitationPreview, type CitationLocation } from "./AgentCitationPreview";
import { createPortal } from "react-dom";
import { PreviewFrame, PreviewHeading, PreviewTitle, PreviewToolbar } from "./PreviewFrame";
import { canOpenResultSource } from "./ResultOpening";
import {
  ArrowUp,
  ArrowUpRight,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  FolderSearch,
  Link2,
  LoaderCircle,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Pin,
  PinOff,
  Star,
} from "lucide-react";
import { lazy, memo, Suspense, useCallback, useLayoutEffect, useEffect, useRef, useState, type Dispatch, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject, type SetStateAction } from "react";
import { favoriteDate, snippetFavoriteKey } from "./PageFavorites";
import { PreviewSelectionActions, type SelectionNotifyTone, type SelectionSnippetOutcome } from "./PreviewSelectionActions";
import { PreviewTocPopover } from "./PreviewTocPopover";
import { userProfileStorage } from "./UserProfileStorage";
import { SharedTaskPreviewStatus } from "./SharedTaskPreviewStatus";
import { useUnifiedTasks } from "./UnifiedTaskData";
import { findTaskForResult, isTaskPreviewResult } from "./TaskResultIdentity";
import type { SearchProvider } from "./ProviderLabels";
import { MobileReaderFontButton } from "./MobileAppearance";
import { runtimeCapabilities } from "./RuntimePlatform";
import { PreviewThemePicker, usePreviewTheme } from "./PreviewTheme";
import { PdfPreviewPanel } from "./PdfPreviewPanel";
import { isPdfContent } from "./PdfPreviewModel";
import { HighlightedText } from "./SearchPresentation";
import { formatDate, resultDisplayTitle, resultSectionLabel } from "./SearchResultPresentation";
import type {
  LibrarySummary,
  OcrImagePreview,
  PdfPagePreview,
  SearchResult,
} from "./SearchTypes";

const LazyPreviewTaskTitle = lazy(() => import("./PreviewTaskTitle"));
const LazyAgentInvestigation = lazy(() => import("./AgentInvestigation").then(module => ({ default: module.AgentInvestigation })));
const PREVIEW_WIDE_TEXT_KEY = "hub.preview.wide-text.v1";

function loadPreviewWideText(): boolean {
  try {
    return userProfileStorage.getItem(PREVIEW_WIDE_TEXT_KEY) === "true";
  } catch {
    return false;
  }
}

export type PreviewPaneProps = {
  onAskInsight?: (material: import("./AgentMaterials").AgentMaterial) => void;
  libraryLayout?: boolean;
  taskDetailLayout?: boolean;
  taskDetailHeader?: { collection: string; revision?: string; menuHost: HTMLDivElement | null };
  className?: string;
  favoritesLayout?: boolean;
  sourceIcon?: ReactNode;
  label?: string;
  onClose?: () => void;
  toolbarActions?: ReactNode;
  moreMenuItems?: ReactNode;
  contentBefore?: ReactNode;
  footer?: ReactNode;
  selected?: SearchResult;
  canGoBack: boolean;
  canGoForward: boolean;
  previewPinned: boolean;
  onNavigatePreviewHistory: (direction: -1 | 1) => void;
  onTogglePreviewPinned?: () => void;
  onLocateInLibrary?: (result: SearchResult) => void;
  onOpenPage?: (result: SearchResult) => void;
  selectedMatchTerms: string[];
  selectedSectionTitle?: string;
  previewMatchCount: number;
  previewMatchIndex: number;
  copiedResultId: string;
  spaces: LibrarySummary[];
  pdfPreview: PdfPagePreview | null;
  pdfPreviewPage?: number;
  pdfQuery?: string;
  ocrImagePreview: OcrImagePreview | null;
  previewLoading: boolean;
  previewMarkdown?: string | null;
  mobileDock?: ReactNode;
  renderedPreviewMarkdown: ReactNode;
  onOpenLink: (href?: string) => void;
  previewCard: RefObject<HTMLElement | null>;
  startWindowDrag: (event: ReactMouseEvent<HTMLElement>) => void;
  onCloseMobilePreview: () => void;
  setPdfPreviewPage: Dispatch<SetStateAction<number>>;
  navigatePreviewMatch: (direction: number) => void;
  copySelectedLink: () => void | Promise<void>;
  openSelectedResult: (result?: SearchResult, source?: "result" | "preview") => void;
  providerName: (provider: SearchProvider) => string;
  journalDate?: string;
  canNavigateJournalOlder?: boolean;
  canNavigateJournalNewer?: boolean;
  onNavigateJournalDate?: (direction: -1 | 1) => void;
  isFavorite?: boolean;
  snippetFavoriteIds?: ReadonlySet<string>;
  onToggleFavorite?: (result: SearchResult) => SelectionSnippetOutcome;
  onToggleSnippetFavorite?: (result: SearchResult) => SelectionSnippetOutcome;
  previewFocusMode?: boolean;
  onTogglePreviewFocus?: () => void;
  onNotify?: (message: string, tone?: SelectionNotifyTone) => void;
};

export const PreviewPane = memo(function PreviewPane({
  onAskInsight,
  className,
  favoritesLayout = false,
  libraryLayout = false,
  taskDetailLayout = false,
  taskDetailHeader,
  sourceIcon,
  label,
  onClose,
  toolbarActions,
  moreMenuItems,
  contentBefore,
  footer,
  selected,
  canGoBack,
  canGoForward,
  previewPinned,
  onNavigatePreviewHistory,
  onTogglePreviewPinned,
  onLocateInLibrary,
  onOpenPage,
  selectedMatchTerms,
  selectedSectionTitle,
  previewMatchCount,
  previewMatchIndex,
  copiedResultId,
  spaces,
  pdfPreview,
  pdfPreviewPage,
  pdfQuery = "",
  ocrImagePreview,
  previewLoading,
  previewMarkdown,
  renderedPreviewMarkdown,
  mobileDock,
  onOpenLink,
  previewCard,
  startWindowDrag,
  onCloseMobilePreview,
  setPdfPreviewPage,
  navigatePreviewMatch,
  copySelectedLink,
  openSelectedResult,
  providerName,
  journalDate,
  canNavigateJournalOlder,
  canNavigateJournalNewer,
  onNavigateJournalDate,
  isFavorite = false,
  snippetFavoriteIds,
  onToggleFavorite,
  onToggleSnippetFavorite,
  previewFocusMode = false,
  onTogglePreviewFocus,
  onNotify,
}: PreviewPaneProps) {
  const libraryPaper = libraryLayout && runtimeCapabilities.desktop;
  const contentRef = useRef<HTMLDivElement>(null);
  const libraryScrollRef = useRef<HTMLDivElement>(null);
  const scrollRef = libraryPaper ? libraryScrollRef : contentRef;
  const moreMenuRef = useRef<HTMLDetailsElement>(null);
  const previewTheme = usePreviewTheme(scrollRef);
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      const menu = moreMenuRef.current;
      if (!menu?.open) return;
      if (event.target instanceof Node && menu.contains(event.target)) return;
      menu.open = false;
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);
  const closeMoreMenu = useCallback(() => {
    const menu = moreMenuRef.current;
    if (!menu) return;
    menu.open = false;
    const parent = menu.closest<HTMLDetailsElement>(".workspace-secondary-menu");
    if (parent) {
      parent.open = false;
      parent.querySelector("summary")?.focus();
    }
  }, []);
  const [wideText, setWideText] = useState<boolean>(loadPreviewWideText);
  const toggleWideText = useCallback(() => {
    setWideText((current) => {
      const next = !current;
      try {
        userProfileStorage.setItem(PREVIEW_WIDE_TEXT_KEY, String(next));
      } catch {
        // Ignore storage unavailability so reading still works.
      }
      return next;
    });
  }, []);
  const [citation, setCitation] = useState<CitationLocation | null>(null);
  const previousScroll = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (!libraryScrollRef.current) return;
    previousScroll.current = null;
    libraryScrollRef.current.scrollTop = 0;
  }, [selected?.id]);
  const showCitation = useCallback((value: CitationLocation | null) => {
    if (value && previousScroll.current === null) previousScroll.current = scrollRef.current?.scrollTop ?? 0;
    setCitation(value);
  }, [scrollRef]);
  useLayoutEffect(() => {
    if (!citation && previousScroll.current !== null) {
      if (scrollRef.current) scrollRef.current.scrollTop = previousScroll.current;
      previousScroll.current = null;
    }
  }, [citation, scrollRef]);
  useEffect(() => { setCitation(null); }, [selected?.id, previewMarkdown]);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const updateScrollTop = useCallback(() => {
    const scroll = scrollRef.current;
    setShowScrollTop(Boolean(scroll && scroll.scrollTop > scroll.clientHeight / 2 && scroll.scrollHeight > scroll.clientHeight));
  }, [scrollRef]);
  useEffect(() => {
    updateScrollTop();
  }, [selected?.id, previewMarkdown, previewLoading, updateScrollTop]);
  const didaStatus = selected?.provider === "dida365"
    ? previewMarkdown?.match(/^\*\*状态[：:]\*\*\s*(已完成|已放弃|未完成)/m)?.[1]
      ?? (selected.taskStatus === 2 ? "已完成" : selected.taskStatus === -1 ? "已放弃" : "未完成")
    : undefined;
  const didaTitle = selected?.documentTitle?.trim() || selected?.title || "";
  const possibleTask = isTaskPreviewResult(selected);
  const indexedSection = selected?.provider === "craft" && selected.contentType === "markdown_section" && selected.sourceType === "craft_page";
  const sharedTasks = useUnifiedTasks({ enabled: possibleTask && indexedSection });
  const taskPreview = possibleTask && (!indexedSection || !!findTaskForResult(sharedTasks.dashboard.tasks, selected));
  const previewTarget = selected && runtimeCapabilities.desktop && !taskPreview && !ocrImagePreview && !pdfPreview ? previewSourceTarget(selected) : undefined;
  const pageLibrary = previewTarget?.provider === "obsidian" && spaces.find(space => space.id === previewTarget.libraryId);
  function withPageLinks(body: ReactNode) {
    return selected && onOpenPage && pageLibrary
      ? <HubEditorPages key={JSON.stringify([pageLibrary.id, selected.documentId])} source={selected}
          library={pageLibrary} navigate={onOpenPage}>{body}</HubEditorPages>
      : body;
  }
  const themedDocument = runtimeCapabilities.platform !== "android" && !isPdfContent(selected?.contentType) && !pdfPreview && !ocrImagePreview && !taskPreview && !!renderedPreviewMarkdown;
  const canOpenSource = canOpenResultSource(selected, spaces, runtimeCapabilities.platform);
  const supportsFavorites = Boolean(selected && selected.provider !== "hub");
  const unifiedDesktopBar = runtimeCapabilities.platform !== "android" && Boolean(onTogglePreviewFocus);
  const copyTitleText = selected && isPdfContent(selected.contentType) ? "复制本机 PDF 当前页链接" : selected?.provider === "hub" ? "复制内容" : "复制结果链接";
  const openTitleText = selected
    ? (selected.provider === "hub" ? `在${selected.contentType === "reading" ? "阅读" : "闪卡"}中打开` : runtimeCapabilities.platform === "android" && selected.provider === "craft" ? "在浏览器中打开 Craft" : `在 ${providerName(selected.provider)} 中打开`)
    : "";
  const showMoreMenu = Boolean(journalDate || moreMenuItems || unifiedDesktopBar);
  const [editHost, setEditHost] = useState<HTMLSpanElement | null>(null);
  const [sourceTitle, setSourceTitle] = useState<{pageId: string; text: string}>();
  const showSourceTitle = useCallback((pageId: string, text: string) => {
    setSourceTitle(old => old?.pageId === pageId && old.text === text ? old : {pageId, text});
  }, []);
  const hasSourceTitle = previewTarget?.provider === "craft" &&
    (previewTarget.pageId === previewTarget.documentId || selected?.contentType === "craft_subpage");
  const displayTitle = hasSourceTitle && sourceTitle?.pageId === previewTarget.pageId
    ? sourceTitle.text : selected ? resultDisplayTitle(selected) : "";
  const titleContent = (actions?: ReactNode) => selected && <>
    <PreviewTitle agentSource={{result:selected}} key={selected.id} text={displayTitle} className={taskPreview ? "preview-dida-heading" : undefined} actions={actions ?? (previewTarget && !libraryPaper ? <span ref={setEditHost} /> : undefined)}>
      {taskPreview && <SharedTaskPreviewStatus result={selected} fallbackStatus={didaStatus}/>}
      {selected.provider === "dida365" && /\[[^\]]+\]\([^)]+\)/.test(didaTitle)
        ? <Suspense fallback={<HighlightedText text={resultDisplayTitle(selected)} terms={selectedMatchTerms} navigable />}>
          <LazyPreviewTaskTitle markdown={didaTitle} terms={selectedMatchTerms} onOpenLink={onOpenLink} />
        </Suspense>
        : <HighlightedText text={displayTitle} terms={selectedMatchTerms} navigable />}
    </PreviewTitle>
    {selectedSectionTitle && (
      <div className="preview-section-title">
        <span>{resultSectionLabel(selected)}</span>
        <HighlightedText text={selectedSectionTitle} terms={selectedMatchTerms} navigable />
      </div>
    )}
  </>;
  const libraryHeader = (editAction?: ReactNode) => <>{titleContent(editAction)}{contentBefore}</>;
  const favoriteDates = selected && [
    favoriteDate(selected.favoritedAt) && `收藏于 ${favoriteDate(selected.favoritedAt)}`,
    favoriteDate(selected.modifiedAt) && `原文更新于 ${favoriteDate(selected.modifiedAt)}`,
  ].filter(Boolean).join(" · ");
  const libraryUpdated = libraryPaper && formatDate(selected?.modifiedAt);
  const favoriteIsSnippet = favoritesLayout && selected?.favoriteKind === "snippet";
  const previewFavorite = favoriteIsSnippet && selected ? Boolean(snippetFavoriteIds?.has(snippetFavoriteKey(selected))) : isFavorite;
  const previewFavoriteLabel = `${previewFavorite ? "取消收藏" : "收藏"}${favoriteIsSnippet ? "片段" : "本页"}`;

  const outline = selected && !libraryPaper && runtimeCapabilities.platform !== "android" && !citation && !isPdfContent(selected.contentType)
    ? <PreviewTocPopover contentRef={contentRef} contentKey={`${selected.id}:${previewMarkdown?.length ?? 0}`} onJump={taskDetailHeader ? closeMoreMenu : undefined} />
    : null;
  const previewMenu = selected && (showMoreMenu || taskDetailHeader) && (
    <details ref={moreMenuRef} className="preview-more-menu" onKeyDown={(event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }
    }}>
      <summary title="更多预览操作" aria-label={taskDetailHeader ? undefined : "更多预览操作"}>{taskDetailHeader ? <><ChevronRight size={14} /><span>预览操作</span></> : <MoreHorizontal size={16} />}</summary>
      <div>
        {taskDetailHeader && outline}
        {unifiedDesktopBar && <>
          <button type="button" className="preview-copy-action" aria-label={copiedResultId === selected.id ? "已复制" : copyTitleText} title={copiedResultId === selected.id ? "已复制" : copyTitleText} onClick={() => { void copySelectedLink(); closeMoreMenu(); }}>
            {copiedResultId === selected.id ? <Check size={14} /> : copyTitleText === "复制内容" ? <Copy size={14} /> : <Link2 size={14} />}
            <span>{copiedResultId === selected.id ? "已复制" : copyTitleText}</span>
          </button>
          <button type="button" className="preview-open-action" aria-label={openTitleText} title={openTitleText} disabled={!canOpenSource} onClick={() => { openSelectedResult(selected, "preview"); closeMoreMenu(); }}>
            <ArrowUpRight size={14} />
            <span>{openTitleText}</span>
          </button>
          <div className="preview-more-divider" role="separator" />
          {(favoritesLayout || taskDetailLayout) && onTogglePreviewPinned && <button type="button" aria-pressed={previewPinned} aria-label={previewPinned ? "解除固定预览" : "固定预览"} onClick={() => { onTogglePreviewPinned(); closeMoreMenu(); }}>
            {previewPinned ? <PinOff size={14} /> : <Pin size={14} />}
            <span>{previewPinned ? "解除固定预览" : "固定预览"}</span>
          </button>}
          {taskDetailLayout && onTogglePreviewFocus && <button type="button" aria-pressed={previewFocusMode} onClick={() => { onTogglePreviewFocus(); closeMoreMenu(); }}>
            {previewFocusMode ? <Minimize2 size={14} /> : <Maximize2 size={14} />}<span>{previewFocusMode ? "退出专注阅读" : "全宽专注阅读"}</span>
          </button>}
          {taskDetailLayout && supportsFavorites && onToggleFavorite && <button type="button" aria-pressed={previewFavorite} onClick={() => {
            try { onToggleFavorite(selected); closeMoreMenu(); }
            catch (reason) { onNotify?.(`收藏操作失败：${reason instanceof Error ? reason.message : String(reason)}`, "error"); }
          }}><Star size={14} fill={previewFavorite ? "currentColor" : "none"} /><span>{previewFavoriteLabel}</span></button>}
          {(favoritesLayout || taskDetailHeader) && onClose && <button type="button" onClick={() => { onClose(); closeMoreMenu(); }}><span>关闭预览</span></button>}
          <button type="button" disabled={!canGoBack} onClick={() => { onNavigatePreviewHistory(-1); closeMoreMenu(); }}>
            <ArrowLeft size={14} />
            <span>上一个预览</span>
            <small>Alt+←</small>
          </button>
          <button type="button" disabled={!canGoForward} onClick={() => { onNavigatePreviewHistory(1); closeMoreMenu(); }}>
            <ArrowRight size={14} />
            <span>下一个预览</span>
            <small>Alt+→</small>
          </button>
          <div className="preview-more-divider" role="separator" />
        </>}
        {journalDate && <>
          <button disabled={!canNavigateJournalOlder} onClick={() => { onNavigateJournalDate?.(1); closeMoreMenu(); }}><ChevronLeft size={16} /><span>较早的日志</span></button>
          <button disabled={!canNavigateJournalNewer} onClick={() => { onNavigateJournalDate?.(-1); closeMoreMenu(); }}><ChevronRight size={16} /><span>较新的日志</span><small>{journalDate}</small></button>
        </>}
        {moreMenuItems}
        {runtimeCapabilities.platform !== "android" && onTogglePreviewFocus && (
          <button type="button" aria-pressed={wideText} onClick={toggleWideText}>
            {wideText ? <Check size={14} /> : null}
            <span>宽松行宽</span>
          </button>
        )}
        {unifiedDesktopBar && themedDocument && !citation && (
          <div className="preview-more-theme">
            <PreviewThemePicker {...previewTheme} sourceLayout={selected.provider === "craft"} />
          </div>
        )}
      </div>
    </details>
  );
  const previewHeading = selected ? (
    <PreviewHeading provider={selected.provider} source={taskDetailHeader ? <div className="task-preview-source" title={[providerName(selected.provider), taskDetailHeader.collection, taskDetailHeader.revision && `rev#${taskDetailHeader.revision}`].filter(Boolean).join(" · ")}>
      <span>{providerName(selected.provider)}</span><span aria-hidden="true">·</span><span className="task-preview-collection">{taskDetailHeader.collection}</span>
      {taskDetailHeader.revision && <><span aria-hidden="true">·</span><span>rev#{taskDetailHeader.revision}</span></>}
    </div> : <>
          {sourceIcon ?? <span className={`provider-badge ${selected.provider}`}>{providerName(selected.provider)}</span>}
          <span className="preview-path" title={`${selected.spaceName} / ${selected.path}${selected.sourceTitle ? ` / ${selected.sourceTitle}` : ""}`}>{sourceIcon && `${providerName(selected.provider)} · `}{selected.spaceName} / {selected.path}{selected.sourceTitle && <span> / {selected.sourceTitle}</span>}{(isPdfContent(selected.contentType)?pdfPreviewPage??pdfPreview?.pageNumber??selected.pageNumber:selected.pageNumber) && <span> / 第 {isPdfContent(selected.contentType)?pdfPreviewPage??pdfPreview?.pageNumber??selected.pageNumber:selected.pageNumber} 页</span>}</span>
    </>} actions={<PreviewToolbar
      copied={copiedResultId === selected.id} onCopy={copySelectedLink}
      copyTitle={copyTitleText}
      hideDefaultActions={unifiedDesktopBar}
      onClose={favoritesLayout || taskDetailHeader ? undefined : onClose}
      openTitle={openTitleText}
      openDisabled={!canOpenSource} onOpen={() => openSelectedResult(selected, "preview")}
    >
          <button className="mobile-preview-back" title="返回结果列表" onClick={onCloseMobilePreview}><ChevronLeft size={20} /><span>返回</span></button>
          {runtimeCapabilities.mobile && mobileDock && <span className="mobile-reader-location"><strong>{selected.libraryName || selected.spaceName}</strong><small title={selected.path}>{selected.path}</small></span>}
          {runtimeCapabilities.mobile && mobileDock && <MobileReaderFontButton/>}
          {previewMatchCount > 0 && (unifiedDesktopBar ? (
            <span className="preview-match-pill" role="group" aria-label="文档内命中跳转">
              <span className="match-counter" aria-label={`第 ${previewMatchIndex + 1} 个命中，共 ${previewMatchCount} 个`}>{previewMatchIndex + 1}/{previewMatchCount}</span>
              <button type="button" title="上一个命中" aria-label="上一个命中" onClick={() => navigatePreviewMatch(-1)}><ChevronUp size={14} /></button>
              <button type="button" title="下一个命中" aria-label="下一个命中" onClick={() => navigatePreviewMatch(1)}><ChevronDown size={14} /></button>
            </span>
          ) : <>
            <span className="match-counter" aria-label={`第 ${previewMatchIndex + 1} 个命中，共 ${previewMatchCount} 个`}>{previewMatchIndex + 1}/{previewMatchCount}</span>
            <button title="上一个命中" aria-label="上一个命中" onClick={() => navigatePreviewMatch(-1)}><ChevronUp size={16} /></button>
            <button title="下一个命中" aria-label="下一个命中" onClick={() => navigatePreviewMatch(1)}><ChevronDown size={16} /></button>
          </>)}
          {unifiedDesktopBar && onLocateInLibrary && selected.provider !== "hub" && (
            <button type="button" className="preview-locate-btn" title="在资料库层级中打开" aria-label="在资料库层级中打开" onClick={() => onLocateInLibrary(selected)}><FolderSearch size={15} /></button>
          )}
          {unifiedDesktopBar && onTogglePreviewPinned && !favoritesLayout && !taskDetailLayout && (
            <button type="button" className={`preview-pin${previewPinned ? " active" : ""}`} title={previewPinned ? "解除固定预览" : "固定预览"} aria-label={previewPinned ? "解除固定预览" : "固定预览"} aria-pressed={previewPinned} onClick={onTogglePreviewPinned}>{previewPinned ? <PinOff size={15} /> : <Pin size={15} />}</button>
          )}
          {unifiedDesktopBar && (previewMatchCount > 0 || (onLocateInLibrary && selected.provider !== "hub") || (onTogglePreviewPinned && !taskDetailLayout)) && <span className="preview-toolbar-sep" aria-hidden="true" />}
          {!unifiedDesktopBar && <>
            <button title="上一个预览（Alt+←）" aria-label="上一个预览" disabled={!canGoBack} onClick={() => onNavigatePreviewHistory(-1)}><ArrowLeft size={16} /></button>
            <button title="下一个预览（Alt+→）" aria-label="下一个预览" disabled={!canGoForward} onClick={() => onNavigatePreviewHistory(1)}><ArrowRight size={16} /></button>
            {onTogglePreviewPinned && <button className={`preview-pin ${previewPinned ? "active" : ""}`} title={previewPinned ? "解除固定预览" : "固定预览"} aria-label={previewPinned ? "解除固定预览" : "固定预览"} aria-pressed={previewPinned} onClick={onTogglePreviewPinned}>{previewPinned ? <PinOff size={16} /> : <Pin size={16} />}</button>}
          </>}
          {!taskDetailHeader && outline}
          {runtimeCapabilities.platform !== "android" && !taskDetailLayout && onTogglePreviewFocus && (
            <button
              type="button"
              className={`preview-focus-btn${previewFocusMode ? " active" : ""}`}
              title={previewFocusMode ? "退出专注阅读（Esc）" : "全宽专注阅读"}
              aria-label={previewFocusMode ? "退出专注阅读" : "全宽专注阅读"}
              aria-pressed={previewFocusMode}
              onClick={onTogglePreviewFocus}
            >
              {previewFocusMode ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
          )}
          {!taskDetailLayout && supportsFavorites && onToggleFavorite && (
            <button
              type="button"
              className={`preview-favorite-btn${previewFavorite ? " active" : ""}`}
              title={previewFavoriteLabel}
              aria-label={previewFavoriteLabel}
              aria-pressed={previewFavorite}
              onClick={() => {
                try {
                  onToggleFavorite(selected);
                } catch (reason) {
                  const detail = reason instanceof Error ? reason.message : String(reason);
                  onNotify?.(`收藏操作失败：${detail}`, "error");
                }
              }}
            >
              <Star size={15} fill={previewFavorite ? "currentColor" : "none"} />
            </button>
          )}
          {toolbarActions}
          {runtimeCapabilities.desktop && selected.provider !== "hub" && <Suspense fallback={null}><LazyAgentInvestigation result={selected} compact favoritesStyle={favoritesLayout || Boolean(taskDetailHeader)} onPreviewCitation={showCitation} onAskInsight={onAskInsight}/></Suspense>}
          {!taskDetailHeader && previewMenu}
    </PreviewToolbar>}>
      {!favoritesLayout && !taskDetailLayout && !libraryPaper && titleContent()}
    </PreviewHeading>
  ) : null;
  const scrollTopButton = !citation && showScrollTop && (
    <button type="button" className="preview-scroll-top" aria-label="回到预览顶部" title="回到顶部" onClick={() => {
      const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      scrollRef.current?.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
    }}><ArrowUp size={18} aria-hidden="true" /></button>
  );
  return (
    <PreviewFrame toolbar={libraryPaper ? previewHeading : undefined}
      paperScroll={libraryPaper ? { className: "preview-library-scroll", ref: libraryScrollRef, onScroll: updateScrollTop } : undefined}
      overlay={libraryPaper ? scrollTopButton : undefined}
      className={`${className || ""}${citation ? " preview-citation-active" : ""}${themedDocument && previewTheme.theme === "craft" ? " preview-theme-craft" : ""}${runtimeCapabilities.platform !== "android" && wideText ? " preview-wide-text" : ""}${unifiedDesktopBar ? " preview-unified-bar" : ""}${favoritesLayout ? " favorite-paper" : ""}${libraryPaper ? " preview-library-paper" : ""}`} label={label} cardRef={previewCard} empty={!selected ? <div className="preview-placeholder">选择一个结果以预览完整页面</div> : undefined} onMouseDown={(event) => {
      if (event.target === event.currentTarget) startWindowDrag(event);
    }}>
      {selected && (
        <>
            {!libraryPaper && previewHeading}
            {taskDetailHeader?.menuHost && createPortal(previewMenu, taskDetailHeader.menuHost)}
            {!unifiedDesktopBar && themedDocument && !citation && <PreviewThemePicker {...previewTheme} sourceLayout={selected.provider === "craft"} />}
            <div className="preview-content" ref={contentRef} onScroll={libraryPaper ? undefined : updateScrollTop}>
              {citation && <AgentCitationPreview value={{...citation,onReturn:()=>{showCitation(null);citation.onReturn();}}}/> }
              <div hidden={!!citation}>
              {favoritesLayout && <>
                {favoriteDates && <div className="favorite-paper-dates">{favoriteDates}</div>}
                {titleContent()}
              </>}
              {libraryPaper && <div className="preview-library-metadata">
                <span>{selected.libraryName || selected.spaceName || providerName(selected.provider)}</span>
                {libraryUpdated && <span>更新于 {libraryUpdated}</span>}
              </div>}
              {taskDetailLayout && titleContent()}
              {libraryPaper ? !previewTarget && libraryHeader() : contentBefore}
              {previewTarget ? withPageLinks(<PreviewEditableBody key={JSON.stringify(previewTarget)} target={previewTarget} result={selected} onSourceTitle={showSourceTitle} renderHeader={libraryPaper ? libraryHeader : action => editHost && createPortal(action, editHost)} onOpenOriginal={result => openSelectedResult(result, "preview")}>
                {previewLoading ? <div className="preview-loading"><LoaderCircle className="spin" />正在加载预览…</div> : renderedPreviewMarkdown}
              </PreviewEditableBody>) : isPdfContent(selected.contentType) ? <PdfPreviewPanel key={selected.sourceItemId ?? selected.id} selected={selected} query={pdfQuery} page={pdfPreviewPage ?? pdfPreview?.pageNumber ?? selected.pageNumber ?? 1} preview={pdfPreview} loading={previewLoading} error={previewMarkdown} terms={selectedMatchTerms} onPageChange={setPdfPreviewPage}/> : previewLoading ? (
                <div className="preview-loading"><LoaderCircle className="spin" />正在加载预览…</div>
              ) : ocrImagePreview ? (
                <div className="ocr-image-preview">
                  {ocrImagePreview.imageDataUrl && <img src={ocrImagePreview.imageDataUrl} alt={selected.title} />}
                  {ocrImagePreview.note && <p className="preview-note">{ocrImagePreview.note}</p>}
                  <h2>识别文字</h2>
                  <div className="ocr-text"><HighlightedText text={ocrImagePreview.ocrText} terms={selectedMatchTerms} navigable /></div>
                </div>
              ) : renderedPreviewMarkdown ?? (
                <div className="preview-unavailable"><strong>暂无本地预览</strong><p>可在来源应用中查看完整内容。</p><button disabled={!canOpenSource} onClick={() => openSelectedResult(selected, "preview")}>在 {providerName(selected.provider)} 中打开 <ArrowUpRight size={15} /></button></div>
              )}
              {!previewLoading && footer}
              </div>
            </div>
            {!citation && !isPdfContent(selected.contentType) && previewMatchCount > 0 && <nav className="mobile-preview-navigation" aria-label="搜索命中导航">
                <button type="button" onClick={() => navigatePreviewMatch(-1)}><ChevronUp size={18} />上一处</button>
                <span>{Math.max(0, previewMatchIndex + 1)} / {previewMatchCount}</span>
                <button type="button" onClick={() => navigatePreviewMatch(1)}>下一处<ChevronDown size={18} /></button>
            </nav>}
            {!libraryPaper && scrollTopButton}
            {runtimeCapabilities.mobile && !previewLoading && !citation && mobileDock}
            <PreviewSelectionActions
              scrollRef={scrollRef}
              contentKey={selected.id}
              title={resultDisplayTitle(selected)}
              agentEntry={selected.provider !== "hub" ? { result: selected } : null}
              isSnippetSaved={supportsFavorites && snippetFavoriteIds ? (text) => snippetFavoriteIds.has(snippetFavoriteKey({ ...selected, favoriteKind: "snippet", snippet: text })) : undefined}
              onSaveSnippet={supportsFavorites && onToggleSnippetFavorite ? (text) => onToggleSnippetFavorite({ ...selected, favoriteKind: "snippet", snippet: text }) : undefined}
              onNotify={onNotify}
              enabled={!citation && !isPdfContent(selected.contentType) && !previewLoading}
            />
        </>
      )}
    </PreviewFrame>
  );
});
