import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ChevronDown, ChevronUp, GripVertical, Minus, Plus } from "lucide-react";
import { categories, lenses } from "./InsightGalleryHome.catalog";
import { saveFeatured, type GalleryLens } from "./InsightGalleryPreferences";
import { QuestionDialog } from "./InsightQuestionComposer";
import "./InsightGalleryFeatured.css";

type FeaturedProps = {
  all: readonly GalleryLens[];
  initial: readonly string[];
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
};

const defaults = lenses.filter(lens => lens.featured).map(lens => lens.id);

export function GalleryFeaturedDialog({ all, initial, onClose, returnFocus }: FeaturedProps) {
  const prefix = useId();
  const [original] = useState(() => [...initial]);
  const [catalog] = useState(all);
  const [order, setOrder] = useState<readonly string[]>(original);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [dropSlot, setDropSlot] = useState<number | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const pointer = useRef<number | null>(null);
  const scrollFrame = useRef(0);
  const pendingFocus = useRef<string | null>(null);
  const beforeConfirm = useRef<HTMLElement | null>(null);
  const byId = new Map(catalog.map(lens => [lens.id, lens]));
  const selected = order.flatMap(id => byId.get(id) ?? []);
  const available = catalog.filter(lens => !order.includes(lens.id));
  const dirty = order.length !== original.length || order.some((id, i) => id !== original[i]);
  const controlId = (id: string, action: string) => `${prefix}-${action}-${id}`;

  useEffect(() => () => cancelAnimationFrame(scrollFrame.current), []);

  useLayoutEffect(() => {
    if (!confirming && beforeConfirm.current?.isConnected) {
      beforeConfirm.current.focus();
    } else if (pendingFocus.current) {
      document.getElementById(pendingFocus.current)?.focus();
    }
    if (!confirming) beforeConfirm.current = null;
    pendingFocus.current = null;
  }, [order, confirming]);

  function change(next: string[], announcement: string, focus?: string) {
    pendingFocus.current = focus ?? null;
    setOrder(next);
    setMessage(announcement);
    setError("");
  }

  function move(lens: GalleryLens, to: number, action: "up" | "down" | "row") {
    const from = order.indexOf(lens.id);
    if (from < 0 || to < 0 || to >= order.length || to === from) return;
    const next = [...order];
    next.splice(from, 1);
    next.splice(to, 0, lens.id);
    if (action === "up" && to === 0) action = "down";
    else if (action === "down" && to === next.length - 1) action = "up";
    change(next, `「${lens.name}」已移到第 ${to + 1} 位，共 ${next.length} 项。`, controlId(lens.id, action));
  }

  function insertionSlot(x: number, y: number) {
    const hit = document.elementFromPoint(x, y);
    const items = list.current;
    if (!items || !items.contains(hit)) return null;
    const row = hit?.closest<HTMLElement>("[data-featured-index]");
    if (!row) {
      // The insertion line is in the gap between rows.
      const next = Array.from(items.children).findIndex(item => item.getBoundingClientRect().top > y);
      return next === -1 ? items.children.length : next;
    }
    const rect = row.getBoundingClientRect();
    return Number(row.dataset.featuredIndex) + Number(y >= rect.top + rect.height / 2);
  }

  function trackDrag(x: number, y: number) {
    cancelAnimationFrame(scrollFrame.current);
    const slot = insertionSlot(x, y);
    setDropSlot(slot);
    const body = list.current?.closest<HTMLElement>(".insight-question-dialog-body");
    if (slot === null || !body) return;
    const { top, bottom } = body.getBoundingClientRect();
    const step = y < top + 28 ? -8 : y > bottom - 28 ? 8 : 0;
    const previous = body.scrollTop;
    body.scrollTop += step;
    if (body.scrollTop !== previous) {
      scrollFrame.current = requestAnimationFrame(() => trackDrag(x, y));
    }
  }

  function endDrag() {
    cancelAnimationFrame(scrollFrame.current);
    pointer.current = null;
    setDropSlot(null);
  }

  function continueEditing() {
    const previous = beforeConfirm.current;
    pendingFocus.current = previous?.id || `${prefix}-cancel`;
    setConfirming(false);
  }

  function requestClose() {
    if (confirming) { continueEditing(); return; }
    if (!dirty) { onClose(); return; }
    beforeConfirm.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    pendingFocus.current = `${prefix}-continue`;
    endDrag();
    setConfirming(true);
  }

  function save() {
    try {
      if (dirty) saveFeatured(original, order);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "没能保存精选，请再试一次。");
      return;
    }
    onClose();
  }

  return <QuestionDialog title="调整精选" onClose={requestClose} returnFocus={returnFocus} footer={<>
    {confirming ? <>
      <p className="gallery-featured-notice" role="alert">有尚未保存的修改，要放弃吗？</p>
      <button type="button" id={`${prefix}-continue`} onClick={continueEditing}>继续编辑</button>
      <button type="button" onClick={onClose}>放弃修改</button>
    </> : <>
      {error && <p className="gallery-featured-notice" role="alert">{error}</p>}
      <button type="button" className="gallery-featured-reset" onClick={() =>
        change(defaults.filter(id => byId.has(id)), "已恢复默认精选与顺序，保存后生效。")}>恢复默认精选</button>
      <button type="button" id={`${prefix}-cancel`} onClick={requestClose}>取消</button>
      <button type="button" className="insights-primary" onClick={save}>{error ? "重试保存" : "保存"}</button>
    </>}
  </>}>
    <div className="gallery-featured" inert={confirming}>
      <section aria-labelledby={`${prefix}-selected`}>
        <h3 id={`${prefix}-selected`}>首页精选 <small>{selected.length} 个</small></h3>
        {selected.length === 0 && <p>首页精选还没有放入视角。</p>}
        <ol className="gallery-featured-list" ref={list}>
          {selected.map((lens, index) => <li key={lens.id} className={`gallery-featured-row gallery-${lens.category}`}
            data-featured-index={index} data-insert={dropSlot === index ? "before" : dropSlot === selected.length && index === selected.length - 1 ? "after" : undefined}
            id={controlId(lens.id, "row")} tabIndex={-1} onKeyDown={event => {
              if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
              event.preventDefault();
              move(lens, index + (event.key === "ArrowUp" ? -1 : 1), "row");
            }}>
            <span className="gallery-featured-grip" aria-hidden="true" title="拖动调整顺序"
              onPointerDown={event => {
                if (event.button !== 0 || pointer.current !== null) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                pointer.current = event.pointerId;
              }}
              onPointerMove={event => {
                if (pointer.current === event.pointerId) trackDrag(event.clientX, event.clientY);
              }}
              onPointerUp={event => {
                if (pointer.current !== event.pointerId) return;
                const slot = insertionSlot(event.clientX, event.clientY);
                endDrag();
                if (slot !== null) move(lens, slot > index ? slot - 1 : slot, "row");
              }}
              onLostPointerCapture={endDrag} onPointerCancel={endDrag}><GripVertical size={16}/></span>
            <span className="gallery-featured-dot" aria-hidden="true"/>
            <span className="gallery-featured-name">{lens.name}
              {lens.recommendedSkills.length > 0 && <small>{lens.recommendedSkills.length} 个推荐技能</small>}
            </span>
            <div className="gallery-featured-actions">
              <button type="button" id={controlId(lens.id, "up")} aria-label={`上移「${lens.name}」`} title="上移"
                disabled={index === 0} onClick={() => move(lens, index - 1, "up")}><ChevronUp size={16}/></button>
              <button type="button" id={controlId(lens.id, "down")} aria-label={`下移「${lens.name}」`} title="下移"
                disabled={index === selected.length - 1} onClick={() => move(lens, index + 1, "down")}><ChevronDown size={16}/></button>
              <button type="button" id={controlId(lens.id, "remove")} aria-label={`移出「${lens.name}」`} title="移出精选" onClick={() => {
                const next = order.filter(id => id !== lens.id);
                const neighbor = next[index] ?? next[index - 1];
                change(next, `「${lens.name}」已移出精选。`, neighbor ? controlId(neighbor, "remove") : controlId(lens.id, "add"));
              }}><Minus size={16}/></button>
            </div>
          </li>)}
        </ol>
      </section>
      <section aria-labelledby={`${prefix}-available`}>
        <h3 id={`${prefix}-available`}>未在精选中的视角</h3>
        {available.length === 0 && <p>所有视角都已经在首页精选中了。</p>}
        {categories.map(category => {
          const items = available.filter(lens => lens.category === category.id);
          return items.length > 0 && <div className={`gallery-featured-group gallery-${category.id}`} key={category.id}>
            <h4><span className="gallery-featured-dot" aria-hidden="true"/>{category.name}</h4>
            <div className="gallery-featured-options">{items.map(lens =>
              <button key={lens.id} id={controlId(lens.id, "add")} type="button" aria-label={`加入「${lens.name}」`} onClick={() =>
                change([...order, lens.id], `「${lens.name}」已加入精选，排在第 ${order.length + 1} 位。`, controlId(lens.id, "remove"))
              }><Plus size={14} aria-hidden="true"/>{lens.name}</button>)}</div>
          </div>;
        })}
      </section>
      <div className="gallery-featured-announcement" role="status">{message}</div>
    </div>
  </QuestionDialog>;
}
