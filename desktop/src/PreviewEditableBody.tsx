import { invoke } from "@tauri-apps/api/core";
import { ArrowUpRight, Pencil } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { getSyncSnapshot, observeVersion, observedVersion, readSource, reportIndexRefresh, type Target } from "./PreviewEditSync";
import { runtimeCapabilities } from "./RuntimePlatform";
import type { SearchResult } from "./SearchTypes";

const sourceText = new Set([
  "document",
  "page",
  "markdown",
  "markdown_section",
  "obsidian_markdown",
  "craft_subpage",
  "note",
]);

export function previewSourceTarget(result: SearchResult) {
  const { provider, documentId, contentType } = result;
  const libraryId = result.libraryId || result.spaceId;
  if ((provider !== "obsidian" && provider !== "craft") || !documentId || !libraryId) return;
  if (result.sourceItemId || /attachment|ocr|pdf|_task$/.test(result.sourceType) || !(sourceText.has(contentType) ||
      (provider === "craft" && contentType === "craft_page"))) return;
  const prefix = `page:${libraryId}:${documentId}:`;
  const indexedPage = result.entityKey?.startsWith(prefix) ? result.entityKey.slice(prefix.length) : undefined;
  const pageId = provider === "obsidian" ? documentId : result.pageId || indexedPage ||
    (contentType === "craft_subpage" ? undefined : documentId);
  if (!pageId) return;
  return { provider, libraryId, documentId, pageId } as const;
}

export function editableTarget(result: SearchResult) {
  return result.provider === "obsidian" ? previewSourceTarget(result) : undefined;
}

export function PreviewEditableBody({
  result, target, onOpenOriginal, renderHeader, onSourceTitle, children,
}: {
  result: SearchResult;
  target: Target;
  onOpenOriginal: (result: SearchResult) => void;
  renderHeader?: (editAction?: ReactNode) => ReactNode;
  onSourceTitle?: (pageId: string, text: string) => void;
  children: ReactNode;
}) {
  const { provider, libraryId, documentId, pageId } = target;
  const opening = useRef(false);
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState("");

  useEffect(() => {
    let live = true;
    let busy = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout>;
    const source = { provider, libraryId, documentId, pageId };

    async function poll() {
      clearTimeout(timer);
      if (busy) return;
      busy = true;
      try {
        if (document.hidden) return;
        const before = observedVersion(source);
        const retryCache = !!getSyncSnapshot(source).indexWarning;
        const fresh = await readSource(source, true, retryCache ? undefined : before, provider === "craft" ? 3 : 4);
        if (!live || before !== observedVersion(source)) return;
        const title = fresh.rows.find(row => row.editKind === "pageTitle" && fresh.base?.[row.id]?.id === pageId);
        if (title) onSourceTitle?.(pageId, title.text);
        const recovered = retryCache && fresh.cacheUpdated && !fresh.indexWarning;
        reportIndexRefresh(source, fresh);
        const changed = observeVersion(source, fresh.version);
        if (changed || recovered) {
          window.dispatchEvent(new CustomEvent("hub:preview-blocks-committed", {
            detail: { target: source, version: fresh.version, source: changed ? "external" : "index",
              indexFlushed: fresh.indexFlushed, indexWarning: fresh.indexWarning },
          }));
        }
        failures = 0;
      } catch {
        failures++;
      } finally {
        busy = false;
        if (live) timer = setTimeout(poll, Math.min(120000, 10000 * 2 ** Math.min(4, failures)));
      }
    }

    timer = setTimeout(poll, 1000);
    window.addEventListener("focus", poll);
    document.addEventListener("visibilitychange", poll);
    return () => {
      live = false;
      clearTimeout(timer);
      window.removeEventListener("focus", poll);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [provider, libraryId, documentId, pageId, onSourceTitle]);

  async function openEditor() {
    if (opening.current) return;
    opening.current = true;
    setLaunching(true);
    setLaunchError("");
    try {
      await invoke("open_obsidian_in_axis_editor", { libraryId, documentId });
    } catch (error) {
      setLaunchError(error instanceof Error ? error.message : String(error));
    } finally {
      opening.current = false;
      setLaunching(false);
    }
  }

  let action: ReactNode;
  if (provider === "craft") {
    action = <button type="button" className="library-paper-edit" title="在 Craft 中打开" aria-label="在 Craft 中打开"
      onClick={() => onOpenOriginal({ ...result, libraryId, pageId, blockId: result.blockId || pageId })}>
      <ArrowUpRight size={16} aria-hidden="true" />
    </button>;
  } else if (runtimeCapabilities.localVault) {
    action = <button type="button" className="library-paper-edit" title="在 Axis Editor 中编辑" aria-label="在 Axis Editor 中编辑"
      disabled={launching} aria-busy={launching} onClick={openEditor}>
      <Pencil size={16} aria-hidden="true" />
    </button>;
  }
  return <>
    {renderHeader ? renderHeader(action) : action}
    {launchError && <div role="alert">无法打开 Axis Editor。{launchError} <button type="button" onClick={openEditor}>重试</button></div>}
    {children}
  </>;
}
