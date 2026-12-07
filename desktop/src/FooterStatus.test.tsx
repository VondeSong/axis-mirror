// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FooterStatus } from "./FooterStatus";
import type { FailedIndexItem, IndexStatus } from "./IndexStatusTypes";
import { publishReadingCopyIssues } from "./ReadingCopyIssues";
import { clearOperationStatus, type OperationStatus } from "./useOperationStatus";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("./CodexSuiteFooter", () => ({ CodexSuiteFooter: () => null }));

const failed = (jobId: number, jobType: string, title: string, extra: Partial<FailedIndexItem> = {}): FailedIndexItem => ({
  jobId,
  sourceId: `source-${jobId}`,
  documentId: `doc-${jobId}`,
  sourceType: "craft_attachment",
  jobType,
  title,
  parentTitle: "2026.07.04",
  documentPath: "未分类",
  sourceReference: "[附件地址已隐藏]",
  error: `${title} error (0x88982F61)`,
  attempts: 3,
  updatedAt: 123,
  ...extra,
});

const baseStatus = (): IndexStatus => ({
  journalVersions: [],
  documentCount: 49,
  pendingJobs: 0,
  pendingDownloads: 0,
  policyPausedDownloads: 15,
  pendingOcrPages: 0,
  pendingOtherJobs: 0,
  deferredOcrSources: 0,
  failedJobs: 2,
  failedOcrPages: 1,
  skippedJobs: 3,
  pendingLexicalJobs: 0,
  rateLimitEvents: 0,
  autoSyncEnabled: false,
  autoSyncConsecutiveFailures: 0,
  jobDetails: [
    { jobType: "download_source", status: "failed", count: 1, lastError: "Download filename error" },
    { jobType: "ocr_page", status: "failed", count: 1, lastError: "OCR filename error" },
  ],
  libraryHealth: [
    {
      libraryId: "library",
      provider: "craft",
      name: "Car",
      documentCount: 49,
      pendingJobs: 0,
      failedJobs: 2,
      consecutiveFailures: 0,
      failedItems: [
        failed(1, "download_source", "Download filename"),
        failed(2, "ocr_page", "OCR filename"),
      ],
    },
  ],
  obsidianWatchers: [],
});

let status: IndexStatus = baseStatus();
const retry = vi.fn(),
  dismiss = vi.fn(),
  refresh = vi.fn(),
  locate = vi.fn(),
  openLibSettings = vi.fn(),
  syncLib = vi.fn(),
  openReadingOps = vi.fn();

let host: HTMLDivElement, root: Root;

function Harness({ opStatus = null, initiallyOpen = true }: { opStatus?: OperationStatus; initiallyOpen?: boolean }) {
  const [opened, setOpened] = useState(initiallyOpen);
  return (
    <FooterStatus
      dismissFailedJobs={dismiss}
      dismissingFailedJobs={false}
      indexDetailsOpen={opened}
      indexJobTypeLabel={(job) => job}
      indexStatus={status}
      operationStatus={opStatus}
      refreshIndex={vi.fn()}
      retryFailedJobs={retry}
      retryingFailedJobs={false}
      spaces={[{ id: "library", provider: "craft", name: "Car", location: "", connected: true, documentCount: 49, excludedPaths: [] }]}
      setIndexDetailsOpen={setOpened}
      setShowConnection={vi.fn()}
      startWindowDrag={vi.fn()}
      syncing={false}
      versionLabel="v85"
      statusSpaceId="library"
      refreshStatus={refresh}
      onOpenLibrarySettings={openLibSettings}
      onSyncLibrary={syncLib}
      onLocateFailedDocument={locate}
      onOpenReadingOperations={openReadingOps}
    />
  );
}

const click = async (label: string) => {
  const button = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
    (candidate) => candidate.textContent?.trim() === label || candidate.getAttribute("aria-label") === label,
  );
  expect(button, `button ${label}`).toBeDefined();
  await act(async () => button!.click());
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  status = baseStatus();
  publishReadingCopyIssues([]);
  clearOperationStatus();
  retry.mockReset();
  dismiss.mockReset();
  refresh.mockReset();
  locate.mockReset();
  openLibSettings.mockReset();
  syncLib.mockReset();
  openReadingOps.mockReset();
  mocks.invoke.mockReset();
  mocks.invoke.mockResolvedValue({
    items: [],
    total: 0,
    failedCount: 0,
    skippedCount: 0,
    libraries: [],
    changed: 0,
    unchanged: 0,
    offset: 0,
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  publishReadingCopyIssues([]);
  clearOperationStatus();
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
});

it("defaults to issues tab with single-item actions, hides redacted placeholder source, and keeps popover open on window blur", async () => {
  await act(async () => root.render(<Harness />));
  // Bottom bar removes v85 clutter and matches unified issue count; v85 lives quietly in popover footer.
  expect(host.querySelector(".footer-index-label")?.textContent).toBe("已索引 49 篇 · 2 项需处理");
  expect(host.querySelector(".sync-hc-footer")?.textContent).toContain("v85");
  expect(host.textContent).not.toContain("[附件地址已隐藏]");
  expect(host.textContent).not.toContain("Download filename error");
  expect(host.textContent).toContain("OCR filename error");
  // No blind download failures IPC until user expands download failures section.
  expect(mocks.invoke).not.toHaveBeenCalledWith("attachment_download_failures", expect.anything());

  // Switching to external window (blur) must NOT auto-close Sync Health Center.
  await act(async () => {
    window.dispatchEvent(new Event("blur"));
  });
  expect(host.querySelector("#sync-health-center")).not.toBeNull();

  // Single-item retry, single-item skip, and document locate work in place.
  await click("重试 OCR filename");
  expect(retry).toHaveBeenCalledWith({ excludeDownloads: true, jobIds: [2] });
  await click("跳过 OCR filename");
  expect(dismiss).toHaveBeenCalledWith({ excludeDownloads: true, jobIds: [2], skipConfirm: true });
  await click("定位原文档");
  expect(locate).toHaveBeenCalledWith("library", expect.objectContaining({ jobId: 2, documentId: "doc-2" }));
});

it("expands download failures inline only when requested and opens skipped archive tab", async () => {
  await act(async () => root.render(<Harness />));
  expect(mocks.invoke).not.toHaveBeenCalledWith("attachment_download_failures", expect.anything());
  await click("展开处理");
  expect(mocks.invoke).toHaveBeenCalledWith("attachment_download_failures", {
    args: { action: "list", libraryId: "library", status: "failed", offset: 0, limit: 25 },
  });

  const skippedTab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) =>
    b.textContent?.includes("已跳过"),
  )!;
  expect(skippedTab.textContent).toContain("3");
  await act(async () => skippedTab.click());
  expect(mocks.invoke).toHaveBeenCalledWith("skipped_index_jobs", {
    args: { action: "list", libraryId: "library", offset: 0 },
  });
  expect(host.querySelector('[aria-label="已跳过记录"]')).not.toBeNull();
});

it("routes overview bulk maintenance through non-download scope and links policy-paused banner to settings", async () => {
  await act(async () => root.render(<Harness />));
  await click("重试其他失败任务");
  await click("跳过并存档");
  expect(retry).toHaveBeenCalledWith({ excludeDownloads: true });
  expect(dismiss).toHaveBeenCalledWith({ excludeDownloads: true });
  await click("去资料库设置");
  expect(openLibSettings).toHaveBeenCalledTimes(1);
});

it("surfaces reading copy issues inside Sync Health Center and makes persistent footer alert clickable", async () => {
  publishReadingCopyIssues([
    {
      id: "k1:xv",
      key: "k1",
      target: "xv",
      libraryName: "xv",
      itemTitle: "测试文章",
      phase: "failed",
      message: "Craft 正文读回未通过，保留原保存位置",
    },
  ]);
  const opStatus: OperationStatus = {
    text: "资料库副本 · xv：Craft 正文读回未通过，保留原保存位置",
    tone: "warning",
    persistent: true,
    action: { kind: "reading-operations", label: "处理", key: "k1", target: "xv" },
  };
  await act(async () => root.render(<Harness opStatus={opStatus} />));
  expect(host.querySelector(".footer-index-label")?.textContent).toBe("已索引 49 篇 · 3 项需处理");
  expect(host.textContent).toContain("Craft 正文读回未通过，保留原保存位置");
  await click("打开阅读处理方案");
  expect(openReadingOps).toHaveBeenCalledWith({ key: "k1", target: "xv" });

  // Clicking the bottom bar action pill also routes directly to reading operations.
  const actionBtn = host.querySelector<HTMLButtonElement>(".footer-operation-action")!;
  expect(actionBtn).toBeTruthy();
  await act(async () => actionBtn.click());
  expect(openReadingOps).toHaveBeenCalledTimes(2);
});

it("shows unsupported OCR as quiet note in libraries tab without offering a failure retry", async () => {
  status = {
    ...baseStatus(),
    failedJobs: 0,
    failedOcrPages: 0,
    policyPausedDownloads: 0,
    libraryHealth: [
      { libraryId: "library", provider: "craft", name: "Car", documentCount: 49, pendingJobs: 0, failedJobs: 0, consecutiveFailures: 0 },
    ],
    jobDetails: [{ jobType: "ocr_page", status: "not_applicable", count: 4, lastError: "视频不适用文字识别，原件保留" }],
  };
  await act(async () => root.render(<Harness />));
  const row = host.querySelector(".index-detail-row.not_applicable");
  expect(row?.textContent).toContain("不适用文字识别 · 4");
  expect(row?.textContent).not.toContain("等待处理");
  expect(host.textContent).not.toContain("重试其他失败任务");
  // Single library sync button is available directly on the library row.
  await click("同步 Car");
  expect(syncLib).toHaveBeenCalledWith("library");
});
