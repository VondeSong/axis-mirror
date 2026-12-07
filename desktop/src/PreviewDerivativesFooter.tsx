import { invoke } from "@tauri-apps/api/core";
import { BookOpenCheck, Bookmark, Link2, ListTodo } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { resultDisplayTitle } from "./SearchResultPresentation";
import type { SearchResult } from "./SearchTypes";

export type DerivativeBucket = {
  supported: boolean;
  count: number;
  openCount: number;
  unsupportedReason?: string;
};

export type DocumentDerivatives = {
  libraryId: string;
  documentId: string;
  provider: string;
  tasks: DerivativeBucket;
  flashcards: DerivativeBucket;
  backlinks: DerivativeBucket;
};

export type DerivativeDocumentTarget = {
  provider: string;
  libraryId: string;
  documentId: string;
  title: string;
};

export function countDocumentSnippets(
  favorites: readonly SearchResult[],
  result: Pick<SearchResult, "libraryId" | "spaceId" | "documentId">,
): number {
  const libraryId = result.libraryId || result.spaceId;
  if (!libraryId || !result.documentId) return 0;
  let count = 0;
  for (const item of favorites) {
    if (item.favoriteKind !== "snippet") continue;
    const itemLibrary = item.libraryId || item.spaceId;
    if (itemLibrary === libraryId && item.documentId === result.documentId) count += 1;
  }
  return count;
}

type PreviewDerivativesFooterProps = {
  selected: SearchResult;
  favorites: readonly SearchResult[];
  onOpenTasks: (target: DerivativeDocumentTarget) => void;
  onOpenFlashcards: (target: DerivativeDocumentTarget) => void;
  onOpenSnippets: (target: DerivativeDocumentTarget) => void;
};

type FetchState =
  | { status: "loading"; key: string }
  | { status: "ready"; key: string; data: DocumentDerivatives }
  | { status: "unavailable"; key: string; reason: string };

export function PreviewDerivativesFooter({
  selected,
  favorites,
  onOpenTasks,
  onOpenFlashcards,
  onOpenSnippets,
}: PreviewDerivativesFooterProps) {
  const libraryId = selected.libraryId || selected.spaceId;
  const documentId = selected.documentId;
  const provider = selected.provider;
  const requestKey = `${provider}:${libraryId}:${documentId}`;
  const title = resultDisplayTitle(selected);

  const [state, setState] = useState<FetchState>(() => ({ status: "loading", key: requestKey }));

  useEffect(() => {
    if (!libraryId || !documentId || provider === "hub") {
      setState({ status: "unavailable", key: requestKey, reason: "缺少精确文档来源标识" });
      return;
    }
    let cancelled = false;
    setState({ status: "loading", key: requestKey });
    void invoke<DocumentDerivatives>("get_document_derivatives", {
      libraryId,
      documentId,
      provider,
    })
      .then((data) => {
        if (!cancelled) setState({ status: "ready", key: requestKey, data });
      })
      .catch((reason) => {
        if (!cancelled) {
          setState({
            status: "unavailable",
            key: requestKey,
            reason: reason instanceof Error ? reason.message : String(reason),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [documentId, libraryId, provider, requestKey]);

  const snippetCount = useMemo(
    () => countDocumentSnippets(favorites, selected),
    [favorites, selected],
  );

  const target: DerivativeDocumentTarget = useMemo(
    () => ({ provider, libraryId, documentId, title }),
    [documentId, libraryId, provider, title],
  );

  const readyData = state.status === "ready" && state.key === requestKey ? state.data : null;
  const unavailable = state.status === "unavailable" && state.key === requestKey;
  const loading = state.status === "loading" || state.key !== requestKey;

  return (
    <footer className="preview-derivatives-footer" aria-label="反向链接与知识衍生">
      <div className="preview-derivatives-row">
        <span className="preview-derivatives-label">反向链接</span>
        <span
          className="preview-deriv-pill unsupported"
          data-derivative="backlinks"
          data-state="unsupported"
          title={readyData?.backlinks.unsupportedReason ?? "跨来源反向链接尚未建立关系索引，不以文本匹配替代"}
        >
          <Link2 size={12} aria-hidden="true" />
          <span>暂未支持（尚未建立跨来源反链索引）</span>
        </span>
      </div>

      <div className="preview-derivatives-row">
        <div className="preview-derivatives-group">
          <span className="preview-derivatives-label">知识衍生</span>

          {loading ? (
            <span className="preview-deriv-pill loading" data-derivative="tasks" data-state="loading">
              <ListTodo size={12} aria-hidden="true" />
              <span>任务读取中…</span>
            </span>
          ) : unavailable ? (
            <span
              className="preview-deriv-pill unavailable"
              data-derivative="tasks"
              data-state="unavailable"
              title={`暂无法读取文档关联任务：${state.reason}`}
            >
              <ListTodo size={12} aria-hidden="true" />
              <span>任务：暂不可用</span>
            </span>
          ) : readyData && !readyData.tasks.supported ? (
            <span
              className="preview-deriv-pill unsupported"
              data-derivative="tasks"
              data-state="unsupported"
              title={readyData.tasks.unsupportedReason ?? "该来源暂不支持按文档精确聚合任务"}
            >
              <ListTodo size={12} aria-hidden="true" />
              <span>任务：未支持</span>
            </span>
          ) : readyData && readyData.tasks.count > 0 ? (
            <button
              type="button"
              className="preview-deriv-pill interactive"
              data-derivative="tasks"
              data-state="ready"
              title={`在任务工作区查看「${title}」关联的 ${readyData.tasks.count} 条任务`}
              onClick={() => onOpenTasks(target)}
            >
              <ListTodo size={12} aria-hidden="true" />
              <span>
                {readyData.tasks.count} 条任务
                {readyData.tasks.openCount > 0 ? `（${readyData.tasks.openCount} 待办）` : ""}
              </span>
            </button>
          ) : (
            <span
              className="preview-deriv-pill zero"
              data-derivative="tasks"
              data-state="zero"
              title="当前文档没有关联任务"
            >
              <ListTodo size={12} aria-hidden="true" />
              <span>0 条任务</span>
            </span>
          )}

          {loading ? (
            <span className="preview-deriv-pill loading" data-derivative="flashcards" data-state="loading">
              <BookOpenCheck size={12} aria-hidden="true" />
              <span>闪卡读取中…</span>
            </span>
          ) : unavailable ? (
            <span
              className="preview-deriv-pill unavailable"
              data-derivative="flashcards"
              data-state="unavailable"
              title={`暂无法读取文档衍生闪卡：${state.reason}`}
            >
              <BookOpenCheck size={12} aria-hidden="true" />
              <span>闪卡：暂不可用</span>
            </span>
          ) : readyData && !readyData.flashcards.supported ? (
            <span
              className="preview-deriv-pill unsupported"
              data-derivative="flashcards"
              data-state="unsupported"
              title={readyData.flashcards.unsupportedReason ?? "该来源暂不支持按文档聚合闪卡"}
            >
              <BookOpenCheck size={12} aria-hidden="true" />
              <span>闪卡：未支持</span>
            </span>
          ) : readyData && readyData.flashcards.count > 0 ? (
            <button
              type="button"
              className="preview-deriv-pill interactive"
              data-derivative="flashcards"
              data-state="ready"
              title={`在闪卡库查看来自「${title}」的 ${readyData.flashcards.count} 张闪卡`}
              onClick={() => onOpenFlashcards(target)}
            >
              <BookOpenCheck size={12} aria-hidden="true" />
              <span>
                {readyData.flashcards.count} 张闪卡
                {readyData.flashcards.openCount > 0 ? `（${readyData.flashcards.openCount} 到期）` : ""}
              </span>
            </button>
          ) : (
            <span
              className="preview-deriv-pill zero"
              data-derivative="flashcards"
              data-state="zero"
              title="当前文档尚未生成闪卡"
            >
              <BookOpenCheck size={12} aria-hidden="true" />
              <span>0 张闪卡</span>
            </span>
          )}

          {snippetCount > 0 ? (
            <button
              type="button"
              className="preview-deriv-pill interactive"
              data-derivative="snippets"
              data-state="ready"
              title={`在收藏片段中查看「${title}」的 ${snippetCount} 条摘录`}
              onClick={() => onOpenSnippets(target)}
            >
              <Bookmark size={12} aria-hidden="true" />
              <span>{snippetCount} 条摘录</span>
            </button>
          ) : (
            <span
              className="preview-deriv-pill zero"
              data-derivative="snippets"
              data-state="zero"
              title="当前文档尚未收藏正文摘录"
            >
              <Bookmark size={12} aria-hidden="true" />
              <span>0 条摘录</span>
            </span>
          )}
        </div>
        <span className="preview-derivatives-hint">划选正文可快速摘录或问助手</span>
      </div>
    </footer>
  );
}
