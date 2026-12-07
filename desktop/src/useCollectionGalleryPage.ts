import { invoke } from "@tauri-apps/api/core";
import { useEffect, useReducer, useRef } from "react";
import { collectionAttachments } from "./CollectionPostBody";
import type { CollectionItem, CollectionPage } from "./CollectionPage";

type Field = "title" | "text" | "cover";
type Extra = {title?: string; text?: string; cover?: boolean};
type Entry = {data: Extra; pending: Set<Field>; failures: Partial<Record<Field,number>>};
const MAX_ATTEMPTS = 3;
type Store = {revision: string; entries: Map<string, Entry>; listeners: Set<(incomplete:boolean) => void>};
const pages = new WeakMap<CollectionItem[], Store>();

function storeFor(page: CollectionPage | null) {
  if (!page?.viewRevision) return;
  const revision = JSON.stringify(page.viewRevision);
  let store = pages.get(page.items);
  if (!store || store.revision !== revision) {
    store = {revision, entries:new Map(), listeners:new Set()};
    pages.set(page.items, store);
  }
  return store;
}

// SQLite stores 480 Unicode scalar values in a list excerpt. A later suffix
// can affect a short first line after leading whitespace or before its newline.
const firstLine = (s: string) => s.trim().split(/\r?\n/, 1)[0].slice(0, 160);
function needsTitle(text: string) {
  return text.length >= 480 && Array.from(text).length === 480 && firstLine(text) !== firstLine(text + "x");
}
function missingCover(item: CollectionItem) {
  const url = collectionAttachments(item.post)[0]?.previewUrl;
  return url && !item.savedMedia?.includes(url) && !item.cloudPreviewUrls?.includes(url) ? url : undefined;
}

export function useCollectionGalleryPage(page: CollectionPage | null, gallery: boolean, covers: boolean) {
  const grid = useRef<HTMLDivElement>(null);
  const retryCard = useRef<((item: CollectionItem) => void) | null>(null);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const store = gallery ? storeFor(page) : undefined;
  useEffect(() => {
    const element = grid.current;
    if (!gallery || !element || !page?.viewRevision || !store || typeof IntersectionObserver === "undefined") return;
    const visible = new Set<CollectionItem>();
    const children = new Map(Array.from(element.children, (node, i) => [node, page.items[i]]));
    let active = true, retry: ReturnType<typeof setTimeout> | undefined;
    function load() {
      if (!active || !store || !page) return;
      const requests = [];
      for (const item of visible) {
        if (item.summaryRevision === undefined) continue;
        let entry = store.entries.get(item.key);
        if (!entry) { entry = {data:{},pending:new Set(),failures:{}}; store.entries.set(item.key,entry); }
        const {data,pending,failures} = entry;
        const allowed = (field: Field) => !pending.has(field) && (failures[field] ?? 0) < MAX_ATTEMPTS;
        const wantsText = covers && !collectionAttachments(item.post).length && data.text === undefined;
        const text = wantsText && allowed("text");
        const title = !wantsText && data.text === undefined && data.title === undefined && allowed("title") && !pending.has("text") && needsTitle(item.post.text);
        const cover = covers && data.cover === undefined && allowed("cover") ? missingCover(item) : undefined;
        if (!text && !title && !cover) continue;
        const fields: Field[] = [];
        if (text) fields.push("text");
        if (title) fields.push("title");
        if (cover) fields.push("cover");
        fields.forEach(field => pending.add(field));
        requests.push({key:item.key, text, title, cover, fields, entry});
      }
      if (!requests.length) return;
      const batch = requests;
      void invoke<Record<string,Extra> | null>("reading_gallery_cards", {
        version:page.viewRevision, cards:batch.map(({key,text,title,cover}) => ({key,text,title,cover})),
      }).catch(() => null).then(result => {
        let incomplete = false;
        for (const {key,entry,fields} of batch) {
          for (const field of fields) {
            entry.pending.delete(field);
            const value = result?.[key]?.[field];
            if (field === "cover" && typeof value === "boolean") entry.data.cover = value;
            else if ((field === "text" || field === "title") && typeof value === "string") entry.data[field] = value;
            else {
              entry.failures[field] = (entry.failures[field] ?? 0) + 1;
              if (entry.failures[field] < MAX_ATTEMPTS) incomplete = true;
            }
          }
        }
        store.listeners.forEach(notify => notify(incomplete));
      });
    }
    const changed = (incomplete: boolean) => {
      redraw();
      if (incomplete && !retry) {
        retry = setTimeout(() => { retry=undefined; load(); }, 700);
      }
    };
    retryCard.current = item => {
      const entry = store.entries.get(item.key);
      if (!entry || !visible.has(item)) return;
      entry.failures = {};
      redraw();
      load();
    };
    store.listeners.add(changed);
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const item = children.get(entry.target);
        if (item) { if (entry.isIntersecting) visible.add(item); else visible.delete(item); }
      }
      load();
    }, {root:element.closest(".collection-database")});
    children.forEach((_, node) => observer.observe(node));
    return () => { active=false; retryCard.current=null; observer.disconnect(); clearTimeout(retry); store.listeners.delete(changed); };
  }, [gallery,covers,page,store]);
  function state(item: CollectionItem) {
    const entry = store?.entries.get(item.key);
    const extra = entry?.data;
    const summary = Boolean(store && item.summaryRevision !== undefined);
    const needsText = summary && covers && !collectionAttachments(item.post).length && extra?.text === undefined;
    const missingTitle = summary && extra?.title === undefined && extra?.text === undefined && needsTitle(item.post.text);
    const failed = (field: Field) => (entry?.failures[field] ?? 0) >= MAX_ATTEMPTS;
    const titleFailed = missingTitle && failed(needsText ? "text" : "title");
    const unknownCover = summary && covers && Boolean(missingCover(item)) && extra?.cover === undefined;
    return {
      extra, titleFailed, pendingTitle:missingTitle && !titleFailed,
      pendingText:needsText && !failed("text"),
      waitForCover:unknownCover && !entry?.failures.cover,
      canRetry:titleFailed || needsText && failed("text") || unknownCover && failed("cover"),
    };
  }
  return {grid, state, retry:(item: CollectionItem) => retryCard.current?.(item)};
}
