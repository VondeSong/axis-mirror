// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadAgentModelPreference, loadAgentPreferences, rememberAgentModelPreference, rememberAgentPreferences, loadCodexWebSearchPreference, loadMemoryPreference, rememberMemoryPreference } from "./AgentPreferences";
beforeEach(()=>localStorage.clear());
it("remembers memory scope and both toggle states without model-specific storage", () => {
 expect(loadMemoryPreference()).toEqual({projectId:"",enabled:false});
 rememberMemoryPreference({projectId:"p1",enabled:true});
 expect(loadMemoryPreference()).toEqual({projectId:"p1",enabled:true});
 rememberMemoryPreference({projectId:"p2",enabled:false});
 expect(loadMemoryPreference()).toEqual({projectId:"p2",enabled:false});
 rememberMemoryPreference({projectId:"",enabled:true});
 expect(loadMemoryPreference()).toEqual({projectId:"",enabled:true});
});
it.each(['broken','{"projectId":"p1","enabled":"true"}','{"enabled":true}','null'])("does not opt into memory from invalid preferences (%s)", saved => {
 localStorage.setItem("hub.agent.memory-preferences.v1",saved);
 expect(loadMemoryPreference()).toEqual({projectId:"",enabled:false});
});
it("keeps new chats opted out when preference storage is unavailable", () => {
 vi.spyOn(Storage.prototype,"getItem").mockImplementation(()=>{throw new Error("Unavailable");});
 vi.spyOn(Storage.prototype,"setItem").mockImplementation(()=>{throw new Error("Unavailable");});
 expect(loadMemoryPreference()).toEqual({projectId:"",enabled:false});
 expect(()=>rememberMemoryPreference({projectId:"p1",enabled:true})).not.toThrow();
});
afterEach(()=>vi.restoreAllMocks());
it("starts new chats with live search and no inherited grants",()=>{
 expect(loadAgentPreferences()).toEqual({researchPolicy:"material-first",model:null,autoFlashcardInbox:false,webSearch:"live"});
});
it.each(["live","cached","disabled"] as const)("retains Codex search through DeepSeek saves and new chats (%s)",webSearch=>{
 const codex={model:{provider:"codex" as const,model:"codex-test",reasoningEffort:"medium",fast:false,maxConcurrent:2},autoFlashcardInbox:false,webSearch};
 const deepseek={...codex,model:{...codex.model,provider:"deepseek" as const,model:"deepseek-test"},webSearch:"disabled" as const};
 rememberAgentPreferences(codex);
 rememberAgentPreferences(deepseek,codex);
 rememberAgentPreferences({...deepseek,autoFlashcardInbox:true,externalMcp:true},deepseek);
 expect(loadAgentPreferences()).toEqual({...deepseek,researchPolicy:"material-first",autoFlashcardInbox:false});
 expect(loadCodexWebSearchPreference()).toBe(webSearch);
});
it("keeps Codex search when the effective DeepSeek model is inherited",()=>{
 rememberAgentPreferences({model:null,webSearch:"cached",autoFlashcardInbox:false});
 rememberAgentPreferences({model:null,webSearch:"disabled",autoFlashcardInbox:false},undefined,"deepseek");
 expect(loadCodexWebSearchPreference()).toBe("cached");
});
it("treats legacy model overrides without a provider as Codex",()=>{
 const legacy={model:{model:"legacy-codex",reasoningEffort:"medium",fast:false,maxConcurrent:2},autoFlashcardInbox:false,webSearch:"cached" as const};
 rememberAgentPreferences(legacy,undefined,"deepseek");
 rememberAgentPreferences({model:null,autoFlashcardInbox:false,webSearch:"disabled"},legacy,"deepseek");
 expect(loadCodexWebSearchPreference()).toBe("cached");
});
it("migrates old DeepSeek restrictions without changing legacy Codex opt-outs",()=>{
 localStorage.setItem("hub.agent.preferences.v1",JSON.stringify({model:{provider:"deepseek"},webSearch:"disabled"}));
 expect(loadCodexWebSearchPreference()).toBe("live");
 localStorage.setItem("hub.agent.preferences.v1",JSON.stringify({model:null,webSearch:"disabled",codexWebSearch:"invalid"}));
 expect(loadCodexWebSearchPreference()).toBe("disabled");
});
it("remembers model effort and fast mode but never carries saving or tool grants",()=>{
 const model={provider:"codex" as const,model:"model-a",reasoningEffort:"high",fast:true,maxConcurrent:2};
 rememberAgentPreferences({model,webSearch:"disabled",autoFlashcardInbox:true,externalMcp:true});
 expect(loadAgentPreferences()).toEqual({researchPolicy:"material-first",model,webSearch:"disabled",autoFlashcardInbox:false});
 rememberAgentPreferences({model:null,webSearch:"cached",autoFlashcardInbox:false});
 expect(loadAgentPreferences()).toEqual({researchPolicy:"material-first",model:null,webSearch:"cached",autoFlashcardInbox:false});
});
it("ignores malformed saved preferences",()=>{
 localStorage.setItem("hub.agent.preferences.v1",'{"model":{"provider":"other"},"webSearch":"other"}');
 expect(loadAgentPreferences()).toEqual({researchPolicy:"material-first",model:null,autoFlashcardInbox:false,webSearch:"live"});
 localStorage.setItem("hub.agent.preferences.v1","broken");
 expect(loadAgentPreferences().model).toBeNull();
});
it("keeps effort preferences separate by provider and never gives DeepSeek Fast",()=>{
 rememberAgentModelPreference({provider:"codex",model:"same-id",reasoningEffort:"high",fast:true,maxConcurrent:2});
 rememberAgentModelPreference({provider:"deepseek",model:"same-id",reasoningEffort:"none",fast:true,maxConcurrent:2});
 expect(loadAgentModelPreference("codex","same-id")).toEqual({reasoningEffort:"high",fast:true});
 expect(loadAgentModelPreference("deepseek","same-id")).toEqual({reasoningEffort:"none",fast:false});
 expect(loadAgentPreferences()).toEqual({researchPolicy:"material-first",model:null,autoFlashcardInbox:false,webSearch:"live"});
});
it("ignores malformed per-model preferences and tolerates unavailable storage",()=>{
 localStorage.setItem("hub.agent.model-preferences.v1",JSON.stringify([{provider:"other",model:"a",reasoningEffort:"high",fast:true},{provider:"codex",model:"a",reasoningEffort:{value:"high"},fast:false}]));
 expect(loadAgentModelPreference("codex","a")).toBeNull();
 vi.spyOn(Storage.prototype,"setItem").mockImplementation(()=>{throw new Error("QuotaExceededError");});
 expect(()=>rememberAgentPreferences({model:{provider:"codex",model:"a",reasoningEffort:"high",fast:true,maxConcurrent:2},autoFlashcardInbox:false})).not.toThrow();
});
