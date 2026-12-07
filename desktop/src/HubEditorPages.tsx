import { invoke } from "@tauri-apps/api/core";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isAxisChildPageTarget, type AxisPageChoice, type AxisPageLinks } from "./AxisPageLinks";
import AxisPagePicker, { type PageOption } from "./AxisPagePicker";
import type { DocumentNode, LibraryContents } from "./LibraryBrowse";
import type { LibrarySummary, SearchResult } from "./SearchTypes";
import { firstPageText, linkableNote, linkedNote, noteLinkFrom } from "./ObsidianPageLinks";

const PageContext = createContext<AxisPageLinks | undefined>(undefined);
export const useHubEditorPages = () => useContext(PageContext);

export function HubEditorPages({ library, source, navigate, children }: {
  library: LibrarySummary;
  source: SearchResult;
  navigate: (result: SearchResult) => void;
  children: ReactNode;
}) {
  const [choosing, setChoosing] = useState(false);
  const pending = useRef<((choice: AxisPageChoice | null) => void) | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; pending.current?.(null); pending.current = null; };
  }, []);
  const catalog = useMemo(() => {
    let listing: Promise<DocumentNode[]> | undefined;
    let readAt = 0;
    return (refresh = false) => {
      if (refresh || !listing || Date.now() - readAt > 30_000) {
        readAt = Date.now();
        const request = invoke<LibraryContents>("library_contents", { libraryId: library.id })
          .then(data => data.documents.filter(linkableNote));
        listing = request;
        void request.catch(() => { if (listing === request) listing = undefined; });
      }
      return listing;
    };
  }, [library.id]);
  const options = useMemo(() => async (): Promise<PageOption[]> => {
    return (await catalog(true)).filter(note => note.id !== source.documentId).map(note => ({
      title: note.title, path: note.path, target: noteLinkFrom(source.path, note.path),
    }));
  }, [catalog, source.documentId, source.path]);
  const resolve = useCallback<AxisPageLinks["resolve"]>(async target => {
    const note = linkedNote(await catalog(), source.path, target);
    if (!note) return null;
    const md = await invoke<string>("local_document", { spaceId: library.id, documentId: note.id });
    const title = isAxisChildPageTarget(target) ? /^\uFEFF? {0,3}#[ \t]+([^\r\n]*)/.exec(md)?.[1].trim() ?? "" : note.title;
    return { target, title, excerpt: firstPageText(md) };
  }, [catalog, source.path, library.id]);
  const pages = useMemo<AxisPageLinks>(() => ({
    choose() {
      pending.current?.(null);
      setChoosing(true);
      return new Promise(resolve => { pending.current = resolve; });
    },
    resolve,
    async open(target) {
      const note = linkedNote(await catalog(true), source.path, target);
      if (!note) throw new Error("找不到唯一的目标笔记，请检查页面链接的路径。");
      const { rootResult } = await import("./LibraryBrowse");
      if (live.current) navigate(rootResult(library, note));
    },
  }), [resolve, catalog, source.path, library, navigate]);
  function finish(choice: AxisPageChoice | null) {
    setChoosing(false);
    pending.current?.(choice); pending.current = null;
  }
  return <PageContext.Provider value={pages}>{children}
    {choosing && <AxisPagePicker load={options} finish={finish} />}
  </PageContext.Provider>;
}
