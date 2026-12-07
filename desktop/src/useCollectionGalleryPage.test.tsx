// @vitest-environment jsdom
import {act} from "react";
import {createRoot} from "react-dom/client";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import type {CollectionItem,CollectionPage} from "./CollectionPage";
import {useCollectionGalleryPage} from "./useCollectionGalleryPage";

const {invoke}=vi.hoisted(()=>({invoke:vi.fn()}));
vi.mock("@tauri-apps/api/core",()=>({invoke}));
const media={kind:"video",url:"video",previewUrl:"thumb"};
const item=(key:string,text:string,withMedia=false,saved:string[]=[]): CollectionItem => ({
  key,summaryRevision:"r1",collectedAt:0,read:false,savedMedia:saved,
  post:{id:key,text,media:withMedia?[media]:[],links:[],authorName:"",authorHandle:"",publishedAt:"",url:"",quotedText:"",contentStatus:"complete"},
});
const page=(items:CollectionItem[],stamp="one"):CollectionPage=>({
  items,viewRevision:{rows:stamp,properties:0},total:items.length,unread:items.length,matched:items.length,connected:true,running:false,canResume:false,status:"",
});
type Result = Record<string,{text?:string;title?:string;cover?:boolean}>;
let host: HTMLDivElement,root:ReturnType<typeof createRoot>;
let observers: Array<{fire:(nodes: Element[])=>void; nodes:Element[]}>;
function View({data,gallery,covers}:{data:CollectionPage;gallery:boolean;covers:boolean}) {
  const ui=useCollectionGalleryPage(data,gallery,covers);
  return gallery?<div ref={ui.grid}>{data.items.map(entry=><article key={entry.key} aria-busy={ui.state(entry).pendingTitle || ui.state(entry).pendingText} data-wait={ui.state(entry).waitForCover}>
    {ui.state(entry).extra?.text ?? ui.state(entry).extra?.title ?? entry.post.text}
    {ui.state(entry).extra?.cover === true && <img alt="已核验封面"/>}
    {ui.state(entry).canRetry && <button onClick={()=>ui.retry(entry)}>重试</button>}
  </article>)}</div>:<div/>;
}
async function render(data:CollectionPage,gallery=true,covers=true) {
  await act(async()=>root.render(<View data={data} gallery={gallery} covers={covers}/>));
}
async function reveal(...indexes:number[]) {
  const o=observers[observers.length-1]!;
  await act(async()=>o.fire(indexes.map(i=>o.nodes[i])));
}
beforeEach(()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  invoke.mockReset();observers=[];
  vi.stubGlobal("IntersectionObserver", class {
    nodes:Element[]=[];
    constructor(cb:(entries:{target:Element;isIntersecting:boolean}[])=>void){
      observers.push({nodes:this.nodes,fire:nodes=>cb(this.nodes.map(target=>({target,isIntersecting:nodes.includes(target)})))});
    }
    observe(node:Element){this.nodes.push(node);}
    disconnect(){}
  });
  host=document.createElement("div");document.body.append(host);root=createRoot(host);
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();vi.useRealTimers();});
it("batches only visible missing fields and reuses a page across layouts and cover toggles",async()=>{
  const data=page([item("a","短题名",true),item("b","本机首图",true,["thumb"]),
    item("c","\n".repeat(480),true),item("d","片段"),item("e","屏外",true)]);
  invoke.mockImplementation(async(_cmd,{cards})=>Object.fromEntries(cards.map((r:{key:string;cover?:string;text:boolean;title:boolean})=>[r.key,{
    ...(r.cover?{cover:true}:{}),...(r.text?{text:"  原样正文  "}:{}),...(r.title?{title:"真正题名"}:{})
  }])));
  await render(data,false);expect(invoke).not.toHaveBeenCalled();
  await render(data,true,false);await reveal(0,1,3);
  expect(invoke).not.toHaveBeenCalled();
  await reveal(0,1,2,3);expect(invoke.mock.calls[0][1].cards).toEqual([{key:"c",text:false,title:true,cover:undefined}]);
  await render(data,true,true);await reveal(0,1,2,3);
  expect(invoke.mock.calls[1][1].cards).toEqual([
    {key:"a",text:false,title:false,cover:"thumb"},{key:"c",text:false,title:false,cover:"thumb"},
    {key:"d",text:true,title:false,cover:undefined},
  ]);
  expect(host.querySelectorAll("img")).toHaveLength(2);
  expect(host.textContent).toContain("  原样正文  ");
  await render(data,false);await render(data);await reveal(0,1,2,3);expect(invoke).toHaveBeenCalledTimes(2);
});
it("ignores superseded pages and retries only absent fields after a partial response",async()=>{
  vi.useFakeTimers();
  let delayed!:(value:Result)=>void;
  invoke.mockImplementationOnce(()=>new Promise<Result>(resolve=>{delayed=resolve;}))
    .mockResolvedValueOnce({a:{title:"新题名"}}).mockResolvedValueOnce({a:{cover:false}});
  const entries=[item("a","\n".repeat(480),true)];
  await render(page(entries));await reveal(0);
  await render(page([...entries],"two"));await reveal(0);
  await act(async()=>{delayed({a:{title:"过期题名",cover:true}});});
  expect(host.textContent).toContain("新题名");expect(host.textContent).not.toContain("过期");
  await act(async()=>vi.advanceTimersByTimeAsync(750));
  expect(invoke.mock.calls[2][1].cards).toEqual([{key:"a",text:false,title:false,cover:"thumb"}]);
  expect(host.querySelector("img")).toBeNull();expect(host.querySelector("article")?.dataset.wait).toBe("false");
});

it("falls back to a saved original on error and gives each later card its own retry budget",async()=>{
  vi.useFakeTimers();
  const data=page([item("a","\n".repeat(480),true,["video"]),item("b","\n".repeat(480),true,["video"])]);
  let recovered=false;
  invoke.mockImplementation(async(_cmd,{cards})=>{
    const key=cards[0].key;
    if (key==="a" && !recovered || key==="b" && invoke.mock.calls.filter(c=>c[1].cards[0].key==="b").length===1)
      throw new Error("读取暂时失败");
    return {[key]:{title:"已恢复",cover:false}};
  });
  await render(data);await reveal(0);
  const articles=host.querySelectorAll("article");
  expect(articles[0].dataset.wait).toBe("false");
  await act(async()=>vi.advanceTimersByTimeAsync(2200));
  expect(invoke).toHaveBeenCalledTimes(3);
  expect(articles[0].getAttribute("aria-busy")).toBe("false");
  expect(articles[0].querySelector("button")).toBeTruthy();
  await reveal(1);await act(async()=>vi.advanceTimersByTimeAsync(750));
  expect(articles[1].textContent).toContain("已恢复");
  await reveal(0);recovered=true;await act(async()=>articles[0].querySelector("button")!.click());
  expect(articles[0].textContent).toContain("已恢复");
  expect(articles[0].querySelector("button")).toBeNull();
});
