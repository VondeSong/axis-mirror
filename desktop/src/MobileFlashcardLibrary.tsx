import { useMemo, useState, type MouseEvent } from "react";
import { ChevronDown, ChevronRight, Folder, FolderOpen, Layers3, MoreHorizontal, Play } from "lucide-react";
import type { buildDeckHierarchy } from "./FlashcardDeckHierarchy";
import type { FlashcardDeckFolderSummary, FlashcardDeckSummary } from "./FlashcardTypes";
import { userProfileStorage } from "./UserProfileStorage";
import "./MobileFlashcardLibrary.css";

const expansionKey = "hub.flashcards.mobile-library-open-decks";

type Props = {
  hierarchy: ReturnType<typeof buildDeckHierarchy>;
  folders: FlashcardDeckFolderSummary[];
  expandedFolders: ReadonlySet<string>;
  search: string;
  currentDeckId?: string | null;
  starting: boolean;
  onToggleFolder: (id: string) => void;
  onOpen: (deck: FlashcardDeckSummary) => void;
  onStart: (deck: FlashcardDeckSummary) => void;
  onMenu: (event: MouseEvent, target: {kind: "deck" | "folder"; id: string; name: string}) => void;
};

export function MobileFlashcardLibrary({hierarchy, folders, expandedFolders, search, currentDeckId, starting, onToggleFolder, onOpen, onStart, onMenu}: Props) {
  const [openDecks, setOpenDecks] = useState<Set<string>>(() => {
    try {
      const saved: unknown = JSON.parse(userProfileStorage.getItem(expansionKey) ?? "[]");
      return new Set(Array.isArray(saved) ? saved.filter(id => typeof id === "string") : []);
    } catch { return new Set(); }
  });
  function toggleDeck(id: string) {
    const next = new Set(openDecks);
    if (next.has(id)) next.delete(id); else next.add(id);
    setOpenDecks(next);
    try { userProfileStorage.setItem(expansionKey, JSON.stringify([...next])); } catch { /* Keep the in-memory selection. */ }
  }

  const query = search.trim().toLocaleLowerCase();
  const matches = useMemo(() => hierarchy.matching(query), [hierarchy, query]);
  const knownFolders = new Set(folders.map(folder => folder.id));

  function deckRows(folderId: string, showAll = false) {
    const rows = [];
    const pending = (hierarchy.rootsByFolder.get(folderId) ?? []).map(deck => ({deck, depth: 0, showAll})).reverse();
    while (pending.length) {
      const item = pending.pop()!;
      const {deck, depth} = item;
      if (query && !item.showAll && !matches.has(deck.id)) continue;
      const children = hierarchy.children.get(deck.id) ?? [];
      const expanded = Boolean(query) || openDecks.has(deck.id);
      const continuing = currentDeckId === deck.id;
      rows.push(<div className="study-tree-row" key={deck.id} style={{paddingInlineStart: 6 + Math.min(depth, 3) * 10}}>
        {children.length > 0 && <button type="button" className="study-tree-action" aria-label={`${expanded ? "收起" : "展开"} ${deck.name}的子牌组`}
          aria-expanded={expanded} disabled={Boolean(query)} onClick={() => toggleDeck(deck.id)}>
          {expanded ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}
        </button>}
        <button type="button" className="study-tree-name" data-deck-drop-before={deck.id} onClick={() => onOpen(deck)}>
          <Layers3 size={16}/><span>{deck.name}</span>
          {deck.dueCount > 0 && <small className="study-tree-due" aria-label={`待复习 ${deck.dueCount} 张`}>{deck.dueCount}</small>}
          <small aria-label={`共 ${deck.cardCount} 张卡`}>{deck.cardCount}</small>
        </button>
        {(deck.dueCount > 0 || continuing) && <button type="button" className="study-tree-action" disabled={starting}
          aria-label={`${continuing ? "继续" : "开始"}复习 ${deck.name}`} onClick={() => onStart(deck)}><Play size={15}/></button>}
        <button type="button" className="study-tree-action" aria-label={`${deck.name}的更多操作`} onClick={event => onMenu(event, {kind:"deck", id:deck.id, name:deck.name})}><MoreHorizontal size={17}/></button>
      </div>);
      if (expanded) {
        const showChildren = item.showAll || deck.name.toLocaleLowerCase().includes(query);
        for (let index = children.length - 1; index >= 0; index--) pending.push({deck: children[index], depth: depth + 1, showAll: showChildren});
      }
    }
    return rows;
  }

  const groups = folders.flatMap(folder => {
    const members = hierarchy.decksByFolder.get(folder.id) ?? [];
    const folderHit = folder.name.toLocaleLowerCase().includes(query);
    if (query && !folderHit && !members.some(deck => matches.has(deck.id))) return [];
    const expanded = Boolean(query) || expandedFolders.has(folder.id);
    return <div key={folder.id}>
      <div className="study-tree-row">
        <button type="button" className="study-tree-name" aria-label={folder.name} aria-expanded={expanded}
          disabled={Boolean(query)} onClick={() => onToggleFolder(folder.id)}>
          {expanded ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}{expanded ? <FolderOpen size={16}/> : <Folder size={16}/>}
          <span>{folder.name}</span><small aria-label="文件夹卡片总数">{members.reduce((total, deck) => total + deck.cardCount, 0)}</small>
        </button>
        <button type="button" className="study-tree-action" aria-label={`${folder.name}的更多操作`} onClick={event => onMenu(event, {kind:"folder", id:folder.id, name:folder.name})}><MoreHorizontal size={17}/></button>
      </div>
      {expanded && <div className="study-tree-children">{members.length ? deckRows(folder.id, folderHit) : <p>文件夹中暂无牌组</p>}</div>}
    </div>;
  });
  // A synced deck can arrive before its folder. Keep it reachable until the folder arrives.
  const looseRows = [...hierarchy.rootsByFolder.keys()].filter(id => !knownFolders.has(id)).flatMap(id => deckRows(id));
  return <section className="study-library-tree" aria-label="牌组与文件夹">
    {groups}{looseRows}
    {!groups.length && !looseRows.length && <p>{query ? "没有符合条件的牌组" : "还没有牌组"}</p>}
  </section>;
}
