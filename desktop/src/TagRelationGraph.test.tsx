// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TagRelationGraph } from "./TagRelationGraph";
import { EMPTY_TAG_TAXONOMY } from "./TagTaxonomy";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
});

describe("TagRelationGraph", () => {
  it("renders formal taxonomy edges and co-occurring tag nodes and pivots on click", async () => {
    const onSelectTag = vi.fn();
    await act(async () => {
      root.render(
        <TagRelationGraph
          tag={{ name: "线束设计", normalizedName: "线束设计", count: 14 }}
          color="#007AFF"
          description="前舱与高压线束布置、防水与选型规范"
          groupLabel="工程研发"
          libraryCount={2}
          lastUpdatedLabel="今天更新"
          taxonomy={{
            ...EMPTY_TAG_TAXONOMY,
            parents: ["整车电气"],
            children: ["防水等级"],
            aliases: ["线束布置"],
          }}
          relatedTags={[
            { name: "接插件", normalizedName: "接插件", count: 6, color: "#1E8E5A" },
          ]}
          allTags={[
            { name: "整车电气", normalizedName: "整车电气", count: 25 },
            { name: "防水等级", normalizedName: "防水等级", count: 8 },
          ]}
          onSelectTag={onSelectTag}
        />,
      );
    });

    expect(container.querySelector(".tag-graph-center-card")?.textContent).toContain("#线束设计");
    expect(container.querySelector(".tag-graph-center-card")?.textContent).toContain("14 篇");

    const nodes = Array.from(container.querySelectorAll<HTMLButtonElement>(".tag-graph-node"));
    expect(nodes).toHaveLength(4);
    expect(nodes.map((n) => n.querySelector("span")?.textContent)).toEqual([
      "#整车电气",
      "#防水等级",
      "#线束布置",
      "#接插件",
    ]);

    const edgeLabels = Array.from(container.querySelectorAll(".tag-graph-edge-pill")).map((el) => el.textContent);
    expect(edgeLabels).toEqual(["上位父标签", "下位子标签", "同义归并", "共现 6"]);

    await act(async () => nodes[0].click());
    expect(onSelectTag).toHaveBeenCalledWith({ name: "整车电气", normalizedName: "整车电气", count: 25 });
  });

  it("renders an honest empty state when a tag has neither taxonomy edges nor co-occurring tags", async () => {
    await act(async () => {
      root.render(
        <TagRelationGraph
          tag={{ name: "孤立标签", normalizedName: "孤立标签", count: 1 }}
          color="#64748B"
          description=""
          groupLabel="未分组"
          libraryCount={1}
          lastUpdatedLabel="暂无"
          taxonomy={EMPTY_TAG_TAXONOMY}
          relatedTags={[]}
        />,
      );
    });

    expect(container.querySelector(".tag-relation-graph-empty")?.textContent).toContain("暂无已确认的上下位或共现关联标签");
    expect(container.querySelectorAll(".tag-graph-node")).toHaveLength(0);
  });
});
