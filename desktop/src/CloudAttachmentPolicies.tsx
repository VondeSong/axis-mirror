import {
  useEffect,
  useState } from "react";
import {
  Image,
  Video,
  Paperclip,
  Check,
  BookOpenCheck,
  Bookmark,
  PencilLine,
} from "lucide-react";
import { CustomPageIcon as FileText } from "./CustomPageIcon";
import { SettingsRow, SettingsSegments } from "./SettingsInset";
export type Module = "flashcards" | "reading" | "quick";
export type Selection = {
  image: boolean;
  video: boolean;
  pdf: boolean;
  other: boolean;
  maxMb: number;
};
export type Transfers = Record<
  Module,
  { upload: Selection; download: Selection }
>;
export const moduleNames = {
  flashcards: "闪卡",
  reading: "阅读",
  quick: "速记",
};
const icons = { image: Image, video: Video, pdf: FileText, other: Paperclip };
const names = { image: "图片", video: "视频", pdf: "PDF", other: "其他" };
const modulesInOrder = ["flashcards", "reading", "quick"] as const;
const directions = ["upload", "download"] as const;
const moduleLimits = { flashcards: 250, reading: 100, quick: 20 };
const balancedLimits = { flashcards: 50, reading: 30, quick: 15 };
export function ModuleIcon({ id }: { id: Module }) {
  const Icon =
    id === "flashcards"
      ? BookOpenCheck
      : id === "reading"
        ? Bookmark
        : PencilLine;
  return <Icon size={18} aria-hidden="true" />;
}
function PolicyRow({
  id,
  direction,
  value,
  disabled,
  change,
  inset = false,
}: {
  id: Module;
  direction: "upload" | "download";
  value: Selection;
  disabled: boolean;
  change: (v: Selection) => void;
  inset?: boolean;
}) {
  const [size, setSize] = useState(String(value.maxMb));
  useEffect(() => setSize(String(value.maxMb)), [value.maxMb]);
  const verb = direction === "upload" ? "上传" : "自动下载",
    max = moduleLimits[id];
  return (
    <div className="cloud-policy-row">
      <span className="cloud-policy-name">
        <ModuleIcon id={id} />
        {moduleNames[id]}
      </span>
      <div
        className="cloud-type-options"
        role="group"
        aria-label={`${moduleNames[id]}${verb}类型`}
      >
        {(Object.keys(names) as (keyof typeof names)[]).map((type) => {
          const Icon = icons[type];
          return (
            <label key={type}>
              <input
                type="checkbox"
                checked={value[type]}
                disabled={disabled}
                aria-label={`${moduleNames[id]}${verb}${names[type]}`}
                onChange={(e) => change({ ...value, [type]: e.target.checked })}
              />
              <span>
                {!inset && <Icon size={14} />}
                {names[type]}
                {(!inset || value[type]) && <Check className={value[type] ? "" : "unselected"} size={12} />}
              </span>
            </label>
          );
        })}
      </div>
      <label className="cloud-size-field">
        <span>{inset ? "单文件 ≤" : "单个上限"}</span>
        <span>
          <input
            type="number"
            aria-label={`${moduleNames[id]}${verb}单个附件上限`}
            min={1}
            max={max}
            title={`1–${max} MB`}
            step={1}
            disabled={disabled}
            value={size}
            onChange={(e) => setSize(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
            onBlur={() => {
              const n = Number(size);
              setSize(String(value.maxMb));
              if (Number.isInteger(n) && n >= 1 && n <= max) {
                if (n !== value.maxMb) change({ ...value, maxMb: n });
              }
            }}
          />
          <span>MB</span>
        </span>
      </label>
    </div>
  );
}
export function CloudAttachmentPolicies({
  value,
  modules,
  disabled,
  onChange,
}: {
  value: Transfers;
  modules: Record<Module, boolean>;
  disabled: boolean;
  onChange: (
    id: Module,
    direction: "upload" | "download",
    p: Selection,
  ) => void;
}) {
  return (
    <>
      {directions.map((direction) => (
        <section
          className="cloud-transfer-group"
          key={direction}
          aria-label={direction === "upload" ? "上传到云端" : "下载到本机"}
        >
          <h3>{direction === "upload" ? "上传到云端" : "下载到本机"}</h3>
          <p>
            {direction === "upload"
              ? "正文与记录随同步上传，附件由你选择。"
              : "选择自动下载的附件，未选或超出上限时手动下载。"}
          </p>
          <div className="cloud-policy-rows">
            {modulesInOrder.map((id) => (
              <PolicyRow
                key={id}
                id={id}
                direction={direction}
                value={value[id][direction]}
                disabled={disabled || !modules[id]}
                change={(p) => onChange(id, direction, p)}
              />
            ))}
          </div>
          <p>
            {direction === "upload"
              ? "未上传的附件保留在本机，放宽规则后可补传。"
              : "仅控制本机自动下载，不影响上传或已有文件。"}
          </p>
        </section>
      ))}
    </>
  );
}

const presets = [["balanced", "平衡"], ["full", "全量离线"], ["textOnly", "仅正文"], ["custom", "自定义"]] as const;
type Preset = (typeof presets)[number][0];
const presetCopy = {
  balanced: ["图片与 PDF 自动上下传，视频与其他大文件按需手动下载", "图片、PDF · 单文件上限 50 / 30 / 15 MB"],
  full: ["全部支持类型自动上传并离线下载（遵循单文件硬上限）", "图片、视频、PDF、其他 · 单文件上限 250 / 100 / 20 MB"],
  textOnly: ["仅同步正文、复习记录与状态，已在云端的附件按需下载", "仅正文与记录 · 本机未上传的附件继续保留"],
  custom: ["按模块与传输方向自定义附件类型及单文件上限", ""],
};
const presetSelection = (preset: Exclude<Preset, "custom">, id: Module): Selection => ({
  image: preset !== "textOnly",
  video: preset === "full",
  pdf: preset !== "textOnly",
  other: preset === "full",
  maxMb: preset === "balanced" ? balancedLimits[id] : moduleLimits[id],
});
const sameTypes = (a: Selection, b: Selection) => a.image === b.image && a.video === b.video && a.pdf === b.pdf && a.other === b.other;
const sameSelection = (a: Selection, b: Selection) => sameTypes(a, b) && a.maxMb === b.maxMb;

export function CloudAttachmentPresetSettings({ value, modules, disabled, onApply }: {
  value: Transfers;
  modules: Record<Module, boolean>;
  disabled: boolean;
  onApply: (changes: Partial<Transfers>) => void;
}) {
  const [direction, setDirection] = useState<(typeof directions)[number]>("upload");
  const [editing, setEditing] = useState(false);
  const matchingPreset = (["balanced", "full", "textOnly"] as const).find(preset =>
    modulesInOrder.every(id => {
      const rule = presetSelection(preset, id);
      return directions.every(key => preset === "textOnly" ? sameTypes(value[id][key], rule) : sameSelection(value[id][key], rule));
    }));
  const preset = editing ? "custom" : matchingPreset ?? "custom";
  const choosePreset = (next: Preset) => {
    setEditing(next === "custom");
    if (next === "custom" || next === matchingPreset) return;
    const changes: Partial<Transfers> = {};
    for (const id of modulesInOrder) {
      const rule = presetSelection(next, id);
      if (directions.some(key => !sameSelection(value[id][key], rule))) changes[id] = { upload: rule, download: rule };
    }
    onApply(changes);
  };
  const opposite = direction === "upload" ? "download" : "upload";
  const mirror = () => {
    const changes: Partial<Transfers> = {};
    for (const id of modulesInOrder) {
      if (modules[id] && !sameSelection(value[id][direction], value[id][opposite])) changes[id] = { ...value[id], [opposite]: value[id][direction] };
    }
    onApply(changes);
  };

  return <>
    <SettingsRow title="附件同步方案" detail={presetCopy[preset][0]}>
      <SettingsSegments label="附件同步方案" options={presets} value={preset} disabled={disabled} onChange={choosePreset} />
    </SettingsRow>
    {preset !== "custom"
      ? <p className="settings-inset-status cloud-inset-preset-brief settings-inset-mono">上传与下载：{presetCopy[preset][1]}</p>
      : <div className="settings-inset-drawer cloud-inset-attachments">
        <div className="cloud-inset-drawer-row">
          <div className="settings-inset-controls"><span>配置方向</span>
            <SettingsSegments label="附件传输方向" options={[["upload", "上传到云端"], ["download", "自动下载到本机"]]} value={direction} onChange={setDirection} />
          </div>
          <button type="button" className="settings-inset-link" disabled={disabled || !modulesInOrder.some(id => modules[id])} onClick={mirror}>
            {direction === "upload" ? "同步此规则到下载" : "同步此规则到上传"}
          </button>
        </div>
        <div className="cloud-policy-rows">
          {modulesInOrder.map(id => <PolicyRow key={id + direction} id={id} direction={direction} value={value[id][direction]} inset
            disabled={disabled || !modules[id]} change={selection => onApply({ [id]: { ...value[id], [direction]: selection } })} />)}
        </div>
        <p className="cloud-inset-muted">单文件硬上限：闪卡 250 MB · 阅读 100 MB · 速记 20 MB。其他类型包含音频。未自动上传的附件保留在本机。</p>
      </div>}
  </>;
}
