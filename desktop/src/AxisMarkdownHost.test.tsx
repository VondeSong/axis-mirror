// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { PreviewEditableBody } from "./PreviewEditableBody";
import PreviewBlockEditor from "./PreviewBlockEditor";
import { pendingDraft, resolveFromSource } from "./PreviewEditSync";
import { runtimeCapabilities } from "./RuntimePlatform";
import type { SearchResult } from "./SearchTypes";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const target = { provider: "obsidian" as const, documentId: "note", pageId: "note", libraryId: "vault" };
const rows = [0, 17].map(id => ({ id, text: "Same **text**", group: 0 }));
const draft = { rows, identity: "note", version: "1", layoutVersion: 4 };
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  localStorage.clear();
});

it.each([true, false])("focuses the requested duplicate paragraph only for its verified source (current=%s)", async current => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(invoke).mockResolvedValue(draft);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<PreviewBlockEditor {...target} initialBlockId="17" initialTextOffset={7}
      initialSource={{ identity: draft.identity, version: current ? draft.version : "old", text: rows[1].text }}
      onOpenOriginal={() => {}} onClose={() => {}} />));
    const editor = host.querySelector(".axis-markdown-document")!;
    expect(editor).toBeTruthy();
    expect(document.activeElement === editor).toBe(current);
    if (current) {
      const selection = window.getSelection()!;
      expect(selection.anchorNode?.parentElement?.closest("[data-row-id]")?.getAttribute("data-row-id")).toBe("17");
      expect(selection.anchorOffset).toBe(2);
      const paste = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(paste, "clipboardData", { value: { getData: (format: string) => format === "text/plain" ? "X" : "" } });
      await act(async () => { editor.dispatchEvent(paste); });
      expect(pendingDraft(target)?.rows.map(row => row.text)).toEqual(["Same **text**", "Same **teXxt**"]);
    }
  } finally {
    await act(async () => root.unmount());
    resolveFromSource(target);
    host.remove();
  }
});

it("leaves reading available while a single Axis Editor launch is pending and after a retryable failure", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const previous = runtimeCapabilities.localVault;
  runtimeCapabilities.localVault = true;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  let reject!: (reason: Error) => void;
  vi.mocked(invoke).mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }))
    .mockResolvedValueOnce(undefined);
  try {
    await act(async () => root.render(<PreviewEditableBody target={target} result={target as SearchResult}
      onOpenOriginal={() => {}}><p>原件正文</p></PreviewEditableBody>));
    const launch = host.querySelector<HTMLButtonElement>('button[aria-label="在 Axis Editor 中编辑"]')!;
    await act(async () => { launch.click(); launch.click(); });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(launch.disabled).toBe(true);
    await act(async () => reject(new Error("找不到 Axis Editor")));
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("找不到 Axis Editor");
    expect(host.querySelector("p")?.textContent).toBe("原件正文");
    await act(async () => host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
    expect(vi.mocked(invoke).mock.calls).toEqual(Array(2).fill(["open_obsidian_in_axis_editor", {
      libraryId: target.libraryId, documentId: target.documentId,
    }]));
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector("dialog,[contenteditable=true]")).toBeNull();
  } finally {
    runtimeCapabilities.localVault = previous;
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
  }
});

it("imports an attachment for the editor's document and includes its relative link in the outbox", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const previous = runtimeCapabilities.localVault;
  runtimeCapabilities.localVault = true;
  const href = "axis-attachments/" + "a".repeat(64) + ".pdf";
  const markdownLink = "[说明.pdf](" + href + ")";
  vi.mocked(invoke).mockImplementation(async (command, args, options) => {
    if (command === "axis_editor_import_attachment") {
      expect(args).toBeInstanceOf(ArrayBuffer);
      const headers = options!.headers as Record<string, string>;
      expect(JSON.parse(decodeURIComponent(headers["x-axis-target"]))).toEqual({ libraryId: "vault", documentId: "note" });
      return { href, markdown: markdownLink, name: "说明.pdf", image: false };
    }
    return draft;
  });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<PreviewBlockEditor {...target} onOpenOriginal={() => {}} onClose={() => {}} />));
    const button = Array.from(host.querySelectorAll("button")).find(b => b.textContent === "插入附件")!;
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(["pdf"], "说明.pdf");
    Object.defineProperty(file, "arrayBuffer", { value: async () => new ArrayBuffer(3) });
    Object.defineProperty(input, "files", { value: [file] });
    await act(async () => { button.click(); input.dispatchEvent(new Event("change")); });
    expect(pendingDraft(target)?.rows.some(row => row.text === markdownLink && row.group === 0)).toBe(true);
    expect(host.querySelector(".axis-attachment-card strong")?.textContent).toBe("说明.pdf");
  } finally {
    runtimeCapabilities.localVault = previous;
    await act(async () => root.unmount());
    resolveFromSource(target); host.remove();
  }
});
