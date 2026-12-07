import type { RefObject } from "react";

export const emptyAttachmentClipboard = "剪贴板中没有图片或文件。请先复制文件或截图。";
export type ClipboardFiles = File[] | (() => Promise<File[]>);
export type AttachmentPlacement = "caret" | "end" | { afterRow: number };
export type AttachmentPaste = (files: ClipboardFiles, placement: AttachmentPlacement, explicit: boolean) => boolean;
export type AttachmentPasteRef = RefObject<AttachmentPaste | null>;

// Start reading in the originating gesture. A queued import can consume the
// result later, even if a later clipboard read fails before its turn.
export async function acquireClipboardFiles(source: ClipboardFiles): Promise<{ files: File[] } | { error: unknown }> {
  try { return { files: typeof source === "function" ? await source() : source }; }
  catch (error) { return { error }; }
}

export function transferredFiles(data: DataTransfer | null) {
  if (data?.files?.length) return Array.from(data.files);
  return Array.from(data?.items ?? []).flatMap(item => {
    const file = item.kind === "file" && item.getAsFile();
    return file ? [file] : [];
  });
}

export function isAttachmentPasteSurface(target: EventTarget | null) {
  const element = target instanceof Element && target !== document.body ? target : document.activeElement;
  if (!element) return true;
  if (element.closest('dialog, [role="dialog"], input, textarea, select, .axis-markdown-protected, [inert]')) return false;
  const editable = element.closest("[contenteditable]");
  if (!editable) return true;
  if (!editable.matches(".ProseMirror")) return false;
  // A mouse selection in a read-only node can leave focus on the editor root.
  const selection = document.getSelection();
  return ![selection?.anchorNode, selection?.focusNode].some(node => node && editable.contains(node) &&
    (node instanceof Element ? node : node.parentElement)?.closest(".axis-markdown-protected"));
}

// WebView2 can omit the paste event when the focused control is a toolbar
// button. Let native paste run first and read the clipboard only for a shortcut
// which reached keyup without a paste event. Plain text stays with its owner.
export function listenForAttachmentPaste(allowed: (target: EventTarget | null) => boolean,
  paste: (files: ClipboardFiles, target: EventTarget | null) => boolean, read: () => Promise<File[]>) {
  let shortcut = false;
  const keydown = (event: KeyboardEvent) => {
    if (event.key.toLowerCase() !== "v" || event.repeat) return;
    shortcut = !event.defaultPrevented && !event.isComposing && !event.shiftKey && !event.altKey &&
      (event.ctrlKey || event.metaKey) && allowed(event.target);
  };
  const keyup = (event: KeyboardEvent) => {
    if (event.key.toLowerCase() !== "v" || !shortcut) return;
    shortcut = false;
    if (allowed(event.target)) paste(read, event.target);
  };
  const reset = () => { shortcut = false; };
  const onPaste = (event: ClipboardEvent) => {
    reset();
    if (event.defaultPrevented || !allowed(event.target)) return;
    const data = event.clipboardData;
    const files = transferredFiles(data);
    const types = Array.from(data?.types ?? []);
    if (!files.length && !types.includes("Files") &&
        (types.some(type => type.startsWith("text/")) || data?.getData("text/plain"))) return;
    if (paste(files.length ? files : read, event.target)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  window.addEventListener("keydown", keydown, true);
  window.addEventListener("keyup", keyup, true);
  window.addEventListener("paste", onPaste, true);
  window.addEventListener("blur", reset);
  return () => {
    window.removeEventListener("keydown", keydown, true);
    window.removeEventListener("keyup", keyup, true);
    window.removeEventListener("paste", onPaste, true);
    window.removeEventListener("blur", reset);
  };
}
