// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { readClipboardFiles } from "./clipboardFiles";
import { maximumAttachmentSize } from "../AxisAttachmentSource";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
// Scale the per-file and batch budgets together to exercise their real boundaries
// without allocating hundreds of MiB in the test process.
vi.mock("../AxisAttachmentSource", () => ({ maximumAttachmentSize: 32 }));
const bridge = vi.mocked(invoke);
beforeEach(() => { bridge.mockReset(); });

it("returns no files for a text-only clipboard without requesting data", async () => {
  bridge.mockResolvedValue({ sequence: 10, names: [] });
  await expect(readClipboardFiles()).resolves.toEqual([]);
  expect(bridge.mock.calls).toEqual([["axis_editor_clipboard_snapshot"]]);
});

it("keeps Unicode filenames, order and raw bytes from a single snapshot", async () => {
  bridge.mockResolvedValueOnce({ sequence: 17, names: ["资料.PDF", "示意图.png"] })
    .mockResolvedValueOnce(new Uint8Array([0, 128, 255]).buffer)
    .mockResolvedValueOnce(new Uint8Array([42, 0]).buffer);
  const files = await readClipboardFiles();
  expect(files.map(file => [file.name, file.type])).toEqual([
    ["资料.PDF", "application/pdf"], ["示意图.png", "image/png"],
  ]);
  expect(Array.from(new Uint8Array(await files[0].arrayBuffer()))).toEqual([0, 128, 255]);
  expect(bridge.mock.calls.slice(1)).toEqual([
    ["axis_editor_clipboard_file", { sequence: 17, index: 0, remainingBytes: 128 }],
    ["axis_editor_clipboard_file", { sequence: 17, index: 1, remainingBytes: 125 }],
  ]);
});

it("rejects the whole paste if the clipboard changes between items", async () => {
  bridge.mockResolvedValueOnce({ sequence: 18, names: ["甲.txt", "乙.txt"] })
    .mockResolvedValueOnce(new ArrayBuffer(0)).mockRejectedValueOnce(new Error("剪贴板内容已更改"));
  await expect(readClipboardFiles()).rejects.toThrow("剪贴板内容已更改");
});

it("rejects oversized or non-binary IPC responses", async () => {
  for (const data of [new ArrayBuffer(maximumAttachmentSize + 1), [1, 2, 3]]) {
    bridge.mockResolvedValueOnce({ sequence: 19, names: ["截图.png"] }).mockResolvedValueOnce(data);
    await expect(readClipboardFiles()).rejects.toThrow();
  }
});

it("accepts the exact batch budget and rejects overflow before returning any attachments", async () => {
  for (const overflow of [false, true]) {
    const sizes = [32, 32, 32, 32, overflow ? 1 : 0];
    bridge.mockResolvedValueOnce({ sequence: 20, names: sizes.map((_, i) => i + ".bin") });
    for (const size of sizes) bridge.mockResolvedValueOnce(new ArrayBuffer(size));
    const paste = readClipboardFiles();
    if (overflow) await expect(paste).rejects.toThrow("请分批粘贴");
    else await expect(paste).resolves.toHaveLength(5);
    expect(bridge).toHaveBeenLastCalledWith("axis_editor_clipboard_file", { sequence: 20, index: 4, remainingBytes: 0 });
  }
});
