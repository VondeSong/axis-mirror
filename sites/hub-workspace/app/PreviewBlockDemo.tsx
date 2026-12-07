"use client";
import { Fragment, type ReactNode } from "react";
import { ArrowUpRight, Pencil } from "lucide-react";
import type { Section, SourceId } from "./data";
import "./preview-block-demo.css";

type ActionProps = {
  provider: "craft" | "obsidian";
  path: string;
  craftUrl?: string;
  notify: (message: string) => void;
};

export function isExternalPreviewSource(source: SourceId): source is ActionProps["provider"] {
  return source === "obsidian" || source === "craft";
}

export function SourcePreviewAction({ provider, path, craftUrl, notify }: ActionProps) {
  const isNote = provider === "obsidian";
  const label = isNote ? "在 Axis Editor 中编辑" : "在 Craft 中打开";
  function openOriginal() {
    if (!isNote && craftUrl?.startsWith("craftdocs://open?")) {
      window.location.assign(craftUrl);
      return;
    }
    notify(`原型演示 · ${isNote ? "Axis Editor" : "Craft"} 打开「${path}」`);
  }
  return <button type="button" onClick={openOriginal}>
    {isNote ? <Pencil size={14} /> : <ArrowUpRight size={14} />} {label}
  </button>;
}

export function PreviewBlockDemo({ sections, onOpenPage, ...action }: ActionProps & {
  sections: Section[];
  onOpenPage?: (id: string) => void;
}) {
  return <section className="pb-document" aria-label="正文">
    <div className="pb-actions"><SourcePreviewAction {...action} /></div>
    {sections.map((section, i) => {
      const content = section.runs?.map((run, j) => {
        let value: ReactNode = run.text;
        if (run.bold) value = <strong>{value}</strong>;
        if (run.italic) value = <em>{value}</em>;
        if (run.highlight) value = <mark>{value}</mark>;
        const target = run.target;
        return target ? <button type="button" key={j} className="pb-craft-link" onClick={() => onOpenPage?.(target)}>{value}</button>
          : <Fragment key={j}>{value}</Fragment>;
      }) ?? section.text;
      if (section.type === "h2") return <h2 key={i}>{content}</h2>;
      if (section.type === "quote") return <blockquote key={i}>{content}</blockquote>;
      if (section.type === "callout") return <aside key={i} className="lb-callout">{content}</aside>;
      if (section.type === "checklist") return <ul className="lb-checklist" key={i}>{section.items?.map((item, j) =>
        <li key={j}><span className="lb-check-box" aria-hidden="true" />{item}</li>)}</ul>;
      if (section.items) return <ul key={i}>{section.items.map((item, j) => <li key={j}>{item}</li>)}</ul>;
      return <p key={i}>{content}</p>;
    })}
  </section>;
}
