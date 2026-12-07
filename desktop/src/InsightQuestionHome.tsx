import { useRef, useState } from "react";
import { InsightDiscovery, type InsightQuestionIntent, type QuestionSessionControls } from "./InsightDiscovery";
import { QuestionDialog } from "./InsightQuestionComposer";
import type { Insight } from "./InsightTypes";
import type { useInsights } from "./useInsights";
import "./InsightQuestionHome.css";

export type QuestionSession = {
  key: number;
  intent: InsightQuestionIntent;
  target?: Insight;
};

type Props = QuestionSessionControls & {
  data: ReturnType<typeof useInsights>;
  session: QuestionSession;
  onReview: (item: Insight, draft: InsightQuestionIntent) => void;
  onOpenWork: (id: string, question?: string) => void;
  onView: (item: Insight) => void;
};

export function InsightQuestionHome({ data, session, onReview, onOpenWork, onView, ...controls }: Props) {
  const [list, setList] = useState<"changes" | "choose" | null>(null);
  const draft = useRef(session.intent);
  const readable = data.items.filter(item => item.snapshot && !item.checking && item.validity !== "unavailable");
  const changes = readable.filter(item => item.followed && item.validity === "review");
  const rows = list === "changes" ? changes : readable;
  const fromMaterial = Boolean(session.intent.launchKey);
  const shortcuts = <>
    {changes.length>0 && <button type="button" aria-haspopup="dialog" onClick={()=>setList("changes")}>查看 {changes.length} 条待复核关注发现</button>}
    {readable.length>0 && <button type="button" aria-haspopup="dialog" onClick={()=>setList("choose")}>选一条已有发现对照</button>}
  </>;
  return <section className="insight-question-home" aria-label={fromMaterial ? "查找发现" : "洞察提问"}>
    <InsightDiscovery {...controls} shortcuts={shortcuts} data={data} intent={session.intent} target={session.target} onDraftChange={value => { draft.current = value; }}
      onShowFollowedChanges={() => setList("changes")} onOpenWork={onOpenWork} onView={onView}/>
    {list && <QuestionDialog title={list==="changes" ? "关注且待复核的发现" : "选择要接着核对的发现"} onClose={()=>setList(null)}>
    <section className="insight-question-findings" aria-label={list === "changes" ? "关注变化" : "选择原判断"}>
      {data.loading && <p role="status">正在核对来源…</p>}
      {data.error && <p role="alert">{data.error}</p>}
      {!data.loading && !data.error && !rows.length && <p>{list === "changes" ? "当前已载入的关注发现没有待复核项。" : "当前已载入的发现没有可用的判断。"}</p>}
      {rows.map(item => <button type="button" data-dialog-focus key={item.id} onClick={() => {setList(null);onReview(item, draft.current);}}>
        <span>{item.snapshot!.text}</span><small>{item.workTitle} · v{item.headRevision}</small>
      </button>)}
      {data.more && <button type="button" disabled={data.loading} onClick={() => void data.refresh(true)}>加载更多发现</button>}
    </section></QuestionDialog>}
  </section>;
}
