// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
import { PreviewAttachmentLink, PreviewMarkdownMedia } from "./PreviewMarkdown";
import { runtimeCapabilities } from "./RuntimePlatform";

afterEach(() => { vi.unstubAllGlobals(); invoke.mockReset(); });

async function clickAttachment(outcome: boolean | Error) {
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) {}
    observe() { this.callback([{ isIntersecting: true }]); }
    disconnect() {}
  });
  invoke.mockImplementation((command: string) => command === "open_craft_attachment"
    ? outcome instanceof Error ? Promise.reject(outcome) : Promise.resolve(outcome)
    : Promise.resolve({ title: "本地文档.pdf", mimeType: "application/pdf", size: 100 }));
  const host = document.createElement("div"); document.body.append(host);
  const root = createRoot(host); const fallback = vi.fn();
  await act(async () => root.render(<PreviewAttachmentLink href="https://r.craft.do/expired" label="文档.pdf"
    provider="craft" spaceId="space" documentId="page" onOpen={fallback} />));
  await act(async () => host.querySelector("a")!.click());
  return { host, root, fallback };
}

it("opens the local Craft file without opening its expired cloud URL", async () => {
  const { host, root, fallback } = await clickAttachment(true);
  expect(invoke).toHaveBeenCalledWith("open_craft_attachment", { spaceId: "space", documentId: "page", source: "https://r.craft.do/expired" });
  expect(fallback).not.toHaveBeenCalled();
  await act(async () => root.unmount()); host.remove();
});

it("keeps the existing link action when no local file is available", async () => {
  const { host, root, fallback } = await clickAttachment(false);
  expect(fallback).toHaveBeenCalledWith("https://r.craft.do/expired");
  await act(async () => root.unmount()); host.remove();
});

it("shows a local opening error without silently switching to the cloud", async () => {
  const { host, root, fallback } = await clickAttachment(new Error("无法打开附件"));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("无法打开附件");
  expect(fallback).not.toHaveBeenCalled();
  await act(async () => root.unmount()); host.remove();
});

it("keeps the Markdown display name and opens a managed Obsidian file in its original vault", async () => {
  const previous = runtimeCapabilities.localVault;
  runtimeCapabilities.localVault = true;
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) {}
    observe() { this.callback([{ isIntersecting: true }]); }
    disconnect() {}
  });
  const href = "axis-attachments/" + "b".repeat(64) + ".bin";
  invoke.mockImplementation(async command => command === "axis_editor_attachment_size" ? 24 : undefined);
  const host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
  const fallback = vi.fn();
  try {
    await act(async () => root.render(<PreviewAttachmentLink href={href} label="测量结果.dat"
      provider="obsidian" spaceId="vault" documentId="note" onOpen={fallback} />));
    expect(host.querySelector("strong")?.textContent).toBe("测量结果.dat");
    expect(host.querySelector(".axis-attachment-file-icon")?.textContent).toBe("DAT");
    expect(host.textContent).toContain("DAT File24 B");
    expect(invoke.mock.calls.map(([command]) => command)).toEqual(["axis_editor_attachment_size"]);
    await act(async () => host.querySelector("a")!.click());
    expect(invoke).toHaveBeenCalledWith("axis_editor_open_attachment", { target: { libraryId: "vault", documentId: "note" }, href });
    expect(fallback).not.toHaveBeenCalled();
  } finally {
    runtimeCapabilities.localVault = previous;
    await act(async () => root.unmount()); host.remove();
  }
});

it.each([false, true])("cold preview shares a single note read for first image and click; navigated=%s", async navigated => {
  const previous = runtimeCapabilities.localVault;
  runtimeCapabilities.localVault = true;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) {}
    observe() { this.callback([{ isIntersecting: true }]); }
    disconnect() {}
  });
  vi.stubGlobal("URL", Object.assign(class extends URL {}, { createObjectURL: vi.fn(() => "blob:preview"), revokeObjectURL: vi.fn() }));
  const file = "axis-attachments/" + "c".repeat(64) + ".pdf";
  const image = file.replace(".pdf", ".png");
  let grant = false, finish!: () => void, opened = 0;
  const target = { libraryId: "vault", documentId: "note" };
  invoke.mockImplementation(async (cmd, args) => {
    if (cmd === "load_preview_blocks") {
      expect(args).toEqual({ ...target, layoutVersion: 4, refreshCache: false });
      await new Promise<void>(resolve => { finish = resolve; });
      grant = true;
      return {};
    }
    if (cmd === "axis_editor_open_attachment" || cmd === "axis_editor_read_attachment" || cmd === "axis_editor_attachment_size") {
      expect(args.target).toEqual(target);
      if (!grant) throw "请先打开这篇本地 Obsidian 笔记。";
      if (cmd === "axis_editor_read_attachment") return new ArrayBuffer(4);
      if (cmd === "axis_editor_attachment_size") return 1024;
      opened++;
    }
    return {};
  });
  const host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
  try {
    await act(async () => root.render(<>
      <PreviewAttachmentLink href={file} label="文件.pdf" provider="obsidian" spaceId="vault" documentId="note" onOpen={vi.fn()} />
      <PreviewMarkdownMedia src={image} alt="截图" provider="obsidian" spaceId="vault" documentId="note" />
    </>));
    await act(async () => host.querySelector("a")!.click());
    expect(invoke.mock.calls.filter(([cmd]) => cmd === "load_preview_blocks")).toHaveLength(1);
    if (navigated) await act(async () => root.render(<p>另一篇笔记</p>));
    await act(async () => finish());
    expect(opened).toBe(navigated ? 0 : 1);
    expect(invoke.mock.calls.filter(([cmd]) => cmd === "axis_editor_read_attachment")).toHaveLength(navigated ? 1 : 2);
    expect(invoke.mock.calls.filter(([cmd]) => cmd === "axis_editor_attachment_size")).toHaveLength(navigated ? 1 : 2);
    if (!navigated) expect(host.textContent).toContain("1.0 KB");
    if (!navigated) {
      expect(host.querySelector("img")?.getAttribute("src")).toBe("blob:preview");
      await act(async () => host.querySelector<HTMLButtonElement>(".axis-attachment-canvas")!.click());
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
      expect(dialog.parentElement).toBe(document.body);
      await act(async () => dialog.querySelector("button")!.click());
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    }
    expect(host.querySelector('[role="alert"]')).toBeNull();
  } finally {
    runtimeCapabilities.localVault = previous;
    await act(async () => root.unmount()); host.remove();
  }
});
