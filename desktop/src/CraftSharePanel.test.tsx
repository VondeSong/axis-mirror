// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CraftSharePanel } from "./CraftSharePanel";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mocks.open }));

it("requires review of the current selection and retains the preview after a failed save", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const button = (text: string) => [...host.querySelectorAll("button")].find(el => el.textContent === text)!;
  const tick = async (el: HTMLElement) => act(async () => { el.click(); });
  const boxes = () => Array.from(host.querySelectorAll<HTMLInputElement>("input[type=checkbox]"));
  const result = { html: "<p>正文</p>", digest: "preview", external: 1, excluded: 2, attachments: [], omitted: [], title_only: ["One.md"], repeated_title: [] };
  mocks.open.mockResolvedValueOnce("D:/Vault").mockResolvedValue("D:/out");
  mocks.invoke.mockResolvedValueOnce(["One.md", "Two.md"]).mockResolvedValueOnce(result)
    .mockRejectedValueOnce("目标文件已存在").mockResolvedValueOnce("D:/out/客户分享.html");
  try {
    await act(async () => root.render(<CraftSharePanel />));
    await tick(button("选择 Obsidian 阅读库"));
    await tick(boxes()[0]);
    await tick(button("检查所选内容"));
    const save = button("选择目录并生成 HTML");
    expect(host.textContent).toContain("1 个所选页面中，1 个只有标题");
    expect(save.disabled).toBe(true);
    expect(host.querySelector("iframe")?.getAttribute("sandbox")).toBe("");
    await tick(boxes()[2]);
    await tick(save);
    expect(host.textContent).toContain("目标文件已存在");
    await tick(save);
    expect(host.textContent).toContain("已在本机生成");
    expect(mocks.invoke).toHaveBeenLastCalledWith("craft_share_save", {
      root: "D:/Vault", directory: "D:/out", pages: ["One.md"], allowed: [], digest: "preview",
    });
    await tick(boxes()[1]);
    expect(host.querySelector("iframe")).toBeNull();
    expect(host.textContent).not.toContain("已在本机生成");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
