const waiting = new Map<Element, () => void>();
let observer: IntersectionObserver | undefined;
export function observeAxisPreview(element: Element, load: () => void) {
  if (typeof IntersectionObserver === "undefined") { load(); return; }
  const remove = (row: Element) => {
    waiting.delete(row);
    observer?.unobserve(row);
    if (!waiting.size) { observer?.disconnect(); observer = undefined; }
  };
  observer ??= new IntersectionObserver(entries => {
    for (const entry of entries) {
      const run = entry.isIntersecting && waiting.get(entry.target);
      if (run) { remove(entry.target); run(); }
    }
  }, { rootMargin: "320px" });
  waiting.set(element, load);
  observer.observe(element);
  return () => { if (waiting.get(element) === load) remove(element); };
}
