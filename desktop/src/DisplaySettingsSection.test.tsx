// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_ICON_OPTIONS, DEFAULT_APP_ICON } from "./AppIcons";
import { DEFAULT_APP_SETTINGS } from "./AppSettings";
import { DisplaySettingsSection } from "./DisplaySettingsSection";

describe("DisplaySettingsSection app icon picker", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  });

  it("renders all seven built-in axis icons with iris selected by default and saves selection", async () => {
    const saveSettings = vi.fn();
    await act(async () => root.render(
      <DisplaySettingsSection
        appSettings={DEFAULT_APP_SETTINGS}
        saveSettings={saveSettings}
        changeRecentGroupingSetting={() => undefined}
        desktopSidebarEnabled={true}
        changeDesktopSidebarSetting={() => undefined}
      />,
    ));

    const radios = [...container.querySelectorAll<HTMLButtonElement>('[role="radiogroup"][aria-label="应用图标"] [role="radio"]')];
    expect(radios).toHaveLength(7);
    expect(APP_ICON_OPTIONS.map((o) => o.label)).toEqual([
      "蓝紫磨砂", "鸢尾蓝", "杏橙柔光", "青瓷", "暖橙", "墨岚", "朱漆",
    ]);
    expect(DEFAULT_APP_ICON).toBe("iris");
    expect(radios[0].getAttribute("aria-checked")).toBe("true");
    expect(radios[0].getAttribute("aria-label")).toContain("蓝紫磨砂");

    await act(async () => radios[3].click());
    expect(saveSettings).toHaveBeenCalledWith(expect.objectContaining({ appIcon: "celadon" }));
  });
});
