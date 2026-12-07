import type { LibrarySummary } from "./SearchTypes";

function providerBadge(provider: string, name: string) {
  switch (provider) {
    case "craft": return { glyph: "C", tone: "craft" };
    case "obsidian": return { glyph: "O", tone: "obsidian" };
    case "feishu": return { glyph: "飞", tone: "feishu" };
    case "dida365": return { glyph: "✓", tone: "dida" };
    case "x": return { glyph: "X", tone: "x" };
    case "telegram": return { glyph: "TG", tone: "telegram" };
    default: return { glyph: (name.trim()[0] || "库").toUpperCase(), tone: "default" };
  }
}

export function MobileLibraryBadge({ library }: { library: Pick<LibrarySummary, "provider" | "name"> }) {
  const badge = providerBadge(library.provider, library.name);
  return <span className={`bw-lib-badge is-${badge.tone}`} aria-hidden="true">{badge.glyph}</span>;
}
