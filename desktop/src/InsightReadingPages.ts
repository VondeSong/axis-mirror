import {invoke} from "@tauri-apps/api/core";
import type {CollectionVersion} from "./CollectionPage";
import type {ReadingSourceId, ReadingSourceSubscription} from "./InsightSearchScope";

type Identity = {key: string; collectedAt: number};
type IdentityPage = {items: (Identity & {lifecycle?: string})[]; matched: number; viewRevision: CollectionVersion};
const scans = new Map<ReadingSourceId, {at: number; revision: string; items: Identity[]}>();
export const forgetObservationScan = (id: ReadingSourceId) => scans.delete(id);

export async function readObservationBaseline(source: ReadingSourceId) {
  const {baselineKeys} = await invoke<{baselineKeys: string[]}>("list_collection_items", {
    query: "", unreadOnly: false, offset: 0, source, filters: {observationBaseline: true},
  });
  if (!Array.isArray(baselineKeys) || !baselineKeys.every(key => typeof key === "string" && key.trim()))
    throw Error("收藏来源基线回执无效");
  return baselineKeys;
}

export async function readObservationItems(sub: ReadingSourceSubscription, current: () => boolean) {
  // OFFSET belongs to one immutable view. Restart if an insertion, property
  // change or deletion shifted the next page. Never return a partial scan.
  for (let attempt = 0; attempt < 3 && current(); attempt++) {
    const items: Identity[] = [];
    let revision: string | undefined;
    for (let offset = 0; current();) {
      const page = await invoke<IdentityPage>("list_collection_items", {
        query: "", unreadOnly: false, offset, source: sub.id,
        filters: {compact: true, separateOverview: true, observationKeys: true, collectedFrom: Math.floor(sub.authorizedAt / 1000)},
      });
      if (!current()) return;
      if (!Array.isArray(page?.items) || !Number.isSafeInteger(page.matched) || page.matched < 0 ||
          !page.viewRevision?.rows || !Number.isSafeInteger(page.viewRevision.properties)) throw Error("收藏分页回执无效");
      const version = JSON.stringify([page.viewRevision.rows, page.viewRevision.properties]);
      const cached = scans.get(sub.id);
      if (!offset && cached?.at === sub.authorizedAt && cached.revision === version) return cached.items;
      if (offset && version !== revision) break;
      revision = version;
      for (const item of page.items) {
        if (!item.key || !Number.isSafeInteger(item.collectedAt)) throw Error("收藏条目缺少标识或时间");
        if (item.collectedAt >= sub.authorizedAt && (!item.lifecycle || item.lifecycle === "active"))
          items.push({key: item.key, collectedAt: item.collectedAt});
      }
      offset += page.items.length;
      if (offset === page.matched) {
        scans.set(sub.id, {at: sub.authorizedAt, revision: version, items});
        return items;
      }
      if (!page.items.length || offset > page.matched) throw Error("收藏分页数量不一致");
    }
  }
  if (current()) throw Error("收藏列表在翻页期间持续变化，将重试");
}
