import { useMemo, useSyncExternalStore } from "react";
import { categories, lenses, type CatalogLens } from "./InsightGalleryHome.catalog";
import { subscribeUserProfileStorage, userProfileStorage } from "./UserProfileStorage";

export type LensFields = {
  name: string;
  category: CatalogLens["category"];
  description: string;
  prompt: string;
  recommendedSkills: readonly string[];
};
export type GalleryLens = CatalogLens & LensFields & { baseId: string };
type SavedLens = LensFields & { id: string; baseId: string };
type Preferences = { changes: SavedLens[]; featured?: string[] };

const key = "hub.insights.gallery.preferences.v1";
const defaultFeatured = lenses.filter(lens => lens.featured).map(lens => lens.id);
const snapshot = () => {
  try { return userProfileStorage.getItem(key); }
  catch { return ""; }
};
const empty: Preferences = { changes: [] };

function stringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === "string");
}

function parse(raw: string | null): Preferences {
  if (raw === null) return empty;
  let value: Preferences;
  try { value = JSON.parse(raw) as Preferences; }
  catch { throw Error("视角设置暂时无法读取。"); }
  if (!value || !Array.isArray(value.changes) || !value.changes.every(lens => lens &&
      typeof lens.id === "string" && typeof lens.baseId === "string" && typeof lens.name === "string" &&
      categories.some(category => category.id !== "featured" && category.id === lens.category) &&
      typeof lens.description === "string" && typeof lens.prompt === "string" && stringList(lens.recommendedSkills)) ||
      (value.featured !== undefined && !stringList(value.featured))) throw Error("视角设置暂时无法读取。");
  return value;
}

function resolve(prefs: Preferences) {
  const all: GalleryLens[] = lenses.map(lens => {
    const edit = prefs.changes.find(item => item.id === lens.id && item.baseId === lens.id);
    return { ...lens, baseId: lens.id, recommendedSkills: lens.recommendedSkills ?? [], ...(edit && lensFields(edit)) };
  });
  for (const copy of prefs.changes) {
    if (copy.id === copy.baseId || all.some(item => item.id === copy.id)) continue;
    const template = lenses.find(lens => lens.id === copy.baseId) ?? lenses.find(lens => lens.category === copy.category);
    if (template) all.push({ ...template, ...lensFields(copy), baseId: copy.baseId, id: copy.id });
  }
  const featured = [...new Set(prefs.featured ?? defaultFeatured)].filter(id => all.some(lens => lens.id === id));
  return { all, featured };
}

export function useGalleryPreferences() {
  const raw = useSyncExternalStore(subscribeUserProfileStorage, snapshot);
  return useMemo(() => {
    try { return { ...resolve(parse(raw)), error: "" }; }
    catch { return { ...resolve(empty), error: "暂时无法读取你的视角设置，当前显示内置视角。" }; }
  }, [raw]);
}

export function lensFields(lens: LensFields): LensFields {
  return { name: lens.name, category: lens.category, description: lens.description, prompt: lens.prompt, recommendedSkills: lens.recommendedSkills };
}

export function defaultFields(baseId: string): LensFields {
  const base = lenses.find(lens => lens.id === baseId)!;
  return lensFields({ ...base, recommendedSkills: base.recommendedSkills ?? [] });
}

function save(prefs: Preferences) {
  if (!prefs.changes.length && prefs.featured === undefined) userProfileStorage.removeItem(key);
  else userProfileStorage.setItem(key, JSON.stringify(prefs));
}

function currentPrefs(original: GalleryLens) {
  const prefs = parse(snapshot());
  const current = resolve(prefs).all.find(lens => lens.id === original.id);
  if (!current || JSON.stringify(lensFields(current)) !== JSON.stringify(lensFields(original))) {
    throw Error("这个视角刚刚改过，请重新打开后再编辑。");
  }
  return prefs;
}

export function saveLens(original: GalleryLens, fields: LensFields, copy: boolean, featuredChange?: boolean) {
  const prefs = copy ? parse(snapshot()) : currentPrefs(original);
  const id = copy ? "custom-" + crypto.randomUUID() : original.id;
  const edit = { name: fields.name.trim(), category: fields.category, description: fields.description.trim(), prompt: fields.prompt.trim(),
    recommendedSkills: [...new Set(fields.recommendedSkills)] };
  if (!edit.name || !edit.prompt) throw Error("请填写视角名称和开场问题。");
  if (Array.from(edit.prompt).length > 2000) throw Error("开场问题最多可以写 2000 个字。");
  const changes = prefs.changes.filter(item => item.id !== id);
  if (id !== original.baseId || JSON.stringify(edit) !== JSON.stringify(defaultFields(original.baseId))) {
    changes.push({ id, baseId: original.baseId, ...edit });
  }
  let featured = prefs.featured;
  if (featuredChange !== undefined) {
    const { featured: order } = resolve(prefs);
    if (featuredChange && !order.includes(id)) order.push(id);
    featured = featuredOrder(featuredChange ? order : order.filter(item => item !== id));
  }
  save({ changes, featured });
  return id;
}

export function deleteLensCopy(original: GalleryLens) {
  if (original.id === original.baseId) return;
  const prefs = currentPrefs(original);
  save({ changes: prefs.changes.filter(lens => lens.id !== original.id),
    featured: prefs.featured && featuredOrder(prefs.featured.filter(id => id !== original.id)) });
}

function featuredOrder(order: string[]) {
  return JSON.stringify(order) === JSON.stringify(defaultFeatured) ? undefined : order;
}

export function saveFeatured(previous: readonly string[], order: readonly string[]) {
  const prefs = parse(snapshot());
  const { all, featured } = resolve(prefs);
  if (JSON.stringify(previous) !== JSON.stringify(featured)) throw Error("精选刚刚改过，请重新打开后再调整。");
  const next = [...new Set(order)].filter(id => all.some(lens => lens.id === id));
  save({ ...prefs, featured: featuredOrder(next) });
}

// The home page's featured list has no bearing on automatic discovery.
export function readObservationLenses(): LensFields[] {
  try {
    const { changes } = parse(snapshot());
    const builtins = resolve(empty).all;
    const builtinIds = new Set(builtins.map(lens => lens.id));
    const templateCategories = new Set(builtins.map(lens => lens.category));
    const configured = new Map<string, LensFields>();
    for (const lens of changes) {
      if (configured.has(lens.id)) continue;
      // Match a built-in edit or a copy with a surviving template, as the gallery does.
      if (builtinIds.has(lens.id) !== (lens.id === lens.baseId)) continue;
      if (builtinIds.has(lens.baseId) || templateCategories.has(lens.category)) configured.set(lens.id, lens);
    }
    for (const lens of builtins) {
      if (!configured.has(lens.id)) configured.set(lens.id, lens);
    }
    return [...configured.values()];
  } catch {
    // An unreadable optional preference must not block a real change batch.
    return [];
  }
}
