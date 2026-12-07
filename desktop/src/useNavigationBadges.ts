import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { FlashcardDashboardStats } from "./FlashcardTypes";
import { todayFlashcardDueCount } from "./FlashcardStudyPlan";
import { studyDateKey } from "./StudyChartData";
import { useWindowResumeRefresh } from "./useWindowResumeRefresh";
import { useFlashcardDataRefresh } from "./useFlashcardDataRefresh";
import { useStudyDayRefresh } from "./useStudyDayRefresh";

export function useNavigationBadges({ ready }: { ready: boolean }) {
  const publishedDay = useRef("");
  const revision = useRef(0);
  const [flashcardDueCount, setFlashcardDueCount] = useState(0);
  const [nextDue, setNextDue] = useState<number | null>(null);
  const [taskOpenCount, setTaskOpenCount] = useState(0);
  useEffect(() => () => { revision.current++; }, [ready]);

  const refreshTodayReviewCount = useCallback(async () => {
    if (!ready) return;
    const requested = ++revision.current;
    const [stats, settings] = await Promise.all([
      invoke<FlashcardDashboardStats>("get_flashcard_dashboard_stats"),
      invoke<{ dailyNewLimit: number }>("get_flashcard_study_settings"),
    ]);
    if (requested === revision.current) {
      setFlashcardDueCount(todayFlashcardDueCount(stats, settings.dailyNewLimit));
      setNextDue(stats.nextDueAt ?? null);
    }
  }, [ready]);

  useStudyDayRefresh(refreshTodayReviewCount, ready, nextDue);
  useWindowResumeRefresh(refreshTodayReviewCount);
  useFlashcardDataRefresh(refreshTodayReviewCount, () => {
    const reuse = publishedDay.current === studyDateKey(new Date()) && (!nextDue || nextDue * 1000 > Date.now());
    publishedDay.current = "";
    if (!reuse) return refreshTodayReviewCount();
  }, 0, ready);

  const updateFlashcardDueCount = useCallback((count: number, stats?: Pick<FlashcardDashboardStats, "studyDay" | "nextDueAt">) => {
    revision.current++;
    publishedDay.current = stats?.studyDay ?? "";
    setNextDue(stats?.nextDueAt ?? null);
    setFlashcardDueCount(count);
  }, []);
  const updateTaskOpenCount = useCallback((count: number) => setTaskOpenCount(count), []);
  return { flashcardDueCount, taskOpenCount, refreshTodayReviewCount, updateFlashcardDueCount, updateTaskOpenCount };
}
