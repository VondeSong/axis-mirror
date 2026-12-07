import { useEffect, useRef } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

/** Observe committed sync data without replacing an editor or active review session. */
export function useFlashcardDataRefresh(refresh: () => Promise<unknown> | unknown, initialize?: () => Promise<unknown> | unknown, initialDelay = 0, enabled = true) {
  const initialRef = useRef(initialize);
  initialRef.current = initialize;
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let running = false;
    let queued = false;
    let unlisten: UnlistenFn | undefined;
    let ready = false;
    const run = async (initialize = false) => {
      if (disposed) return;
      if (running) { queued = true; return; }
      running = true;
      try {
        do {
          queued = false;
          if (initialize && initialRef.current) await initialRef.current();
          else await refreshRef.current();
          initialize = false;
        } while (queued && !disposed);
      } catch { /* Each consumer owns its error presentation. */ }
      finally { running = false; }
    };
    let timer: number | undefined;
    const initializeNow = () => {
      window.clearTimeout(timer);
      timer = undefined;
      void run(true);
    };
    const changed = () => {
      if (!ready) return;
      if (timer !== undefined) initializeNow();
      else void run();
    };
    const registered = () => {
      if (disposed) return;
      ready = true;
      if (initialDelay) timer = window.setTimeout(initializeNow, initialDelay);
      else initializeNow();
    };
    window.addEventListener("hub:cloud-data-changed", changed);
    if ("__TAURI_INTERNALS__" in window) {
      void listen("flashcards-data-changed", changed).then(detach => {
        if (disposed) { detach(); return; }
        unlisten = detach;
        // Close the gap between the initial read and asynchronous listener registration.
        registered();
      }).catch(registered);
    } else if (initialRef.current) registered();
    else ready = true;
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      window.removeEventListener("hub:cloud-data-changed", changed);
      unlisten?.();
    };
  }, [initialDelay, enabled]);
}
