import { lazy, Suspense, useCallback, useRef, useState } from "react";
import type { ComponentProps } from "react";
import type { BehaviorSettingsSection } from "./BehaviorSettingsSection";
import type { DisplaySettingsSection } from "./DisplaySettingsSection";
import type { IndexMaintenanceSettingsSection } from "./IndexMaintenanceSettingsSection";
import type { ManagedSpacesSection } from "./ManagedSpacesSection";
import { normalizeSettingsCategory, type CanonicalSettingsCategory, type SettingsCategory } from "./SettingsDialog";
import type { SettingsConnectionsSection } from "./SettingsConnectionsSection";
import type { StorageSyncSettingsSection } from "./StorageSyncSettingsSection";
import type { SyncActivityLogsSectionProps } from "./SyncActivityLogsSection";
import { MobileSettingsLibraries } from "./MobileSettingsLibraries";
import { openDidaReadingCleanupSettings } from "./CloudSyncEvents";
import type { MobileSettingsPage } from "./useMobileOverlayHistory";

const LazyBehaviorSettingsSection = lazy(() => import("./BehaviorSettingsSection").then((module) => ({ default: module.BehaviorSettingsSection })));
const LazyDisplaySettingsSection = lazy(() => import("./DisplaySettingsSection").then((module) => ({ default: module.DisplaySettingsSection })));
const LazyIndexMaintenanceSettingsSection = lazy(() => import("./IndexMaintenanceSettingsSection").then((module) => ({ default: module.IndexMaintenanceSettingsSection })));
const LazyManagedSpacesSection = lazy(() => import("./ManagedSpacesSection").then((module) => ({ default: module.ManagedSpacesSection })));
const LazyCodexSuiteSettings = lazy(() => import("./CodexSuiteSettings").then((module) => ({ default: module.CodexSuiteSettings })));
const LazySettingsConnectionsSection = lazy(() => import("./SettingsConnectionsSection").then((module) => ({ default: module.SettingsConnectionsSection })));
const LazyStorageSyncSettingsSection = lazy(() => import("./StorageSyncSettingsSection").then((module) => ({ default: module.StorageSyncSettingsSection })));
const LazyCloudSyncSettingsSection = lazy(() => import("./CloudSyncSettingsSection").then((module) => ({ default: module.CloudSyncSettingsSection })));
const LazyDesktopReadingSourceCleanupSettings = lazy(() => import("./ReadingSourceRecovery").then((module) => ({ default: module.DesktopReadingSourceCleanupSettings })));
const LazySyncActivityLogsSection = lazy(() => import("./SyncActivityLogsSection").then((module) => ({ default: module.SyncActivityLogsSection })));

export type SettingsContentProps = {
  category: SettingsCategory;
  mobilePage?: MobileSettingsPage | null;
  onOpenMobilePage?: (page: MobileSettingsPage) => void;
  onOpenDesktopCategory?: (category: CanonicalSettingsCategory) => void;
  onCloudStatusTone?: (tone: "ok" | "warn" | "idle") => void;
  managedSpaces: ComponentProps<typeof ManagedSpacesSection>;
  storageSync: ComponentProps<typeof StorageSyncSettingsSection>;
  display: ComponentProps<typeof DisplaySettingsSection>;
  behavior: ComponentProps<typeof BehaviorSettingsSection>;
  indexMaintenance: ComponentProps<typeof IndexMaintenanceSettingsSection>;
  connections: ComponentProps<typeof SettingsConnectionsSection>;
  syncLogs?: SyncActivityLogsSectionProps;
};

export function SettingsContent({
  category,
  mobilePage,
  onOpenMobilePage,
  onOpenDesktopCategory,
  onCloudStatusTone,
  managedSpaces,
  storageSync,
  display,
  behavior,
  indexMaintenance,
  connections,
  syncLogs,
}: SettingsContentProps) {
  const activeCategory = normalizeSettingsCategory(category);
  const desktop = !behavior.runtimeCapabilities.mobile;
  const [revealCraftBackup, setRevealCraftBackup] = useState(false);
  const [revealReadingCache, setRevealReadingCache] = useState(false);
  const onCraftBackupRevealed = useCallback(() => setRevealCraftBackup(false), []);
  const onReadingCacheRevealed = useCallback(() => setRevealReadingCache(false), []);
  const visitedCategories = useRef(new Set<CanonicalSettingsCategory>());
  visitedCategories.current.add(activeCategory);
  const visited = visitedCategories.current;
  const mobileLibrary = mobilePage?.library;
  const libraryDetail = mobileLibrary?.kind === "detail" ? mobileLibrary.id : null;
  const mobileLibraryList = mobilePage?.category === "libraries" && !mobileLibrary;
  const managed = libraryDetail === null ? managedSpaces.spaces : managedSpaces.spaces.filter(space => space.id === libraryDetail);

  return (
    <>
      {mobileLibraryList && <MobileSettingsLibraries
        spaces={managedSpaces.spaces}
        indexStatus={managedSpaces.indexStatus}
        libraryRuntime={managedSpaces.libraryRuntime}
        renderLibraryIcon={managedSpaces.renderLibraryIcon}
        onOpen={id => onOpenMobilePage?.({ category: "libraries", library: { kind: "detail", id } })}
        onAdd={() => onOpenMobilePage?.({ category: "libraries", library: { kind: "connect" } })}
      />}
      {visited.has("libraries") && (!mobilePage || libraryDetail !== null) && <Suspense fallback={<CategoryLoading category="libraries" />}>
        {libraryDetail !== null && managed.length === 0
          ? <p className="mobile-settings-note" role="status">此资料库已移除。</p>
          : <LazyManagedSpacesSection
              {...managedSpaces}
              spaces={managed}
              mobileDetail={libraryDetail !== null}
              revealCraftBackup={revealCraftBackup && activeCategory === "libraries"}
              onCraftBackupRevealed={onCraftBackupRevealed}
              onReconnect={libraryDetail === null ? undefined : space =>
                onOpenMobilePage?.({ category: "libraries", library: { kind: "connect", provider: space.provider } })}
            />}
      </Suspense>}
      <div className="background-settings settings-content-panels">
        {visited.has("cloud") && <Suspense fallback={<CategoryLoading category="cloud" />}>
          <LazyCloudSyncSettingsSection active={activeCategory === "cloud"} desktop={desktop} onStatusTone={onCloudStatusTone}
            onOpenLogs={onOpenDesktopCategory && (() => onOpenDesktopCategory("logs"))}
            onOpenData={desktop && onOpenDesktopCategory
              ? () => { setRevealReadingCache(true); onOpenDesktopCategory("index"); }
              : undefined}
            onOpenSources={desktop ? openDidaReadingCleanupSettings : undefined} />
        </Suspense>}
        {visited.has("general") && <Suspense fallback={<CategoryLoading category="display" />}>
          <LazyDisplaySettingsSection {...display} />
        </Suspense>}
        {visited.has("general") && <Suspense fallback={<CategoryLoading category="behavior" />}>
          <LazyBehaviorSettingsSection {...behavior} />
        </Suspense>}
        {desktop && visited.has("ai") && <Suspense fallback={<CategoryLoading category="codex" />}>
          <LazyCodexSuiteSettings active={activeCategory === "ai"} />
        </Suspense>}
        {visited.has("index") && <Suspense fallback={<CategoryLoading category="index" />}>
          <LazyStorageSyncSettingsSection
            {...storageSync}
            advancedSettings={<LazyIndexMaintenanceSettingsSection {...indexMaintenance} />}
            desktopSettings={desktop ? {
              cleanup: blocked => <LazyIndexMaintenanceSettingsSection {...indexMaintenance} inset="cleanup" blocked={blocked} />,
              diagnostics: <LazyIndexMaintenanceSettingsSection {...indexMaintenance} inset="diagnostics" />,
              policy: <LazyIndexMaintenanceSettingsSection {...indexMaintenance} inset="policy" />,
              onOpenCraftBackups: onOpenDesktopCategory && (() => { setRevealCraftBackup(true); onOpenDesktopCategory("libraries"); }),
              revealReadingCache: revealReadingCache && activeCategory === "index",
              onReadingCacheRevealed,
            } : undefined}
          />
        </Suspense>}
        {visited.has("logs") && syncLogs && <Suspense fallback={<CategoryLoading category="logs" />}>
          <LazySyncActivityLogsSection {...syncLogs} />
        </Suspense>}
      </div>
      {visited.has("libraries") && (!mobilePage || mobileLibrary?.kind === "connect") && <Suspense fallback={<CategoryLoading category="libraries" />}>
        <LazySettingsConnectionsSection {...connections} preferredProvider={mobileLibrary?.kind === "connect" ? mobileLibrary.provider : undefined} />
      </Suspense>}
      {desktop && activeCategory === "libraries" && <Suspense fallback={<CategoryLoading category="libraries" />}>
        <LazyDesktopReadingSourceCleanupSettings onOpenCloud={onOpenDesktopCategory && (() => onOpenDesktopCategory("cloud"))} />
      </Suspense>}
    </>
  );
}

function CategoryLoading({ category }: { category: SettingsCategory }) {
  return <div className={`settings-category settings-category-loading ${category}`} role="status">正在载入设置…</div>;
}
