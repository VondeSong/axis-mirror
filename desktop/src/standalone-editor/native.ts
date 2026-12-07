import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { nativeAxisAttachments, type AxisAttachmentBackend } from "../AxisAttachmentSource";
import type { Row } from "../PreviewEditSync";
import type { AxisPageChoice } from "../AxisPageLinks";
import type { DiskFile, WorkingDocument } from "./document";
import { rowsChanged, splitPageTitle, withPageTitle } from "./document";

export type PageOwner = { path: string; expectedVersion: string } | { draftId: string };
export type WorkspaceFolder = { path: string; name: string };
export type FolderEntry = { name: string; relative: string; directory: boolean };

export function pageOwner(doc: WorkingDocument | null): PageOwner | null {
  if (doc?.file) return { path: doc.file.path, expectedVersion: doc.file.version };
  return doc?.draftId ? { draftId: doc.draftId } : null;
}

// The same image node can resume after a denied request without remounting
// the editor and losing the user's intervening edits or undo history.
export function deferRecoveredAttachments() {
  let resume!: (target: { path: string } | null) => void;
  const permission = new Promise<{ path: string } | null>(resolve => { resume = resolve; });
  let granted = false;
  const unavailable = "草稿附件尚未授权读取。";
  const backend: AxisAttachmentBackend = {
    async readImage(target, href) {
      const allowed = granted ? target : await permission;
      if (!allowed) throw Error(unavailable);
      return nativeAxisAttachments.readImage(allowed, href);
    },
    async statFile(target, href) {
      const allowed = granted ? target : await permission;
      if (!allowed) throw Error(unavailable);
      return nativeAxisAttachments.statFile(allowed, href);
    },
    async openFile(target, href) {
      if (granted) await nativeAxisAttachments.openFile(target, href);
    },
    async importFile(target, file) {
      if (!granted) throw Error(unavailable);
      return nativeAxisAttachments.importFile(target, file);
    },
  };
  return {
    backend,
    permission,
    finish(file: DiskFile | null) {
      granted = !!file;
      resume(file && { path: file.path });
    },
  };
}

export const native = {
  startup: () => invoke<DiskFile | null>("axis_startup_document"),
  open: () => invoke<DiskFile | null>("axis_open_document"),
  chooseFolder: () => invoke<WorkspaceFolder | null>("axis_choose_workspace_folder"),
  folderEntries: (root: string, relative: string) => invoke<FolderEntry[]>("axis_list_workspace_folder", { root, relative }),
  openFolderDocument: (root: string, relative: string) => invoke<DiskFile>("axis_open_workspace_document", { root, relative }),
  directory: (source: string) => invoke<{ name: string; target: string }[]>("axis_list_document_directory", { source }),
  choosePage: (source: string) => invoke<AxisPageChoice | null>("axis_choose_page", { source }),
  resolvePage: (source: string, target: string) => invoke<AxisPageChoice | null>("axis_resolve_page", { source, target }),
  openPage: (source: string, target: string) => invoke<DiskFile | null>("axis_open_page", { source, target }),
  openChild: (owner: PageOwner, target: string) => invoke<DiskFile>("axis_open_child_page", { owner, target }),
  resolveChild: (owner: PageOwner, target: string) => invoke<AxisPageChoice | null>("axis_resolve_child_page", { owner, target }),
  recoverAttachmentAccess: (file: DiskFile, content: string, importedPages?: string[]) =>
    invoke<void>("axis_recover_attachment_access", { path: file.path, expectedVersion: file.version, content,
      ...(importedPages?.length ? { importedPages } : {}) }),
  layout: (content: string) => invoke<Row[]>("axis_layout_document", { content, layoutVersion: 5 }),
  async serialize({ body }: WorkingDocument, forSource = false): Promise<string> {
    if (body.mode === "source") return body.content;
    const baseline = body.title === undefined ? body.content : splitPageTitle(body.content).body;
    const markdown = rowsChanged(body) ? await invoke<string>(forSource ? "axis_source_draft" : "axis_compose_document", {
      content: baseline, rows: body.rows, layoutVersion: body.layoutVersion ?? 4,
    }) : baseline;
    return body.title === undefined ? markdown : withPageTitle(body.content, body.title, markdown);
  },
  save: (file: DiskFile, content: string, automatic = false) => invoke<DiskFile>("axis_save_document", {
    path: file.path, expectedVersion: file.version, content, ...(automatic ? { automatic } : {}),
  }),
  saveAs: ({ file, draftId, importedHrefs, importedPages }: WorkingDocument, content: string, copy: boolean) =>
    invoke<DiskFile | null>("axis_save_document_as", {
      sourcePath: file?.path ?? null, expectedVersion: file?.version ?? null, content,
      ...(draftId ? { draftId, importedHrefs: importedHrefs ?? [] } : {}),
      ...(importedPages?.length ? { importedPages } : {}),
      suggestedName: copy && file ? file.name.replace(/(\.(?:md|markdown))?$/i, " - 副本$1") : file?.name ?? "未命名.md",
    }),
  title: (title: string) => getCurrentWindow().setTitle(title),
  onClose: (handle: () => void) => getCurrentWindow().onCloseRequested(event => {
    event.preventDefault();
    handle();
  }),
  discardAttachments: (draftId: string) => invoke<void>("axis_discard_draft_attachments", { draftId }),
  destroy: (draftId?: string) => draftId
    ? invoke<void>("axis_close_draft", { draftId })
    : getCurrentWindow().destroy(),
};
