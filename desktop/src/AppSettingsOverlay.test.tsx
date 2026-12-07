// @vitest-environment jsdom
import { act, useState, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AppSettingsOverlay } from "./AppSettingsOverlay";
import type { SettingsContentProps } from "./SettingsContent";
import { createSettingsNavigation } from "./SettingsNavigation";

vi.mock("./SettingsContent", () => ({
  SettingsContent: ({ onOpenDesktopCategory }: SettingsContentProps) =>
    <button type="button" onClick={() => onOpenDesktopCategory?.("index")}>打开数据设置</button>,
}));

it("switches settings locally and preserves the last category when reopened", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const navigation = createSettingsNavigation();
  const content = {} as ComponentProps<typeof AppSettingsOverlay>["content"];
  const recordAppRender = vi.fn();
  function App() {
    const [open, setOpen] = useState(true);
    recordAppRender();
    return open
      ? <AppSettingsOverlay navigation={navigation} content={content} canClose onClose={() => setOpen(false)} />
      : <button type="button" onClick={() => setOpen(true)}>打开设置</button>;
  }
  const click = (name: string) => act(async () => {
    [...host.querySelectorAll("button")].find(button =>
      button.textContent?.trim() === name || button.getAttribute("aria-label") === name,
    )!.click();
  });
  const title = () => host.querySelector(".settings-pane-title")?.textContent;
  try {
    await act(async () => root.render(<App />));
    expect(title()).toBe("资料库与来源");
    await click("跨设备云同步");
    expect(title()).toBe("跨设备云同步");
    await click("打开数据设置");
    expect(title()).toBe("数据与备份");
    await act(async () => navigation.select("codex"));
    expect(title()).toBe("AI 与扩展");
    expect(recordAppRender).toHaveBeenCalledOnce();
    await click("关闭");
    await click("打开设置");
    expect(title()).toBe("AI 与扩展");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
