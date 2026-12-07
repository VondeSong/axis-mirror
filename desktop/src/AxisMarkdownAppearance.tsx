import { useState, type CSSProperties } from "react";
import { Check, RotateCcw } from "lucide-react";

const fonts = [
  { id: "default", sample: "Aa", label: "默认", family: "inherit" },
  { id: "serif", sample: "Ss", label: "衬线", family: 'Georgia, "Noto Serif CJK SC", SimSun, serif' },
  { id: "mono", sample: "00", label: "等宽", family: 'Consolas, "Sarasa Mono SC", monospace' },
  { id: "kai", sample: "Rr", label: "楷体", family: 'KaiTi, STKaiti, "Kaiti SC", cursive' },
] as const;
const colors = {
  background: { label: "背景", options: ["#95a2af", "#b6aba3", "#a2b3a6", "#969db4", "#363b44"] },
  paper: { label: "文档颜色", options: ["#ffffff", "#fff8e8", "#eaf1ee", "#eef1f6", "#22252a"] },
  ink: { label: "文本颜色", options: ["#232528", "#373d45", "#614731", "#20457a", "#f3f4f6"] },
} as const;
type ColorKind = keyof typeof colors;
const dividers = [{ id: "solid", name: "线" }, { id: "dashed", name: "虚线" }, { id: "dotted", name: "点线" }] as const;
export type MarkdownAppearance = {
  font: typeof fonts[number]["id"];
  divider: typeof dividers[number]["id"];
  wide: boolean;
} & Record<ColorKind, string>;
const defaults: MarkdownAppearance = { font: "default", divider: "solid", wide: false, paper: "", ink: "", background: "" };
const storageKey = "axis.markdown.appearance.v1";

export function useMarkdownAppearance() {
  const [appearance, setAppearance] = useState<MarkdownAppearance>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
      const result = { ...defaults };
      if (fonts.some(f => f.id === saved.font)) result.font = saved.font;
      if (dividers.some(d => d.id === saved.divider)) result.divider = saved.divider;
      result.wide = saved.wide === true;
      for (const key of Object.keys(colors) as ColorKind[]) {
        if (typeof saved[key] === "string" && /^#[\da-f]{6}$/i.test(saved[key])) result[key] = saved[key];
      }
      if (result.ink.toLowerCase() === "#555c67") result.ink = "";
      return result;
    } catch { return defaults; }
  });
  function update(next: MarkdownAppearance) {
    setAppearance(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Available for this window. */ }
  }
  return [appearance, update] as const;
}

export function appearanceStyle(value: MarkdownAppearance): CSSProperties {
  return {
    "--axis-md-font": fonts.find(font => font.id === value.font)!.family,
    "--axis-md-divider": value.divider,
    "--axis-md-paper": value.paper || undefined,
    "--axis-md-background": value.background || undefined,
    "--axis-md-ink": value.ink || undefined,
  } as CSSProperties;
}

export function MarkdownAppearancePanel({ value, onChange, title }: {
  value: MarkdownAppearance; onChange: (value: MarkdownAppearance) => void; title?: string;
}) {
  const [palette, setPalette] = useState<ColorKind | null>(null);
  return <>
    <div className="axis-md-style-preview" aria-label="样式预览">
      <div className="axis-md-style-sheet">{title || "我的自定义样式"}</div>
    </div>
    <div className="axis-md-style-reset"><button type="button" onClick={() => { onChange(defaults); setPalette(null); }}>
      <RotateCcw aria-hidden="true" />恢复默认样式</button></div>
    <section className="axis-md-appearance-section"><h3>颜色</h3>
      {(Object.keys(colors) as ColorKind[]).map(kind => <div key={kind}>
        <button type="button" className="axis-md-preference-row" aria-expanded={palette === kind}
          onClick={() => setPalette(palette === kind ? null : kind)}>
          {colors[kind].label}<span className={"axis-md-color-chip " + kind} style={{ background: value[kind] || undefined }} />
        </button>
        {palette === kind && <div className="axis-md-palette" role="group" aria-label={colors[kind].label}>
          {["", ...colors[kind].options].map((color, i) => <button type="button" key={color}
            style={color ? { background: color } : undefined} aria-label={color || "跟随主题"} title={color || "跟随主题"}
            aria-pressed={value[kind] === color} onClick={() => { onChange({ ...value, [kind]: color }); setPalette(null); }}>
            {value[kind] === color && <Check aria-hidden="true" />}{!i && value[kind] !== color && "A"}
          </button>)}
        </div>}
      </div>)}
    </section>
    <section className="axis-md-appearance-section"><h3>分隔符样式</h3>
      <div className="axis-md-pill-options">{dividers.map(d => <button type="button" key={d.id}
        aria-label={d.name} title={d.name} aria-pressed={value.divider === d.id}
        onClick={() => onChange({ ...value, divider: d.id })}><i style={{ borderTopStyle: d.id }} />
        {value.divider === d.id && d.name}</button>)}</div>
    </section>
    <section className="axis-md-appearance-section"><h3>字体</h3>
      <div className="axis-md-pill-options">{fonts.map(f => <button type="button" key={f.id}
        style={{ fontFamily: f.family }} aria-label={f.label + "字体"} title={f.label + "字体"}
        aria-pressed={value.font === f.id} onClick={() => onChange({ ...value, font: f.id })}>
        {f.sample}{value.font === f.id && " " + f.label}</button>)}</div>
    </section>
    <section className="axis-md-appearance-section"><h3>高级</h3>
      <button type="button" role="switch" aria-checked={value.wide} className="axis-md-preference-row"
        onClick={() => onChange({ ...value, wide: !value.wide })}>宽页<span className="axis-md-switch" /></button>
    </section>
  </>;
}
