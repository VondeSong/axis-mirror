import { Bookmark, Check, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { smartCollectionSourceLabel, type SmartCollection } from "./SmartCollections";
import type { LibrarySummary } from "./SearchTypes";

export function SearchDensitySegment({
  compact,
  onChange,
}: {
  compact: boolean;
  onChange: (compact: boolean) => void;
}) {
  return (
    <div className="search-density-segment" role="group" aria-label="列表密度">
      <button
        type="button"
        className={compact ? "active" : ""}
        aria-pressed={compact}
        onClick={() => onChange(true)}
      >
        紧凑
      </button>
      <button
        type="button"
        className={!compact ? "active" : ""}
        aria-pressed={!compact}
        onClick={() => onChange(false)}
      >
        详情
      </button>
    </div>
  );
}

function summarizeSmartCollection(
  collection: SmartCollection,
  libraryNameById: ReadonlyMap<string, string>,
): string {
  const parts = [collection.query ? `“${collection.query}”` : "无关键词"];
  parts.push(smartCollectionSourceLabel(collection.sourceFilters));
  if (collection.dateFilter !== "any") parts.push(`近 ${collection.dateFilter} 天`);
  if (collection.folderLabel) parts.push(collection.folderLabel);
  if (collection.libraryIds !== null) {
    const names = collection.libraryIds.flatMap((id) => libraryNameById.get(id) ?? []);
    parts.push(names.length === 1 ? names[0] : `${names.length || collection.libraryIds.length} 个资料库`);
  }
  return parts.join(" · ");
}

export function SearchSmartCollectionsBar({
  smartCollections,
  activeSmartCollectionId,
  canSave,
  defaultDraftName,
  spaces,
  onApply,
  onClearActive,
  onCreate,
}: {
  smartCollections: SmartCollection[];
  activeSmartCollectionId: string;
  canSave: boolean;
  defaultDraftName: string;
  spaces: LibrarySummary[];
  onApply: (collection: SmartCollection) => void;
  onClearActive?: () => void;
  onCreate: (name: string) => boolean;
}) {
  const [creating, setCreating] = useState(false);
  const [draftName, setDraftName] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const libraryNameById = new Map(spaces.map((space) => [space.id, space.name]));

  useEffect(() => {
    if (creating) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [creating]);

  useEffect(() => {
    if (!canSave && creating) setCreating(false);
  }, [canSave, creating]);

  const openCreator = () => {
    setDraftName(defaultDraftName.trim().slice(0, 18));
    setCreating(true);
  };

  const submit = () => {
    const trimmed = draftName.trim();
    if (!trimmed) return;
    if (onCreate(trimmed)) {
      setDraftName("");
      setCreating(false);
    }
  };

  return (
    <div className="search-smart-collections-bar" role="region" aria-label="智能集合">
      <span className="search-smart-label">智能集合：</span>
      <div className="search-smart-list">
        {smartCollections.map((collection) => {
          const active = activeSmartCollectionId === collection.id;
          return (
            <button
              key={collection.id}
              type="button"
              className={`search-smart-chip${active ? " active" : ""}`}
              aria-pressed={active}
              title={active && onClearActive ? `点击退出智能集合：${collection.name}` : `应用智能集合：${summarizeSmartCollection(collection, libraryNameById)}`}
              onClick={() => (active && onClearActive ? onClearActive() : onApply(collection))}
            >
              <Bookmark size={11} aria-hidden="true" />
              <span>{collection.name}</span>
              {active && onClearActive && <X size={10} className="search-smart-chip-clear" aria-hidden="true" />}
            </button>
          );
        })}
        {smartCollections.length === 0 && !canSave && (
          <span className="search-smart-empty">搜索或筛选后可存为智能集合</span>
        )}
        {canSave && !activeSmartCollectionId && (
          creating ? (
            <span
              className="search-smart-create-inline"
              data-hub-keyboard-scope="search-smart-create"
              data-keyboard-open="true"
            >
              <input
                ref={inputRef}
                type="text"
                value={draftName}
                aria-label="智能集合名称"
                placeholder="集合名称…"
                onChange={(event) => setDraftName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    event.stopPropagation();
                    submit();
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    setCreating(false);
                  }
                }}
              />
              <button
                type="button"
                className="search-smart-inline-btn confirm"
                aria-label="保存智能集合"
                title="保存智能集合"
                disabled={!draftName.trim()}
                onClick={submit}
              >
                <Check size={12} />
              </button>
              <button
                type="button"
                className="search-smart-inline-btn"
                aria-label="取消保存智能集合"
                title="取消"
                onClick={() => setCreating(false)}
              >
                <X size={12} />
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="search-smart-save-trigger"
              title="将当前搜索与筛选条件保存为智能集合"
              onClick={openCreator}
            >
              <Plus size={12} aria-hidden="true" />
              <span>存为智能集合</span>
            </button>
          )
        )}
      </div>
    </div>
  );
}
