import { useEffect, useRef, useState } from "react";
import { Ellipsis } from "lucide-react";

export default function AxisPageMenu({ replace, remove }: { replace(): void; remove(): void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open]);
  return <span className="axis-page-options" ref={root} data-open={open || undefined}
    onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
    onKeyDown={e => {
      if (open && e.key === "Escape") {
        e.preventDefault(); e.stopPropagation(); setOpen(false); trigger.current?.focus();
      }
    }}>
    <button type="button" ref={trigger} className="axis-page-more" aria-label="页面操作" title="页面操作"
      aria-expanded={open} onClick={() => setOpen(!open)}><Ellipsis size={16} /></button>
    {open && <span className="axis-page-dropdown" role="group" aria-label="页面操作">
      <button type="button" onClick={() => { setOpen(false); replace(); }}>更换目标页面</button>
      <button type="button" onClick={() => { setOpen(false); remove(); }}>删除页面链接</button>
    </span>}
  </span>;
}
