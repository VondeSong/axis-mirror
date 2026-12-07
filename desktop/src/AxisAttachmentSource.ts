import { invoke } from "@tauri-apps/api/core";
import type { RefObject } from "react";

export type AxisAttachmentTarget = { path: string } | { draftId: string } | { libraryId: string; documentId: string };
export type AxisAttachment = { markdown: string; href: string; name: string; image: boolean };
export interface AxisAttachmentBackend {
  importFile(target: AxisAttachmentTarget, file: File): Promise<AxisAttachment>;
  readImage(target: AxisAttachmentTarget, href: string): Promise<Blob>;
  statFile?(target: AxisAttachmentTarget, href: string): Promise<{ size: number }>;
  openFile(target: AxisAttachmentTarget, href: string): Promise<void>;
}
export interface AxisAttachmentOptions {
  target: () => AxisAttachmentTarget | null;
  prepare?: () => Promise<AxisAttachmentTarget | null>;
  picker: RefObject<HTMLInputElement | null>;
  pending?: RefObject<Promise<void> | null>;
  backend?: AxisAttachmentBackend;
}

const managedPath = /^axis-attachments\/[a-f0-9]{64}\.[a-z0-9]+$/;
const managedLine = /^(!?)\[([^\[\]\r\n]+)\]\(([^()\s]+)\)$/;
const imageTypes = new Map([["png", "image/png"], ["jpg", "image/jpeg"], ["jpeg", "image/jpeg"],
  ["webp", "image/webp"], ["gif", "image/gif"]]);
export const maximumAttachmentSize = 32 * 1024 * 1024;

export function isAxisAttachmentHref(href: string) {
  return managedPath.test(href);
}

export function parseAxisAttachment(markdown: string): AxisAttachment | undefined {
  const match = managedLine.exec(markdown);
  if (!match || !isAxisAttachmentHref(match[3]) || (match[1] && !imageTypes.has(extension(match[3])))) return;
  return { markdown, image: !!match[1], name: match[2], href: match[3] };
}

const extension = (href: string) => href.slice(href.lastIndexOf(".") + 1);

export const nativeAxisAttachments = {
  async importFile(target, file) {
    const suffix = Array.from(imageTypes).find(([, type]) => type === file.type)?.[0];
    const name = file.name || (suffix ? "截图." + suffix : "附件");
    return invoke("axis_editor_import_attachment", await file.arrayBuffer(), { headers: {
      "x-axis-target": encodeURIComponent(JSON.stringify(target)),
      "x-axis-name": encodeURIComponent(name),
    } });
  },
  async readImage(target, href) {
    const bytes = await invoke<ArrayBuffer>("axis_editor_read_attachment", { target, href, raw: true });
    return new Blob([bytes], { type: imageTypes.get(extension(href)) });
  },
  openFile: (target, href) => invoke("axis_editor_open_attachment", { target, href }),
  statFile: async (target, href) => ({ size: await invoke<number>("axis_editor_attachment_size", { target, href }) }),
} satisfies AxisAttachmentBackend;
