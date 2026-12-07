// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CraftBackupHistory } from "./CraftBackupHistory";
import { CraftExportQualityPanel } from "./CraftExportQualityPanel";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), open: vi.fn(), openPath: vi.fn(), reveal: vi.fn(), listeners: new Map<string, (event: { payload: unknown }) => void>() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: mocks.open }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openPath: mocks.openPath, revealItemInDir: mocks.reveal }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    mocks.listeners.set(name, handler);
    return () => { mocks.listeners.delete(name); };
  }),
}));
let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  mocks.invoke.mockReset(); mocks.open.mockReset(); mocks.openPath.mockReset(); mocks.listeners.clear();
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const history = { backupRoot: "D:/backup", config: null, snapshots: [{ id:"snapshot-1", libraryId:"space", libraryName:"Main", startedAt:1, documents:[{}], attachments:[{}], limitations:[] }] };
async function click(label: string) {
  const button = [...container.querySelectorAll("button")].find(b => b.textContent === label)!;
  await act(async () => { button.click(); });
}

it("uses readable report titles and distinguishes different pages with the same name", async () => {
  const first = "11111111-2222-3333-4444-555555555555";
  const second = "22222222-2222-3333-4444-555555555555";
  const qualityPages = {
    [`说明 · 中文 · ${first}`]: ["图片离线不可用"],
    [`同名 · ${first}`]: ["外链需要联网"],
    [`同名 · ${second}`]: ["链接目标缺失"],
    "其他待核对项目": ["有保留文件"],
  };
  await act(async () => root.render(<CraftExportQualityPanel result={{ qualityReportPath: "report.json", qualityPages }} />));
  const headings = [...container.querySelectorAll("details details > summary")].map(node => node.textContent);
  expect(headings).toEqual(["说明 · 中文（1）", `同名 · ${first}（1）`, `同名 · ${second}（1）`, "其他待核对项目（1）"]);
});

it("keeps incomplete reading export separate from restore and automatic backup", async () => {
  const value = { ...history, snapshots: [], reading: { vaultPath:"D:/normal/Main", vaultExists:false, generatedAt:null,
    attempts:[{id:"attempt-1",libraryId:"space",libraryName:"Main",startedAt:1,documents:2,issues:3}] } };
  mocks.open.mockResolvedValue("E:/reading");
  mocks.reveal.mockResolvedValue(undefined);
  mocks.invoke.mockImplementation(async (command:string) => {
    if(command==="craft_backup_history") return value;
    if(command==="export_craft_reading_copy") return {destination:"E:/reading/独立副本",backupComplete:false,exportedDocuments:2,skippedDocuments:0,failedAttachments:1,conflicts:0,qualityReportPath:"E:/reading/独立副本/.hub-export/export-report.json",qualityPages:{"测试页面":["本地目标不存在"]}};
    if(command==="open_craft_export_in_obsidian") return "请在仓库管理器选择 E:/reading/独立副本";
    throw new Error(`unexpected command: ${command}`);
  });
  await act(async () => root.render(<CraftBackupHistory libraryId="space"/>));
  expect(container.textContent).toContain("当前配置路径未找到");
  const normal = [...container.querySelectorAll("button")].find(b=>b.textContent==="打开正常阅读库")!;
  expect(normal.disabled).toBe(true);
  await click("生成阅读副本（有缺项）…");
  expect(mocks.invoke).toHaveBeenCalledWith("export_craft_reading_copy",{root:"D:/backup",attemptId:"attempt-1",libraryId:"space",destination:"E:/reading"});
  expect(container.textContent).toContain("这不是完整恢复点");
  expect(container.textContent).toContain("1 件附件不可用");
  expect(container.textContent).toContain("本地目标不存在");
  await click("显示质量报告文件");
  expect(mocks.reveal).toHaveBeenCalledWith("E:/reading/独立副本/.hub-export/export-report.json");
  await click("打开阅读副本（有缺项）");
  expect(container.textContent).toContain("请在仓库管理器选择 E:/reading/独立副本");
  expect(mocks.invoke).toHaveBeenCalledWith("open_craft_export_in_obsidian",{path:"E:/reading/独立副本"});
  expect(mocks.invoke.mock.calls.map(c=>c[0])).not.toContain("restore_craft_backup");
});
it("restores a selected external archive without any Craft connection or sync call", async () => {
  mocks.open.mockResolvedValueOnce("D:/backup").mockResolvedValueOnce("E:/restore");
  mocks.invoke.mockImplementation(async (command: string) => {
    if (command === "inspect_craft_backup") return history;
    if (command === "restore_craft_backup") return { destination:"E:/restore/Vault", issues:[] };
    throw new Error(`unexpected network command: ${command}`);
  });
  await act(async () => root.render(<CraftBackupHistory />));
  await click("选择已有备份…"); await click("生成 Obsidian 库（另存为）…");
  expect(mocks.invoke.mock.calls.map(call => call[0])).toEqual(["inspect_craft_backup", "restore_craft_backup"]);
  expect(mocks.invoke.mock.calls[1][1]).toMatchObject({ root:"D:/backup", snapshotId:"snapshot-1", options:{ libraryId:"space", destination:"E:/restore", includeOtherAttachments:true } });
  expect(container.textContent).toContain("Obsidian 库副本已生成");
  expect(mocks.invoke.mock.calls[1][1]).toMatchObject({ useConfiguredDestination: false });
});

it("regenerates the configured vault from a local point without saving backup settings", async () => {
  mocks.invoke.mockImplementation(async (command: string) => {
    if (command === "craft_backup_history") return { ...history, config: { destination: "D:/saved", vaultName: "My Vault", intervalMinutes: 360, replicaDestination: "E:/copy", lastError: null, lastSuccessAt: 1 } };
    if (command === "restore_craft_backup") return { destination: "D:/saved/My Vault", issues: [] };
    throw new Error(`unexpected write or cloud call: ${command}`);
  });
  await act(async () => root.render(<CraftBackupHistory libraryId="space" />));
  await click("生成 Obsidian 库（原位置）");
  expect(mocks.open).not.toHaveBeenCalled();
  expect(mocks.invoke.mock.calls.map(call => call[0])).toEqual(["craft_backup_history", "restore_craft_backup"]);
  expect(mocks.invoke.mock.calls[1][1]).toMatchObject({ useConfiguredDestination: true, options: { destination: "D:/saved", vaultName: "My Vault" } });
  expect(container.textContent).toContain("自动备份设置不变");
});

it("does not offer generation from incomplete captures", async () => {
  mocks.invoke.mockResolvedValue({ ...history, snapshots: [], warnings: ["缺失 6 个附件"], config: null });
  await act(async () => root.render(<CraftBackupHistory libraryId="space" />));
  expect(container.textContent).toContain("缺失 6 个附件");
  expect(container.textContent).not.toContain("生成 Obsidian 库（原位置）");
  expect(container.textContent).not.toContain("生成 Obsidian 库（另存为）");
});
it("shows corrupted archive verification as failure instead of successful backup", async () => {
  mocks.open.mockResolvedValueOnce("D:/backup");
  mocks.invoke.mockImplementation(async (command: string) => command === "inspect_craft_backup" ? history : { valid:false, checkedObjects:2, issues:[{ message:"附件原件损坏" }] });
  await act(async () => root.render(<CraftBackupHistory />));
  await click("选择已有备份…"); await click("核验原始备份");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("附件原件损坏");
  expect(container.textContent).not.toContain("核验通过");
});
it("distinguishes raw backup from normal reading vault and opens folder/Obsidian when present", async () => {
  const present = {
    ...history,
    reading: { vaultPath: "D:/normal/Main", vaultExists: true, generatedAt: 1700000000, attempts: [] },
    config: { destination: "D:/normal", vaultName: "Main", replicaDestination: null, intervalMinutes: 1440, lastError: null, lastSuccessAt: 1700000000 },
  };
  mocks.invoke.mockImplementation(async (command: string) => {
    if (command === "craft_backup_history") return present;
    if (command === "open_craft_export_in_obsidian") return undefined;
    throw new Error(`unexpected command: ${command}`);
  });
  await act(async () => root.render(<CraftBackupHistory libraryId="space" />));
  expect(container.textContent).toContain("Craft 原始备份（核验归档）");
  expect(container.textContent).toContain("Obsidian Markdown 副本（正常阅读库）");
  expect(container.textContent).toContain("已生成 · 可打开");
  await click("打开正常阅读库");
  expect(mocks.invoke).toHaveBeenCalledWith("open_craft_export_in_obsidian", { path: "D:/normal/Main" });
  await click("显示文件夹");
  expect(mocks.openPath).toHaveBeenCalledWith("D:/normal/Main");
});
it("scopes restore progress events to the active restore libraryId in attachments-then-documents order", async () => {
  let finishRestore!: (value: { destination: string; issues: { message: string }[] }) => void;
  mocks.invoke.mockImplementation(async (command: string) => {
    if (command === "craft_backup_history") {
      return {
        ...history,
        config: { destination: "D:/saved", vaultName: "My Vault", intervalMinutes: 360, replicaDestination: null, lastError: null, lastSuccessAt: 1 },
      };
    }
    if (command === "restore_craft_backup") {
      return await new Promise((resolve) => { finishRestore = resolve; });
    }
    throw new Error(`unexpected command: ${command}`);
  });
  await act(async () => root.render(<CraftBackupHistory libraryId="space" />));
  const button = [...container.querySelectorAll("button")].find(b => b.textContent === "生成 Obsidian 库（原位置）")!;
  await act(async () => { button.click(); });
  const emitProgress = mocks.listeners.get("craft-vault-export-progress")!;
  // Event for an unrelated space must be ignored
  await act(async () => emitProgress({ payload: { libraryId: "other-space", phase: "documents", completed: 1, total: 1, current: "unrelated.md" } }));
  expect(container.textContent).not.toContain("unrelated.md");
  // Matching space events progress monotonically from attachments -> documents
  await act(async () => emitProgress({ payload: { libraryId: "space", phase: "attachments", completed: 2, total: 4, current: "photo.png" } }));
  expect(container.textContent).toContain("photo.png");
  const attachmentsVal = Number(container.querySelector("progress")?.getAttribute("value"));
  await act(async () => emitProgress({ payload: { libraryId: "space", phase: "documents", completed: 2, total: 4, current: "note.md" } }));
  expect(container.textContent).toContain("note.md");
  const documentsVal = Number(container.querySelector("progress")?.getAttribute("value"));
  expect(documentsVal).toBeGreaterThan(attachmentsVal);
  await act(async () => finishRestore({ destination: "D:/saved/My Vault", issues: [] }));
  expect(container.textContent).toContain("正常阅读库已从本地恢复点更新");
});
