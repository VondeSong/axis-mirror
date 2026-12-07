import { ChevronRight, CircleCheck, Cloud, FolderOpen, Layers3, SlidersHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import type { FlashcardDeckSummary } from "./FlashcardTypes";

export type MobileFlashcardTab = "review" | "library" | "inbox" | "stats";

export function MobileFlashcardIntro({ active, inboxCount, dueCount, deckCount, onSelect }: {
  active: MobileFlashcardTab; inboxCount: number; dueCount?:number; deckCount?:number; onSelect: (tab: MobileFlashcardTab) => void;
}) {
  return <header className="mobile-flashcard-intro">
    <h1>复习</h1><p>翻卡评分，也能回到牌库与收件箱。</p>
    <nav className="mobile-flashcard-tabs" aria-label="闪卡导航">
      {([["review", "今日", dueCount], ["library", "牌库", deckCount], ["stats", "数据", undefined]] as const).map(([key, label, count]) =>
        <button type="button" key={key} aria-label={label} aria-pressed={active === key} onClick={() => onSelect(key)}>{label}{count != null && <small>{count}</small>}</button>)}
    </nav>
    {(active === "stats" || (active === "review" && inboxCount > 0)) && <button className="study-inbox" onClick={() => onSelect("inbox")}>{inboxCount} 张 AI 候选卡待确认 <span>去审核 ›</span></button>}
  </header>;
}

export function MobileFlashcardDecks({ title, decks, onOpen, onStart, today = false, startDisabled = false, continuing = false, currentDeckId }: {
  title: string; decks: FlashcardDeckSummary[]; today?: boolean; startDisabled?: boolean; continuing?: boolean;
  onOpen: (deck: FlashcardDeckSummary) => void; onStart?: (deck: FlashcardDeckSummary) => void; currentDeckId?: string | null;
}) {
  return <section className="mobile-flashcard-section">
    <h2>{title}</h2><div className="mobile-flashcard-group">
      {decks.map(deck => <div className="study-deck-row" key={deck.id}><button type="button" className="mobile-flashcard-row" data-deck-drop-before={deck.id} onClick={() => onOpen(deck)}
        title={today && continuing ? "继续当前一轮，不替换已有进度" : undefined}>
        <span className="mobile-flashcard-tile"><Layers3 size={18} aria-hidden="true" /></span>
        <span><strong>{deck.name}</strong><small>{!today && `${deck.cardCount} 张 · `}{deck.dueCount} 张待复习{today && continuing ? " · 继续当前一轮" : ""}</small></span>
        <ChevronRight size={17} aria-hidden="true" />
      </button>{onStart && (today || deck.dueCount > 0) && <button className="study-deck-start" disabled={startDisabled} aria-label={`${currentDeckId === deck.id ? "继续" : "开始"}复习 ${deck.name}`} onClick={() => onStart(deck)}>{currentDeckId === deck.id ? "继续" : "开始"}</button>}</div>)}
      {!decks.length && <p className="mobile-flashcard-empty">{today ? "暂无到期牌组，可以到牌库浏览。" : "暂无牌组。"}</p>}
    </div>{today && <p className="mobile-flashcard-inbox-note">牌组数量包含等待安排的新卡，今日计划另受每日新卡额度限制。</p>}
  </section>;
}

export function MobileFlashcardManagement({ onQuality, onBackup, onSync, children }: {
  onQuality?: () => void; onBackup: () => void; onSync: () => void; children?: ReactNode;
}) {
  return <section className="mobile-flashcard-section mobile-flashcard-management"><h2>管理</h2>
    <div className="mobile-flashcard-group">
      {onQuality && <button type="button" className="mobile-flashcard-row" onClick={onQuality} aria-label="质量与制卡偏好">
        <span className="mobile-flashcard-tile"><SlidersHorizontal size={18} aria-hidden="true" /></span>
        <span><strong>质量与制卡偏好</strong><small>查看反馈记录、制卡规则与整理建议</small></span><ChevronRight size={17} aria-hidden="true" />
      </button>}
      <button type="button" className="mobile-flashcard-row" onClick={onBackup} aria-label="闪卡备份与恢复">
        <span className="mobile-flashcard-tile"><FolderOpen size={18} aria-hidden="true" /></span>
        <span><strong>备份与恢复</strong><small>保存与恢复本机的闪卡和复习进度</small></span><ChevronRight size={17} aria-hidden="true" />
      </button>
      <button type="button" className="mobile-flashcard-row" onClick={onSync} aria-label="云同步设置">
        <span className="mobile-flashcard-tile"><Cloud size={18} aria-hidden="true" /></span>
        <span><strong>同步设置</strong><small>查看本设备闪卡同步范围</small></span><ChevronRight size={17} aria-hidden="true" />
      </button>
    </div>{children}
  </section>;
}

export function MobileFlashcardToday({ count, roundTotal, roundRemaining, label, disabled, onStart, tools, preview, stats, emptyTitle, summary }: {
  count: number; roundTotal: number; roundRemaining: number; label: string; disabled: boolean; onStart: () => void; tools?: ReactNode; preview?: ReactNode; stats?: ReactNode; emptyTitle?: string; summary?: string;
}) {
  return <section className="mobile-flashcard-today" aria-label="今日复习进度">
    <header><small>{new Intl.DateTimeFormat("zh-CN", {month:"long",day:"numeric",weekday:"long"}).format(new Date())}</small>{roundRemaining > 0 && <small className="study-paused">已暂停</small>}{tools}</header>
    <div>{!roundRemaining && !count && emptyTitle && !emptyTitle.includes("核对") && <CircleCheck className="study-empty-check" size={40}/>}<h2>{!count && !roundRemaining && emptyTitle ? emptyTitle : <><strong>{count}</strong> 张待复习</>}</h2>
      <p>{roundRemaining ? `本轮已完成 ${Math.max(0,roundTotal-roundRemaining)} / ${roundTotal} 张 · 还剩 ${roundRemaining} 张` : summary || "按自己的节奏开始一轮复习"}</p></div>
    {roundRemaining > 0 && <progress max={roundTotal} value={roundTotal-roundRemaining}/>}
    <div className="study-today-actions"><button type="button" className="mobile-flashcard-primary" disabled={disabled} onClick={onStart}>{label}</button>{preview}</div>
    {stats}
  </section>;
}
