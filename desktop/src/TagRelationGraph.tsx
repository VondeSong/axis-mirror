import type { CSSProperties } from "react";
import type { SidebarTagSummary } from "./DesktopSidebar";
import type { TagTaxonomySummary } from "./TagTaxonomy";

type GraphSatellite = {
  id: string;
  name: string;
  count?: number;
  color: string;
  relationLabel: string;
  formal: boolean;
  target: SidebarTagSummary;
};

// Precomputed clean radial slots (percentage coordinates in 760x360 stage) avoiding center card overlap.
const RADIAL_SLOTS: Array<{ x: number; y: number }> = [
  { x: 18, y: 22 },
  { x: 82, y: 22 },
  { x: 14, y: 52 },
  { x: 86, y: 52 },
  { x: 20, y: 81 },
  { x: 80, y: 81 },
  { x: 50, y: 12 },
  { x: 50, y: 89 },
];

export function TagRelationGraph({
  tag,
  color,
  description,
  groupLabel,
  libraryCount,
  lastUpdatedLabel,
  taxonomy,
  relatedTags,
  allTags,
  onSelectTag,
}: {
  tag: SidebarTagSummary;
  color: string;
  description: string;
  groupLabel: string;
  libraryCount: number;
  lastUpdatedLabel: string;
  taxonomy?: TagTaxonomySummary | null;
  relatedTags: Array<SidebarTagSummary & { color: string }>;
  allTags?: SidebarTagSummary[];
  onSelectTag?: (tag: SidebarTagSummary) => void;
}) {
  const resolveSummary = (rawName: string): SidebarTagSummary => {
    const normalized = rawName.trim().toLocaleLowerCase();
    const hit = allTags?.find((item) => item.normalizedName === normalized || item.name === rawName);
    return hit ?? { name: rawName, normalizedName: normalized, count: 0 };
  };

  const satellites: GraphSatellite[] = [];
  const seen = new Set<string>([tag.normalizedName]);

  const pushFormal = (names: string[] | undefined, relationLabel: string, tone: string) => {
    for (const raw of names ?? []) {
      const target = resolveSummary(raw);
      if (!target.normalizedName || seen.has(target.normalizedName) || satellites.length >= RADIAL_SLOTS.length) continue;
      seen.add(target.normalizedName);
      satellites.push({
        id: `formal:${relationLabel}:${target.normalizedName}`,
        name: target.name,
        count: target.count > 0 ? target.count : undefined,
        color: tone,
        relationLabel,
        formal: true,
        target,
      });
    }
  };

  pushFormal(taxonomy?.parents, "上位父标签", "#007AFF");
  pushFormal(taxonomy?.children, "下位子标签", "#1E8E5A");
  pushFormal([...(taxonomy?.aliases ?? []), ...(taxonomy?.mergedSources ?? [])], "同义归并", "#6366F1");

  for (const rel of relatedTags) {
    if (seen.has(rel.normalizedName) || satellites.length >= RADIAL_SLOTS.length) continue;
    seen.add(rel.normalizedName);
    satellites.push({
      id: `co:${rel.normalizedName}`,
      name: rel.name,
      count: rel.count,
      color: rel.color || "#64748B",
      relationLabel: `共现 ${rel.count}`,
      formal: false,
      target: rel,
    });
  }

  return (
    <section className="tag-relation-graph-card" aria-label={`#${tag.name} 关系图谱`}>
      <header className="tag-relation-graph-head">
        <div>
          <strong>主题关系网络</strong>
          <small>展示真实分类上下位、同义归并与跨文档共现标签，点击节点可切换中心标签</small>
        </div>
        <span className="tag-relation-graph-legend">
          <span><i className="formal" />正式层级/归并</span>
          <span><i className="cooccur" />文档共现</span>
        </span>
      </header>

      {satellites.length === 0 ? (
        <div className="tag-relation-graph-empty" role="status">
          <strong>#{tag.name} 暂无已确认的上下位或共现关联标签</strong>
          <span>可在下方关系治理列表中审阅候选关系，或点击上方「交给标签助手」梳理潜在关联。</span>
        </div>
      ) : (
        <div className="tag-relation-graph-stage">
          <svg className="tag-relation-graph-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {satellites.map((node, index) => {
              const slot = RADIAL_SLOTS[index];
              return (
                <line
                  key={node.id}
                  x1={50}
                  y1={50}
                  x2={slot.x}
                  y2={slot.y}
                  className={node.formal ? "formal-edge" : "cooccur-edge"}
                />
              );
            })}
          </svg>

          <article className="tag-graph-center-card" style={{ "--tag-color": color } as CSSProperties}>
            <div className="tag-graph-center-top">
              <span className="tag-graph-center-name">
                <i className="tag-overview-dot" aria-hidden="true" />
                <strong>#{tag.name}</strong>
              </span>
              <span className="tag-graph-center-count">{tag.count} 篇</span>
            </div>
            <p className="tag-graph-center-desc">
              {description.trim() || "尚未填写主题说明，可在上方标签属性区补充边界定义。"}
            </p>
            <div className="tag-graph-center-foot">
              <span>{groupLabel}</span>
              <span>跨 {libraryCount} 库 · {lastUpdatedLabel}</span>
            </div>
          </article>

          {satellites.map((node, index) => {
            const slot = RADIAL_SLOTS[index];
            const midX = (50 + slot.x) / 2;
            const midY = (50 + slot.y) / 2;
            return (
              <div key={node.id} className="tag-graph-satellite-group">
                <span
                  className={`tag-graph-edge-pill${node.formal ? " formal" : ""}`}
                  style={{ left: `${midX}%`, top: `${midY}%` }}
                >
                  {node.relationLabel}
                </span>
                <button
                  type="button"
                  className={`tag-graph-node${node.formal ? " formal" : ""}`}
                  style={{ left: `${slot.x}%`, top: `${slot.y}%`, "--tag-color": node.color } as CSSProperties}
                  title={`切换到 #${node.name}（${node.relationLabel}）`}
                  onClick={() => onSelectTag?.(node.target)}
                >
                  <i className="tag-overview-dot" aria-hidden="true" />
                  <span>#{node.name}</span>
                  {typeof node.count === "number" && <small>{node.count}</small>}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
