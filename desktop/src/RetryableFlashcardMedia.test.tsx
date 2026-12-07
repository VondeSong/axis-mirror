// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { retryableFlashcardMedia } from "./RetryableFlashcardMedia";

it.each(["附件", "遮挡图"])("retries %s in place and preserves the current response", async label => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    const load = vi.fn(async () => ({ Face: () => <span>已加载</span> }));
    load.mockRejectedValueOnce(new Error("interrupted"));
    const Media = retryableFlashcardMedia("Face", label, load);
    function Face() {
      const [revealed, reveal] = useState(false);
      return <><button onClick={() => reveal(true)}>查看答案</button>{revealed && <><output>当前答案</output><Media/></>}</>;
    }
    await act(async () => root.render(<Face/>));
    await act(async () => host.querySelector("button")!.click());
    const answer = host.querySelector("output");
    expect(host.querySelector("[role=alert]")?.textContent).toContain(label);
    await act(async () => host.querySelector<HTMLButtonElement>("[role=alert] button")!.click());
    expect(load).toHaveBeenCalledTimes(2);
    expect(host.querySelector("output")).toBe(answer);
    expect(host.textContent).toContain("已加载");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
