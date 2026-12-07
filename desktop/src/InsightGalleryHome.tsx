import type { GalleryReturnTarget } from "./StandaloneAgentLauncher";
import { useEffect, useLayoutEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEventHandler, type ReactNode } from "react";
import { ArrowUpRight, Ellipsis } from "lucide-react";
import { userProfileStorage } from "./UserProfileStorage";
import { categories, type GalleryCategory, type InsightGalleryLens } from "./InsightGalleryHome.catalog";
import { defaultFields, lensFields, saveFeatured, useGalleryPreferences, type GalleryLens } from "./InsightGalleryPreferences";
import { GalleryCardMenu } from "./InsightGalleryCardMenu";
import { GalleryEditorDialog } from "./InsightGalleryEditor";
import { GalleryFeaturedDialog } from "./InsightGalleryFeatured";
import "./InsightGalleryHome.css";

export type { InsightGalleryLens } from "./InsightGalleryHome.catalog";
export type InsightGalleryFinding = { id: string; title: string; summary?: string };
export type InsightGalleryFindingsState = "unknown" | "ready" | "empty" | "revoked" | "error";

type FindingsGeometry = { height: number; rows: number };
// Remember only non-private layout geometry (pixel height and row count) across remounts; never cache finding text.
let rememberedFindingsGeometry: FindingsGeometry | null = null;

export function resetGalleryFindingsGeometryForTest() {
  rememberedFindingsGeometry = null;
}

type Props = {
  findings: readonly InsightGalleryFinding[];
  findingsState?: InsightGalleryFindingsState;
  unavailableFindingsCount?: number;
  onAsk: (question: string, trigger: HTMLTextAreaElement) => void | boolean | Promise<void | boolean>;
  onFinding: (id: string, trigger: HTMLButtonElement) => void;
  onLens: (lens: InsightGalleryLens, trigger: HTMLButtonElement, question: string) => void | boolean | Promise<void | boolean>;
  disabled?: boolean;
  loading?: boolean;
  checking?: boolean;
  assistantError?: string;
  findingsError?: string;
  onRetryFindings?: () => void;
  returnTarget?: GalleryReturnTarget;
  onReturned?:()=>void;
  resumeTitle?: string;
  onResume?: (trigger: HTMLButtonElement) => void;
  scopeControl?: ReactNode;
  headerActions?: ReactNode;
  allFindingsAction?: ReactNode;
  onTitleMouseDown?: MouseEventHandler<HTMLDivElement>;
};

const draftKey = "hub.insights.gallery.draft";
type EditorMode = "new" | "edit" | "copy" | "reset";
type Settings = { kind: "editor"; mode: EditorMode; lens: GalleryLens; initialFeatured: boolean }
  | { kind: "featured"; initial: string[] };

export function InsightGalleryHome({
  findings, findingsState, unavailableFindingsCount, onAsk, onFinding, onLens, disabled, loading, checking, assistantError, findingsError,
  onRetryFindings, returnTarget, onReturned, resumeTitle, onResume, scopeControl, headerActions, allFindingsAction, onTitleMouseDown,
}: Props) {
  const id = useId();
  const [draft, setDraft] = useState(() => {
    try { return userProfileStorage.getItem(draftKey) ?? ""; } catch { return ""; }
  });
  // Keep the free-form draft underneath the editable example, including during retries.
  const [example, setExample] = useState<{lens: InsightGalleryLens; trigger: HTMLButtonElement; text: string} | null>(null);
  const inputText = example?.text ?? draft;
  const [category, setCategory] = useState<GalleryCategory>("featured");
  const { all, featured, error: preferenceError } = useGalleryPreferences();
  const [explainedId, setExplainedId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ lens: GalleryLens; trigger: HTMLButtonElement } | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [notice, setNotice] = useState("");
  const returnFocus = useRef<HTMLElement | null>(null);
  const [sendError, setSendError] = useState("");
  const [sending, setSending] = useState(false);
  const draftRevision = useRef(0);
  const pending = useRef(false);
  const resolvedFindingsState: InsightGalleryFindingsState = findingsState ?? (
    findingsError ? "error"
      : findings.length > 0 ? "ready"
      : (loading || checking) ? "unknown"
      : "empty"
  );
  const fetchingFindings = resolvedFindingsState === "unknown";
  const [showFindingsLoading, setShowFindingsLoading] = useState(false);
  const capsulesRef = useRef<HTMLDivElement>(null);
  const [reservedGeometry, setReservedGeometry] = useState<FindingsGeometry | null>(() => rememberedFindingsGeometry);
  useEffect(() => {
    if (!fetchingFindings) {
      setShowFindingsLoading(false);
      return;
    }
    const timer = setTimeout(() => setShowFindingsLoading(true), 240);
    return () => clearTimeout(timer);
  }, [fetchingFindings]);
  useLayoutEffect(() => {
    if (resolvedFindingsState === "empty" || resolvedFindingsState === "revoked" || resolvedFindingsState === "error") {
      rememberedFindingsGeometry = null;
      setReservedGeometry(null);
      return;
    }
    const node = capsulesRef.current;
    if (resolvedFindingsState !== "ready" || !node) return;
    const measure = () => {
      const height = Math.round(node.getBoundingClientRect().height);
      if (height > 0) {
        const next: FindingsGeometry = { height: Math.min(480, Math.max(56, height)), rows: Math.min(5, Math.max(1, findings.length)) };
        rememberedFindingsGeometry = next;
        setReservedGeometry(current => current && current.height === next.height && current.rows === next.rows ? current : next);
      }
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(node);
    return () => observer?.disconnect();
  }, [resolvedFindingsState, findings.length]);

  const home=useRef<HTMLElement>(null);
  useLayoutEffect(()=>{
    if(!returnTarget || disabled || (returnTarget.key.startsWith("finding:") && (loading || checking || resolvedFindingsState === "unknown")))return;
    if(returnTarget.key.startsWith("lens:")){
      const lensId=returnTarget.key.slice(5);
      const lens=all.find(item=>item.id===lensId);
      const dest=lens && (returnTarget.category==="featured" && featured.includes(lensId) ? "featured" : lens.category);
      if(dest && dest!==category){setCategory(dest);return;}
    }
    const frame=requestAnimationFrame(()=>{
      const targets=Array.from(home.current?.querySelectorAll<HTMLElement>("[data-gallery-key]")??[]);
      const target=targets.find(el=>el.dataset.galleryKey===returnTarget.key) ?? home.current?.querySelector("textarea");
      target?.scrollIntoView?.({block:"nearest",inline:"nearest"});
      target?.focus({preventScroll:true});
      onReturned?.();
    });
    return ()=>cancelAnimationFrame(frame);
  },[returnTarget,disabled,loading,checking,resolvedFindingsState,all,featured,category,findings,onReturned]);

  function changeDraft(text: string) {
    draftRevision.current += 1;
    if (example) { setExample({...example, text}); setSendError(""); return; }
    setDraft(text);
    setSendError("");
    try {
      if (text) userProfileStorage.setItem(draftKey, text);
      else userProfileStorage.removeItem(draftKey);
    } catch { /* The draft remains available in this window's component state. */ }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const question = inputText.trim();
    const submittedRevision = draftRevision.current;
    if (!question || disabled || pending.current) return;
    pending.current = true;
    setSending(true);
    try {
      const input = event.currentTarget.querySelector("textarea")!;
      const accepted = example ? await onLens(example.lens, example.trigger, question) : await onAsk(question, input);
      if (accepted !== false && submittedRevision === draftRevision.current) {
        if (example) { setExample(null); setSendError(""); return; }
        // Another mounted home may already be editing a different draft.
        try {
          if (userProfileStorage.getItem(draftKey) === draft) userProfileStorage.removeItem(draftKey);
        } catch { /* An in-memory draft can still be cleared on successful send. */ }
        setDraft("");
        setSendError("");
      }
    } catch {
      setSendError("没能打开助手，可以再试一次。");
    } finally {
      pending.current = false;
      setSending(false);
    }
  }

  function selectCategory(next: GalleryCategory) {
    setCategory(next);
    setExplainedId(null);
    setMenu(null);
    setNotice("");
  }

  function openEditor(mode: EditorMode, lens: GalleryLens, trigger: HTMLElement) {
    returnFocus.current = trigger;
    setMenu(null);
    setNotice("");
    setSettings({ kind: "editor", mode, lens,
      initialFeatured: mode === "new" ? category === "featured" : mode !== "copy" && featured.includes(lens.id) });
  }

  function createLens(trigger: HTMLElement) {
    const target = category === "featured" ? "review" : category;
    const template = all.find(lens => lens.category === target) ?? all[0];
    openEditor("new", { ...template, category: target }, trigger);
  }

  function manageFeatured(trigger: HTMLElement) {
    returnFocus.current = trigger;
    setSettings({ kind: "featured", initial: featured });
    setMenu(null);
    setNotice("");
  }

  function toggleFeatured(lens: GalleryLens) {
    const included = featured.includes(lens.id);
    try {
      saveFeatured(featured, included ? featured.filter(item => item !== lens.id) : [...featured, lens.id]);
      setNotice(included ? `「${lens.name}」已移出精选。` : `「${lens.name}」已加入精选。`);
      if (included && category === "featured") document.getElementById(`${id}-tab-featured`)?.focus();
    } catch (reason) { setNotice(reason instanceof Error ? reason.message : "没能保存精选，请再试一次。"); }
  }

  function navigateTabs(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const count = categories.length;
    const next = {
      ArrowRight: (index + 1) % count,
      ArrowLeft: (index + count - 1) % count,
      Home: 0,
      End: count - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const nextCategory = categories[next].id;
    selectCategory(nextCategory);
    document.getElementById(`${id}-tab-${nextCategory}`)?.focus();
  }

  const cards = category === "featured"
    ? featured.flatMap(lensId => all.find(lens => lens.id === lensId) ?? [])
    : all.filter(lens => lens.category === category);
  return <section ref={home} className="insight-gallery-home" aria-labelledby={`${id}-title`}>
    <div className="gallery-heading" onMouseDown={onTitleMouseDown}>
      <span className="gallery-mark" aria-hidden="true">A</span>
      <h1 id={`${id}-title`}>Axis 洞察</h1>
      {headerActions && <div className="gallery-header-actions">{headerActions}</div>}
    </div>

    <div className="gallery-ask-stage">
      <form className="gallery-composer" onSubmit={submit}>
        <textarea data-gallery-key="input" rows={1} aria-label="给 Axis 助手发消息" placeholder="问一个新问题…"
          value={inputText} onChange={event => changeDraft(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }}/>
        <button type="submit" className="gallery-send" disabled={disabled || sending || !inputText.trim()}>发送</button>
      </form>
      {example && <div className="gallery-example-chip" role="status"><span>已填入视角 · {example.lens.name}</span><button type="button" disabled={sending} onClick={() => {
        ++draftRevision.current; setExample(null); setSendError(""); home.current?.querySelector("textarea")?.focus();
      }}>{draft ? "返回原草稿" : "取消视角"}</button></div>}
      {(scopeControl || onResume) && <div className="gallery-composer-meta">
        {scopeControl}
        {onResume && <button type="button" className="gallery-resume" data-gallery-key="resume" disabled={disabled} onClick={event => onResume(event.currentTarget)}>继续上次对话 · {resumeTitle || "洞察对话"}</button>}
      </div>}
      {disabled && <p className="gallery-message" role="status">正在打开对话…</p>}
      {(assistantError || sendError) && <p className="gallery-message gallery-message-error" role="alert">{assistantError || sendError}</p>}
    </div>

    <section className="gallery-findings" data-findings-state={resolvedFindingsState} aria-labelledby={`${id}-recent`} aria-busy={fetchingFindings}>
      <div className="gallery-recent-heading"><h2 id={`${id}-recent`}>最近的发现</h2>{allFindingsAction}</div>
      {resolvedFindingsState === "error" && findingsError && <div className="gallery-findings-error">
        <p className="gallery-message" role="alert">{findingsError}</p>
        {onRetryFindings && <button type="button" className="gallery-retry" onClick={onRetryFindings} disabled={loading}>再试一次</button>}
      </div>}
      {resolvedFindingsState === "ready"
        ? <div ref={capsulesRef} className="gallery-capsules">{findings.map(finding =>
            <button type="button" className="gallery-capsule" key={finding.id} data-gallery-key={"finding:"+finding.id} disabled={disabled}
              title={[finding.title, finding.summary].filter(Boolean).join("\n")} onClick={event => onFinding(finding.id, event.currentTarget)}>
              <span className="gallery-capsule-body">
                <span className="gallery-capsule-title">{finding.title}</span>
                {finding.summary && <span className="gallery-capsule-summary">{finding.summary}</span>}
              </span>
              <ArrowUpRight size={14} className="gallery-capsule-arrow" aria-hidden="true"/>
            </button>)}</div>
        : resolvedFindingsState === "unknown"
          ? (showFindingsLoading
              ? <div className="gallery-findings-skeleton" role="status" aria-label="正在读取最近的发现"
                  style={reservedGeometry ? { minHeight: `${reservedGeometry.height}px` } : undefined}>
                  {Array.from({ length: reservedGeometry?.rows ?? 2 }, (_, index) => <span key={index} className="gallery-skeleton-row"/>)}
                </div>
              : <div className="gallery-findings-hold" aria-hidden="true"
                  style={reservedGeometry ? { minHeight: `${reservedGeometry.height}px`, height: `${reservedGeometry.height}px` } : undefined}>
                  {Array.from({ length: reservedGeometry?.rows ?? 1 }, (_, index) => <span key={index} className="gallery-hold-row"/>)}
                </div>)
          : resolvedFindingsState === "revoked"
            ? <div className="gallery-findings-revoked" role="status">
                <p className="gallery-message">
                  {unavailableFindingsCount && unavailableFindingsCount > 1
                    ? `已有 ${unavailableFindingsCount} 条发现的来源授权已撤回或当前不可访问，重新确认访问前不会显示旧内容。`
                    : "已有发现的来源授权已撤回或当前不可访问，重新确认访问前不会显示旧内容。"}
                </p>
              </div>
            : resolvedFindingsState === "empty"
              ? <p className="gallery-message gallery-findings-empty" role="status">这里还没有新的发现。</p>
              : null}
    </section>

    <section className="gallery-lenses" aria-labelledby={`${id}-lenses`}>
      <div className="gallery-lenses-header">
        <div className="gallery-lenses-heading">
          <h2 id={`${id}-lenses`}>AI 洞察视角</h2>
          <span className="gallery-lenses-hint">点选示例填入输入框，按需修改后提问</span>
        </div>
        <div className="gallery-lenses-manage">
          <button type="button" disabled={disabled} onClick={event => manageFeatured(event.currentTarget)}>调整精选</button>
          <button type="button" disabled={disabled} onClick={event => createLens(event.currentTarget)}>新建视角</button>
        </div>
      </div>
      {preferenceError && <p className="gallery-message" role="alert">{preferenceError}</p>}
      {notice && <p className="gallery-message" role="status">{notice}</p>}
      <div className="gallery-tabs" role="tablist" aria-label="洞察视角分类">
        {categories.map((item, index) =>
          <button type="button" key={item.id} id={`${id}-tab-${item.id}`} role="tab" className="gallery-tab"
            aria-selected={item.id === category} aria-controls={`${id}-panel`} tabIndex={item.id === category ? 0 : -1}
            onKeyDown={event => navigateTabs(event, index)} onClick={() => selectCategory(item.id)}>{item.name}</button>)}
      </div>
      <div className="gallery-grid" id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${category}`}>
        {cards.map(lens => {
          const Icon = lens.icon;
          const expanded = explainedId === lens.id;
          const moreId = `${id}-details-${lens.id}`;
          return <article key={lens.id} className={`gallery-card gallery-${lens.category}`}>
            <button type="button" className="gallery-card-open" data-gallery-key={"lens:"+lens.id} data-gallery-category={category} disabled={disabled} title="将开场问题填入输入框" onClick={event => {
              ++draftRevision.current;
              setExample({lens, trigger:event.currentTarget, text:lens.prompt});
              setSendError("");
              home.current?.querySelector("textarea")?.focus();
            }}>
              <span className="gallery-card-head">
                <Icon size={16} strokeWidth={1.8} className="gallery-lens-icon" aria-hidden="true"/>
                <strong>{lens.name}</strong>
              </span>
              <span>{lens.description}</span>
            </button>
            <button type="button" id={`${id}-more-${lens.id}`} className="gallery-card-more" aria-label={`管理「${lens.name}」`}
              disabled={disabled} title="管理视角" aria-haspopup="menu" aria-expanded={menu?.lens.id === lens.id}
              aria-controls={menu?.lens.id === lens.id ? `${id}-card-menu` : undefined}
              onClick={event => setMenu(menu?.lens.id === lens.id ? null : { lens, trigger: event.currentTarget })}>
              <Ellipsis size={15} aria-hidden="true"/>
            </button>
            {expanded && <div id={moreId} className="gallery-lens-preview"><b>开场问题</b>{lens.prompt}
              <button type="button" onClick={event => openEditor("edit", lens, event.currentTarget)}>编辑这个视角</button>
            </div>}
          </article>;
        })}
        {!cards.length && <div className="gallery-empty">
          <p>{category === "featured" ? "还没有放进精选的视角。" : "这个分类里还没有视角。"}</p>
          <button type="button" onClick={event => category === "featured" ? manageFeatured(event.currentTarget) : createLens(event.currentTarget)}>
            {category === "featured" ? "去挑几个精选" : "新建一个视角"}
          </button>
        </div>}
      </div>
      {menu && <GalleryCardMenu id={`${id}-card-menu`} trigger={menu.trigger} close={() => setMenu(null)} actions={[
        { label: explainedId === menu.lens.id ? "收起开场问题" : "看看会怎么问",
          run: () => setExplainedId(explainedId === menu.lens.id ? null : menu.lens.id) },
        { label: "编辑视角", run: () => openEditor("edit", menu.lens, menu.trigger) },
        { label: featured.includes(menu.lens.id) ? "移出首页精选" : "加入首页精选", run: () => toggleFeatured(menu.lens) },
        { label: "复制一份", run: () => openEditor("copy", menu.lens, menu.trigger) },
        ...(menu.lens.id === menu.lens.baseId && JSON.stringify(lensFields(menu.lens)) !== JSON.stringify(defaultFields(menu.lens.baseId))
          ? [{ label: "恢复默认", run: () => openEditor("reset", menu.lens, menu.trigger) }] : []),
      ]}/>}
      {settings?.kind === "featured" && <GalleryFeaturedDialog all={all} initial={settings.initial}
        returnFocus={returnFocus} onClose={() => setSettings(null)}/>}
      {settings?.kind === "editor" && <GalleryEditorDialog mode={settings.mode} lens={settings.lens} all={all}
        initialFeatured={settings.initialFeatured} returnFocus={returnFocus} onClose={() => setSettings(null)}
        onSaved={(savedId, fields, isFeatured) => {
          selectCategory(category === "featured" && isFeatured ? "featured" : fields.category);
          setSettings(null);
          setNotice(`已保存「${fields.name}」。`);
          requestAnimationFrame(() => document.getElementById(`${id}-more-${savedId}`)?.focus({preventScroll:true}));
        }}
        onDelete={() => {
          setSettings(null); setExplainedId(null); setNotice("视角已删除。");
          requestAnimationFrame(() => document.getElementById(`${id}-tab-${category}`)?.focus({preventScroll:true}));
        }}/>}
    </section>
  </section>;
}
