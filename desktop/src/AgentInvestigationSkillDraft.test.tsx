// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AgentInvestigationSkillDraft } from "./AgentInvestigationSkillDraft";

const {invoke}=vi.hoisted(()=>({invoke:vi.fn()}));
vi.mock("@tauri-apps/api/core",()=>({invoke}));
const documentText="---\nname: review-skill\ndescription: 核对资料\n---\n按授权取证";
let host:HTMLDivElement,root:Root;
const click=async(text:string)=>act(async()=>{
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(button=>button.textContent?.trim()===text)!.click();
});
beforeEach(async()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
  host=document.createElement("div");document.body.append(host);root=createRoot(host);
  invoke.mockReset().mockImplementation(async(_,{args})=>args.action==="skillPackageInvestigationDraft"?
    {document:documentText,draftToken:"source-token"}:{});
  await act(async()=>root.render(<AgentInvestigationSkillDraft workId="work-a" runId="run-a" disabled={false}/>));
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();});

it("opens an editable preview and registers only the confirmed document",async()=>{
  await click("提炼为技能草稿");
  expect(invoke).toHaveBeenCalledExactlyOnceWith("agent_investigation",{args:{action:"skillPackageInvestigationDraft",workId:"work-a",runId:"run-a"}});
  const field=document.querySelector<HTMLTextAreaElement>("textarea")!;
  expect(field.value).toBe(documentText);
  expect(field.readOnly).toBe(false);
  const edited=documentText+"\n核对相反证据";
  await act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(field,edited);
    field.dispatchEvent(new Event("input",{bubbles:true}));
  });
  await click("确认保存为技能包");
  expect(invoke.mock.calls[1][1].args).toMatchObject({action:"skillPackageSaveInvestigationDraft",
    workId:"work-a",runId:"run-a",draftToken:"source-token",document:edited,confirmed:true,clientRequestId:expect.any(String)});
  expect(document.querySelector('[aria-label="审阅技能草稿"]')).toBeNull();
  expect(host.textContent).toContain("已保存到技能包");
});

it("keeps a failed save visible and reuses the same request identity on retry",async()=>{
  await click("提炼为技能草稿");
  invoke.mockRejectedValueOnce("保存回执暂不可用");
  await click("确认保存为技能包");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("保存回执暂不可用");
  await click("确认保存为技能包");
  expect(invoke.mock.calls[2][1]).toEqual(invoke.mock.calls[1][1]);
});
