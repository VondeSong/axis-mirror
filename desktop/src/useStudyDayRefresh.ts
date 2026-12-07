import { useEffect, useRef } from "react";

export function useStudyDayRefresh(refresh: () => Promise<unknown>, enabled = true, nextDue?: number | null) {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    if (!enabled) return;
    let timer: number;
    const schedule = () => {
      const next = new Date();
      next.setHours(24, 0, 0, 0);
      const now = Date.now();
      const due = (nextDue ?? 0) * 1000;
      const deadline = due > now ? Math.min(next.getTime(), due) : next.getTime();
      timer = window.setTimeout(() => {
        schedule();
        // Hidden windows already refresh when they resume.
        if (document.visibilityState !== "hidden") void latest.current().catch(() => {});
      }, Math.max(1, deadline - now));
    };
    schedule();
    return () => window.clearTimeout(timer);
  }, [enabled, nextDue]);
}
