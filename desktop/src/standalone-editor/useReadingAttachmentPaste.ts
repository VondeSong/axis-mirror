import { useLayoutEffect, useRef } from "react";
import { acquireClipboardFiles, emptyAttachmentClipboard, type AttachmentPasteRef, type AttachmentPlacement, type ClipboardFiles } from "../AxisAttachmentClipboard";
import { readingRow } from "../AxisMarkdownHostPosition";
import { markdownNodeForVersion } from "../AxisMarkdownModel";
import { layoutDocument, splitPageTitle, type Body, type WorkingDocument } from "./document";
import { native } from "./native";

type RichBody = Extract<Body, { mode: "rich" }>;
type ReadRequest = { acquired: ReturnType<typeof acquireClipboardFiles>; line?: number; placement?: AttachmentPlacement; explicit: boolean };

function readingPasteHit(target: EventTarget | null) {
  const element = target instanceof Element ? target : null;
  if (element?.closest(".axis-reading-page") && element.closest("[data-axis-source-line], pre, table, .preview-properties")) return element;
  const node = document.getSelection()?.anchorNode;
  const selected = node instanceof Element ? node : node?.parentElement;
  return selected?.closest(".axis-reading-page") ? selected : null;
}

export function useReadingAttachmentPaste(doc: WorkingDocument | null, reading: string | null, generation: number,
  pasteIntoEditor: AttachmentPasteRef, enterEditor: (body: RichBody) => void, report: (error: string) => void) {
  const queue = useRef<ReadRequest[]>([]);
  const pending = useRef<Promise<void> | null>(null);
  useLayoutEffect(() => () => { queue.current = []; }, [generation]);

  function locate(body: RichBody, markdown: string, line?: number): AttachmentPlacement | undefined {
    const parts = body.title !== undefined ? splitPageTitle(markdown) : null;
    const row = line === undefined ? body.rows[body.rows.length - 1] :
      readingRow(parts?.body ?? markdown, line - (parts?.prefix.match(/\r\n|\r|\n/g)?.length ?? 0),
        { rows: body.rows, version: doc?.file?.version ?? "new", identity: String(generation) });
    if (row && markdownNodeForVersion(row, (body.layoutVersion ?? 4) >= 5).type.name !== "protected")
      return line === undefined ? "end" : { afterRow: row.id };
    report(line === undefined ? "文末无法插入附件。请在阅读正文中选中一个可编辑段落后按 Ctrl+V。" :
      "此段落无法插入附件。请在可编辑的正文段落中重新粘贴。");
  }
  async function drain(requests: ReadRequest[], active: WorkingDocument, markdown: string) {
    let body: RichBody | undefined = active.body.mode === "rich" ? active.body : undefined;
    let editing = false;
    while (requests === queue.current && requests.length) {
      const request = requests.shift()!;
      try {
        let files: ClipboardFiles = async () => {
          const result = await request.acquired;
          if ("error" in result) throw result.error;
          return result.files;
        };
        if (!editing) {
          files = await files();
          if (requests !== queue.current) return;
          if (!files.length) { if (request.explicit) report(emptyAttachmentClipboard); continue; }
          if (!body) {
            const rich = await layoutDocument(active.file, markdown, native.layout);
            if (requests !== queue.current || rich.body.mode !== "rich") return;
            body = rich.body;
          }
        }
        if (!body) return;
        const placement = request.placement ?? locate(body, markdown, request.line);
        if (!placement) continue;
        if (!editing) { enterEditor(body); editing = true; }
        // Reserve every queued location before any of these imports completes.
        // The editor then maps them across each transaction in gesture order.
        pasteIntoEditor.current?.(files, placement, request.explicit);
      } catch (error) {
        if (requests === queue.current) report(error instanceof Error ? error.message : String(error));
      }
    }
  }
  function paste(source: ClipboardFiles, target: EventTarget | null, explicit: boolean) {
    if (!doc || reading === null) return false;
    const hit = explicit ? null : readingPasteHit(target);
    if (hit?.closest("pre, table, .preview-properties")) return false;
    const line = Number(hit?.closest<HTMLElement>("[data-axis-source-line]")?.dataset.axisSourceLine) || undefined;
    let placement: AttachmentPlacement | undefined;
    if (doc.body.mode === "rich" && Array.isArray(source)) {
      placement = locate(doc.body, reading, line);
      if (!placement) return false;
    }
    const requests = queue.current;
    requests.push({ acquired: acquireClipboardFiles(source), line, placement, explicit });
    if (!pending.current) {
      const task = drain(requests, doc, reading).finally(() => { if (pending.current === task) pending.current = null; });
      pending.current = task;
    }
    return true;
  }
  return { paste, pending };
}
