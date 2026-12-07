// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { McpSettingsSection } from "./McpSettingsSection";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

const containers: HTMLElement[] = [];

afterEach(() => {
  containers.splice(0).forEach((container) => container.remove());
  invoke.mockReset();
});

describe("McpSettingsSection interactive controls", () => {
  it("loads and saves local MCP reading source authorization and confirms/cancels followup drafts", async () => {
    invoke.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      if (command === "get_hub_mcp_launcher_status") {
        return {
          supported: true,
          installed: true,
          launcherPath: "C:\\Users\\test\\AppData\\Local\\Hub\\MCP\\HubMcpLauncher.exe",
          launcherDirectory: "C:\\Users\\test\\AppData\\Local\\Hub\\MCP",
          currentVersion: "0.16.396",
          installedVersion: "0.16.396",
          upToDate: true,
          registrationCommand: "codex mcp add hub -- HubMcpLauncher.exe --mcp",
          capabilities: {
            schemaVersion: "hub.mcp-capabilities.v1",
            toolCount: 21,
            readOnlyToolCount: 14,
            writeToolCount: 7,
            destructiveToolCount: 2,
            groups: { content: 3, tagEvidence: 6, tagWorkflow: 9, flashcardMedia: 3, other: 0 },
          },
        };
      }
      if (command === "get_hub_mcp_reading_sources") return [];
      if (command === "set_hub_mcp_reading_sources") return args?.sources ?? [];
      if (command === "list_hub_followup_drafts") {
        return [
          {
            draftId: "draft-task-1",
            draftKind: "taskDraft",
            state: "pending_user_confirmation",
            confirmationRequired: true,
            confirmationToken: "tok-1",
            targetSummary: "滴答清单：核查 N49 域控走向",
            preview: {},
            boundVersions: [{ title: "线束设计标准 04" }],
          },
          {
            draftId: "draft-rule-2",
            draftKind: "ruleProposal",
            state: "pending_user_confirmation",
            confirmationRequired: true,
            confirmationToken: "tok-2",
            targetSummary: "共享记忆：T1X 域控净空规则",
            preview: {},
            boundVersions: [{ title: "线束设计标准 04" }],
          },
        ];
      }
      if (command === "confirm_hub_followup_draft") {
        return {
          draftId: args?.draftId,
          draftKind: "taskDraft",
          state: "verified",
          confirmationRequired: false,
          targetSummary: "滴答清单：核查 N49 域控走向",
          preview: {},
          boundVersions: [{ title: "线束设计标准 04" }],
        };
      }
      if (command === "cancel_hub_followup_draft") {
        return {
          draftId: args?.draftId,
          draftKind: "ruleProposal",
          state: "cancelled",
          confirmationRequired: false,
          targetSummary: "共享记忆：T1X 域控净空规则",
          preview: {},
          boundVersions: [{ title: "线束设计标准 04" }],
        };
      }
      return null;
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    containers.push(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(<McpSettingsSection />);
      await Promise.resolve();
      await Promise.resolve();
    });

    // 1. S2: Toggle reading source authorization and save
    const checkboxes = container.querySelectorAll<HTMLInputElement>("input[type='checkbox']");
    expect(checkboxes.length).toBeGreaterThanOrEqual(4);
    await act(async () => {
      checkboxes[0].click();
    });
    const saveReadingBtn = Array.from(container.querySelectorAll("button"))
      .find((btn) => btn.textContent?.includes("保存阅读授权"))!;
    expect(saveReadingBtn.disabled).toBe(false);
    await act(async () => {
      saveReadingBtn.click();
      await Promise.resolve();
    });
    expect(invoke).toHaveBeenCalledWith("set_hub_mcp_reading_sources", { sources: ["bookmarks"] });
    expect(container.textContent).toContain("已保存阅读授权");

    // 2. S3: Confirm pending taskDraft and cancel pending ruleProposal
    const confirmTaskBtn = Array.from(container.querySelectorAll("button"))
      .find((btn) => btn.textContent === "确认创建任务")!;
    await act(async () => {
      confirmTaskBtn.click();
      await Promise.resolve();
    });
    expect(invoke).toHaveBeenCalledWith("confirm_hub_followup_draft", {
      draftId: "draft-task-1",
      confirmationToken: "tok-1",
    });
    expect(container.textContent).toContain("已确认写入并核对：滴答清单：核查 N49 域控走向");

    const cancelBtn = Array.from(container.querySelectorAll("button"))
      .find((btn) => btn.textContent === "取消")!;
    await act(async () => {
      cancelBtn.click();
      await Promise.resolve();
    });
    expect(invoke).toHaveBeenCalledWith("cancel_hub_followup_draft", { draftId: "draft-rule-2" });
    expect(container.textContent).toContain("已取消草稿，未执行来源写入");

    await act(async () => root.unmount());
  });
});
