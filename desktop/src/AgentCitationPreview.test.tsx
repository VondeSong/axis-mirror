// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AgentCitationPreview, citationMatches } from "./AgentCitationPreview";

it("does not choose a first match for repeated or overlapping quotations", () => {
  expect(citationMatches("同句。其他。同句。", "同句。")).toEqual([0, 6]);
  expect(citationMatches("aaa", "aa")).toEqual([0, 1]);
  expect(citationMatches("正文", "")).toEqual([]);
});

it("highlights verified text, clears it for changed sources, and returns without actions", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  const onReturn = vi.fn();
  const value = { excerpt: { title: "来源", sourcePath: "来源.md", content: "前文引用后文", startChar: 0, endChar: 6, totalChars: 6, truncated: false }, quote: "引用", onReturn };
  try {
    await act(async () => root.render(<AgentCitationPreview value={value}/>));
    expect(host.querySelector("mark")?.textContent).toBe("引用");
    await act(async () => host.querySelector("button")!.click());
    expect(onReturn).toHaveBeenCalledOnce();
    await act(async () => root.render(<AgentCitationPreview value={{...value,excerpt:{...value.excerpt,content:"来源已改变"}}}/>));
    expect(host.querySelector("mark")).toBeNull();
    expect(host.textContent).toContain("未找到该引用");
    await act(async () => root.render(<AgentCitationPreview value={{...value,excerpt:{...value.excerpt,content:"引用引用"}}}/>));
    const multiMarks = host.querySelectorAll("mark");
    expect(multiMarks).toHaveLength(2);
    expect(multiMarks[0].getAttribute("data-active")).toBe("true");
    expect(host.textContent).toContain("无法唯一定位");
    expect(host.querySelector(".agent-citation-match-count")?.textContent).toBe("1 / 2");
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="下一处匹配"]')!.click());
    expect(host.querySelector(".agent-citation-match-count")?.textContent).toBe("2 / 2");
    expect(host.querySelectorAll("mark")[1].getAttribute("data-active")).toBe("true");
    const selectOther = vi.fn();
    await act(async () => root.render(<AgentCitationPreview value={{...value,siblings:[{key:"a",title:"来源一",active:true,onSelect:vi.fn()},{key:"b",title:"来源二",active:false,onSelect:selectOther}]}}/>));
    expect(host.querySelector('nav[aria-label="同轮来源"]')?.textContent).toContain("来源二");
    await act(async () => host.querySelectorAll<HTMLButtonElement>('nav[aria-label="同轮来源"] button')[1].click());
    expect(selectOther).toHaveBeenCalledOnce();
    await act(async () => root.render(<AgentCitationPreview value={{...value,quote:""}}/>));
    expect(host.querySelector('[role="status"]')?.textContent).toContain("已打开原文");
    expect(host.textContent).not.toContain("未找到该引用");
  } finally { await act(async () => root.unmount()); }
});
