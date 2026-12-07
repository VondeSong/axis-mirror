import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { FileText } from "lucide-react";
import { craftTextTag } from "./PreviewCraftTextStyle";
import type { Row } from "./PreviewEditSync";

type Run = NonNullable<Row["rich"]>["runs"][number];
const tags = ["p", "h1", "h2", "h3", "h4", "h5", "h6"] as const;

function decorate(run: Run, content: ReactNode) {
  for (let index = run.marks.length - 1; index >= 0; index--) {
    const mark = run.marks[index];
    if (mark === "bold") content = <strong>{content}</strong>;
    if (mark === "italic") content = <em>{content}</em>;
    if (mark === "link") content = <span className="preview-edit-link">{content}</span>;
    if (mark === "highlight") content = <mark className="preview-source-highlight" data-color={run.color}>{content}</mark>;
  }
  return content;
}

export function CraftFormattedVersion({text, rich}: {text: string; rich: NonNullable<Row["rich"]>}) {
  const Tag = tags[rich.level ?? 0] ?? "p";
  return <Tag>{rich.runs.map((run, i) => <Fragment key={i}>{decorate(run, text.slice(run.start, run.end))}</Fragment>)}</Tag>;
}

// Each input owns one visible source range. The browser never edits its wrappers or link destination.
function RunInput({ text, label, index, caret, change, report }: {
  text: string; label: string; index: number; caret: number; change: (text: string) => void; report: (message: string) => void;
}) {
  const element = useRef<HTMLSpanElement>(null);
  const composing = useRef(false);
  const initialCaret = useRef(caret);
  useLayoutEffect(() => {
    const input = element.current!;
    if (!composing.current && input.textContent !== text) input.textContent = text;
  }, [text]);
  useLayoutEffect(() => {
    const input = element.current!;
    input.focus({preventScroll: true});
    input.scrollIntoView?.({block: "nearest", inline: "nearest"});
    const offset = Math.min(initialCaret.current, input.textContent?.length ?? 0);
    const selection = window.getSelection();
    selection?.collapse(input.firstChild ?? input, offset);
  }, []);
  const commit = (input: HTMLElement) => {
    const value = input.textContent ?? "";
    if (value !== text) change(value);
  };
  return <span ref={element} role="textbox" aria-label={label} aria-multiline="false"
    className="preview-edit-run" data-rich-part={index} contentEditable="plaintext-only" suppressContentEditableWarning
    onCompositionStart={() => { composing.current = true; }}
    onCompositionEnd={event => { composing.current = false; commit(event.currentTarget); }}
    onInput={event => { if (!composing.current) commit(event.currentTarget); }}
    onPaste={event => {
      if (/[\r\n]/.test(event.clipboardData.getData("text/plain"))) {
        event.preventDefault();
        report("每个块只支持一段文字，请分段粘贴。");
      }
    }}
    onDrop={event => event.preventDefault()}
  />;
}

export function PreviewCraftRichText({ row, paragraph, documentTitle, textStyle, initialOffset, active, activate, change, report }: {
  row: Row; paragraph: number; active: boolean; activate: () => void;
  documentTitle: boolean;
  initialOffset?: number;
  textStyle?: string;
  change: (row: Row) => void; report: (message: string) => void;
}) {
  const title = row.editKind === "pageTitle";
  const runs: Run[] = title ? [{start: 0, end: row.text.length, marks: []}] : row.rich?.runs ?? [];
  const [initial] = useState(() => {
    let offset = Math.max(0, initialOffset ?? 0);
    for (let i = 0; i < runs.length; i++) {
      const length = runs[i].end - runs[i].start;
      if (offset < length || i === runs.length - 1) return {part: i, caret: Math.min(offset, length)};
      offset -= length;
    }
    return {part: 0, caret: 0};
  });
  const [part, setPart] = useState(initial.part);
  const caret = useRef(initial.caret);
  const Tag = craftTextTag(row, textStyle, documentTitle);
  function replace(index: number, value: string) {
    if (title) { change({...row, text: value}); return; }
    const {start, end} = runs[index];
    const delta = value.length - (end - start);
    change({...row, text: row.text.slice(0, start) + value + row.text.slice(end),
      rich: {...row.rich!, runs: runs.map((run, i) => i < index ? run
        : {...run, start: run.start + (i > index ? delta : 0), end: run.end + delta})}
    });
  }
  return <div className="preview-edit-readonly preview-edit-rich">
    <Tag>{title && !documentTitle && <FileText className="preview-edit-page-icon" size={16} aria-hidden="true" />}
    {runs.map((run, i) => {
      const text = row.text.slice(run.start, run.end);
      const label = documentTitle ? "编辑文档标题" : title ? `编辑第 ${paragraph} 段子页标题` : `编辑第 ${paragraph} 段文字${runs.length > 1 ? "，片段 " + (i + 1) : ""}`;
      const enter = (offset: number) => { caret.current = offset; setPart(i); activate(); };
      const editing = active && i === part;
      return <Fragment key={i}>{decorate(run, editing
        ? <RunInput text={text} label={label} index={i} caret={caret.current} report={report} change={value => replace(i, value)} />
        : <span role="button" tabIndex={0} aria-label={label} className="preview-edit-run" data-rich-part={i}
            onClick={event => {
              const range = event.detail ? document.caretRangeFromPoint?.(event.clientX, event.clientY) : null;
              enter(range && range.startContainer === event.currentTarget.firstChild ? range.startOffset : text.length);
            }}
            onKeyDown={event => {
              if (event.key === "Enter" || event.key === " ") { event.preventDefault(); enter(text.length); }
            }}>{text}</span>)}</Fragment>;
    })}</Tag>
  </div>;
}
