import type { SearchResult } from "./SearchTypes";
import type { Target } from "./PreviewEditSync";

export function contentPrefix(target: Pick<Target, "libraryId" | "documentId"> & Partial<Target>) {
  const doc = target.libraryId + "\u0000" + target.documentId + "\u0000";
  return target.provider && target.pageId ? doc + target.provider + "\u0000" + target.pageId + "\u0000" : doc;
}

export function contentPageId(result: SearchResult) {
  const libraryId = result.libraryId || result.spaceId;
  const prefix = `page:${libraryId}:${result.documentId}:`;
  const page = result.entityKey?.startsWith(prefix) ? result.entityKey.slice(prefix.length) : undefined;
  return result.provider === "craft" ? result.pageId || page || result.blockId || result.documentId : result.documentId;
}

export function resultContentPrefix(result: SearchResult) {
  const libraryId = result.libraryId || result.spaceId;
  const independent = ["file_attachment", "image_ocr", "pdf_page", "pdf_ocr"].includes(result.contentType);
  return [libraryId, result.documentId, independent ? result.contentType : result.provider, contentPageId(result), ""].join("\u0000");
}
