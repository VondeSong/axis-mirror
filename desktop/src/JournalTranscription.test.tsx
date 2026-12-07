// @vitest-environment jsdom
import {act} from "react";
import {createRoot,type Root} from "react-dom/client";
import {afterEach,beforeEach,expect,it,vi} from "vitest";
import { JournalTranscript, type Transcript } from "./JournalTranscription";
let host: HTMLDivElement, root: Root;
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;host=document.createElement("div");root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());});
it("preserves corrected text and prevents applying it twice",async()=>{
 const apply=vi.fn(),change=vi.fn(),value:Transcript={id:crypto.randomUUID(),recordId:"record",provider:"aliyun",source:"audio",binding:"original",state:"completed",text:"原识别文字",offset:0,edited:"校对后的文字",applied:true};
 await act(async()=>root.render(<JournalTranscript value={value} onApply={apply} onChange={change}/>));
 expect(host.querySelector("textarea")!.value).toBe("校对后的文字");expect(host.querySelector("textarea")!.readOnly).toBe(true);
 expect(host.querySelector("button")!.disabled).toBe(true);await act(async()=>host.querySelector("button")!.click());expect(apply).not.toHaveBeenCalled();
});

it("keeps partial text from an interrupted recording available locally",async()=>{
 const apply=vi.fn();
 const value:Transcript={id:"partial",recordId:"record",source:"audio",provider:"openai",binding:"original",state:"running",text:"部分文字",offset:10};
 await act(async()=>root.render(<JournalTranscript value={value} onApply={apply} onChange={vi.fn()}/>));
 expect(host.querySelector("textarea")!.value).toBe("部分文字");
 expect(host.querySelector("textarea")!.readOnly).toBe(false);
 await act(async()=>host.querySelector("button")!.click());
 expect(apply).toHaveBeenCalledOnce();
});
