// @vitest-environment jsdom
import {afterEach, beforeEach, expect, it, vi} from "vitest";
import {
  checkInsightChanges,
  dailyObservationLimit,
  discoveryNotice,
  listIsolatedInsights,
  observationStatus,
  replayIsolatedInsight,
  revokeReadingSourceAuthorization,
  setAutoDiscoveryEnabled,
  setDailyObservationLimit,
  startInsightChangeMonitor,
} from "./InsightChangeMonitor";

const {invoke, run, listen, emitTo} = vi.hoisted(() => ({invoke: vi.fn(), run: vi.fn(), listen: vi.fn(async () => () => {}), emitTo: vi.fn(async () => {})}));
vi.mock("@tauri-apps/api/core", () => ({invoke}));
vi.mock("@tauri-apps/api/event", () => ({listen, emitTo}));
vi.mock("./InsightDiscovery", () => ({startDiscoveryRun: run}));
const scope = {libraryIds: ["周末"]};
const changes = [{kind: "changed", locator: {kind: "note", libraryId: "周末", documentId: "公交", pageId: null}, fingerprint: "周六改道"}];
let outcome: string | null, tried: boolean, failedImport: boolean, page: number;
const requests = (action: string) => invoke.mock.calls.map(([, p]) => p.args).filter(args => args.action === action);
const check = () => checkInsightChanges(scope, () => true);
const prefsKey = "hub.insights.gallery.preferences.v1";
const progressKey = "hub.insights.auto-discover.progress.v1";
const editedLens = {id: "weekly-review", baseId: "weekly-review", category: "review", name: "核对班次",
  description: "", prompt: "这次改道会影响我的返程吗？", recommendedSkills: ["compare-routes"]};

function originalReview(result: "found" | "noFinding" | "incomplete" | "different") {
  const original = invoke.getMockImplementation()!;
  const target = {id:"original-finding",workId:"original-work",rowRevision:3,workRevision:8};
  let requestId = "", ran = false, saved = false;
  run.mockImplementation(async (id:string) => {if(id===target.workId) ran=true;else tried=true;});
  invoke.mockImplementation(async (cmd,p) => {
    const args = p.args;
    if (args.action === "insightDiscoveryPrepare" && args.id === target.workId) {
      requestId=args.operationId;
      return {workId:target.workId};
    }
    if (args.action==="status" && args.id===target.workId) return {work:{id:target.workId},lifecycle:{runsUsed:3}};
    if (args.action==="insightDiscoveryRead" && args.id===target.workId) return {
      config:{operationId:requestId},turnAttempted:ran,discoveryOutcome:ran?(result==="different"?"found":result):null,
      results:ran?{origin:{deliveryRecordId:"original-fixed-result",deliveryHash:"original-hash"},
        candidates:[{findingPointer:"/report/findings/0",eligibility:"verifiedSources",...(result==="different"?{}:{reviewTarget:target})}]}:null,
    };
    if (args.action==="insightOperation") return {committed:saved};
    if (args.action==="insightUpdate") {saved=true;throw Error("保存回执未送达");}
    const response = await original(cmd,p);
    if(args.action==="insightDiscoveryRead" && args.id==="work") {
      // The source proposal still belongs to the requesting batch, even after
      // another work has received a formal review request.
      response.config.operationId=requests("insightDiscoveryPrepare").find(r=>!r.id)?.operationId;
      for(const row of response.results?.candidates??[]) row.reviewTarget=target;
    }
    return response;
  });
  return target;
}

it("re-checks a correction in its owning work and recovers the saved revision without another write", async () => {
  const target=originalReview("found");
  await check();await check();outcome="found";
  expect(await check()).toBe("more");
  expect(await check()).toBe("running");
  expect(requests("insightDiscoveryPrepare")[1]).toMatchObject({id:target.workId,targetInsightId:target.id,targetRevision:3,expectedRevision:8,searchScope:scope});
  expect(requests("insightDiscoveryPrepare")[1]).not.toHaveProperty("lensHints");
  expect(run.mock.calls.map(c=>c[0])).toEqual(["work",target.workId]);
  expect(run.mock.calls.map(c=>c[2])).toEqual(["observe", "observe"]);
  await check();await check();await check();await check();
  expect(requests("insightUpdate")).toHaveLength(1);
  expect(requests("insightUpdate")[0]).toMatchObject({id:target.workId,insightId:target.id,expectedRevision:3,deliveryRecordId:"original-fixed-result",reviewOutcome:"revise"});
  expect(requests("insightOperation")).toHaveLength(2);
  expect(requests("insightImport")).toHaveLength(0);
  expect(requests("insightDiscoveryPrepare")).toHaveLength(2);
});

it.each(["noFinding","incomplete","different"] as const)("leaves the original version intact after the second investigation returns %s",async result=>{
  originalReview(result);
  await check();await check();outcome="found";
  await check();await check();await check();await check();
  expect(requests("insightImport")).toHaveLength(0);
  expect(requests("insightUpdate")).toHaveLength(0);
  if(result==="noFinding") expect(discoveryNotice(scope)).toBeUndefined();
  else expect(discoveryNotice(scope)).toBeTruthy();
});

it("drops a late original-work response after observation is disabled or its scope changes",async ()=>{
  const target=originalReview("found");
  await check();await check();outcome="found";await check();
  const old=invoke.getMockImplementation()!;
  let finish!:(v:unknown)=>void;
  invoke.mockImplementation((cmd,p)=>p.args.action==="status"&&p.args.id===target.workId
    ? new Promise(resolve=>{finish=resolve;}) : old(cmd,p));
  let valid=true;
  const pending=checkInsightChanges(scope,()=>valid);
  await vi.waitFor(()=>expect(finish).toBeTypeOf("function"));
  valid=false;
  finish({work:{id:target.workId},lifecycle:{runsUsed:10}});
  expect(await pending).toBe("idle");
  expect(run.mock.calls.map(c=>c[0])).toEqual(["work"]);
  expect(requests("insightUpdate")).toHaveLength(0);
});

it("keeps a concurrent edit and consumes the conflicting proposal without inserting another card",async ()=>{
  originalReview("found");
  const old=invoke.getMockImplementation()!;
  invoke.mockImplementation((cmd,p)=>p.args.action==="insightUpdate"?
    Promise.reject(Error("发现已更新，请刷新并核对；未自动覆盖")):old(cmd,p));
  await check();await check();outcome="found";await check();await check();await check();await check();await check();await check();
  expect(requests("insightUpdate")).toHaveLength(1);
  expect(requests("insightImport")).toHaveLength(0);
  expect(discoveryNotice(scope)).toContain("未覆盖");
});

it("moves on when the original investigation has no remaining run budget",async ()=>{
  const target=originalReview("found");
  const old=invoke.getMockImplementation()!;
  invoke.mockImplementation((cmd,p)=>p.args.action==="status" && p.args.id===target.workId?
    Promise.resolve({work:{id:target.workId},lifecycle:{runsUsed:12,executionModes:{quick:false}}}):old(cmd,p));
  await check();await check();outcome="found";await check();await check();await check();await check();
  expect(run.mock.calls.map(c=>c[0])).toEqual(["work"]);
  expect(requests("insightUpdate")).toHaveLength(0);
  expect(discoveryNotice(scope)).toContain("额度");
});

it("does not write when a saved-operation lookup returns after a scope change",async ()=>{
  originalReview("found");
  await check();await check();outcome="found";await check();await check();await check();
  const old=invoke.getMockImplementation()!;
  let finish!:(v:unknown)=>void;
  invoke.mockImplementation((cmd,p)=>p.args.action==="insightOperation"?
    new Promise(resolve=>{finish=resolve;}):old(cmd,p));
  let valid=true;
  const pending=checkInsightChanges(scope,()=>valid);
  await vi.waitFor(()=>expect(finish).toBeTypeOf("function"));
  valid=false;
  finish({committed:false});
  expect(await pending).toBe("idle");
  expect(requests("insightUpdate")).toHaveLength(0);
});

beforeEach(async () => {
  if (!crypto.subtle) {
    const {webcrypto} = await vi.importActual<{webcrypto:Crypto}>("node:crypto");
    Object.defineProperty(crypto, "subtle", {value:webcrypto.subtle,configurable:true});
  }
  localStorage.clear(); invoke.mockReset(); run.mockReset(); emitTo.mockClear(); outcome = null; tried = false; failedImport = false; page = 0;
  setAutoDiscoveryEnabled(true);
  invoke.mockImplementation(async (command, {args}) => {
    expect(command).toBe("agent_investigation");
    switch (args.action) {
      case "insightChanges":
        page++;
        return args.checkpoint === "first" ? {baseline: false, checkpoint: "second", changes, remaining: 0} :
          {baseline: !args.checkpoint, checkpoint: args.checkpoint ?? "first", changes: [], remaining: 0};
      case "insightDiscoveryPrepare": return {workId: "work"};
      case "status": return {work: {id: "work", report: {summary: "原记录缺少发车时间。"}}, lifecycle: {runsUsed: Number(tried)}};
      case "insightDiscoveryRead": return {config: {operationId: requests("insightDiscoveryPrepare").pop()?.operationId}, discoveryOutcome: outcome, results: outcome === "found" ? {
        origin: {deliveryRecordId: "receipt", deliveryHash: "hash"},
        candidates: [{findingPointer: "/report/findings/0", eligibility: "verifiedSources"}],
      } : null};
      case "insightImport": if (failedImport) throw Error("保存回执未送达"); return {committed: true};
      default: throw Error(args.action);
    }
  });
  run.mockImplementation(async () => {tried = true;});
});
afterEach(() => {vi.useRealTimers();vi.restoreAllMocks();});

it("includes edited and unfeatured lenses in the existing change request regardless of featured order", async () => {
  const copy = {...editedLens, id: "custom-return", name: "末班车", prompt: "还能赶上末班车吗？", recommendedSkills: []};
  const rows = [];
  outcome = "noFinding";
  for (const featured of [[], ["custom-return", "weekly-review"]]) {
    localStorage.removeItem(progressKey);
    localStorage.setItem(prefsKey, JSON.stringify({changes: [editedLens, copy], featured}));
    await check();
    expect(await check()).toBe("idle");
    const request = requests("insightDiscoveryPrepare").pop();
    expect(request).toEqual({action: "insightDiscoveryPrepare", operationId: expect.any(String), question:
      "看看这些变化，和我正在做的事有什么值得知道的联系？自行决定去哪里查、何时停。", searchScope: scope, changeClues: changes, lensHints: expect.any(Array)});
    rows.push(request.lensHints);
  }
  expect(rows[1]).toEqual(rows[0]);
  expect(rows[0]).toContainEqual([editedLens.name, editedLens.prompt, "compare-routes"]);
  expect(rows[0]).toContainEqual([copy.name, copy.prompt]);
  expect(rows[0]).toContainEqual(["上次的经验", expect.any(String)]);
  expect(rows[0].flat()).not.toContain("回看这几次");
});

it("editing a lens neither enables observation nor creates a change batch on a silent source", async () => {
  vi.useFakeTimers();
  setAutoDiscoveryEnabled(false);
  const stop = startInsightChangeMonitor(() => scope);
  try {
    localStorage.setItem(prefsKey, JSON.stringify({changes: [editedLens]}));
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(300_000);
    expect(invoke).not.toHaveBeenCalled();
    setAutoDiscoveryEnabled(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(requests("insightChanges")).toHaveLength(1);
    localStorage.removeItem(prefsKey);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(requests("insightChanges")).toHaveLength(1);
    expect(requests("insightDiscoveryPrepare")).toHaveLength(0);
    expect(run).not.toHaveBeenCalled();
  } finally {stop();}
});

it("replays the journalled lens data after a lost prepare even when preferences have changed", async () => {
  localStorage.setItem(prefsKey, JSON.stringify({changes: [editedLens]}));
  await check();
  const original = invoke.getMockImplementation()!;
  invoke.mockImplementation((command, payload) => payload.args.action === "insightDiscoveryPrepare" ?
    Promise.reject(Error("回执未送达")) : original(command, payload));
  await check();
  localStorage.removeItem(prefsKey);
  invoke.mockImplementation(original);
  await check();
  const prepares = requests("insightDiscoveryPrepare");
  expect(prepares).toHaveLength(2);
  expect(prepares[0].lensHints).toContainEqual([editedLens.name, editedLens.prompt, "compare-routes"]);
  expect(prepares[1]).toEqual(prepares[0]);
  expect(run).toHaveBeenCalledOnce();
});

it("replays pre-upgrade batches without adding new fields and tolerates unreadable optional preferences", async () => {
  await check();
  const old = JSON.parse(localStorage.getItem(progressKey)!);
  old.pending = {changes, operationId: "old-prepare"};
  localStorage.setItem(progressKey, JSON.stringify(old));
  localStorage.setItem(prefsKey, JSON.stringify({changes: [editedLens]}));
  await check();
  expect(requests("insightDiscoveryPrepare")[0]).not.toHaveProperty("lensHints");
  outcome = "noFinding";
  await check();
  localStorage.removeItem(progressKey);
  localStorage.setItem(prefsKey, "{broken");
  await check(); await check();
  expect(requests("insightDiscoveryPrepare")[1]).not.toHaveProperty("lensHints");
  expect(localStorage.getItem(prefsKey)).toBe("{broken");
  expect(requests("insightImport")).toHaveLength(0);
});

it("bounds each batch and reaches later custom lenses on real changes using the host's admitted row count", async () => {
  const copies = Array.from({length: 40}, (_, i) => ({...editedLens, id: "copy-" + i, name: "线路" + i,
    prompt: "🌿".repeat(2000), recommendedSkills: ["bad name", "a".repeat(65), "compare", "compare", "trace", "check", "extra"]}));
  localStorage.setItem(prefsKey, JSON.stringify({changes: copies}));
  const original = invoke.getMockImplementation()!;
  let checkpoint = 0;
  invoke.mockImplementation((command, payload) => {
    if (payload.args.action === "insightChanges" && payload.args.checkpoint)
      return {baseline: false, checkpoint: String(++checkpoint), changes, remaining: 0};
    if (payload.args.action === "insightDiscoveryPrepare") return {workId: "work", config: {lensHintCount: 4}};
    return original(command, payload);
  });
  outcome = "noFinding";
  await check();
  const admitted = new Set<string>();
  for (let i = 0; i < copies.length / 4; i++) {
    await check();
    const rows: string[][] = requests("insightDiscoveryPrepare").pop().lensHints;
    expect(rows.reduce((sum, row) => sum + 1 + Array.from(JSON.stringify(row)).length, 0)).toBeLessThanOrEqual(1024);
    for (const [name, prompt, ...skills] of rows.slice(0, 4)) {
      admitted.add(name);
      expect(prompt).toBe("🌿".repeat(95) + "…");
      expect(skills).toEqual(["compare", "trace", "check"]);
    }
  }
  expect([...admitted]).toEqual(copies.map(copy => copy.name));
  expect(requests("insightImport")).toHaveLength(0);
});

it("starts with a baseline and resumes the same batch across reloads and lost save receipts", async () => {
  expect(await check()).toBe("idle");
  expect(run).not.toHaveBeenCalled();
  expect(await check()).toBe("running");
  expect(requests("insightDiscoveryPrepare")[0]).toMatchObject({searchScope: scope, changeClues: changes});
  expect(run).toHaveBeenCalledOnce();
  outcome = "found"; failedImport = true;
  await check();
  expect(discoveryNotice(scope)).toContain("回执");
  failedImport = false; await check(); await check();
  expect(requests("insightImport")).toHaveLength(2);
  expect(requests("insightImport")[1]).toEqual(requests("insightImport")[0]);
  expect(emitTo).toHaveBeenCalledExactlyOnceWith("main", "agent-work-updated", {workId: "work", eventCategory: "insightSaved"});
  expect(requests("insightDiscoveryPrepare")).toHaveLength(1);
  expect(run).toHaveBeenCalledOnce();
  expect(discoveryNotice(scope)).toBeUndefined();
  expect(page).toBe(3);
});

it.each(["noFinding", "incomplete"])("finishes %s without an import and records only an incomplete explanation", async kind => {
  await check(); await check(); outcome = kind; await check(); await check();
  expect(requests("insightImport")).toEqual([]);
  expect(discoveryNotice(scope)).toBe(kind === "incomplete" ? "本轮核对未完成，可以打开原调查查看原因。" : undefined);
  expect(discoveryNotice({libraryIds: ["工作"]})).toBeUndefined();
  expect(run).toHaveBeenCalledOnce();
});

it("settles a recorded native failure on the next short check without restarting the batch", async () => {
  run.mockImplementationOnce(async () => {
    tried = true;
    throw Error("调查时间已用尽");
  });
  await check();
  expect(await check()).toBe("running");
  expect(run).toHaveBeenCalledWith("work", expect.anything(), "observe");
  expect(await check()).toBe("idle");
  expect(discoveryNotice(scope)).toContain("本轮核对未完成");
  expect(requests("insightImport")).toEqual([]);
  expect(run).toHaveBeenCalledOnce();
});

it("keeps a batch available when the assistant rejects before recording an attempt", async () => {
  run.mockRejectedValueOnce(Error("助手暂不可用"));
  await check();
  expect(await check()).toBe("idle");
  expect(discoveryNotice(scope)).toContain("将在下次检查时核对");
  expect(await check()).toBe("running");
  expect(requests("insightDiscoveryPrepare")).toHaveLength(1);
  expect(run).toHaveBeenCalledTimes(2);
});

it("disabling monitoring while a change page is outstanding cannot start a work or import", async () => {
  vi.useFakeTimers();
  let resolve!: (value: unknown) => void;
  const original = invoke.getMockImplementation()!;
  invoke.mockImplementation((command, payload) => payload.args.action === "insightChanges" && payload.args.checkpoint ?
    new Promise(r => {resolve = r;}) : original(command, payload));
  const stop = startInsightChangeMonitor(() => scope);
  try {
    await vi.advanceTimersByTimeAsync(100);
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(10_100);
    setAutoDiscoveryEnabled(false);
    resolve({baseline: false, checkpoint: "new", changes, remaining: 0});
    await vi.advanceTimersByTimeAsync(3000);
    expect(requests("insightDiscoveryPrepare")).toHaveLength(0);
    expect(run).not.toHaveBeenCalled();
    setAutoDiscoveryEnabled(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(requests("insightChanges").pop()).not.toHaveProperty("checkpoint");
  } finally {stop();}
});

it("keeps the first scheduled check during frequent events, and checks silent sources while the window stays open", async () => {
  vi.useFakeTimers();
  const stop = startInsightChangeMonitor(() => scope);
  try {
    await vi.advanceTimersByTimeAsync(50);
    for (let i = 0; i < 12; i++) {
      window.dispatchEvent(new Event("hub:preview-blocks-committed"));
      await vi.advanceTimersByTimeAsync(900);
    }
    expect(run).toHaveBeenCalledOnce();
    outcome = "noFinding";
    await vi.advanceTimersByTimeAsync(5 * 60_000 + 12_000);
    expect(page).toBeGreaterThanOrEqual(3);
    expect(run).toHaveBeenCalledOnce();
  } finally {stop();}
});

it("shows that an expired observation interval was skipped and establishes a fresh baseline", async () => {
  await check();
  const original = invoke.getMockImplementation()!;
  invoke.mockImplementation((command, payload) => payload.args.action === "insightChanges" && payload.args.checkpoint ?
    Promise.reject(Error("变化基线已失效或资料范围已改变，请建立新基线")) : original(command, payload));
  await check();
  expect(discoveryNotice(scope)).toContain("重新开始观察");
  expect(run).not.toHaveBeenCalled();
});

it.each([
  "该事项的来源授权已撤回，不能读取洞察候选",
  "调查不存在",
  "资料范围已改变，请重新选择资料并核对；旧内容已隐藏",
  "原分析已收到其他问题，请重新准备本次发现，避免把其他答复当作本次结果",
  "another discovery",
])("continues with later changes when the old work is conclusively gone or superseded: %s", async reason => {
  await check(); await check();
  const original = invoke.getMockImplementation()!;
  invoke.mockImplementation(async (command, payload) => {
    if (payload.args.action === "insightDiscoveryRead") {
      if (reason !== "another discovery") throw Error(reason);
      return {config: {operationId: "manual"}, discoveryOutcome: "found", results: {}};
    }
    return original(command, payload);
  });
  await check();
  expect(discoveryNotice(scope)).toContain("后续变化");
  expect(requests("insightImport")).toHaveLength(0);
  await check();
  expect(requests("insightChanges").pop()).toMatchObject({checkpoint: "second"});
  expect(requests("insightDiscoveryPrepare")).toHaveLength(1);
  expect(run).toHaveBeenCalledOnce();
});

it.each(["database is locked", "这次调查使用的资料库已停用或不可访问"])("retains the exact batch across a retryable read failure: %s", async reason => {
  await check(); await check();
  const original = invoke.getMockImplementation()!;
  invoke.mockImplementation((command, payload) => payload.args.action === "insightDiscoveryRead" ?
    Promise.reject(Error(reason)) : original(command, payload));
  await check();
  invoke.mockImplementation(original);
  if (reason === "database is locked") vi.spyOn(Date,"now").mockReturnValue(Date.now()+2000);
  outcome = "found"; await check();
  expect(requests("insightChanges")).toHaveLength(2);
  expect(requests("insightDiscoveryPrepare")).toHaveLength(1);
  expect(requests("insightImport")).toHaveLength(1);
  expect(run).toHaveBeenCalledOnce();
});

it("quarantines two persistent batches, resumes each by identity and stays quiet on 100 empty polls and 20 duplicate notifications", async () => {
  let now = Date.now();
  const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
  const original = invoke.getMockImplementation()!;
  const ids: string[] = [];
  let remaining = 2, attempts = 0, failing = true;
  invoke.mockImplementation((cmd, payload) => {
    const args = payload.args;
    if (args.action === "insightChanges" && args.checkpoint) {
      if (!remaining) return {baseline:false, checkpoint:args.checkpoint, changes:[], remaining:0};
      remaining--;
      return {baseline:false, checkpoint:"cursor-" + remaining, changes, remaining};
    }
    if (args.action === "insightDiscoveryPrepare" && failing) {
      attempts++;
      if (!ids.includes(args.operationId)) ids.push(args.operationId);
      throw Error("database is locked");
    }
    return original(cmd,payload);
  });
  try {
    await check();
    for (let i=0;i<6;i++) { await check(); now+=3000; }
    expect(attempts).toBe(6);
    expect(ids).toHaveLength(2);
    failing=false;
    outcome="noFinding";
    for(const id of ids) {
      expect(await replayIsolatedInsight(scope,id)).toBe(true);
      await check();
      expect(await replayIsolatedInsight(scope,id)).toBe(false);
    }
    for(let i=0;i<100;i++) await check();
    invoke.mockImplementation((cmd,payload)=>payload.args.action==="insightChanges"
      ? {baseline:false,checkpoint:payload.args.checkpoint,changes,remaining:0} : original(cmd,payload));
    for(let i=0;i<20;i++) await check();
    expect(requests("insightDiscoveryPrepare")).toHaveLength(8);
    expect(requests("insightImport")).toHaveLength(0);
    expect(run).not.toHaveBeenCalled();
  } finally { clock.mockRestore(); }
});

it("recovers ten transient locks or timeouts using the same preparation and one import per batch", async () => {
  let now=Date.now();
  vi.spyOn(Date,"now").mockImplementation(()=>now);
  const original=invoke.getMockImplementation()!;
  let cursor=0;
  const failed=new Set<string>();
  outcome="found";
  invoke.mockImplementation((cmd,payload)=>{
    const args=payload.args;
    if(args.action==="insightChanges" && args.checkpoint)
      return {baseline:false,checkpoint:"page-"+(++cursor),changes,remaining:0};
    if(args.action==="insightDiscoveryPrepare" && !failed.has(args.operationId)){
      failed.add(args.operationId);
      throw Error(cursor%2 ? "database is locked" : "request timed out");
    }
    return original(cmd,payload);
  });
  await check();
  for(let i=0;i<10;i++){
    await check();
    await check();
    now+=3000;
    await check();
  }
  expect(failed.size).toBe(10);
  expect(requests("insightDiscoveryPrepare")).toHaveLength(20);
  expect(new Set(requests("insightImport").map(row=>row.operationId)).size).toBe(10);
  expect(requests("insightImport")).toHaveLength(10);
});

it("retries an ambiguous prepare reply with the original identity and closes a confirmed terminal receipt", async () => {
  await check();
  const original = invoke.getMockImplementation()!;
  let answer: unknown = {};
  invoke.mockImplementation((command, payload) => payload.args.action === "insightDiscoveryPrepare" ?
    Promise.resolve(answer) : original(command, payload));
  await check();
  expect(requests("insightDiscoveryPrepare")).toHaveLength(1);
  answer = {prepareState: "committedUnavailable", workId: "work"};
  await check();
  const prepares = requests("insightDiscoveryPrepare");
  expect(prepares).toHaveLength(2);
  expect(prepares[1]).toEqual(prepares[0]);
  await check();
  expect(requests("insightChanges").pop()).toMatchObject({checkpoint: "second"});
  expect(run).not.toHaveBeenCalled();
});

it("reads the committed delivery after observing the run finish and never reads a running delivery", async () => {
  await check(); await check();
  const original = invoke.getMockImplementation()!;
  let active = true;
  let finishStatus: (() => void) | undefined;
  invoke.mockImplementation(async (command, payload) => {
    if (payload.args.action === "status") {
      if (active) return {work: {id: "work"}, runActive: true};
      await new Promise<void>(resolve => {finishStatus = resolve;});
      outcome = "found";
    }
    return original(command, payload);
  });
  const readsBefore = requests("insightDiscoveryRead").length;
  expect(await check()).toBe("running");
  expect(requests("insightDiscoveryRead")).toHaveLength(readsBefore);
  active = false;
  const pass = check();
  await vi.waitFor(() => expect(finishStatus).toBeTypeOf("function"));
  expect(requests("insightDiscoveryRead")).toHaveLength(readsBefore);
  finishStatus!();
  await pass;
  expect(requests("insightImport")).toHaveLength(1);
  expect(run).toHaveBeenCalledOnce();
});

it("reports truthful observationStatus distinguishing closed, awaitingBaseline, backlog, retrying, isolatedOnly and idle", async () => {
  const now = 1_765_000_000_000;
  vi.spyOn(Date, "now").mockReturnValue(now);

  // 1) Closed state
  setAutoDiscoveryEnabled(false);
  expect(observationStatus(scope, [], now)).toMatchObject({
    enabled: false,
    hasScope: true,
    kind: "closed",
    dailyLimit: 30,
    dailyUsed: 0,
    isolatedCount: 0,
  });

  // 2) Daily limit update persists & reads back
  setDailyObservationLimit(2);
  expect(dailyObservationLimit()).toBe(2);
  expect(() => setDailyObservationLimit(0)).toThrow("正整数");
  expect(() => setDailyObservationLimit(1.5)).toThrow("正整数");

  // 3) Enabled before baseline
  setAutoDiscoveryEnabled(true);
  expect(observationStatus(scope, [], now)).toMatchObject({
    enabled: true,
    kind: "awaitingBaseline",
    baselineReady: false,
    dailyLimit: 2,
  });

  // 4) Exact backlog count from journal
  const scopeKey = JSON.stringify([["周末"], []]);
  localStorage.setItem(progressKey, JSON.stringify({
    scope: scopeKey,
    checkpoint: "cp-1",
    remaining: 4,
    more: true,
    pending: {operationId: "op-1", changes},
  }));
  expect(observationStatus(scope, [], now)).toMatchObject({
    kind: "backlog",
    baselineReady: true,
    pendingChanges: 1,
    remainingChanges: 4,
    hasMoreUnknownCount: false,
    retrying: null,
  });

  // 5) Legacy journal with more:true and no numeric remaining does not fabricate a count
  localStorage.setItem(progressKey, JSON.stringify({
    scope: scopeKey,
    checkpoint: "cp-1",
    more: true,
  }));
  expect(observationStatus(scope, [], now)).toMatchObject({
    kind: "backlog",
    pendingChanges: 0,
    remainingChanges: null,
    hasMoreUnknownCount: true,
  });

  // 6) Retrying (transient backoff) vs dailyLimit
  localStorage.setItem(progressKey, JSON.stringify({
    scope: scopeKey,
    checkpoint: "cp-1",
    remaining: 2,
    more: true,
    pending: {operationId: "op-2", changes, failures: 1, retryAt: now + 2000, retryReason: "transient"},
  }));
  expect(observationStatus(scope, [], now)).toMatchObject({
    kind: "retrying",
    pendingChanges: 0,
    remainingChanges: 2,
    retrying: {changeCount: 1, failures: 1, retryAt: now + 2000, reason: "transient"},
  });

  // Daily limit hit via startObservedRun records dailyLimit retryReason and counts dailyUsed
  localStorage.setItem("hub.insights.auto-discover.starts.v1", JSON.stringify([
    {id: "run-1", at: now - 10_000},
    {id: "run-2", at: now - 5_000},
  ]));
  localStorage.removeItem(progressKey);
  await check();
  expect(await check()).toBe("idle");
  expect(observationStatus(scope, [], now)).toMatchObject({
    kind: "retrying",
    dailyLimit: 2,
    dailyUsed: 2,
    windowUsed: 2,
    retrying: {changeCount: 1, failures: 0, reason: "dailyLimit"},
  });

  // 7) Isolated-only state
  localStorage.setItem(progressKey, JSON.stringify({scope: scopeKey, checkpoint: "cp-2", remaining: 0, more: false}));
  localStorage.setItem("hub.insights.auto-discover.isolated.v1.op-iso", JSON.stringify({
    scope: scopeKey,
    batch: {operationId: "op-iso", failures: 3, changes},
  }));
  expect(observationStatus(scope, [], now)).toMatchObject({
    kind: "isolatedOnly",
    isolatedCount: 1,
    pendingChanges: 0,
    remainingChanges: 0,
    retrying: null,
  });

  // 8) Clean idle state
  localStorage.removeItem("hub.insights.auto-discover.isolated.v1.op-iso");
  expect(observationStatus(scope, [], now)).toMatchObject({
    kind: "idle",
    isolatedCount: 0,
    pendingChanges: 0,
    remainingChanges: 0,
    retrying: null,
  });
});

it("observes only future reading items after source opt-in and revokes tracked works and isolated batches on revoke", async () => {
  const authorizedAt = 1_765_000_000_000;
  vi.spyOn(Date, "now").mockReturnValue(authorizedAt + 5_000);
  const readingSources = [{
    id: "bookmarks" as const,
    name: "X 书签",
    baselineVersion: 2 as const,
    authorizedAt,
    baselineKeys: ["same-second-baseline"],
  }];
  const revokedIds: string[] = [];
  const preparedArgs: Record<string, unknown>[] = [];
  invoke.mockImplementation(async (command, payload) => {
    if (command === "list_collection_items") {
      expect(payload).toMatchObject({
        source: "bookmarks",
        filters: {compact: true, separateOverview: true, collectedFrom: Math.floor(authorizedAt / 1000)},
      });
      return {
        matched: 4, viewRevision: {rows: "v1", properties: 0},
        items: [
          {key: "historical-old", collectedAt: authorizedAt - 5_000, lifecycle: "active"},
          {key: "same-second-baseline", collectedAt: authorizedAt, lifecycle: "active"},
          {key: "future-new-2", collectedAt: authorizedAt + 2_000, lifecycle: "active"},
          {key: "future-new-1", collectedAt: authorizedAt + 1_000, lifecycle: "active"},
        ],
      };
    }
    expect(command).toBe("agent_investigation");
    const args = payload.args;
    switch (args.action) {
      case "insightChanges":
        return {baseline: !args.checkpoint, checkpoint: "cp-static", changes: [], remaining: 0};
      case "insightDiscoveryPrepare":
        preparedArgs.push(args);
        return {workId: "work-future-1"};
      case "status":
        return {work: {id: "work-future-1"}, lifecycle: {runsUsed: 0}};
      case "insightDiscoveryRead":
        return {config: {operationId: args.id === "work-future-1" ? preparedArgs[0]?.operationId : ""}, discoveryOutcome: null, results: null};
      case "revoke":
        revokedIds.push(args.id);
        return {work: {id: args.id, state: "revoked"}};
      default:
        throw Error(args.action);
    }
  });

  // First pass picks up future-new-1 (oldest strictly-new item), leaving future-new-2 in remaining backlog
  expect(await checkInsightChanges(scope, () => true, readingSources)).toBe("running");
  expect(preparedArgs).toHaveLength(1);
  expect(preparedArgs[0]).toMatchObject({
    searchScope: {libraryIds: ["周末"], readingItemKeys: ["future-new-1"]},
    changeClues: [{kind: "added", locator: {kind: "reading", itemKey: "future-new-1"}, fingerprint: null}],
  });
  expect(preparedArgs[0].searchScope).not.toHaveProperty("readingSources");
  expect(observationStatus(scope, readingSources)).toMatchObject({
    kind: "backlog",
    pendingChanges: 1,
    remainingChanges: 1,
  });

  // Seed one isolated batch belonging to bookmarks and one unrelated isolated batch
  const fullScopeKey = JSON.parse(localStorage.getItem(progressKey)!).scope;
  localStorage.setItem("hub.insights.auto-discover.isolated.v1.iso-bm", JSON.stringify({
    scope: fullScopeKey,
    batch: {operationId: "iso-bm", readingSourceId: "bookmarks", readingItemKey: "future-new-2", changes: [{kind: "added", locator: {kind: "reading", itemKey: "future-new-2"}}]},
  }));
  localStorage.setItem("hub.insights.auto-discover.isolated.v1.iso-lib", JSON.stringify({
    scope: fullScopeKey,
    batch: {operationId: "iso-lib", changes},
  }));
  expect(listIsolatedInsights(scope, readingSources)).toHaveLength(2);

  // Revoke bookmarks source -> revokes tracked work and removes bookmarks isolated batch, keeps unrelated isolated batch
  const result = await revokeReadingSourceAuthorization("bookmarks");
  expect(result).toEqual({revokedWorkIds: ["work-future-1"], failedWorkIds: [], removedIsolatedCount: 1});
  expect(revokedIds).toEqual(["work-future-1"]);
  expect(localStorage.getItem("hub.insights.auto-discover.isolated.v1.iso-bm")).toBeNull();
  expect(localStorage.getItem("hub.insights.auto-discover.isolated.v1.iso-lib")).not.toBeNull();
  expect(listIsolatedInsights(scope, []).map(item => item.operationId)).toEqual(["iso-lib"]);
  expect(listIsolatedInsights({libraryIds: ["other"]}, [])).toEqual([]);
});

it("drains every equal-time item once across shifting pages, a restart and a scope change", async () => {
  const at = 1_765_000_000_321;
  const sub = {id: "likes" as const, name: "Likes", authorizedAt: at, baselineVersion: 2 as const,
    baselineKeys: Array.from({length: 139}, (_, i) => "old-" + i)};
  const keys = Array.from({length: 516}, (_, i) => "new-" + i);
  const rows = [...sub.baselineKeys, ...keys].map(key => ({key, collectedAt: at}));
  rows.push({key: "earlier-same-second", collectedAt: at - 1});
  let revision = 1, interrupt = true;
  const offsets: number[] = [], prepared: string[] = [];
  invoke.mockImplementation(async (command, payload) => {
    if (command === "list_collection_items") {
      expect(payload.source).toBe("likes");
      expect(payload.filters.collectedFrom).toBe(Math.floor(at / 1000));
      const offset = payload.offset;
      offsets.push(offset);
      if (offset === 60 && interrupt) {
        interrupt = false;
        throw Error("interrupted page");
      }
      if (offset === 120 && revision === 1) {
        rows.unshift({key: "inserted-during-scan", collectedAt: at});
        revision++;
      }
      return {items: rows.slice(offset, offset + 60), matched: rows.length,
        viewRevision: {rows: "shift-" + revision, properties: 0}};
    }
    if (payload.args.action === "insightDiscoveryPrepare") {
      prepared.push(payload.args.searchScope.readingItemKeys[0]);
      return {prepareState: "committedUnavailable"};
    }
    throw Error(payload.args.action);
  });
  const poll = () => checkInsightChanges({libraryIds: []}, () => true, [sub]);
  await poll();
  expect(prepared).toEqual([]);
  await poll();
  expect(offsets.slice(0, 6)).toEqual([0, 60, 0, 60, 120, 0]);
  // Discard the combined journal as a change to another subscription does.
  // The still-authorized source retains its individual durable claims.
  localStorage.removeItem(progressKey);
  vi.resetModules();
  const restarted = await import("./InsightChangeMonitor");
  for (let i = 0; i < keys.length + 2; i++)
    await restarted.checkInsightChanges({libraryIds: []}, () => true, [sub]);
  expect(prepared.sort()).toEqual([...keys, "inserted-during-scan"].sort());
}, 30_000);

it.each(["page", "prepare"])("revokes while a source %s reply is outstanding", async stage => {
  const sub = {id: "telegram" as const, name: "TG", authorizedAt: 100, baselineVersion: 2 as const};
  let release!: () => void;
  const waiting = new Promise<void>(resolve => {release = resolve;});
  const actions: string[] = [];
  invoke.mockImplementation(async (command, payload) => {
    if (command === "list_collection_items") {
      if (stage === "page" && payload.offset === 60) {actions.push("waiting"); await waiting;}
      const items = Array.from({length: 61}, (_, i) => ({key: "tg-" + i, collectedAt: 101}));
      return {items: items.slice(payload.offset, payload.offset + 60), matched: items.length,
        viewRevision: {rows: "telegram-" + stage, properties: 0}};
    }
    actions.push(payload.args.action);
    if (payload.args.action === "insightDiscoveryPrepare") {await waiting; return {workId: "late-work"};}
    if (payload.args.action === "insightDiscoveryCancelPrepare") return {workId: "late-work"};
    if (payload.args.action === "revoke") return {};
    throw Error(payload.args.action);
  });
  const poll = checkInsightChanges({libraryIds: []}, () => true, [sub]);
  await vi.waitFor(() => expect(actions.length).toBe(1));
  const revoke = revokeReadingSourceAuthorization(sub.id);
  release();
  expect(await poll).toBe("idle");
  expect((await revoke).revokedWorkIds).toEqual(stage === "page" ? [] : ["late-work"]);
  expect(actions).toEqual(stage === "page" ? ["waiting"] : ["insightDiscoveryPrepare", "insightDiscoveryCancelPrepare", "revoke"]);
  expect(run).not.toHaveBeenCalled();
});

it("recovers a committed prepare with a lost reply on revoke, without starting another investigation", async () => {
  localStorage.setItem("hub.insights.auto-discover.receipt.v1.dida.lost-op", "1");
  invoke.mockImplementation(async (_, {args}) => {
    if (args.action === "insightDiscoveryCancelPrepare" && args.operationId === "lost-op") return {workId: "lost-work"};
    if (args.action === "revoke" && args.id === "lost-work") return {};
    throw Error(args.action);
  });
  expect(await revokeReadingSourceAuthorization("dida")).toMatchObject({revokedWorkIds: ["lost-work"], failedWorkIds: []});
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(localStorage.getItem("hub.insights.auto-discover.receipt.v1.dida.lost-op")).toBeNull();
});

it("fences an unanswered prepare from a discarded WebView even when revoke sees no work", async () => {
  const sub = {id:"likes" as const, name:"Likes", authorizedAt:521, baselineVersion:2 as const};
  let entered!: (op:string) => void, release!: () => void;
  const started = new Promise<string>(resolve => { entered = resolve; });
  const resume = new Promise<void>(resolve => { release = resolve; });
  const fenced = new Set<string>();
  let alive = true;
  invoke.mockImplementation(async (cmd, payload) => {
    if (cmd === "list_collection_items") return {items:[{key:"one",collectedAt:521}], matched:1,
      viewRevision:{rows:"one",properties:0}};
    const {action,operationId} = payload.args;
    if (action === "insightDiscoveryCancelPrepare") {
      fenced.add(operationId);
      return {workId:null};
    }
    if (action === "insightDiscoveryPrepare") {
      entered(operationId);
      await resume;
      expect(fenced.has(operationId)).toBe(true);
      throw Error("discarded WebView");
    }
    throw Error(action);
  });
  const old = checkInsightChanges({libraryIds:[]}, () => alive, [sub]);
  const op = await started;
  alive = false;
  for (let reload = 0; reload < 2; reload++) {
    vi.resetModules();
    const fresh = await import("./InsightChangeMonitor");
    expect(await fresh.revokeReadingSourceAuthorization(sub.id)).toMatchObject({revokedWorkIds:[],failedWorkIds:[]});
  }
  expect([...fenced]).toEqual([op]);
  release();
  expect(await old).toBe("idle");
  expect(run).not.toHaveBeenCalled();
});

it.each(["other subscription", "manual scope", "legacy pending"])("resumes the identical pending operation across reloads after a change to %s", async change => {
  const sub = {id: "likes" as const, name: "Likes", authorizedAt: 521, baselineVersion: 2 as const};
  const other = {...sub, id: "telegram" as const};
  const ids: string[] = [];
  let settlements = 0;
  invoke.mockImplementation(async (cmd, payload) => {
    if (cmd === "list_collection_items") {
      const items = payload.source === "likes" ? [{key: "one", collectedAt: sub.authorizedAt}] : [];
      return {items, matched: items.length, viewRevision: {rows: "resume", properties: 0}};
    }
    if (payload.args.action === "insightChanges") return {baseline:true, checkpoint:"new-scope", changes:[], remaining:0};
    if (payload.args.action === "insightDiscoveryPrepare") {
      ids.push(payload.args.operationId);
      expect(payload.args.searchScope).toEqual({libraryIds:[], readingItemKeys:["one"]});
      if (ids.length < 3) throw Error("interrupted before commit");
      return {workId:"resumed"};
    }
    if (payload.args.action === "status") return {work:{id:"resumed"}};
    if (payload.args.action === "insightDiscoveryRead") {
      settlements++;
      return {config:{operationId:ids[0]}, discoveryOutcome:"noFinding", results:null};
    }
    throw Error(payload.args.action);
  });
  const manual = {libraryIds: []};
  await checkInsightChanges(manual, () => true, [sub, other]);
  if (change === "legacy pending") {
    const old = JSON.parse(localStorage.getItem(progressKey)!);
    delete old.pending.prepareScope;
    localStorage.setItem(progressKey, JSON.stringify(old));
  }
  const next = change === "other subscription" ? manual : {libraryIds:["added"]};
  for (let restart = 0; restart < 2; restart++) {
    vi.resetModules();
    await (await import("./InsightChangeMonitor")).checkInsightChanges(next, () => true, [sub]);
  }
  vi.resetModules();
  const restarted = await import("./InsightChangeMonitor");
  await restarted.checkInsightChanges(next, () => true, [sub]);
  expect(ids).toEqual([ids[0], ids[0], ids[0]]);
  expect(settlements).toBe(1);
  expect(JSON.parse(localStorage.getItem(progressKey)!)).not.toHaveProperty("pending");
});

it.each(["addition", "reorder", "narrow"])("recovers a legacy lost receipt against the actual grant after %s", async change => {
  const retained = change !== "narrow";
  const sub = {id:"likes" as const, name:"Likes", authorizedAt:521, baselineVersion:2 as const};
  const operationId = "old-order";
  const pending = {operationId, readingSourceId:sub.id, readingItemKey:"one", changes:[
    {kind:"added", locator:{kind:"reading", itemKey:"one"}, fingerprint:null},
  ]};
  const oldScope = JSON.stringify([["a","z"],[],{readingSources:[["likes",521]]}]);
  localStorage.setItem(progressKey, JSON.stringify({scope:oldScope, checkpoint:"old-cursor", pending}));
  const actions: string[] = [];
  invoke.mockImplementation(async (_, {args}) => {
    actions.push(args.action);
    if (args.action === "insightDiscoveryPrepare") return {prepareState:"conflict"};
    if (args.action === "insightDiscoveryReceipt") return {workId:"original"};
    if (args.action === "insightDiscoveryGrantReceipt") return {operationId,searchScope:{libraryIds:["z","a"],readingItemKeys:["one"]}};
    if (args.action === "revoke") return {};
    if (args.action === "status") return {work:{id:"original"}};
    if (args.action === "insightDiscoveryRead") return {config:{operationId}, discoveryOutcome:"noFinding"};
    throw Error(args.action);
  });
  await checkInsightChanges({libraryIds:change === "addition" ? ["z","a","new"] : retained ? ["a","z"] : ["a"]}, () => true, [sub]);
  expect(actions).toEqual(["insightDiscoveryPrepare","insightDiscoveryReceipt","insightDiscoveryGrantReceipt",
    ...(retained ? ["status","insightDiscoveryRead"] : ["revoke"])]);
  const state = JSON.parse(localStorage.getItem(progressKey)!);
  if (change === "reorder") expect(state.checkpoint).toBe("old-cursor");
  if (retained) expect(state).not.toHaveProperty("pending");
  else expect(state.pending).toMatchObject({predecessorOperationId:operationId, prepareScope:{libraryIds:["a"],readingItemKeys:["one"]}});
});

const scopeReplayCases = (["before commit", "lost receipt", "known work", "active run", "settled"] as const)
  .flatMap(stage => (["narrow", "remove source", "reorder"] as const).map(change => ({stage, change})));
it.each(scopeReplayCases)("restarts the production monitor after $stage / $change", async ({stage,change}) => {
  vi.useFakeTimers();
  const digests = vi.spyOn(crypto.subtle,"digest");
  const sub = {id:"likes" as const,name:"Likes",authorizedAt:521,baselineVersion:2 as const};
  const other = {...sub,id:"telegram" as const};
  const trackedKey = "hub.insights.auto-discover.reading-source-works.v1";
  const seen = "hub.insights.auto-discover.seen.v2.likes.521";
  const original = {libraryIds:["z","a"],readingItemKeys:["one"]};
  const journalScope = JSON.stringify([["a","z"],[],{readingSources:[["likes",521],["telegram",521]]}]);
  const known = stage === "active run" || stage === "known work";
  const work = new Map<string,{id:string; grant:typeof original; revoked:boolean}>();
  if (stage !== "before commit") work.set("original",{id:"old",grant:original,revoked:false});
  const records = [{workId:"independent",sourceId:"telegram",itemKey:"control",prepareScope:{libraryIds:[],readingItemKeys:["control"]}}];
  localStorage.setItem(trackedKey,JSON.stringify(known || stage === "settled" || stage === "lost receipt" ?
    [...records,{workId:"old",sourceId:"likes",itemKey:"one"}] : records));
  const pending = {operationId:"original", changes:[{kind:"added",locator:{kind:"reading",itemKey:"one"}}],
    readingSourceId:"likes",readingItemKey:"one",prepareScope:original,...(known && {workId:"old"})};
  localStorage.setItem(progressKey, JSON.stringify({scope:journalScope,...(stage !== "settled" && {pending})}));
  localStorage.setItem(seen,JSON.stringify(["one"]));
  const reads:string[] = [], revoked:string[] = [], prepared:string[] = [];
  let lostRevoke = true, lostPrepare = true, active = stage === "active run";
  invoke.mockImplementation(async (cmd,p) => {
    if (cmd === "list_collection_items") {
      const items = p.source === "likes" ? [{key:"one",collectedAt:521}] : [];
      return {items,matched:items.length,viewRevision:{rows:"stable",properties:0}};
    }
    const a = p.args, prev = work.get("original");
    if (a.action === "insightChanges") return {baseline:true,checkpoint:"cp",changes:[],remaining:0};
    if (a.action === "insightDiscoveryReceipt" || a.action === "insightDiscoveryCancelPrepare") return {workId:prev?.id ?? null};
    if (a.action === "insightDiscoveryGrantReceipt") {
      expect(a.id).toBe("old");
      return {operationId:"original",searchScope:original,itemKey:"one"};
    }
    if (a.action === "revoke") {
      expect(a.id).toBe("old");
      prev!.revoked = true;
      revoked.push(a.id);
      if (lostRevoke) {lostRevoke = false; throw Error("lost revoke receipt");}
      return {};
    }
    if (a.action === "insightDiscoveryPrepare") {
      prepared.push(a.operationId);
      const prior = work.get(a.operationId);
      if (prior && JSON.stringify(prior.grant) !== JSON.stringify(a.searchScope)) return {prepareState:"conflict"};
      if (!prior) {
        work.set(a.operationId,{id:"created",grant:a.searchScope,revoked:false});
        if (lostPrepare) {lostPrepare = false; throw Error("lost prepare receipt");}
      }
      return {workId:work.get(a.operationId)!.id};
    }
    if (a.action === "status") {
      const wasActive = a.id === "old" && active;
      if (wasActive) expect(change).toBe("reorder");
      active = false;
      return {work:{id:a.id},runActive:wasActive,lifecycle:{activeRunId:wasActive ? "old-run" : null}};
    }
    if (a.action === "insightDiscoveryRead") {
      const [op,record] = [...work].find(([,w])=>w.id===a.id)!;
      expect(record.revoked).toBe(false);
      reads.push(op);
      return {config:{operationId:op},discoveryOutcome:"noFinding"};
    }
    throw Error(a.action);
  });
  for (let restart=0; restart<6; restart++) {
    vi.resetModules();
    const monitor = await import("./InsightChangeMonitor");
    const stop = monitor.startInsightChangeMonitor(() => ({libraryIds:change === "narrow" ? ["a"] : ["a","z"]}),
      () => change === "remove source" ? [other] : [sub,other]);
    try {
      await vi.advanceTimersByTimeAsync(3100);
      // WebCrypto uses an OS worker, whose completion is outside the fake timer queue.
      await Promise.all(digests.mock.results.map(result => result.value));
      await vi.advanceTimersByTimeAsync(3100);
    } finally {stop();}
  }
  expect(JSON.parse(localStorage.getItem(progressKey)!)).not.toHaveProperty("pending");
  const retired = stage !== "before commit" && change !== "reorder";
  expect(new Set(revoked)).toEqual(new Set(retired ? ["old"] : []));
  expect(reads).toHaveLength(stage === "settled" || change === "remove source" ? 0 : 1);
  const successor = change === "narrow" && (known || stage === "lost receipt");
  if (reads.length) {
    expect(reads[0] !== "original").toBe(successor);
    expect(work.get(reads[0])?.grant.libraryIds.slice().sort()).toEqual(change === "narrow" ? ["a"] : ["a","z"]);
  }
  if (stage === "settled" || change === "remove source") expect(prepared).toEqual([]);
  const tracked = JSON.parse(localStorage.getItem(trackedKey)!);
  expect(tracked).toContainEqual(records[0]);
  if (successor) expect(tracked).toContainEqual(expect.objectContaining({workId:"created",predecessorOperationId:"original"}));
  expect(run).not.toHaveBeenCalled();
});

it("remembers a settled legacy grant check across a metadata failure and later re-expansion", async () => {
  const sub = {id:"likes" as const,name:"Likes",authorizedAt:521,baselineVersion:2 as const};
  const key = "hub.insights.auto-discover.reading-source-works.v1";
  localStorage.setItem(key,JSON.stringify([{workId:"old",sourceId:"likes"}]));
  let unavailable = true;
  const revoked:string[] = [];
  invoke.mockImplementation(async (cmd,p) => {
    if (cmd === "list_collection_items") return {items:[],matched:0,viewRevision:{rows:"r",properties:0}};
    if (p.args.action === "insightChanges") return {checkpoint:"cp",baseline:true,changes:[],remaining:0};
    if (p.args.action === "insightDiscoveryGrantReceipt") {
      if (unavailable) throw Error("database is busy");
      return {searchScope:{libraryIds:["removed"],readingItemKeys:["one"]},itemKey:"one",operationId:"old-op"};
    }
    if (p.args.action === "revoke") {revoked.push(p.args.id);return {};}
    throw Error(p.args.action);
  });
  vi.resetModules();
  await (await import("./InsightChangeMonitor")).checkInsightChanges({libraryIds:[]},()=>true,[sub]);
  expect(JSON.parse(localStorage.getItem(key)!)[0].uncheckedScopes).toEqual([{libraryIds:[]}]);
  unavailable = false;
  vi.resetModules();
  await (await import("./InsightChangeMonitor")).checkInsightChanges({libraryIds:["removed"]},()=>true,[sub]);
  expect(revoked).toEqual(["old"]);
  expect(localStorage.getItem(key)).toBeNull();
});

it("revokes a narrowed grant while the production monitor is still awaiting the native run", async () => {
  vi.useFakeTimers();
  const sub = {id:"likes" as const,name:"Likes",authorizedAt:521,baselineVersion:2 as const};
  let manual = {libraryIds:["removed"]};
  const scope = JSON.stringify([["removed"],[],{readingSources:[["likes",521]]}]);
  localStorage.setItem(progressKey,JSON.stringify({scope,pending:{operationId:"prior",workId:"old",
    changes:[],readingSourceId:"likes",readingItemKey:"one",prepareScope:{libraryIds:["removed"],readingItemKeys:["one"]}}}));
  let release!: () => void;
  run.mockImplementation(() => new Promise<void>(resolve => {release = resolve;}));
  invoke.mockImplementation(async (_, {args}) => {
    if (args.action === "status") return {work:{id:"old"},lifecycle:{}};
    if (args.action === "insightDiscoveryRead") return {config:{operationId:"prior"},results:null};
    if (args.action === "revoke") return {};
    throw Error(args.action);
  });
  const stop = startInsightChangeMonitor(() => manual, () => [sub]);
  try {
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledOnce();
    manual = {libraryIds:[]};
    window.dispatchEvent(new Event("hub:insight-discovery-scope"));
    await vi.advanceTimersByTimeAsync(1);
    expect(requests("revoke")).toEqual([{action:"revoke",id:"old"}]);
    expect(JSON.parse(localStorage.getItem(progressKey)!).pending.retiringWorkId).toBe("old");
  } finally {stop(); release?.();}
});

it("re-baselines incomplete legacy grants once and only observes subsequent additions", async () => {
  const sub = {id: "dida" as const, name: "Dida", authorizedAt: 101};
  let added = false, snapshots = 0;
  const prepared: string[] = [];
  invoke.mockImplementation(async (command, payload) => {
    if (command === "list_collection_items") {
      if (payload.filters.observationBaseline) {snapshots++; return {baselineKeys: ["old"]};}
      const items = (added ? ["old", "new"] : ["old"]).map(key => ({key, collectedAt: 101}));
      return {items, matched: items.length, viewRevision: {rows: "legacy-" + added, properties: 0}};
    }
    if (payload.args.action === "insightDiscoveryPrepare") {
      prepared.push(payload.args.searchScope.readingItemKeys[0]);
      return {prepareState: "committedUnavailable"};
    }
    throw Error(payload.args.action);
  });
  const manual = {libraryIds: []};
  await checkInsightChanges(manual, () => true, [sub]);
  expect(discoveryNotice(manual, [sub])).toContain("重新建立完整基线");
  added = true;
  await checkInsightChanges(manual, () => true, [sub]);
  expect(snapshots).toBe(1);
  expect(prepared).toEqual(["new"]);
});

it("retains every work beyond 128 and retries only the failed revocation after restart", async () => {
  const key = "hub.insights.auto-discover.reading-source-works.v1";
  const old = Array.from({length: 130}, (_, n) => ({sourceId: "likes", workId: "old-" + n,
    itemKey:"item-" + n, prepareScope:{libraryIds:[],readingItemKeys:["item-" + n]}}));
  const control = {sourceId: "bookmarks", workId: "control"};
  localStorage.setItem(key, JSON.stringify([...old, control]));
  const sub = {id: "likes" as const, name: "Likes", authorizedAt: 991, baselineVersion: 2 as const};
  let attempts = 0;
  invoke.mockImplementation(async (cmd, payload) => {
    if (cmd === "list_collection_items") return {matched: 1, items: [{key: "new", collectedAt: 991}],
      viewRevision: {rows: "long-history", properties: 0}};
    const args = payload.args;
    if (args.action === "insightDiscoveryPrepare") return {workId: "latest-work"};
    if (args.action === "status") return {work: {id: args.id}, runActive: true};
    if (args.action === "revoke") {
      if (args.id === "old-2" && attempts++ === 0) throw Error("temporarily unavailable");
      return {};
    }
    throw Error(args.action);
  });
  await checkInsightChanges({libraryIds: []}, () => true, [sub]);
  const result = await revokeReadingSourceAuthorization(sub.id);
  expect(result.failedWorkIds).toEqual(["old-2"]);
  expect(new Set(result.revokedWorkIds)).toEqual(new Set([...old.filter(w => w.workId !== "old-2").map(w => w.workId), "latest-work"]));
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual([old[2], control]);
  localStorage.removeItem(progressKey);
  vi.resetModules();
  const restarted = await import("./InsightChangeMonitor");
  const stop = restarted.startInsightChangeMonitor(() => undefined, () => []);
  try { await vi.waitFor(() => expect(JSON.parse(localStorage.getItem(key)!)).toEqual([control])); }
  finally { stop(); }
  expect(attempts).toBe(2);
});

it.each([
  ["static", null], ["static", "old-work"],
  ["subscription", null], ["subscription", "old-work"],
])("continues the authorized %s bookmark once after narrowing with native receipt %s", async (kind, priorWork) => {
  const sub = {id:"likes" as const, name:"Likes", authorizedAt:521, baselineVersion:2 as const};
  const sources = kind === "subscription" ? [sub] : [];
  const parts: unknown[] = [[], ["keep"], [JSON.stringify(["lib","note",null])]];
  if (sources.length) parts.push({readingSources:[[sub.id,sub.authorizedAt]]});
  const batch = {operationId:"old-note-op", changes:[{kind:"added",locator:{kind:"reading",itemKey:"keep"}}],
    ...(sources.length && {readingSourceId:sub.id, readingItemKey:"keep"})};
  localStorage.setItem(progressKey, JSON.stringify({scope:JSON.stringify(parts),pending:batch}));
  let successor: string | undefined;
  invoke.mockImplementation(async (_, {args}) => {
    if (args.action === "insightDiscoveryCancelPrepare") return {workId:priorWork};
    if (args.action === "revoke") return {};
    if (args.action === "insightDiscoveryPrepare") {
      successor = args.operationId;
      return {workId:"new-work"};
    }
    if (args.action === "status") return {work:{id:"new-work"}};
    if (args.action === "insightDiscoveryRead") return {config:{operationId:successor},discoveryOutcome:"noFinding"};
    throw Error(args.action);
  });
  const scope = {libraryIds:[],readingItemKeys:["keep"]};
  await checkInsightChanges(scope,()=>true,sources);
  expect(requests("insightDiscoveryCancelPrepare")).toEqual([{action:"insightDiscoveryCancelPrepare",operationId:"old-note-op"}]);
  expect(requests("revoke")).toEqual(priorWork ? [{action:"revoke",id:priorWork}] : []);
  await checkInsightChanges(scope,()=>true,sources);
  expect(requests("insightDiscoveryPrepare")).toHaveLength(1);
  expect(requests("insightDiscoveryPrepare")[0]).toMatchObject({predecessorOperationId:"old-note-op",
    searchScope:{libraryIds:[],readingItemKeys:["keep"],notePages:[]},changeClues:batch.changes});
  expect(JSON.parse(localStorage.getItem(progressKey)!)).not.toHaveProperty("pending");
});
