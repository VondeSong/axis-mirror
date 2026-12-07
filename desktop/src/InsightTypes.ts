export type InsightMethodDependency={kind:string;title:string};
export type InsightSharedMemoryDependency={id:string;version:number;kind:"rule"|"decision";projectId:string;workProjectId:string;title:string};
export function insightSourceChanged(eventName:string,payload:unknown,libraryIds?:string[]){
 // The native automatic-backup poll emits null even when no source changed.
 if(eventName==="data-portability-updated"&&payload===null)return false;
 if(eventName==="library-runtime-updated"&&libraryIds?.length&&payload&&typeof payload==="object"&&"libraryId" in payload&&typeof payload.libraryId==="string"&&"state" in payload&&(payload.state==="idle"||payload.state==="running"))return libraryIds.includes(payload.libraryId);
 return true;
}
import type { Evidence } from "./AgentDelivery";
export type InsightSource={ evidenceId:string;quote?:string;excerpt:Evidence & {locator:unknown;version:unknown;facts?:{provider?:string;unreadImageCount?:number}} };
export type InsightOrigin={workId:string;runId:string;deliveryRecordId:string;deliveryHash:string;generatedAt:number};
export type InsightObservationChange={kind:"added"|"changed"|"missing";sourceKind:"note"|"task"|"reading"};
export type InsightObservation={observedAt:number|null;changes:InsightObservationChange[]};
export type InsightSnapshot={text:string;suggestedReplies?:string[];methodDependencies?:InsightMethodDependency[];sharedMemoryDependencies?:InsightSharedMemoryDependency[];reviewOutcome?:{kind:"maintain"|"revise";comparison:string;previousRevision:number;origin:InsightOrigin};reviewDependency?:{nature:"fact"|"selfReported"|"coOccurrence"|"inference";dependencies:{kind:string;quote:string;nature?:string;version?:number}[]};origin:InsightOrigin;sourceCitations:InsightSource[];contextDependencies:InsightSource[];userContextRefs:{feedbackId:string;text:string;nature:string}[]};
export type InsightReason={id:string;kind:string;active:boolean;reference?:{feedbackId?:string}};
export type InsightEvent={id:string;kind:string;targetRevision:number;createdAt:number;restricted?:boolean;body?:{text?:string;kind?:string;feedbackId?:string;withdrawn?:boolean;[key:string]:unknown}|null};
export type Insight={id:string;workId:string;workTitle?:string;headRevision:number;rowRevision:number;createdAt:number;updatedAt:number;processingState:"attention"|"later"|"done";snoozeUntil:number|null;followed:boolean;starred?:boolean;perspective?:string;validity:"available"|"review"|"unavailable";reasons:InsightReason[];snapshot?:InsightSnapshot;observation?:InsightObservation;events?:InsightEvent[];contentRevision?:number;restorePending?:boolean;unavailableReason?:string;canRevise?:boolean;checking?:boolean;supersedes?:string[]};
export type InsightReviewTarget={id:string;rowRevision:number;workId:string;workRevision:number};
export type InsightCandidate={methodDependencies?:InsightMethodDependency[];sharedMemoryDependencies?:InsightSharedMemoryDependency[];reviewDependency?:InsightSnapshot["reviewDependency"];reviewTarget?:InsightReviewTarget;findingPointer:string;eligibility:"verifiedSources"|"unavailable";text?:string;suggestedReplies?:string[];sourceCitations?:InsightSource[];reason?:string};
export type InsightCandidates={origin:InsightOrigin;candidates:InsightCandidate[];contextOptions?:{evidenceId:string;title:string;locator:unknown;version:unknown}[];reason?:string};
export type InsightDelivery={deliveryRecordId:string;deliveryHash:string;runId:string;generatedAt:number;findingCount:number;status:string};
export type InsightList={items:Insight[];hasMore:boolean;nextBefore?:{createdAt:number;id:string}|null};

export function insightSuggestedReplies(
 item:Pick<Insight,"validity"|"snapshot">,
 options?:{hasLinkedTask?:boolean}
):string[]{
 const ai=(item.snapshot?.suggestedReplies??[])
  .map(text=>text.trim())
  .filter((text,index,all)=>text.length>0&&all.indexOf(text)===index)
  .slice(0,3);
 if(ai.length>0)return ai;
 const fallback:string[]=[];
 if(item.validity==="review")fallback.push("加入新记录并核对");
 fallback.push(options?.hasLinkedTask?"关联其他滴答任务":"转为滴答任务");
 fallback.push("补充说明或纠正这条判断");
 return fallback.slice(0,3);
}
