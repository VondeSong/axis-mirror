// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { PreviewRenderer } from "./PreviewRenderer";
import { HubEditorPages, useHubEditorPages } from "./HubEditorPages";
import { firstPageText, linkedNote, noteLinkFrom } from "./ObsidianPageLinks";
import type { LibrarySummary, SearchResult } from "./SearchTypes";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", async original => ({ ...await original<object>(), invoke }));
const library: LibrarySummary = { id: "vault", provider: "obsidian", name: "笔记", connected: true, excludedPaths: [], documentCount: 3 };
const source = { spaceId: library.id, libraryId: library.id, documentId: "a", id: "a",
  path: "日记/当前.md", provider: "obsidian", title: "当前" } as SearchResult;
const notes = [
  { id: "b", path: "项目/线束.md", title: "线束" },
  { id: "c", path: "存档/线束.md", title: "线束" },
];
it("uses visible prose after a nested child card for its parent's preview", () => {
  const child = "./axis-pages/00000000-0000-4000-8000-000000000001.md";
  expect(firstPageText("# 子页\n\n[[" + child + "]]\n\n正文首段")).toBe("正文首段");
});
it("writes a portable target that selects the intended same-name note", () => {
  const target = noteLinkFrom(source.path, notes[1].path);
  expect(target).toBe("../存档/线束");
  expect(linkedNote(notes, source.path, target)).toBe(notes[1]);
  expect(linkedNote(notes, source.path, "线束")).toBeUndefined();
  expect(linkedNote(notes, source.path, "../../存档/线束")).toBeUndefined();
  expect(linkedNote(notes, source.path, "线束#段落")).toBeUndefined();
});
it("reads the first prose paragraph including soft breaks without metadata, headings or code", () => {
  const text = "---\r\ntags: x\r\n---\r\n标题\n====\n\n%%隐藏%%\n\n~~~\n示例\n~~~\n\n第一行\n第二行 **正文**。\n\n下一段";
  expect(firstPageText(text)).toBe("第一行 第二行 正文。");
});
it("distinguishes dividers, comments and literal delimiters when reading an excerpt", () => {
  const prose = "First **formatted** paragraph with `%%` intact.";
  for (const prefix of ["---\n\n", "```html\n<!-- example\n```\n\n", "~~~\n%%\n~~~\n\n", "%% hidden\n\nsecond %%\n\n"]) {
    expect(firstPageText(prefix + prose)).toBe("First formatted paragraph with %% intact.");
  }
  expect(firstPageText("![[sample.png]]\nAttached to this paragraph.")).toBe("Attached to this paragraph.");
  expect(firstPageText("| starts the paragraph")).toBe("| starts the paragraph");
  expect(firstPageText("| Col |\n| --- |\n| Val |\n\nFirst prose")).toBe("First prose");
});
it("opens a chosen indexed page from a standalone link in reading mode and preserves inline links", async () => {
  invoke.mockImplementation(async (command: string) => command === "library_contents" ? { documents: notes } : "标题\n===\n\n目标的第一段。");
  const navigate = vi.fn(), host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  function Pick() {
    const pages = useHubEditorPages();
    return <button id="choose" onClick={() => { void pages!.choose().then(choice => { if (choice) void pages!.open(choice.target); }); }}>选择</button>;
  }
  try {
    await act(async () => root.render(<HubEditorPages source={source} library={library} navigate={navigate}>
      <Pick /><PreviewRenderer selected={source} hasSectionContext={false} matchTerms={[]} onOpenLink={() => {}}
        markdown={"[[../项目/线束|方案]]\n[[../存档/线束]]\n\n参考 [[线束]]。\n\n==已核对=="} />
    </HubEditorPages>));
    expect(host.querySelectorAll(".axis-md-page-link")).toHaveLength(2);
    expect(host.querySelector(".axis-md-page-link")?.textContent).toContain("目标的第一段");
    expect(host.querySelector(".preview-text-link")?.textContent).toBe("线束");
    expect(host.querySelector("mark")?.textContent).toBe("已核对");
    await act(async () => { host.querySelector<HTMLButtonElement>(".axis-md-page-link")!.click(); });
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ documentId: "b" })), { timeout: 10000 });
    await act(async () => host.querySelector<HTMLButtonElement>("#choose")!.click());
    expect(host.querySelector("dialog")?.open).toBe(true);
    await act(async () => host.querySelectorAll<HTMLButtonElement>("dialog li button")[1].click());
    await vi.waitFor(() => expect(navigate).toHaveBeenLastCalledWith(expect.objectContaining({ documentId: "c" })));
  } finally {
    await act(async () => root.unmount()); host.remove();
  }
});
