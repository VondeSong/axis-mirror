import type {
  ComponentProps,
  CSSProperties,
  PointerEvent as ReactPointerEvent,
  RefObject,
  ReactNode,
} from "react";
import { PreviewPane } from "./PreviewPane";
import { SearchResultsPane } from "./SearchResultsPane";
import { useContext, useState } from "react";
import { DesktopTagsWorkspace, type DesktopTopicCatalog } from "./DesktopTagsWorkspace";
import { WorkspaceHeaderContext } from "./WorkspaceChrome";

type SearchResultsPaneProps = ComponentProps<typeof SearchResultsPane>;
type PreviewPaneProps = ComponentProps<typeof PreviewPane>;

export type WorkspaceProps = {
  searchHeader?: ReactNode;
  workspaceRef: RefObject<HTMLElement | null>;
  showPreviewPane: boolean;
  previewFocusMode?: boolean;
  resultsPanePercent: number;
  resultsPaneProps: SearchResultsPaneProps;
  previewPaneProps: PreviewPaneProps;
  desktopTopicCatalog?: DesktopTopicCatalog;
  onResizePreviewPanes: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onResetPreviewSplit: () => void;
};

type WorkspaceContentProps = WorkspaceProps & {
  layout: "desktop" | "mobile";
};

function WorkspaceContent({
  workspaceRef,
  showPreviewPane,
  previewFocusMode = false,
  resultsPanePercent,
  resultsPaneProps,
  previewPaneProps,
  onResizePreviewPanes,
  onResetPreviewSplit,
  layout,
  searchHeader,
}: WorkspaceContentProps) {
  const context = `${resultsPaneProps.collectionView}:${resultsPaneProps.selectedCollectionTag?.normalizedName}:${resultsPaneProps.tagOverviewMode}:${resultsPaneProps.query}`;
  const [view, setView] = useState({ context, management: false, evidence: false });
  const current = view.context === context ? view : { context, management: false, evidence: false };
  const previewVisible = showPreviewPane && (current.evidence || !current.management);
  const favorites = layout === "desktop" && resultsPaneProps.collectionView === "favorites" && !resultsPaneProps.query.trim();
  const workspaceHeader = useContext(WorkspaceHeaderContext);
  const preview = previewVisible && <>
    {!previewFocusMode && <div
      className="pane-resizer"
      role="separator"
      aria-label="调整搜索结果和预览的宽度"
      aria-orientation="vertical"
      aria-valuemin={25}
      aria-valuemax={75}
      aria-valuenow={Math.round(resultsPanePercent)}
      title="拖动调整宽度，双击恢复默认"
      onPointerDown={onResizePreviewPanes}
      onDoubleClick={onResetPreviewSplit}
    />}
    <PreviewPane {...previewPaneProps}
      favoritesLayout={favorites}
      sourceIcon={favorites && previewPaneProps.selected ? resultsPaneProps.renderLibraryIcon(previewPaneProps.selected, previewPaneProps.selected.libraryName) : undefined}
      moreMenuItems={favorites && previewPaneProps.selected && workspaceHeader?.actions ? <>
        {previewPaneProps.moreMenuItems}
        <div className="favorite-paper-workspace-actions">{workspaceHeader.actions}</div>
      </> : previewPaneProps.moreMenuItems}
    />
  </>;
  return (
    <section
      ref={workspaceRef}
      className={`workspace ${layout}-workspace ${previewVisible ? "with-preview" : ""}${previewVisible && previewFocusMode ? " preview-focus-mode" : ""}${favorites ? " favorites-workspace" : ""}`}
      style={{ "--results-pane-percent": `${resultsPanePercent}%`, "--favorites-list-percent": favorites ? `${resultsPanePercent}%` : undefined } as CSSProperties}
    >
      {favorites ? <SearchResultsPane {...resultsPaneProps} favoritesPreview={preview} favoritePreviewHasActions={previewVisible && Boolean(previewPaneProps.selected && workspaceHeader?.actions)} /> : searchHeader ? <div className="search-results-column">
        {searchHeader}
        <SearchResultsPane {...resultsPaneProps}
          onTagTabChange={management => setView({ context, management, evidence: false })}
          onPreviewEvidence={result => { setView({ ...current, context, evidence: true }); (resultsPaneProps.onPreviewEvidence ?? resultsPaneProps.onOpenResult)(result); }} />
      </div> : <SearchResultsPane {...resultsPaneProps}
        onTagTabChange={management => setView({ context, management, evidence: false })}
        onPreviewEvidence={result => { setView({ ...current, context, evidence: true }); (resultsPaneProps.onPreviewEvidence ?? resultsPaneProps.onOpenResult)(result); }} />}

      {!favorites && preview}
    </section>
  );
}

export function activeDesktopTopicCatalog(props: WorkspaceProps) {
  const { collectionView, query } = props.resultsPaneProps;
  return collectionView === "tags" && !query.trim() ? props.desktopTopicCatalog : undefined;
}

export function DesktopWorkspace(props: WorkspaceProps) {
  const catalog = activeDesktopTopicCatalog(props);
  if (catalog) {
    return <DesktopTagsWorkspace workspaceRef={props.workspaceRef} data={props.resultsPaneProps} preview={props.previewPaneProps} catalog={catalog} />;
  }
  return <WorkspaceContent {...props} layout="desktop" />;
}

export function MobileWorkspace(props: WorkspaceProps) {
  return <WorkspaceContent {...props} layout="mobile" />;
}
