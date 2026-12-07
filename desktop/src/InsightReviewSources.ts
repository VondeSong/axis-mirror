import {invoke} from "@tauri-apps/api/core";
import type {InsightCandidates} from "./InsightTypes";

export type ReviewWork = {id:string; goal:string; updatedAt?:number};
export type TopicSource = {title:string; workId:string; body?:string};
type WorkRow = ReviewWork & {state?:string; title?:string};

export async function loadInsightWorks():Promise<ReviewWork[]> {
  const all:ReviewWork[] = [];
  let before:unknown;
  do {
    const page = await invoke<{works:WorkRow[]; nextCursor:unknown}>("agent_investigation", {
      args:{action:"list", anchor:null, ...(before ? {before} : {})},
    });
    for (const work of page.works) {
      if (work.state !== "revoked") all.push({id:work.id, goal:work.title?.trim() || work.goal, updatedAt:work.updatedAt});
    }
    before = page.nextCursor;
  } while (before);
  return all.sort((a,b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

// Only cache the absence of a discovery, never a question, source excerpt or grant.
export function recentInvestigationReader() {
  const ordinaryWorks = new Map<string,number>();
  return async (work:ReviewWork):Promise<TopicSource|null> => {
    if (work.updatedAt !== undefined && ordinaryWorks.get(work.id) === work.updatedAt) return null;
    try {
      const bundle = await invoke<{workId:string; config:{question:string}; results?:InsightCandidates|null}>(
        "agent_investigation", {args:{action:"insightDiscoveryRead", id:work.id}},
      );
      if (bundle.workId !== work.id || !bundle.config?.question.trim()) return null;
      const finding = bundle.results?.candidates.find(item => item.eligibility === "verifiedSources" && item.text);
      return {workId:work.id, title:bundle.config.question, body:finding?.text};
    } catch (error) {
      if (String(error).includes("这项分析不是从洞察开始的") && work.updatedAt !== undefined) {
        ordinaryWorks.set(work.id, work.updatedAt);
      } else if (!/授权|不可用|已改变|已变化|重新核对|已收到其他问题|无权|不存在/.test(String(error))) {
        throw error;
      }
      return null;
    }
  };
}
