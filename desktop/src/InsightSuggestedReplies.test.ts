import { describe, expect, it } from "vitest";
import { insightSuggestedReplies, type Insight } from "./InsightTypes";

const origin = {
  workId: "w1",
  runId: "r1",
  deliveryRecordId: "d1",
  deliveryHash: "h1",
  generatedAt: 1,
};

function makeInsight(overrides: Partial<Insight> = {}): Pick<Insight, "validity" | "snapshot"> {
  return {
    validity: "available",
    snapshot: {
      text: "按 5000 km 间隔，快到保养里程了。",
      origin,
      sourceCitations: [],
      contextDependencies: [],
      userContextRefs: [],
    },
    ...overrides,
  };
}

describe("insightSuggestedReplies", () => {
  it("returns trimmed, deduplicated AI suggestions capped at 3 when provided", () => {
    const item = makeInsight({
      snapshot: {
        text: "车子快到保养里程。",
        suggestedReplies: [
          " 建个周末的保养待办 ",
          "不对，我改成 7500 km 一保了",
          "建个周末的保养待办",
          "关联已有滴答任务",
          "第四条会被截断",
        ],
        origin,
        sourceCitations: [],
        contextDependencies: [],
        userContextRefs: [],
      },
    });
    expect(insightSuggestedReplies(item)).toEqual([
      "建个周末的保养待办",
      "不对，我改成 7500 km 一保了",
      "关联已有滴答任务",
    ]);
  });

  it("falls back to generic contextual replies for legacy findings without AI suggestions", () => {
    expect(insightSuggestedReplies(makeInsight())).toEqual([
      "转为滴答任务",
      "补充说明或纠正这条判断",
    ]);
    expect(insightSuggestedReplies(makeInsight({ validity: "review" }), { hasLinkedTask: true })).toEqual([
      "加入新记录并核对",
      "关联其他滴答任务",
      "补充说明或纠正这条判断",
    ]);
  });
});
