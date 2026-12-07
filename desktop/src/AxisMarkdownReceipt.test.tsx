// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { TextSelection } from "@tiptap/pm/state";
import { EditorView } from "@tiptap/pm/view";
import AxisMarkdownEditor from "./AxisMarkdownEditor";
import PreviewBlockEditor from "./PreviewBlockEditor";
import { editKey, getSyncSnapshot, pendingDraft, resolveFromSource, syncNow } from "./PreviewEditSync";
import type { Draft, Row, Target } from "./PreviewEditSync";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
beforeAll(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [new DOMRect()] });
  Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: () => new DOMRect() });
});
afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); localStorage.clear(); });
afterAll(() => vi.unstubAllGlobals());

const row = (id: number, text: string, group: number | null = 0): Row => ({ id, text, group });
function draft(lines: string[], version = "1", identity = "note") {
  let id = 0;
  const rows = lines.map(text => {
    const r = row(id, text);
    id += new TextEncoder().encode(text).length + 2;
    return r;
  });
  return { identity, version, layoutVersion: 4, rows, originalRows: rows };
}
const target = (documentId: string): Target => ({ provider: "obsidian", documentId, pageId: documentId, libraryId: "vault" });
function key(editor: HTMLElement, name: string, ctrlKey = false, altKey = false) {
  editor.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ctrlKey, altKey }));
}
function paste(editor: HTMLElement, text: string) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { getData: (type: string) => type === "text/plain" ? text : "" } });
  editor.dispatchEvent(event);
}
function createHost() {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  return { host, root, async close() { await act(async () => root.unmount()); host.remove(); } };
}
async function renderEditor(root: ReturnType<typeof createRoot>, t: Target, source: Draft, rowIndex: number, offset: number) {
  const row = source.rows[rowIndex];
  await act(async () => root.render(<PreviewBlockEditor key={editKey(t)} {...t}
    initialBlockId={String(row.id)} initialSource={{ identity: source.identity, version: source.version, text: row.text }}
    initialTextOffset={offset} onClose={() => {}} onOpenOriginal={() => {}} />));
}

it.each(["typing", "single-line paste", "multi-line paste"])("replaces Ctrl+A with %s and respects protected rows", async mode => {
  for (const protectedRow of [false, true]) {
    const {root,host,close} = createHost();
    const change = vi.fn();
    const rows = protectedRow ? [row(0,"first"),row(7,"<!--keep-->",null),row(22,"last")] : draft(["first","last"]).rows;
    try {
      await act(async () => root.render(<AxisMarkdownEditor documentKey="all" rows={rows} initialRowId={0} onChange={change} />));
      const editor = host.querySelector<HTMLElement>(".axis-markdown-document")!;
      await act(async () => {
        key(editor,"a",true);
        if (mode === "typing")
          editor.dispatchEvent(new KeyboardEvent("keypress",{key:"X",charCode:88,bubbles:true,cancelable:true}));
        else paste(editor,mode === "single-line paste" ? "X" : "X\nY\nZ");
      });
      if (protectedRow) expect(change).not.toHaveBeenCalled();
      else expect(change.mock.lastCall?.[0].map((r: Row) => r.text)).toEqual(mode === "multi-line paste" ? ["X","Y","Z"] : ["X"]);
    } finally { await close(); }
  }
});

it("writes and undoes a cross-paragraph replacement after the v4 sync receipt", async () => {
  const a = target("undo");
  const initial = draft(["left one","two tail","third"]);
  let source = initial;
  const writes: string[][] = [];
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "load_preview_blocks") return source;
    if (command === "commit_preview_blocks") {
      const texts = (args as {rows: Row[]}).rows.map(r => r.text);
      writes.push(texts);
      source = draft(texts, String(writes.length + 1));
      return {version:source.version,indexFlushed:true,cacheUpdated:true};
    }
    throw Error(command);
  });
  const {root,host,close} = createHost();
  const focus = vi.spyOn(EditorView.prototype,"focus");
  try {
    await renderEditor(root,a,initial,0,5);
    const editor = host.querySelector<HTMLElement>(".axis-markdown-document")!;
    const view = focus.mock.contexts.slice(-1)[0] as EditorView;
    await act(async () => {
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc,6,14)));
      paste(editor,"X");
    });
    expect(pendingDraft(a)?.rows.map(r=>r.text)).toEqual(["left X tail","third"]);
    await act(async () => {
      syncNow(a);
      await vi.waitFor(() => expect(getSyncSnapshot(a).phase).toBe("synced"));
    });
    expect(writes).toEqual([["left X tail","third"]]);
    expect(host.querySelector(".axis-markdown-document")).toBe(editor);
    await act(async () => { key(editor,"z",true); });
    expect(pendingDraft(a)?.rows.map(r=>r.text)).toEqual(initial.rows.map(r=>r.text));
    await act(async () => {
      syncNow(a);
      await vi.waitFor(() => expect(writes).toHaveLength(2));
      await vi.waitFor(() => expect(getSyncSnapshot(a).phase).toBe("synced"));
      key(editor,"y",true);
    });
    expect(pendingDraft(a)?.rows.map(r=>r.text)).toEqual(["left X tail","third"]);
  } finally { await close(); resolveFromSource(a); }
});

it("keeps the caret on the dragged aliased link row after byte offsets are reassigned", async () => {
  const a = target("move");
  const initial = draft(["first [[target|alias]]", "second body"]);
  let source = initial;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "load_preview_blocks") return source;
    if (command === "commit_preview_blocks") {
      source = draft((args as {rows: Row[]}).rows.map(r => r.text), "2");
      return {version:source.version,indexFlushed:true,cacheUpdated:true};
    }
    throw Error(command);
  });
  const {root,host,close} = createHost();
  const focus = vi.spyOn(EditorView.prototype,"focus");
  try {
    await renderEditor(root,a,initial,0,3);
    const editor = host.querySelector<HTMLElement>(".axis-markdown-document")!;
    const view = focus.mock.contexts.slice(-1)[0] as EditorView;
    await act(async () => {
      editor.querySelector(".axis-markdown-grip")!.dispatchEvent(new Event("dragstart",{bubbles:true}));
      editor.querySelector('[data-row-id="' + initial.rows[1].id + '"]')!.dispatchEvent(new Event("drop",{bubbles:true,cancelable:true}));
    });
    expect(pendingDraft(a)?.rows.map(r=>r.text)).toEqual(["second body","first [[target|alias]]"]);
    expect(view.state.selection.$head.parent.textContent).toBe("first alias");
    await act(async () => {
      syncNow(a);
      await vi.waitFor(() => expect(getSyncSnapshot(a).phase).toBe("synced"));
    });
    expect(view.state.selection.$head.parent.textContent).toBe("first alias");
    await act(async () => paste(editor,"!"));
    expect(pendingDraft(a)?.rows.map(row => row.text)).toEqual(["second body","fir!st [[target|alias]]"]);
  } finally { await close(); resolveFromSource(a); }
});

it("places the caret on the requested soft line after formatted text", async () => {
  const a = target("line");
  const initial = { identity: "file", version: "1", layoutVersion: 4,
    rows: [row(2,"First **bold**"), {...row(17,"next row"), softBreakBefore: true}, row(27,"last")] };
  vi.mocked(invoke).mockResolvedValue(initial);
  const {root,host,close} = createHost();
  try {
    await renderEditor(root,a,initial,1,4);
    expect(host.querySelector(".axis-markdown-document")).toBeTruthy();
    expect(window.getSelection()?.anchorNode?.parentElement?.closest("[data-row-id]")?.getAttribute("data-row-id")).toBe("17");
    expect(window.getSelection()?.anchorOffset).toBe(4);
  } finally { await close(); resolveFromSource(a); }
});

it("does not pass an editing draft to a different file", async () => {
  const a = target("source-A"), b = target("source-B");
  const sources = new Map([[a.documentId, draft(["first note"],"1","identity-A")], [b.documentId, draft(["second note"],"1","identity-B")]]);
  const writes: {id: string, text: string}[] = [];
  vi.mocked(invoke).mockImplementation(async (command,args) => {
    const {documentId,rows} = args as {documentId:string,rows:Row[]};
    if (command === "load_preview_blocks") return sources.get(documentId);
    if (command === "commit_preview_blocks") {
      writes.push({id:documentId,text:rows[0].text});
      sources.set(documentId,draft([rows[0].text],"2","identity-A"));
      return {version:"2",indexFlushed:true,cacheUpdated:true};
    }
    throw Error(command);
  });
  const {root,host,close} = createHost();
  try {
    await renderEditor(root,a,sources.get(a.documentId)!,0,5);
    await act(async () => paste(host.querySelector(".axis-markdown-document")!,"!"));
    expect(pendingDraft(a)?.rows[0].text).toBe("first! note");
    await renderEditor(root,b,sources.get(b.documentId)!,0,6);
    expect(host.querySelector(".axis-markdown-document")?.textContent).toBe("second note");
    await act(async () => {
      syncNow(a);
      await vi.waitFor(() => expect(getSyncSnapshot(a).phase).toBe("synced"));
    });
    expect(writes).toEqual([{id:a.documentId,text:"first! note"}]);
    expect(pendingDraft(b)).toBeUndefined();
  } finally { await close(); resolveFromSource(a); resolveFromSource(b); }
});

it("does not overwrite a remote inserted row reusing the composing row's ID", async () => {
  const old = draft(["甲","**你**","结束"]);
  const incoming = draft(["甲","插入","**你**","结束"],"2");
  const {root,host,close} = createHost();
  const change = vi.fn();
  const render = (d: Draft) => act(async () => root.render(<AxisMarkdownEditor
    documentKey="IME" rows={d.rows} initialRowId={old.rows[1].id} initialOffset={1} onChange={change} />));
  try {
    await render(old);
    const editor = host.querySelector<HTMLElement>(".axis-markdown-document")!;
    editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles:true }));
    await render(incoming);
    (editor.querySelector("strong")!.firstChild as Text).appendData("好");
    editor.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true,data:"好"}));
    await act(async () => { await new Promise(resolve => setTimeout(resolve,90)); });
    const texts = change.mock.lastCall?.[0].map((r: Row) => r.text);
    expect(texts).toEqual(["甲","插入","**你好**","结束"]);
  } finally { await close(); }
});



it("keeps an ambiguous composition available to copy without publishing it", async () => {
  const {root,host,close} = createHost();
  const change = vi.fn();
  const render = (rows: Row[]) => act(async () => root.render(<AxisMarkdownEditor
    documentKey="conflict" rows={rows} initialRowId={0} initialOffset={1} onChange={change} />));
  try {
    await render(draft(["**你**","last"]).rows);
    const editor = host.querySelector<HTMLElement>(".axis-markdown-document")!;
    editor.dispatchEvent(new CompositionEvent("compositionstart", {bubbles:true}));
    await render(draft(["外部修改","last"]).rows);
    (editor.querySelector("strong")!.firstChild as Text).appendData("好");
    editor.dispatchEvent(new CompositionEvent("compositionend", {bubbles:true,data:"好"}));
    await act(async () => { await new Promise(resolve => setTimeout(resolve,90)); });
    expect(change).not.toHaveBeenCalled();
    expect(editor.querySelector("strong")?.textContent).toBe("你好");
    expect(host.querySelector('[role="status"]')?.textContent).toContain("复制");
  } finally { await close(); }
});

it("does not retarget the caret when an external insertion reuses a byte offset", async () => {
  const a = target("external-caret");
  const initial = draft(["first","target text","last"]);
  let source = initial;
  vi.mocked(invoke).mockImplementation(async command => {
    if (command === "load_preview_blocks") return source;
    throw Error(command);
  });
  const {root,host,close} = createHost();
  const focus = vi.spyOn(EditorView.prototype,"focus");
  try {
    await renderEditor(root,a,initial,1,3);
    const editor = host.querySelector<HTMLElement>(".axis-markdown-document")!;
    const view = focus.mock.contexts.slice(-1)[0] as EditorView;
    source = draft(["first","external insertion","target text","last"],"2");
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(view.state.doc.textContent).toContain("external insertion");
    await act(async () => paste(editor,"!"));
    const outcome = pendingDraft(a)?.rows.map(r=>r.text);
    expect(outcome).toEqual(["first","external insertion","tar!get text","last"]);
  } finally { await close(); resolveFromSource(a); }
});

it("keeps a local draft when Obsidian edits the same row externally", async () => {
  const a = target("external-conflict");
  const initial = draft(["first","target text","last"]);
  let source = initial;
  vi.mocked(invoke).mockImplementation(async command => {
    if (command === "load_preview_blocks") return source;
    throw Error("Unexpected write");
  });
  const {root,host,close} = createHost();
  try {
    await renderEditor(root,a,initial,1,3);
    await act(async () => paste(host.querySelector(".axis-markdown-document")!,"!"));
    source = draft(["first","externally changed","last"],"2");
    await act(async () => {
      syncNow(a);
      await vi.waitFor(() => expect(getSyncSnapshot(a).phase).toBe("conflict"));
    });
    expect(vi.mocked(invoke).mock.calls.some(([c]) => c === "commit_preview_blocks")).toBe(false);
    expect(pendingDraft(a)?.rows.map(r=>r.text)).toEqual(["first","tar!get text","last"]);
  } finally { await close(); resolveFromSource(a); }
});

it("publishes finalized IME text with the verified byte IDs when a receipt lands mid-composition", async () => {
  const a = target("host-ime");
  const initial = draft(["first","**你**","last"]);
  let source = initial;
  let settle: ((r: Draft) => void) | undefined;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "load_preview_blocks") {
      if (!settle && (args as {refreshCache:boolean}).refreshCache)
        return await new Promise<Draft>(resolve => { settle = resolve; });
      return source;
    }
    if (command === "commit_preview_blocks") {
      source = draft((args as {rows:Row[]}).rows.map(r=>r.text),String(Number(source.version) + 1));
      return {version:source.version,indexFlushed:true,cacheUpdated:true};
    }
    throw Error(command);
  });
  const {root,host,close} = createHost();
  const focus = vi.spyOn(EditorView.prototype,"focus");
  try {
    await renderEditor(root,a,initial,0,2);
    const editor = host.querySelector<HTMLElement>(".axis-markdown-document")!;
    const view = focus.mock.contexts.slice(-1)[0] as EditorView;
    await act(async () => {
      paste(editor,"longer");
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc,view.state.doc.firstChild!.nodeSize+2)));
      syncNow(a);
      await vi.waitFor(() => expect(settle).toBeDefined());
    });
    await act(async () => {
      editor.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));
      settle!(source);
      await vi.waitFor(() => expect(getSyncSnapshot(a).phase).toBe("synced"));
    });
    await act(async () => {
      (editor.querySelector("strong")!.firstChild as Text).appendData("好");
      editor.dispatchEvent(new CompositionEvent("compositionend",{bubbles:true,data:"好"}));
      await new Promise(resolve=>setTimeout(resolve,55));
    });
    const pending = pendingDraft(a)?.rows.map(r=>[r.id,r.text]);
    expect(pending).toEqual([
      [source.rows[0].id,"filongerrst"], [source.rows[1].id,"**你好**"], [source.rows[2].id,"last"]
    ]);
    await act(async () => {
      syncNow(a);
      await vi.waitFor(() => expect(getSyncSnapshot(a).phase).toBe("synced"));
    });
    expect(source.rows.map(row => row.text)).toEqual(["filongerrst","**你好**","last"]);
  } finally { await close(); resolveFromSource(a); }
});

it("Escape dismisses only the paragraph menu and consumes its native default action", async () => {
  const a = target("menu");
  const initial = draft(["first","second"]);
  vi.mocked(invoke).mockResolvedValue(initial);
  const {root,host,close} = createHost();
  try {
    await renderEditor(root,a,initial,0,0);
    const editor = host.querySelector<HTMLElement>(".axis-markdown-document")!;
    await act(async () => key(editor,"/"));
    const menu = host.querySelector(".axis-markdown-menu")!;
    expect(menu).toBeTruthy();
    const event = new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true});
    await act(async () => { menu.querySelector("button")!.dispatchEvent(event); });
    expect(host.querySelector(".axis-markdown-menu")).toBeNull();
    expect(event.defaultPrevented).toBe(true);
  } finally { await close(); resolveFromSource(a); }
});

it("continues keyboard editing after undo removes the row created by Enter", async () => {
  const a = target("undo-split");
  const initial = draft(["first"]);
  vi.mocked(invoke).mockResolvedValue(initial);
  const {root,host,close} = createHost();
  try {
    await renderEditor(root,a,initial,0,2);
    const editor = host.querySelector<HTMLElement>(".axis-markdown-document")!;
    await act(async () => key(editor,"Enter"));
    expect(pendingDraft(a)?.rows.map(r=>r.text)).toEqual(["fi","rst"]);
    await act(async () => key(editor,"z",true));
    expect(pendingDraft(a)?.rows.map(r=>r.text)).toEqual(["first"]);
    await act(async () => paste(editor,"Y"));
    expect(pendingDraft(a)?.rows[0].text).toBe("fiYrst");
  } finally { await close(); resolveFromSource(a); }
});
