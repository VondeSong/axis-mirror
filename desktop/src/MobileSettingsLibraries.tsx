import { ChevronRight, Plus } from "lucide-react";
import type { ReactNode } from "react";
import type { IndexStatus } from "./IndexStatusTypes";
import { libraryRuntimeLabel, type LibraryRuntime } from "./LibraryManagement";
import { providerName, providerUnavailableLabel } from "./ProviderLabels";
import type { LibrarySummary } from "./SearchTypes";
import { librarySyncState, type SyncHealthTone } from "./SyncHealthPresentation";

export function mobileLibraryStatus(
  space: LibrarySummary,
  indexStatus: IndexStatus | null,
  runtime?: LibraryRuntime,
): { label: string; tone: SyncHealthTone } {
  if (runtime && ["paused", "pausing", "cancelled", "removing", "removed"].includes(runtime.state)) {
    return { label: libraryRuntimeLabel(runtime), tone: "waiting" };
  }
  const health = indexStatus?.libraryHealth?.find(item => item.libraryId === space.id);
  if (health) return librarySyncState(health, space.connected);
  if (runtime?.activeOperations) return { label: libraryRuntimeLabel(runtime), tone: "working" };
  if (runtime?.state === "failed") return { label: "同步失败", tone: "failed" };
  return space.connected
    ? { label: "连接可用", tone: "healthy" }
    : { label: providerUnavailableLabel(space.provider), tone: "offline" };
}

type Props = {
  spaces: LibrarySummary[];
  indexStatus: IndexStatus | null;
  libraryRuntime?: Record<string, LibraryRuntime>;
  renderLibraryIcon: (space: LibrarySummary) => ReactNode;
  onOpen: (id: string) => void;
  onAdd: () => void;
};

export function MobileSettingsLibraries({ spaces, indexStatus, libraryRuntime, renderLibraryIcon, onOpen, onAdd }: Props) {
  return <>
    <section className="mobile-settings-section" aria-label="已连接资料库">
      <h3>已连接资料库</h3>
      <div className="mobile-settings-group">
        {spaces.map(space => {
          const status = mobileLibraryStatus(space, indexStatus, libraryRuntime?.[space.id]);
          return <button type="button" className="mobile-settings-row mobile-settings-library-row" key={space.id} onClick={() => onOpen(space.id)}>
            <span className="mobile-settings-row-icon">{renderLibraryIcon(space)}</span>
            <span className="mobile-settings-row-copy">
              <strong>{space.name}</strong>
              <small>{providerName(space.provider)} · 本地 {space.documentCount} {space.provider === "dida365" ? "项" : "篇"}</small>
            </span>
            <small className="mobile-library-status mobile-status-chip" data-tone={status.tone}>{status.label}</small>
            <ChevronRight size={16} aria-hidden="true" />
          </button>;
        })}
        {spaces.length === 0 && <p className="mobile-settings-note">尚未添加资料库。</p>}
      </div>
    </section>
    <div className="mobile-settings-group">
      <button type="button" className="mobile-settings-row mobile-settings-add" onClick={onAdd}>
        <span className="mobile-settings-row-icon"><Plus size={17} aria-hidden="true" /></span>
        <span className="mobile-settings-row-copy"><strong>添加资料库</strong><small>选择来源</small></span>
        <ChevronRight size={16} aria-hidden="true" />
      </button>
    </div>
  </>;
}
