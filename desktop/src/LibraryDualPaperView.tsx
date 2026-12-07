import { contentPageId, contentPrefix, resultContentPrefix } from "./PreviewContentDependency";
import { invoke } from "@tauri-apps/api/core";
import { ArrowLeftRight, Columns2, Sparkles, X } from "lucide-react";
import { lazy, Suspense, useContext, useEffect, useRef, useState, type CSSProperties } from "react";
import { AgentPanelContext, AgentTextMaterialContext } from "./StandaloneAgentLauncher";
import { providerName } from "./ProviderLabels";
import { LibraryPreviewComparison } from "./LibraryPreviewDocument";
import { PreviewTitle } from "./PreviewTitle";
import type { SearchResult } from "./SearchTypes";
import { useSplitPanePercent } from "./useSplitPanePercent";

const LazyPreviewRenderer = lazy(async () => ({
  default: (await import("./AxisMarkdownReading")).HubPreviewDocument,
}));

const EMPTY_TERMS: string[] = [];

function useLocalDocumentContent(result: SearchResult | null) {
  const [state, setState] = useState<{ key: string; markdown: string; loading: boolean; error: string }>({
    key: "",
    markdown: "",
    loading: false,
    error: "",
  });

  const [revision, setRevision] = useState(0);
  useEffect(() => {
    function refresh(event: Event) {
      const target = (event as CustomEvent).detail?.target;
      if (target && result && resultContentPrefix(result).startsWith(contentPrefix(target))) setRevision(value => value + 1);
    }
    window.addEventListener("hub:preview-blocks-committed", refresh);
    return () => window.removeEventListener("hub:preview-blocks-committed", refresh);
  }, [result]);
  const docKey = result
    ? `${result.spaceId}:${result.documentId}:${result.blockId ?? ""}:${result.id}`
    : "";

  useEffect(() => {
    if (!result) return;
    let cancelled = false;
    setState({ key: docKey, markdown: "", loading: true, error: "" });
    const req =
      result.provider === "hub" && (result.contentType === "reading" || result.contentType === "flashcard")
        ? invoke<string>("module_search_document", { kind: result.contentType, id: result.documentId })
        : invoke<string>("local_document", {
            spaceId: result.spaceId,
            documentId: result.documentId,
            pageId: result.provider === "craft" ? contentPageId(result) : undefined,
            resultId: result.id,
          });
    req
      .then((text) => {
        if (!cancelled) {
          setState({ key: docKey, markdown: typeof text === "string" ? text : "", loading: false, error: "" });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setState({
            key: docKey,
            markdown: "",
            loading: false,
            error: err instanceof Error ? err.message : String(err ?? "读取文档失败"),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [docKey, result, revision]);

  return state;
}

function DualPaperSheet({
  result,
  sideLabel,
  content,
  onFocusSingle,
  onOpenSubpage,
}: {
  result: SearchResult;
  sideLabel: string;
  content: { markdown: string; loading: boolean; error: string };
  onFocusSingle: (result: SearchResult) => void;
  onOpenSubpage?: (href: string, title: string, compare: boolean) => void;
}) {
  return (
    <article className="library-dual-sheet" aria-label={`${sideLabel}：${result.title}`}>
      <header className="library-dual-sheet-header">
        <div className="library-dual-sheet-crumb">
          <span className="library-dual-side-badge">{sideLabel}</span>
          <span className="library-dual-provider">{providerName(result.provider)}</span>
          <span className="library-dual-sep">·</span>
          <span className="library-dual-path" title={result.path || result.libraryName}>
            {result.path || result.libraryName}
          </span>
        </div>
        <button
          type="button"
          className="library-dual-sheet-focus"
          title="仅保留此文档进入单页阅读"
          onClick={() => onFocusSingle(result)}
        >
          单页打开
        </button>
      </header>
      <div className="library-dual-sheet-body">
        <div className="library-dual-sheet-article">
          <PreviewTitle key={result.id} className="library-dual-sheet-title" text={result.title} />
          {content.loading ? (
            <p className="library-dual-sheet-status" role="status">正在读取本地缓存内容…</p>
          ) : content.error ? (
            <p className="library-dual-sheet-status is-error" role="alert">读取失败：{content.error}</p>
          ) : !content.markdown.trim() ? (
            <p className="library-dual-sheet-status">此文档暂无本地正文缓存。</p>
          ) : (
            <Suspense fallback={<p className="library-dual-sheet-status">正在渲染文档…</p>}>
              <LibraryPreviewComparison.Provider value={onOpenSubpage && ((href, title) => onOpenSubpage(href, title, true))}>
                <LazyPreviewRenderer
                  selected={result}
                  markdown={content.markdown}
                  matchTerms={EMPTY_TERMS}
                  hasSectionContext={false}
                  libraryLayout={Boolean(onOpenSubpage)}
                  onOpenLink={(href, title) => { if (href?.startsWith("#craft-subpage=") && title) onOpenSubpage?.(href, title, false); }}
                />
              </LibraryPreviewComparison.Provider>
            </Suspense>
          )}
        </div>
      </div>
    </article>
  );
}

export function LibraryDualPaperView({
  papers,
  onSwap,
  onClose,
  onFocusSingle,
  onOpenSubpage,
}: {
  papers: [SearchResult, SearchResult];
  onSwap: () => void;
  onClose: () => void;
  onFocusSingle: (result: SearchResult) => void;
  onOpenSubpage?: (side: 0 | 1, href: string, title: string, compare: boolean) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const dualSplit = useSplitPanePercent({
    storageKey: "hub.library-browse.dual-split-percent.v1",
    defaultPercent: 50,
    minPercent: 30,
    maxPercent: 70,
    containerRef: wrapRef,
  });
  const leftContent = useLocalDocumentContent(papers[0]);
  const rightContent = useLocalDocumentContent(papers[1]);
  const assistantPanel = useContext(AgentPanelContext);
  const textMaterial = useContext(AgentTextMaterialContext);

  const dualLoading = leftContent.loading || rightContent.loading;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (
        document.querySelector(
          'dialog[open], [aria-modal="true"], .result-context-menu, .agent-panel:not([hidden])',
        )
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);
  const handleCompareWithAssistant = () => {
    if (!assistantPanel || dualLoading) return;
    const trimSide = (raw: string, budget: number) => {
      const cleaned = raw.trim();
      if (!cleaned) return "（无正文内容）";
      if (cleaned.length <= budget) return cleaned;
      return `${cleaned.slice(0, budget)}…（已节选）`;
    };
    const leftHeader = `# 左侧文档：${papers[0].title}\n来源：${providerName(papers[0].provider)} · ${papers[0].path || papers[0].libraryName}`;
    const rightHeader = `# 右侧文档：${papers[1].title}\n来源：${providerName(papers[1].provider)} · ${papers[1].path || papers[1].libraryName}`;
    const overhead = leftHeader.length + rightHeader.length + 64;
    const perSideBudget = Math.max(240, Math.floor((2400 - overhead) / 2));
    const leftExcerpt = trimSide(leftContent.markdown || papers[0].snippet || "", perSideBudget);
    const rightExcerpt = trimSide(rightContent.markdown || papers[1].snippet || "", perSideBudget);
    if (textMaterial) {
      const combined = [leftHeader, leftExcerpt, "", rightHeader, rightExcerpt].join("\n\n");
      textMaterial.setPending({
        kind: "text",
        title: `双白纸对照：${papers[0].title} vs ${papers[1].title}`,
        text: combined.length <= 2480 ? combined : `${combined.slice(0, 2460)}…（已按助手字数上限节选）`,
      });
    }
    assistantPanel({ result: papers[0] });
  };

  return (
    <div
      className="library-dual-view"
      data-hub-keyboard-scope="library-dual-paper"
      data-keyboard-open="true"
    >
      <div className="library-dual-banner">
        <span className="library-dual-banner-title">
          <Columns2 size={14} aria-hidden="true" />
          <span>双白纸并排对照 · 拖动中间发丝线可自由调宽</span>
        </span>
        <div className="library-dual-banner-actions">
          <button
            type="button"
            className="library-dual-pill-btn"
            title="互换左右两张白纸位置"
            onClick={onSwap}
          >
            <ArrowLeftRight size={12} aria-hidden="true" />
            <span>左右互换</span>
          </button>
          {assistantPanel && (
            <button
              type="button"
              className="library-dual-primary-btn"
              disabled={dualLoading}
              title={dualLoading ? "正在读取文档内容，请稍候…" : "将左右两篇文档内容交给 Hub 助手进行对比分析"}
              onClick={handleCompareWithAssistant}
            >
              <Sparkles size={12} aria-hidden="true" />
              <span>{dualLoading ? "正在加载文档…" : "让助手对比这两张纸"}</span>
            </button>
          )}
          <button
            type="button"
            className="library-dual-pill-btn"
            title="退出双白纸并排对照 (Esc)"
            onClick={onClose}
          >
            <X size={12} aria-hidden="true" />
            <span>退出对照</span>
          </button>
        </div>
      </div>

      <div
        ref={wrapRef}
        className="library-dual-split"
        style={{ "--library-dual-left": `${dualSplit.percent}%` } as CSSProperties}
      >
        <div className="library-dual-pane-left">
          <DualPaperSheet
            result={papers[0]}
            sideLabel="左侧白纸"
            content={leftContent}
            onFocusSingle={onFocusSingle}
            onOpenSubpage={onOpenSubpage && ((href, title, compare) => onOpenSubpage(0, href, title, compare))}
          />
        </div>
        <div
          className="pane-resizer library-dual-resizer"
          role="separator"
          tabIndex={0}
          aria-label="调整左右白纸对照比例"
          aria-orientation="vertical"
          aria-valuemin={30}
          aria-valuemax={70}
          aria-valuenow={Math.round(dualSplit.percent)}
          title="拖拽调整左右白纸比例 (30%–70%)，双击恢复均分"
          onPointerDown={dualSplit.onPointerDown}
          onKeyDown={dualSplit.onKeyDown}
          onDoubleClick={dualSplit.onDoubleClick}
        />
        <div className="library-dual-pane-right">
          <DualPaperSheet
            result={papers[1]}
            sideLabel="右侧白纸"
            content={rightContent}
            onFocusSingle={onFocusSingle}
            onOpenSubpage={onOpenSubpage && ((href, title, compare) => onOpenSubpage(1, href, title, compare))}
          />
        </div>
      </div>
    </div>
  );
}
