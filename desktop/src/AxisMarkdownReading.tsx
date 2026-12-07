import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isAxisAttachmentHref, nativeAxisAttachments, type AxisAttachmentBackend, type AxisAttachmentTarget } from "./AxisAttachmentSource";
import { mountAxisAttachment } from "./AxisAttachmentPresentation";
import type { AxisPageLinks } from "./AxisPageLinks";
import { PreviewRenderer, type PreviewRendererProps } from "./PreviewRenderer";
import "./AxisMarkdownEditor.css";

export type AxisReadingHost = { standalone: false } | {
  standalone: true;
  pages?: AxisPageLinks;
  image: (href: string | undefined, alt: string | undefined) => ReactNode;
  link: (href: string | undefined, children: ReactNode, label: string, wikiTarget?: string) => ReactNode;
};
type ReadingProps = Pick<PreviewRendererProps, "markdown"> &
  Partial<Pick<PreviewRendererProps, "selected" | "matchTerms" | "hasSectionContext" | "libraryLayout" | "onOpenLink">> & {
    title?: string;
    pages?: AxisPageLinks;
    attachmentTarget?: AxisAttachmentTarget;
    attachmentBackend?: AxisAttachmentBackend;
  };

function FileLink({ target, backend, href, label, image }: {
  target: AxisAttachmentTarget; backend: AxisAttachmentBackend; href: string; label: string; image?: boolean;
}) {
  const host = useRef<HTMLSpanElement>(null);
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    if (host.current) return mountAxisAttachment(host.current, { href, name: label, image: !!image },
      () => target, backend, setError);
  }, [backend, target, href, label, image]);
  return <><span ref={host} className="axis-markdown-attachment" />{error && <small role="status">{error}</small>}</>;
}

const embedded: AxisReadingHost = { standalone: false };
const noTerms: string[] = [];
const noLink = () => {};

export function HubPreviewDocument(props: PreviewRendererProps) {
  return props.selected.provider === "obsidian" ? <AxisMarkdownReading {...props} /> : <PreviewRenderer {...props} />;
}

function PageLink({ href, target, pages, children }: { href: string; target: string; pages: AxisPageLinks; children: ReactNode }) {
  const [error, setError] = useState("");
  return <><a className="axis-markdown-link" href={href} onClick={event => {
    event.preventDefault();
    setError("");
    void pages.open(target).catch(reason => setError(String(reason)));
  }}>{children}</a>{error && <small role="status">{error}</small>}</>;
}

export default function AxisMarkdownReading({ markdown, selected, title = "", matchTerms = noTerms, hasSectionContext = false,
  libraryLayout, onOpenLink, pages, attachmentTarget, attachmentBackend = nativeAxisAttachments }: ReadingProps) {
  const path = attachmentTarget && "path" in attachmentTarget ? attachmentTarget.path : undefined;
  const draftId = attachmentTarget && "draftId" in attachmentTarget ? attachmentTarget.draftId : undefined;
  const libraryId = attachmentTarget && "libraryId" in attachmentTarget ? attachmentTarget.libraryId : undefined;
  const documentId = attachmentTarget && "documentId" in attachmentTarget ? attachmentTarget.documentId : undefined;
  const standalone = !selected;
  const readingHost = useMemo<AxisReadingHost>(() => {
    if (!standalone) return embedded;
    const target = path ? { path } : draftId ? { draftId } : libraryId && documentId ? { libraryId, documentId } : undefined;
    const file = (location: AxisAttachmentTarget, href: string, label: string, image = false) =>
      <FileLink key={JSON.stringify([location, href])} target={location} backend={attachmentBackend} href={href} label={label} image={image} />;
    return {
      standalone: true, pages,
      image: (href, alt) => target && href && isAxisAttachmentHref(href) ? file(target, href, alt || "图片", true) : <span>{alt || "图片"}</span>,
      link: (href, children, label, wikiTarget) => {
        if (target && href && isAxisAttachmentHref(href)) return file(target, href, label || "附件");
        if (href && wikiTarget && pages) return <PageLink href={href} target={wikiTarget} pages={pages}>{children}</PageLink>;
        if (!href || !onOpenLink) return <span title={href}>{children}</span>;
        return <a className="axis-markdown-link" href={href} onClick={event => {
          event.preventDefault();
          onOpenLink(href, label);
        }}>{children}</a>;
      },
    };
  }, [standalone, pages, path, draftId, libraryId, documentId, attachmentBackend, onOpenLink]);
  return <PreviewRenderer selected={selected ?? { provider: "obsidian", spaceId: "", documentId: path ?? "", title }}
    markdown={markdown} matchTerms={matchTerms} hasSectionContext={hasSectionContext} libraryLayout={libraryLayout}
    onOpenLink={onOpenLink ?? noLink} readingHost={readingHost} />;
}
