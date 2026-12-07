import {invoke} from "@tauri-apps/api/core";
import {listen} from "@tauri-apps/api/event";
import {useEffect,useState} from "react";
import {manualDiscoveryScope} from "./InsightSearchScope";
import type {NotePage} from "./InsightNotePageScope";
import {insightSourceChanged,type Insight,type InsightSource} from "./InsightTypes";
import {subscribeUserProfileStorage} from "./UserProfileStorage";
import type {InvestigationLocator} from "./InvestigationSource";
import type {LibrarySummary} from "./SearchTypes";
import {isAgentLibraryProvider} from "./useAgentLibraryRegistry";

export const galleryCommand = <T,>(args: Record<string, unknown>) => invoke<T>("agent_investigation", {args});
export type FindingRef = {id: string; revision: number; workId: string};
export function questionWithFinding(question:string, finding:Awaited<ReturnType<typeof readGalleryFinding>>) {
  const time=finding.origin?.generatedAt;
  const when=time ? new Intl.DateTimeFormat("zh-CN",{year:"numeric",month:"long",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false}).format(time)+" " : "";
  const position=finding.pointer?.match(/^\/report\/findings\/(\d+)$/)?.[1];
  const subject=position===undefined ? "我刚选的发现" : "第 "+(Number(position)+1)+" 条发现";
  return question+"\n\n我想接着聊 "+when+"那次回答里的"+subject+"。";
}
export type GalleryScope = {libraryIds: string[]; readingItemKeys: string[]; notePages?: NotePage[]};
export async function readGalleryScope(): Promise<GalleryScope> {
  const {searchScope} = manualDiscoveryScope();
  const libraries = await invoke<LibrarySummary[]>("list_libraries");
  const visible = libraries.filter(item => isAgentLibraryProvider(item.provider)).map(item => item.id);
  if (searchScope?.libraryIds.some(id => !visible.includes(id))) throw Error("选中的资料库已不可用，请先调整查找范围。");
  if (searchScope?.notePages?.some(note => !visible.includes(note.libraryId))) throw Error("选中的单篇笔记所属资料库已不可用，请先调整查找范围。");
  const sortedNotes = searchScope?.notePages?.length
    ? [...searchScope.notePages].sort((a, b) => JSON.stringify([a.libraryId, a.documentId, a.pageId]).localeCompare(JSON.stringify([b.libraryId, b.documentId, b.pageId])))
    : undefined;
  return {
    libraryIds: [...(searchScope?.libraryIds ?? visible)].sort(),
    readingItemKeys: [...(searchScope?.readingItemKeys ?? [])].sort(),
    ...(sortedNotes ? {notePages: sortedNotes} : {}),
  };
}

type Grant = {libraryIds?: string[]; attachmentLibraryIds?: string[]; readingItemKeys?: string[]; notes?: InvestigationLocator[]; sources?: InvestigationLocator[]; manifest?: {members?: InvestigationLocator[]}|null};
export function withinGalleryScope(grant: Grant, scope: GalleryScope) {
  return [...(grant.libraryIds ?? []), ...(grant.attachmentLibraryIds ?? [])].every(id => scope.libraryIds.includes(id))
    && (grant.readingItemKeys ?? []).every(key => scope.readingItemKeys.includes(key))
    && [...(grant.notes ?? []), ...(grant.sources ?? []), ...(grant.manifest?.members ?? [])].every(source => {
      if (source.kind === "reading") return scope.readingItemKeys.includes(source.itemKey);
      if (scope.libraryIds.includes(source.libraryId)) return true;
      if (source.kind === "note") {
        const sourcePageId = "pageId" in source ? (source.pageId ?? null) : null;
        return scope.notePages?.some(note =>
          note.libraryId === source.libraryId &&
          note.documentId === source.documentId &&
          (note.pageId === null || note.pageId === sourcePageId)) ?? false;
      }
      return false;
    });
}

export async function readGalleryFinding(ref: FindingRef, scope: GalleryScope) {
  const current = await galleryCommand<Insight>({action:"insightDetail", insightId:ref.id});
  if (current.workId !== ref.workId || current.headRevision !== ref.revision || current.validity !== "available" || !current.snapshot?.sourceCitations.length) {
    throw Error("这条发现或它的出处已变化，请回到洞察看看最新内容。");
  }
  const status = await galleryCommand<{work:{grant:Grant;state:string}}>({action:"status",id:ref.workId});
  if (status.work.state === "revoked" || !withinGalleryScope(status.work.grant, scope)) {
    throw Error("这段原对话的资料超出了当前查找范围，请先核对资料范围。");
  }
  const sources = await Promise.all(current.snapshot.sourceCitations.map((_,sourceIndex) =>
    galleryCommand<InsightSource>({action:"insightSource", insightId:ref.id, revision:ref.revision, sourceIndex})));
  const snapshot=current.snapshot as typeof current.snapshot & {findingPointer?:string};
  return {text:snapshot.text, origin:snapshot.origin, pointer:snapshot.findingPointer, sources};
}

export function useGalleryFinding(ref?:FindingRef) {
  type Content = Awaited<ReturnType<typeof readGalleryFinding>>;
  const [result,setResult] = useState<{ref:FindingRef; value?:Content; error?:string}>();
  useEffect(() => {
    if (!ref) return;
    let active=true, sequence=0;
    let selection = "";
    const refresh = async () => {
      const ticket=++sequence;
      setResult({ref});
      try {
        selection = JSON.stringify(manualDiscoveryScope());
        const value=await readGalleryFinding(ref,await readGalleryScope());
        if(active && ticket===sequence) setResult({ref,value});
      } catch(reason) {
        if(active && ticket===sequence) setResult({ref,error:reason instanceof Error ? reason.message : String(reason)});
      }
    };
    void refresh();
    const stopStorage=subscribeUserProfileStorage(()=>{
      try {if(JSON.stringify(manualDiscoveryScope())!==selection) void refresh();} catch {void refresh();}
    });
    const stops = ["agent-work-updated","library-registry-updated","library-runtime-updated","data-portability-updated","task-sync-updated","task-list-updated"].map(name=>listen<{workId?:string;eventCategory?:string}>(name,({payload})=>{
      if(name==="agent-work-updated" && (payload?.workId!==ref.workId || payload?.eventCategory==="publicStream")) return;
      if(insightSourceChanged(name,payload)) void refresh();
    }).catch(()=>()=>{}));
    return ()=>{active=false;stopStorage();for(const stop of stops) void stop.then(fn=>fn());};
  },[ref]);
  return result?.ref === ref ? result : undefined;
}
