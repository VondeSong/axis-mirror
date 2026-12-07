import { CircleCheck, FileText, Quote, Star } from "lucide-react";
import type { LibrarySummary } from "./SearchTypes";
import { favoriteSourceColor, type DesktopFavoriteKind } from "./PageFavorites";

export function FavoritesSidebar({
  favoriteFilter,
  onFavoriteFilterChange,
  allCount,
  pageCount,
  snippetCount,
  taskCount = 0,
  totalFavoriteCount,
  libraries,
  selectedGlobalLibraryIds,
  selectedNavLibraryId,
  onSelectNavLibraryId,
  libraryCounts,
}: {
  favoriteFilter: DesktopFavoriteKind;
  onFavoriteFilterChange?: (filter: DesktopFavoriteKind) => void;
  allCount: number;
  pageCount: number;
  snippetCount: number;
  taskCount?: number;
  totalFavoriteCount: number;
  libraries: LibrarySummary[];
  selectedGlobalLibraryIds: string[] | null;
  selectedNavLibraryId: string;
  onSelectNavLibraryId: (libraryId: string) => void;
  libraryCounts: ReadonlyMap<string, number>;
}) {
  const kindItems: Array<{
    id: DesktopFavoriteKind;
    label: string;
    count: number;
    toneClass: string;
    icon: typeof Star;
  }> = [
    { id: "all", label: "全部收藏", count: allCount, toneClass: "tone-blue", icon: Star },
    { id: "page", label: "页面", count: pageCount, toneClass: "tone-indigo", icon: FileText },
    { id: "snippet", label: "片段", count: snippetCount, toneClass: "tone-teal", icon: Quote },
    { id: "task", label: "任务", count: taskCount, toneClass: "tone-amber", icon: CircleCheck },
  ];

  const allowedSet = selectedGlobalLibraryIds ? new Set(selectedGlobalLibraryIds) : null;

  return (
    <aside className="favorites-nav-sidebar" aria-label="收藏导航">
      <div className="favorites-nav-scroll">
        <section className="favorites-nav-group" aria-label="收藏类型">
          <div className="favorites-nav-heading">收藏类型</div>
          <div className="favorites-nav-inset">
            {kindItems.map((item) => {
              const Icon = item.icon;
              const active = favoriteFilter === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`favorites-nav-item${active ? " active" : ""}`}
                  aria-pressed={active}
                  onClick={() => onFavoriteFilterChange?.(item.id)}
                >
                  <span className="favorites-nav-item-main">
                    <span className={`favorites-nav-badge ${item.toneClass}${active ? " active" : ""}`}>
                      <Icon size={12} aria-hidden="true" />
                    </span>
                    <span className="favorites-nav-label">{item.label}</span>
                  </span>
                  <span className="favorites-nav-count">{item.count}</span>
                </button>
              );
            })}
          </div>
        </section>

        {libraries.length > 0 && (
          <section className="favorites-nav-group" aria-label="来源资料库">
            <div className="favorites-nav-heading">来源资料库</div>
            <div className="favorites-nav-inset">
              <button
                type="button"
                className={`favorites-nav-item${selectedNavLibraryId === "all" ? " active" : ""}`}
                aria-pressed={selectedNavLibraryId === "all"}
                onClick={() => onSelectNavLibraryId("all")}
              >
                <span className="favorites-nav-item-main">
                  <span className="favorites-nav-dot" style={{ background: "#8E8E93" }} aria-hidden="true" />
                  <span className="favorites-nav-label">全部来源</span>
                </span>
                <span className="favorites-nav-count">{allCount}</span>
              </button>
              {libraries.map((lib) => {
                const active = selectedNavLibraryId === lib.id;
                const inGlobal = !allowedSet || allowedSet.has(lib.id);
                const count = libraryCounts.get(lib.id) ?? 0;
                return (
                  <button
                    key={lib.id}
                    type="button"
                    className={`favorites-nav-item${active ? " active" : ""}${!inGlobal ? " is-out-of-scope" : ""}`}
                    aria-pressed={active}
                    title={inGlobal ? lib.name : `${lib.name}（未在全局范围选中）`}
                    onClick={() => onSelectNavLibraryId(lib.id)}
                  >
                    <span className="favorites-nav-item-main">
                      <span
                        className="favorites-nav-dot"
                        style={{ background: favoriteSourceColor(lib.provider) }}
                        aria-hidden="true"
                      />
                      <span className="favorites-nav-label">{lib.name}</span>
                    </span>
                    <span className="favorites-nav-count">{count}</span>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>

      <footer className="favorites-nav-footer" title="本地 Profile 收藏配额">
        <span>本地 Profile 配额</span>
        <span className="favorites-nav-quota">{totalFavoriteCount} / 200</span>
      </footer>
    </aside>
  );
}
