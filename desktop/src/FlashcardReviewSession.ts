import { useEffect, useSyncExternalStore } from "react";
import type { Flashcard } from "./FlashcardTypes";

export const FLASHCARD_REVIEW_STORAGE_KEY = "hub.flashcards.review-session.v1";

type ReviewResponse = {
  answerVisible: boolean;
  selectedChoice: number | null;
  typedResponse: string;
  orderingResponse: string[];
};

type RatedReview = { cardId: string; reviewId: string; response: ReviewResponse };

export type StoredFlashcardReviewSession = {
  lastRated?: RatedReview | null;
  version: 1;
  savedAt: number;
  total: number;
  label: string;
  deckId?: string | null;
  includeSubdecks?: boolean;
  queue: Array<Pick<Flashcard, "id" | "repetitions" | "lapses" | "dueAt">>;
  response: ReviewResponse;
};

type ReviewStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const initialReviewResponse = (card?: Flashcard): ReviewResponse => {
  const items = card?.cardType === "ordering"
    ? [...(card.cardData.items?.length ? card.cardData.items : card.answer.split("\n").map(s => s.trim()).filter(Boolean))] : [];
  for (let i = items.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [items[i], items[j]] = [items[j], items[i]]; }
  return { answerVisible: false, selectedChoice: null, typedResponse: "", orderingResponse: items };
};

const validResponse = (response?: Partial<ReviewResponse>): boolean =>
  !!response && typeof response.answerVisible === "boolean"
  && (response.selectedChoice === null || typeof response.selectedChoice === "number")
  && typeof response.typedResponse === "string" && Array.isArray(response.orderingResponse)
  && response.orderingResponse.every(item => typeof item === "string");

const validStoredSession = (value: unknown): value is StoredFlashcardReviewSession => {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<StoredFlashcardReviewSession>;
  return item.version === 1
    && typeof item.savedAt === "number"
    && typeof item.total === "number"
    && typeof item.label === "string"
    && (item.deckId === undefined || item.deckId === null || typeof item.deckId === "string")
    && (item.includeSubdecks === undefined || typeof item.includeSubdecks === "boolean")
    && Array.isArray(item.queue)
    && item.queue.every(card => card && typeof card.id === "string" && typeof card.repetitions === "number" && typeof card.lapses === "number" && typeof card.dueAt === "number")
    && validResponse(item.response)
    && (item.lastRated == null || (typeof item.lastRated.cardId === "string"
      && typeof item.lastRated.reviewId === "string" && validResponse(item.lastRated.response)));
};

export function loadFlashcardReviewSession(storage: ReviewStorage): StoredFlashcardReviewSession | null {
  try {
    const raw = storage.getItem(FLASHCARD_REVIEW_STORAGE_KEY);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (validStoredSession(value) && (value.queue.length > 0 || value.lastRated)) return value;
  } catch { /* Corrupt browser state must never block the flashcard screen. */ }
  storage.removeItem(FLASHCARD_REVIEW_STORAGE_KEY);
  return null;
}

export function saveFlashcardReviewSession(storage: ReviewStorage, session: StoredFlashcardReviewSession | null) {
  if (!session || (!session.queue.length && !session.lastRated)) storage.removeItem(FLASHCARD_REVIEW_STORAGE_KEY);
  else storage.setItem(FLASHCARD_REVIEW_STORAGE_KEY, JSON.stringify(session));
}

export function createFlashcardReviewSession(now = Date.now) {
  let state = {
    queue: [] as Flashcard[], total: 0, reviewing: false, busy: false, label: "", error: "",
    deckId: null as string | null | undefined, includeSubdecks: false,
    lastRated: null as RatedReview | null, ...initialReviewResponse(),
  };
  let elapsed = 0, startedAt: number | null = null, navigation = 0;
  const listeners = new Set<() => void>();
  const patch = (next: Partial<typeof state>) => { state = { ...state, ...next }; listeners.forEach(fn => fn()); };
  const pause = () => {
    navigation++;
    if (startedAt !== null) elapsed += now() - startedAt;
    startedAt = null;
    patch({ reviewing: false });
  };
  return {
    getSnapshot: () => state,
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    patch,
    pause,
    suspendTiming() { if(startedAt!==null)elapsed+=now()-startedAt;startedAt=null; },
    resumeTiming() { if(state.reviewing && startedAt===null)startedAt=now(); },
    removeCard(id:string) {
      if(state.busy)return;
      const current=state.queue[0]?.id===id;
      const queue=state.queue.filter(card=>card.id!==id);
      if(current){elapsed=0;startedAt=state.reviewing?now():null;}
      patch({queue,total:Math.max(queue.length,state.total-(state.queue.length-queue.length)),...(current?initialReviewResponse(queue[0]):{}),...(queue.length?{}:{reviewing:false})});
    },
    updateCard(card: Flashcard) {
      if (!state.queue.some(item => item.id === card.id)) return;
      const current = state.queue[0]?.id === card.id;
      const queue = state.queue.map(item => item.id === card.id ? card : item);
      if (current) { elapsed = 0; startedAt = state.reviewing ? now() : null; }
      patch({ queue, ...(current ? initialReviewResponse(card) : {}) });
    },
    start(queue: Flashcard[], label: string, scope?: { deckId: string | null; includeSubdecks?: boolean }) {
      if (state.busy) return;
      elapsed = 0; startedAt = now();
      patch({
        queue,
        total: queue.length,
        label,
        deckId: scope ? scope.deckId : null,
        includeSubdecks: Boolean(scope?.includeSubdecks),
        reviewing: true,
        error: "",
        lastRated: null,
        ...initialReviewResponse(queue[0]),
      });
    },
    restoreStored(stored: StoredFlashcardReviewSession, available: Flashcard[]) {
      if (state.busy || state.queue.length > 0) return 0;
      const latest = new Map(available.map(card => [card.id, card]));
      const queue = stored.queue.flatMap(saved => {
        const fresh = latest.get(saved.id);
        return fresh && fresh.status !== "suspended" && fresh.repetitions === saved.repetitions && fresh.lapses === saved.lapses && fresh.dueAt === saved.dueAt ? [fresh] : [];
      });
      const firstWasRestored = queue[0]?.id === stored.queue[0]?.id;
      elapsed = 0; startedAt = null;
      patch({
        queue,
        total: Math.max(queue.length, stored.total - (stored.queue.length - queue.length)),
        label: stored.label,
        deckId: stored.deckId,
        includeSubdecks: Boolean(stored.includeSubdecks),
        reviewing: false,
        error: "",
        lastRated: stored.lastRated ?? null,
        ...(firstWasRestored ? stored.response : initialReviewResponse(queue[0])),
      });
      return queue.length;
    },
    storedSnapshot(): StoredFlashcardReviewSession | null {
      if (!state.queue.length && !state.lastRated) return null;
      return {
        version: 1,
        savedAt: now(),
        lastRated: state.lastRated,
        total: state.total,
        label: state.label,
        ...(state.deckId !== undefined ? { deckId: state.deckId } : {}),
        includeSubdecks: state.includeSubdecks,
        queue: state.queue.map(({ id, repetitions, lapses, dueAt }) => ({ id, repetitions, lapses, dueAt })),
        response: {
          answerVisible: state.answerVisible,
          selectedChoice: state.selectedChoice,
          typedResponse: state.typedResponse,
          orderingResponse: state.orderingResponse,
        },
      };
    },
    discard() { if (!state.busy) { pause(); patch({ queue: [], total: 0, deckId: null, includeSubdecks: false, error: "", lastRated: null, ...initialReviewResponse() }); } },
    postpone() {
      if (state.busy || !state.reviewing || state.queue.length < 2) return false;
      const queue = [...state.queue.slice(1), state.queue[0]];
      elapsed = 0; startedAt = now();
      patch({ queue, error: "", ...initialReviewResponse(queue[0]) });
      return true;
    },
    async resume(load: () => Promise<Flashcard[]>) {
      if (state.busy) return;
      const requestNavigation = navigation;
      patch({ busy: true, error: "" });
      try {
        const latest = new Map((await load()).map(card => [card.id, card]));
        if (navigation !== requestNavigation) return;
        const previous = state.queue[0];
        const queue = state.queue.flatMap(card => {
          const fresh = latest.get(card.id);
          return fresh && fresh.status !== "suspended" && fresh.repetitions === card.repetitions && fresh.lapses === card.lapses && fresh.dueAt === card.dueAt ? [fresh] : [];
        });
        const unchanged = previous && JSON.stringify(previous) === JSON.stringify(queue[0]);
        if (!unchanged) elapsed = 0;
        startedAt = now();
        patch({ queue, total: state.total - (state.queue.length - queue.length), reviewing: true, ...(!unchanged ? initialReviewResponse(queue[0]) : {}) });
      } catch (e) { patch({ error: `暂时无法恢复复习：${String(e)}` }); }
      finally { patch({ busy: false }); }
    },
    async rate(rating: number, submit: (cardId: string, rating: number, elapsedMs: number) => Promise<{ reviewId: string } | void>) {
      const card = state.queue[0];
      if (!card || !state.reviewing || !state.answerVisible || state.busy) return false;
      const {answerVisible, selectedChoice, typedResponse, orderingResponse} = state;
      const response = {answerVisible, selectedChoice, typedResponse, orderingResponse};
      const elapsedMs = elapsed + (startedAt === null ? 0 : now() - startedAt);
      patch({ busy: true, error: "" });
      try {
        const result = await submit(card.id, rating, elapsedMs);
        const queue = state.queue.slice(1);
        elapsed = 0; startedAt = state.reviewing ? now() : null;
        patch({ queue, lastRated: result?.reviewId ? { cardId: card.id, reviewId: result.reviewId, response } : null, ...initialReviewResponse(queue[0]) });
        return true;
      } catch (e) { patch({ error: `评分未保存，请重试：${String(e)}` }); return false; }
      finally { patch({ busy: false }); }
    },
    async undo(submit: (cardId: string, reviewId: string) => Promise<Flashcard>, restoreResponse = false) {
      const rated = state.lastRated;
      if (!rated || state.busy) return false;
      const requestNavigation = navigation;
      patch({ busy: true, error: "" });
      try {
        const restored = await submit(rated.cardId, rated.reviewId);
        const queue = [restored, ...state.queue.filter(card => card.id !== restored.id)];
        elapsed = 0;
        const reviewing = state.reviewing || (restoreResponse && navigation === requestNavigation);
        startedAt = reviewing ? now() : null;
        patch({ queue, reviewing, lastRated: null, ...(restoreResponse ? rated.response : initialReviewResponse(restored)) });
        return true;
      } catch (e) {
        const message = String(e);
        const expired = message.includes("只能撤销这张卡片最近一次保存的评分") || message.includes("这条评分已不存在");
        patch({ error: `无法撤销上一次评分：${message}`, ...(expired ? { lastRated: null } : {}) });
        return false;
      }
      finally { patch({ busy: false }); }
    },
  };
}

const session = createFlashcardReviewSession();
export function useFlashcardReviewSession() {
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  useEffect(() => () => session.pause(), []);
  return { ...state, session };
}
