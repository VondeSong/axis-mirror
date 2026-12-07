import { useLayoutEffect, useRef, useState } from "react";
import { blockTypes, type BlockType } from "./PreviewBlockOperations";

export function PreviewBlockInput({
  body,
  caret,
  selection,
  paragraph,
  change,
  split,
  merge,
  nest,
  format,
  paste,
  exit,
  softBreak,
  report,
}: {
  body: string;
  caret: number | "end";
  selection: {start:number; end:number; direction?:HTMLTextAreaElement["selectionDirection"]} | null;
  paragraph: number;
  softBreak: boolean;
  change: (value: string) => void;
  split: (start: number, end: number, soft: boolean) => void;
  merge: () => void;
  nest: (outdent: boolean) => boolean;
  format: (type: BlockType) => void;
  paste: (start: number, end: number, lines: string[], direction: HTMLTextAreaElement["selectionDirection"]) => void;
  exit: () => void;
  report: (message: string) => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const initialCaret = useRef(caret);
  const focused = useRef(false);
  const [slash, setSlash] = useState<string | null>(null);
  const [cursor, setCursor] = useState(0);
  const composing = useRef(false);
  useLayoutEffect(() => {
    if (!selection && focused.current) return;
    focused.current = true;
    const input = field.current!;
    input.focus({ preventScroll: true });
    const at = initialCaret.current === "end" ? input.value.length : Math.max(0, initialCaret.current - 1);
    input.setSelectionRange(selection?.start ?? at, selection?.end ?? at, selection?.direction);
    input.scrollIntoView?.({ block: "nearest" });
  }, [selection]);
  useLayoutEffect(() => {
    const input = field.current!;
    let previousWidth = -1;
    function resize() {
      input.style.height = "auto";
      input.style.height = input.scrollHeight + "px";
    }
    resize();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width !== previousWidth) {
        previousWidth = entry.contentRect.width;
        resize();
      }
    });
    observer.observe(input);
    return () => observer.disconnect();
  }, [body]);
  const options = (Object.entries(blockTypes) as [BlockType, string][]).filter(
    ([type, label]) => label.includes(slash ?? "") || type.includes((slash ?? "").toLowerCase()),
  );
  function choose(type: BlockType) {
    format(type);
    setSlash(null);
    field.current?.focus();
  }
  return (
    <div className="preview-structure-input">
      <textarea
        ref={field}
        rows={1}
        value={body}
        className="preview-edit-field"
        aria-label={`编辑第 ${paragraph} 段正文`}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
        }}
        onChange={(event) => change(event.currentTarget.value)}
        onPaste={(event) => {
          const lines = event.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n").split("\n");
          if (lines.length < 2) return;
          event.preventDefault();
          const input = event.currentTarget;
          paste(input.selectionStart, input.selectionEnd, lines, input.selectionDirection);
        }}
        onKeyDown={(event) => {
          if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
          const input = event.currentTarget,
            start = input.selectionStart,
            end = input.selectionEnd;
          if (event.ctrlKey || event.metaKey || event.altKey) {
            if (event.key === "Enter") {
              event.preventDefault();
              event.stopPropagation();
            }
            return;
          }
          if (event.key === "/" && start === 0 && end === 0) {
            setSlash("");
            setCursor(0);
          } else if (event.key === "Enter" && (!event.shiftKey || softBreak))
            split(start, end, event.shiftKey);
          else if (event.key === "Enter" && event.shiftKey) report("此块按单行保存，按 Enter 可新建块。");
          else if (event.key === "Backspace" && start === 0 && end === 0) merge();
          else if (event.key === "Tab" && nest(event.shiftKey)) {
            /* retain the caret */
          } else if (event.key === "Escape") exit();
          else return;
          event.preventDefault();
          event.stopPropagation();
        }}
      />
      {slash !== null && (
        <div
          className="preview-block-picker"
          role="group"
          aria-label="转换块类型"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setSlash(null);
          }}
        >
          <input
            autoFocus
            aria-label="搜索块类型"
            value={slash}
            onChange={(event) => {
              setSlash(event.target.value);
              setCursor(0);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Escape") {
                setSlash(null);
                field.current?.focus();
              } else if (event.key === "ArrowDown" || event.key === "ArrowUp")
                setCursor((i) =>
                  options.length
                    ? (i + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length
                    : 0,
                );
              else if (event.key === "Enter") {
                if (options[cursor]) choose(options[cursor][0]);
              } else return;
              event.stopPropagation();
              event.preventDefault();
            }}
          />
          {options.map(([type, label], i) => (
            <button
              type="button"
              key={type}
              className={cursor === i ? "selected" : ""}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(type)}
            >
              {label}
            </button>
          ))}
          {!options.length && <span>无匹配的块类型</span>}
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              const literal = "/" + slash;
              change(literal + body);
              setSlash(null);
              field.current?.focus();
              requestAnimationFrame(() => field.current?.setSelectionRange(literal.length, literal.length));
            }}
          >
            输入为正文
          </button>
        </div>
      )}
    </div>
  );
}
