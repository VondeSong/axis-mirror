import { useLayoutEffect, useRef, type KeyboardEvent } from "react";

type Action = { label: string; run: () => void };

export function GalleryCardMenu({ id, trigger, actions, close }: {
  id: string; trigger: HTMLElement; actions: readonly Action[]; close: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const dismiss = useRef(close);
  dismiss.current = close;
  useLayoutEffect(() => {
    const panel = menu.current!;
    panel.showPopover?.();
    function position() {
      const anchor = trigger.getBoundingClientRect();
      const box = panel.getBoundingClientRect();
      const x = Math.max(8, Math.min(anchor.right - box.width, window.innerWidth - box.width - 8));
      const fitsBelow = window.innerHeight - anchor.bottom >= box.height + 12;
      const y = fitsBelow ? anchor.bottom + 4 : Math.max(8, anchor.top - box.height - 4);
      panel.style.left = x + "px";
      panel.style.top = y + "px";
    }
    position();
    panel.querySelector("button")?.focus({ preventScroll: true });
    const outside = (e: Event) => {
      if (e.target instanceof Node && !panel.contains(e.target) && !trigger.contains(e.target)) dismiss.current();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
    };
  }, [trigger]);

  function keyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    const items = Array.from(menu.current!.querySelectorAll("button"));
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Escape") {
      event.preventDefault(); event.stopPropagation();
      close(); trigger.focus(); return;
    }
    const next = { ArrowDown: (index + 1) % items.length, ArrowUp: (index + items.length - 1) % items.length,
      Home: 0, End: items.length - 1 }[event.key];
    if (next !== undefined) {
      event.preventDefault(); event.stopPropagation();
      items[next]?.focus();
    }
  }

  return <div ref={menu} id={id} popover="manual" className="gallery-card-menu" role="menu"
    aria-labelledby={trigger.id} onKeyDown={keyDown} data-hub-keyboard-scope="gallery-actions">
    {actions.map(action => <button type="button" role="menuitem" key={action.label}
      onClick={() => { close(); trigger.focus({ preventScroll: true }); action.run(); }}>{action.label}</button>)}
  </div>;
}
