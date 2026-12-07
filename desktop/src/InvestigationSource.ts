import type { AgentMaterial, NoteLocator } from "./AgentMaterials";
import type { DesktopSidebarView } from "./DesktopSidebar";
import { runtimeCapabilities } from "./RuntimePlatform";
import type { SearchResult } from "./SearchTypes";
import { isTaskPreviewResult } from "./TaskResultIdentity";

type ReadingLocator = { kind: "reading"; itemKey: string };
type TaskLocator = { kind: "task"; libraryId: string; sourceId: string };
type AttachmentLocator = { kind: "attachment"; libraryId: string; documentId: string; sourceItemId: string; chunkId: string; pageNumber: number };
export type InvestigationLocator = NoteLocator | ReadingLocator | TaskLocator | AttachmentLocator;

export function investigationAnchor(result: SearchResult): Exclude<InvestigationLocator, ReadingLocator> | null {
  if (!runtimeCapabilities.desktop || !result.documentId) return null;
  const libraryId = result.libraryId || result.spaceId;
  if (result.sourceItemId) return ["pdf_page", "pdf_ocr", "image_ocr"].includes(result.contentType) && result.id && Number.isSafeInteger(result.pageNumber) && result.pageNumber! > 0
    ? { kind: "attachment", libraryId, documentId: result.documentId, sourceItemId: result.sourceItemId, chunkId: result.id, pageNumber: result.pageNumber! } : null;
  // Ordinary Craft blocks may be task preview candidates. Only an explicit task identity selects task scope.
  const explicitTask = !!result.taskSourceId || result.contentType === "task" || ["craft_task", "obsidian_task"].includes(result.sourceType) || result.provider === "dida365";
  if (explicitTask && isTaskPreviewResult(result)) {
    const sourceId = result.taskSourceId || (result.provider === "dida365" ? result.documentId : result.sourceType === "craft_task" ? result.blockId : undefined);
    return sourceId ? { kind: "task", libraryId, sourceId } : null;
  }
  if (!["craft", "obsidian", "feishu"].includes(result.provider)) return null;
  return { kind: "note", libraryId, documentId: result.documentId, pageId: result.provider === "craft" ? result.pageId || result.blockId || result.documentId : null };
}

export function insightMaterial(result?: SearchResult): AgentMaterial | undefined {
  const locator = result && investigationAnchor(result);
  if (!result || locator?.kind !== "note" || !locator.libraryId) return;
  return { locator, title: result.documentTitle || result.title, path: result.path, libraryName: result.libraryName || result.spaceName };
}

export function displayedResultIndex(view: DesktopSidebarView, query: string, previewOpen: boolean, index: number) {
  return previewOpen || query.trim() || view !== "home" ? index : -1;
}

export function selectedInsightMaterial(view: DesktopSidebarView, preview?: SearchResult, listSelection?: SearchResult) {
  switch (view) {
    case "libraries":
    case "journals":
      return insightMaterial(preview);
    case "home":
    case "favorites":
    case "history":
    case "tags":
      return insightMaterial(preview ?? listSelection);
    default:
      return undefined;
  }
}
