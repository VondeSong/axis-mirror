import {
  BookOpen,
  Command,
  Keyboard,
  LibraryBig,
  ListFilter,
  Search,
  X,
} from "lucide-react";
import { CustomPageIcon as FileText } from "./CustomPageIcon";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useModalFocus } from "./useModalFocus";
import {
  filterCommandItems,
  type CommandCategory,
  type CommandPaletteItem,
  type CommandPaletteMode,
  type ShortcutHelpGroup,
} from "./CommandPaletteTypes";

type CommandPaletteProps = {
  open: boolean;
  mode: CommandPaletteMode;
  commands: CommandPaletteItem[];
  shortcutGroups: ShortcutHelpGroup[];
  onModeChange: (mode: CommandPaletteMode) => void;
  onClose: () => void;
};

const CATEGORY_LABELS: Record<CommandCategory, string> = {
  navigation: "导航",
  library: "资料库",
  search: "搜索与索引",
  result: "当前结果",
  view: "显示",
};

function CategoryIcon({ category }: { category: CommandCategory }) {
  if (category === "library") return <LibraryBig size={16} />;
  if (category === "search") return <ListFilter size={16} />;
  if (category === "result") return <FileText size={16} />;
  if (category === "view") return <BookOpen size={16} />;
  return <Command size={16} />;
}

export function CommandPalette({
  open,
  mode,
  commands,
  shortcutGroups,
  onModeChange,
  onClose,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const modalRef = useRef<HTMLElement>(null);
  useModalFocus({ active: open, containerRef: modalRef, onDismiss: onClose });
  const visibleCommands = useMemo(() => filterCommandItems(commands, query), [commands, query]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSelectedIndex(0);
    const frame = window.requestAnimationFrame(() => {
      const target = mode === "commands" ? inputRef.current : modalRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
      target?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [mode, open]);

  useEffect(() => {
    setSelectedIndex((current) => Math.min(current, Math.max(visibleCommands.length - 1, 0)));
  }, [visibleCommands.length]);

  useEffect(() => {
    if (open && mode === "commands" && inputRef.current === document.activeElement) {
      document.getElementById(`${id}-command-${selectedIndex}`)?.scrollIntoView({ block: "nearest" });
    }
  }, [id, mode, open, selectedIndex]);

  if (!open) return null;

  const execute = (command: CommandPaletteItem) => {
    if (command.disabled) return;
    onClose();
    void command.run();
  };
  const onSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      const count = visibleCommands.length;
      setSelectedIndex((current) => {
        for (let offset = 1; offset <= count; offset += 1) {
          const next = (current + direction * offset + count) % count;
          if (!visibleCommands[next].disabled) return next;
        }
        return current;
      });
      return;
    }
    if (event.key === "Enter" && visibleCommands[selectedIndex]) {
      event.preventDefault();
      execute(visibleCommands[selectedIndex]);
    }
  };

  return (
    <div className="command-palette-overlay" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section ref={modalRef} tabIndex={-1} className="command-palette" role="dialog" aria-modal="true" aria-label="命令面板">
        <header className="command-palette-header">
          <div className="command-palette-tabs" role="tablist" aria-label="命令面板视图" onKeyDown={event => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            onModeChange(mode === "commands" ? "shortcuts" : "commands");
          }}>
            <button type="button" id={`${id}-commands-tab`} role="tab" tabIndex={mode === "commands" ? 0 : -1} aria-selected={mode === "commands"} aria-controls={`${id}-commands`} onClick={() => onModeChange("commands")}><Command size={15} />命令</button>
            <button type="button" id={`${id}-shortcuts-tab`} role="tab" tabIndex={mode === "shortcuts" ? 0 : -1} aria-selected={mode === "shortcuts"} aria-controls={`${id}-shortcuts`} onClick={() => onModeChange("shortcuts")}><Keyboard size={15} />快捷键</button>
          </div>
          <button type="button" className="command-palette-close" onClick={onClose} aria-label="关闭命令面板"><X size={14} /></button>
        </header>

        {mode === "commands" ? <div className="command-panel" id={`${id}-commands`} role="tabpanel" aria-labelledby={`${id}-commands-tab`}>
          <label className="command-search">
            <Search size={16} />
            <input ref={inputRef} data-modal-initial-focus value={query} onChange={(event) => { setQuery(event.target.value); setSelectedIndex(0); }}
              placeholder="搜索命令、资料库或操作…" aria-label="搜索命令" role="combobox" aria-expanded="true" aria-controls={`${id}-results`}
              aria-autocomplete="list" aria-activedescendant={visibleCommands[selectedIndex] ? `${id}-command-${selectedIndex}` : undefined}
              onKeyDown={onSearchKeyDown} autoComplete="off" />
            <kbd>ESC</kbd>
          </label>
          <div className="command-list" id={`${id}-results`} role="listbox" aria-label="可用命令">
            {visibleCommands.map((command, index) => (
              <button
                type="button"
                key={command.id}
                id={`${id}-command-${index}`}
                className="command-entry"
                role="option"
                aria-selected={index === selectedIndex}
                aria-label={command.label}
                aria-description={command.description}
                title={command.shortcut ? `${command.description}（${command.shortcut}）` : command.description}
                disabled={command.disabled}
                onMouseEnter={() => setSelectedIndex(index)}
                onClick={() => execute(command)}
              >
                <CategoryIcon category={command.category} />
                <span className="command-entry-label">{command.label}</span>
                <span className="command-entry-type">{CATEGORY_LABELS[command.category]}</span>
              </button>
            ))}
            {visibleCommands.length === 0 && <div className="command-empty"><Search size={24} /><strong>没有匹配命令</strong><span>尝试搜索“资料库”“同步”或“预览”</span></div>}
          </div>
          <footer className="command-palette-footer"><span>↑↓ 移动 · Enter 执行</span><button type="button" onClick={() => onModeChange("shortcuts")}>查看全部快捷键</button></footer>
        </div> : <section className="shortcut-help" id={`${id}-shortcuts`} role="tabpanel" aria-labelledby={`${id}-shortcuts-tab`} data-modal-initial-focus tabIndex={0}>
          <h2 className="shortcut-help-title">快捷键帮助</h2>
          <dl>
            {shortcutGroups.flatMap((group) => group.items.map((item) => <div className="shortcut-row" key={`${group.title}:${item.label}`}>
              <dt>{item.label}</dt>
              <dd><kbd>{item.keys.join("+")}</kbd></dd>
            </div>))}
          </dl>
        </section>}
      </section>
    </div>
  );
}
