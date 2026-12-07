import { useSyncExternalStore, type ReactNode } from "react";
import { SettingsContent, type SettingsContentProps } from "./SettingsContent";
import { SettingsDialog, type SettingsDialogProps } from "./SettingsDialog";
import type { SettingsNavigation } from "./SettingsNavigation";

type AppSettingsOverlayProps = Omit<SettingsDialogProps, "category" | "children" | "cloudStatusTone" | "onCategoryChange"> & {
  navigation: SettingsNavigation;
  content: Omit<SettingsContentProps, "category" | "onOpenDesktopCategory" | "onCloudStatusTone">;
  children?: ReactNode;
};

export function AppSettingsOverlay({ navigation, content, children, ...dialog }: AppSettingsOverlayProps) {
  const { category: desktopCategory, cloudStatusTone } = useSyncExternalStore(
    navigation.subscribe,
    navigation.getSnapshot,
  );
  const category = dialog.mobilePage?.category ?? desktopCategory;
  return (
    <SettingsDialog {...dialog} category={category} cloudStatusTone={cloudStatusTone} onCategoryChange={navigation.select}>
      <SettingsContent {...content} category={category}
        onOpenDesktopCategory={dialog.mobile ? undefined : navigation.select}
        onCloudStatusTone={navigation.setCloudStatusTone} />
      {children}
    </SettingsDialog>
  );
}
