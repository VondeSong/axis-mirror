import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";

type OpenSubpage = (href: string, title: string) => void;
export const LibraryPreviewComparison = createContext<OpenSubpage | undefined>(undefined);

type Navigation = {
  headings: HTMLElement[];
  subpages: { href: string; title: string }[];
};

export function LibraryPreviewDocument({ children, title, onOpenSubpage }: {
  children: ReactNode;
  title: string;
  onOpenSubpage: OpenSubpage;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const compare = useContext(LibraryPreviewComparison);
  const [navigation, setNavigation] = useState<Navigation>({ headings: [], subpages: [] });

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const headings = Array.from(body.querySelectorAll<HTMLElement>(".preview-document > [id^='preview-heading-']"))
      .filter(heading => heading.textContent?.trim());
    const first = headings[0];
    if (first?.tagName === "H1" && first.textContent?.trim() === title.trim()) headings.shift();
    const links = new Map<string, string>();
    for (const card of body.querySelectorAll<HTMLAnchorElement>("a.preview-subpage-card[href^='#craft-subpage=']")) {
      const href = card.getAttribute("href")!;
      const label = card.textContent?.trim();
      if (label && !links.has(href)) links.set(href, label);
    }
    setNavigation({ headings, subpages: Array.from(links, ([href, title]) => ({ href, title })) });
  }, [children, title]);

  function jumpTo(heading: HTMLElement) {
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView?.({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  }

  return <>
    {navigation.headings.length > 0 && <nav className="library-paper-toc" aria-label="本页目录">
      <div className="library-paper-section-label">本页目录</div>
      <ul>{navigation.headings.map(heading => <li key={heading.id}>
        <button type="button" onClick={() => jumpTo(heading)}>{heading.textContent}</button>
      </li>)}</ul>
    </nav>}
    <div className="library-paper-document-body" ref={bodyRef}>{children}</div>
    {navigation.subpages.length > 0 && <section className="library-paper-subpages" aria-label="下级子页面">
      <div className="library-paper-section-label">下级子页面 ({navigation.subpages.length})</div>
      <ul>{navigation.subpages.map(({ href, title }) => <li key={href}>
        <button type="button" className="library-paper-subpage-open" title={title} onClick={() => onOpenSubpage(href, title)}>
          <span className="preview-craft-mini-doc-wrap is-compact" aria-hidden="true"><span className="preview-craft-mini-doc"><i className="t" style={{ width: "68%" }} /><i className="m" style={{ width: "92%" }} /><i className="ind" style={{ width: "70%" }} /><i className="m" style={{ width: "80%" }} /></span></span><span>{title}</span>
        </button>
        {compare && <button type="button" className="library-paper-subpage-compare" aria-label={`并排对照 ${title}`} onClick={() => compare(href, title)}>并排</button>}
      </li>)}</ul>
    </section>}
  </>;
}
