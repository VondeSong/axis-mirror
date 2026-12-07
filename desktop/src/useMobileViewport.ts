import { useLayoutEffect, useState } from "react";

function readViewport() {
  const viewport = window.visualViewport;
  const height = viewport?.height ?? window.innerHeight;
  return { height, keyboardOpen: window.innerHeight - height > 120 };
}

// Android WebView can resize only the visual viewport when the keyboard opens.
// Ignore pinch zoom: resizing the layout during zoom would move the content.
export function useMobileViewport() {
  const [viewport, setViewport] = useState(readViewport);
  useLayoutEffect(() => {
    const visual = window.visualViewport;
    let restingHeight = window.innerHeight;
    let width = window.innerWidth;
    const update = () => {
      if (visual && Math.abs(visual.scale - 1) > 0.01) return;
      const next = readViewport();
      const editing = document.activeElement?.matches("input:not([readonly]), textarea:not([readonly]), [contenteditable=true]");
      if (!editing || width !== window.innerWidth) restingHeight = window.innerHeight;
      width = window.innerWidth;
      restingHeight = Math.max(restingHeight, window.innerHeight);
      next.keyboardOpen ||= Boolean(editing && restingHeight - next.height > 120);
      setViewport((current) => current.height === next.height && current.keyboardOpen === next.keyboardOpen ? current : next);
    };
    update();
    document.addEventListener("focusin", update);
    window.addEventListener("resize", update);
    visual?.addEventListener("resize", update);
    return () => {
      document.removeEventListener("focusin", update);
      window.removeEventListener("resize", update);
      visual?.removeEventListener("resize", update);
    };
  }, []);
  return viewport;
}
