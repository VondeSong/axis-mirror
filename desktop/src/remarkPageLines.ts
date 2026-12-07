type InlineNode = {
  type: string;
  url?: string;
  children?: InlineNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
  data?: { hProperties?: Record<string, unknown> };
};

/** Mark only complete body lines; a link in a list, a heading or prose stays inline. */
export function remarkPageLines() {
  return (tree: InlineNode, file: { value: unknown }) => {
    const source = String(file.value);
    for (const paragraph of tree.children ?? []) {
      if (paragraph.type !== "paragraph") continue;
      for (const link of paragraph.children ?? []) {
        const start = link.position?.start.offset, end = link.position?.end.offset;
        if (link.type !== "link" || !link.url?.startsWith("#obsidian-wikilink=") ||
          start === undefined || end === undefined) continue;
        const prevLine = start > 0 ? source.lastIndexOf("\n", start - 1) + 1 : 0;
        const nextLine = source.indexOf("\n", end);
        if (source.slice(prevLine, start).trim() || source.slice(end, nextLine === -1 ? source.length : nextLine).trim()) continue;
        // Heading and block anchors keep their existing precise navigation.
        if (/%23/i.test(link.url)) continue;
        link.data ??= {}; link.data.hProperties ??= {};
        link.data.hProperties.axisPageLine = true;
      }
    }
  };
}
