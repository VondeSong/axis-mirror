import type { SettingsCategory } from "./SettingsDialog";

type CloudStatusTone = "ok" | "warn" | "idle";
type SettingsNavigationSnapshot = { category: SettingsCategory; cloudStatusTone: CloudStatusTone };

// App owns the lifetime of the selection. Only the settings overlay subscribes.
export function createSettingsNavigation() {
  let snapshot: SettingsNavigationSnapshot = { category: "libraries", cloudStatusTone: "idle" };
  const listeners = new Set<() => void>();
  const publish = (next: SettingsNavigationSnapshot) => {
    snapshot = next;
    listeners.forEach(listener => listener());
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    select(category: SettingsCategory) {
      if (category !== snapshot.category) publish({ ...snapshot, category });
    },
    setCloudStatusTone(cloudStatusTone: CloudStatusTone) {
      if (cloudStatusTone !== snapshot.cloudStatusTone) publish({ ...snapshot, cloudStatusTone });
    },
  };
}

export type SettingsNavigation = ReturnType<typeof createSettingsNavigation>;
