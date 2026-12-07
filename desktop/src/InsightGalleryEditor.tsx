import {useId, useLayoutEffect, useRef, useState, type RefObject} from "react";
import {ChevronDown, X} from "lucide-react";
import {skillPurpose, skillTitle} from "./AgentSkills";
import {categories} from "./InsightGalleryHome.catalog";
import {defaultFields, deleteLensCopy, lensFields, saveLens, type GalleryLens, type LensFields} from "./InsightGalleryPreferences";
import {loadInsightGallerySkills, type InsightGallerySkill} from "./InsightGallerySkills";
import {QuestionDialog} from "./InsightQuestionComposer";
import "./InsightGalleryEditor.css";

type EditorProps = {
  mode: "edit" | "copy" | "new" | "reset";
  lens: GalleryLens;
  all: readonly GalleryLens[];
  initialFeatured: boolean;
  onSaved: (id: string, fields: LensFields, featured: boolean) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
};

function initialFields({mode, lens, all}: EditorProps): LensFields {
  if (mode === "new") return {name: "", category: lens.category, description: "", prompt: "", recommendedSkills: []};
  if (mode === "reset") return defaultFields(lens.baseId);
  const fields = lensFields(lens);
  if (mode === "copy") {
    const names = new Set(all.map(item => item.name));
    const prefix = lens.name + " 副本";
    fields.name = prefix;
    for (let n = 2; names.has(fields.name); n++) fields.name = prefix + " " + n;
  }
  return fields;
}

function skillLabel(name: string, skill?: InsightGallerySkill) {
  return skill?.title && skill.title !== name ? skill.title : skillTitle(name);
}

function SkillPicker({selected, onChange}: {selected: readonly string[]; onChange: (next: string[]) => void}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [catalog, setCatalog] = useState<InsightGallerySkill[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const started = useRef(false);
  const toggle = useRef<HTMLButtonElement>(null);

  async function load() {
    started.current = true;
    setFailed(false);
    try { setCatalog(await loadInsightGallerySkills()); }
    catch { setFailed(true); }
  }

  const needle = query.trim().toLowerCase();
  const matches = catalog?.filter(skill => [
    skill.name, skillLabel(skill.name, skill), skill.description, skillPurpose(skill.name),
  ].some(value => value.toLowerCase().includes(needle)));

  return <section className="gallery-editor-skills" aria-labelledby={id + "-skills"}>
    <div className="gallery-editor-skill-heading">
      <h3 id={id + "-skills"}>推荐的共享技能 <small>可选</small></h3>
      <button type="button" ref={toggle} aria-expanded={open} aria-controls={id + "-picker"} onClick={() => {
        setOpen(!open);
        if (!open && !started.current) void load();
      }}>选择技能 <ChevronDown size={14} aria-hidden="true"/></button>
    </div>
    <p className="gallery-editor-hint">{selected.length ? "助手会按这次问题和资料选用推荐技能。" : "未指定技能，由助手根据问题自行选择。"}</p>
    {selected.length > 0 && <ul className="gallery-editor-chips" aria-label="已选技能">{selected.map(name => {
      const skill = catalog?.find(item => item.name === name);
      const title = skillLabel(name, skill);
      return <li key={name}><button type="button" aria-label={"移除技能「" + title + "」"} onClick={() => {
        onChange(selected.filter(item => item !== name));
        toggle.current?.focus();
      }}><span>{title}{catalog && !skill && <small> · 暂不可用</small>}</span><X size={13} aria-hidden="true"/></button></li>;
    })}</ul>}
    <div id={id + "-picker"} hidden={!open} className="gallery-editor-picker">
      {failed && <div className="gallery-editor-retry">
        <p role="alert">没能读取共享技能，仍可保留现有选择并保存。</p>
        <button type="button" onClick={() => void load()}>重新读取</button>
      </div>}
      {!catalog && !failed && <p role="status">正在读取共享技能…</p>}
      {catalog?.length === 0 && <p role="status">当前没有可用的共享技能。</p>}
      {catalog && catalog.length > 0 && <>
          <input type="search" aria-label="搜索共享技能" value={query} placeholder="按名称或用途搜索技能"
            onChange={event => setQuery(event.currentTarget.value)}/>
          {matches?.length ? <ul className="gallery-editor-options" aria-label="可选技能">{matches.map(skill => {
            const title = skillLabel(skill.name, skill);
            const description = skill.description || skillPurpose(skill.name);
            return <li key={skill.name}><label>
              <input type="checkbox" aria-label={title} checked={selected.includes(skill.name)} onChange={event =>
                onChange(event.currentTarget.checked ? [...selected, skill.name] : selected.filter(name => name !== skill.name))}/>
              <span>{title}{description && <small>{description}</small>}</span>
            </label></li>;
          })}</ul> : <p role="status">没有匹配的技能。</p>}
        </>}
    </div>
  </section>;
}

const titles = {edit: "编辑视角", new: "新建视角", copy: "复制视角", reset: "恢复默认视角"};

export function GalleryEditorDialog(props: EditorProps) {
  return <Editor key={props.mode + ":" + props.lens.id} {...props}/>;
}

function Editor(props: EditorProps) {
  const {mode, onSaved, onDelete, onClose, returnFocus} = props;
  const id = useId();
  // Keep the opening snapshot so the preference store can detect concurrent edits.
  const [{original, initial, wasFeatured}] = useState(() => ({
    original: props.lens, initial: initialFields(props), wasFeatured: mode !== "copy" && props.initialFeatured,
  }));
  const [fields, setFields] = useState(initial);
  const [featured, setFeatured] = useState(wasFeatured);
  const [confirmation, setConfirmation] = useState<"delete" | "discard" | null>(null);
  const [error, setError] = useState("");
  const [restored, setRestored] = useState(mode === "reset");
  const [touched, setTouched] = useState({name: false, prompt: false});
  const composing = useRef(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const continueButton = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const creating = mode === "copy" || mode === "new";
  const builtin = original.id === original.baseId;
  const customized = builtin && JSON.stringify(lensFields(original)) !== JSON.stringify(defaultFields(original.baseId));
  const baseline = mode === "reset" ? lensFields(original) : initial;
  const dirty = featured !== wasFeatured || JSON.stringify(fields) !== JSON.stringify(baseline);
  const promptLength = Array.from(fields.prompt.trim()).length;
  const valid = Boolean(fields.name.trim() && promptLength > 0 && promptLength <= 2000);

  useLayoutEffect(() => {
    if (confirmation) continueButton.current?.focus();
    else if (previousFocus.current) {
      const target = previousFocus.current.isConnected ? previousFocus.current : nameInput.current;
      target?.focus();
      previousFocus.current = null;
    }
  }, [confirmation]);

  function update<K extends keyof LensFields>(key: K, value: LensFields[K]) {
    setFields(current => ({...current, [key]: value}));
    setRestored(false);
    setError("");
  }

  function confirm(action: "discard" | "delete") {
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : nameInput.current;
    setError("");
    setConfirmation(action);
  }

  function close() {
    if (composing.current) return;
    if (confirmation) setConfirmation(null);
    else if (dirty) confirm("discard");
    else onClose();
  }

  function save() {
    if (!valid || confirmation || composing.current) return;
    const clean = {...fields, name: fields.name.trim(), description: fields.description.trim(), prompt: fields.prompt.trim()};
    const changeFeatured = creating ? (featured ? true : undefined) : (featured !== wasFeatured ? featured : undefined);
    let savedId: string;
    try { savedId = saveLens(original, clean, creating, changeFeatured); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); return; }
    onSaved(savedId, clean, featured);
  }

  function remove() {
    if (builtin || creating || confirmation !== "delete") return;
    try { deleteLensCopy(original); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); return; }
    onDelete(original.id);
  }

  return <QuestionDialog title={titles[mode]} onClose={close} returnFocus={returnFocus} footer={<>
    {error && <p className="gallery-editor-error" role="alert">{error}</p>}
    {confirmation ? <>
      <button type="button" ref={continueButton} onClick={() => setConfirmation(null)}>继续编辑</button>
      <button type="button" className="gallery-editor-danger" onClick={confirmation === "delete" ? remove : onClose}>
        {confirmation === "delete" ? "确认删除" : "放弃修改"}</button>
    </> : <>
      {mode === "edit" && customized && <button type="button" className="gallery-editor-secondary" onClick={() => {
        setFields(defaultFields(original.baseId)); setRestored(true); setError("");
      }}>恢复默认</button>}
      {mode === "edit" && !builtin && <button type="button" className="gallery-editor-secondary gallery-editor-danger" onClick={() => confirm("delete")}>删除视角</button>}
      <button type="button" onClick={close}>取消</button>
      <button type="button" className="insights-primary" disabled={!valid} onClick={save} aria-keyshortcuts="Control+Enter Meta+Enter">保存</button>
    </>}
  </>}>
    {confirmation && <p className="gallery-editor-confirm" role="alert">{confirmation === "delete"
      ? "删除「" + original.name + "」？删除后无法找回。" : "有尚未保存的修改，要放弃吗？"}</p>}
    <div className="gallery-editor-fields" hidden={!!confirmation}
      onCompositionStartCapture={() => { composing.current = true; }} onCompositionEndCapture={() => { composing.current = false; }}
      onKeyDown={event => {
        if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
        event.preventDefault(); event.stopPropagation(); save();
      }}>
      {restored ? <p className="gallery-editor-hint" role="status">已填入默认内容，保存后生效。</p>
        : mode === "edit" && customized && <p className="gallery-editor-hint">这是你调整过的内置视角，可随时恢复默认。</p>}
      <div className="gallery-editor-field">
        <label htmlFor={id + "-name"}>视角名称</label>
        <input id={id + "-name"} ref={nameInput} data-dialog-focus required value={fields.name} placeholder="例如：本周复盘"
          aria-invalid={touched.name && !fields.name.trim()} aria-describedby={touched.name && !fields.name.trim() ? id + "-missing-name" : undefined}
          onChange={event => update("name", event.currentTarget.value)} onBlur={() => setTouched(current => ({...current, name: true}))}/>
        {touched.name && !fields.name.trim() && <small id={id + "-missing-name"} className="gallery-editor-invalid">请填写视角名称。</small>}
      </div>
      <fieldset className="gallery-editor-categories"><legend>所属分类</legend>
        <div>{categories.filter(item => item.id !== "featured").map(item => <label className={"gallery-" + item.id} key={item.id}>
          <input type="radio" name={id + "-category"} checked={fields.category === item.id} onChange={() => update("category", item.id)}/>
          <span>{item.name}</span>
        </label>)}</div>
      </fieldset>
      <div className="gallery-editor-field">
        <label htmlFor={id + "-description"}>一句话说明 <small>可选</small></label>
        <textarea id={id + "-description"} rows={2} value={fields.description} placeholder="这个视角适合什么时候用？"
          onChange={event => update("description", event.currentTarget.value)}/>
      </div>
      <div className="gallery-editor-field">
        <label htmlFor={id + "-prompt"}>开场问题</label>
        <textarea id={id + "-prompt"} rows={3} required value={fields.prompt} placeholder="写下你想问助手的问题"
          aria-invalid={promptLength > 2000 || (touched.prompt && !promptLength)} aria-describedby={id + "-prompt-hint"}
          onChange={event => update("prompt", event.currentTarget.value)} onBlur={() => setTouched(current => ({...current, prompt: true}))}/>
        <div id={id + "-prompt-hint"} className="gallery-editor-prompt-hint">
          {promptLength > 2000 ? <small className="gallery-editor-invalid">开场问题超过 2000 字，请缩短后保存。</small>
            : touched.prompt && !promptLength ? <small className="gallery-editor-invalid">请填写开场问题。</small>
            : <small>点击卡片时，会用这句原话向 Axis 助手提问。</small>}
          {promptLength >= 1800 && <small>{promptLength} / 2000</small>}
        </div>
      </div>
      <SkillPicker selected={fields.recommendedSkills} onChange={value => update("recommendedSkills", value)}/>
      <label className="gallery-editor-featured"><input type="checkbox" checked={featured} onChange={event => {
        setFeatured(event.currentTarget.checked); setError("");
      }}/>显示在首页「精选」中</label>
    </div>
  </QuestionDialog>;
}
