export interface AxisWebLink { href: string; label?: string }

/** One complete Markdown row. Keep the original spelling and destination in the document. */
export function parseAxisWebLink(source: string): AxisWebLink | null {
  if (/^[ ]{4}|^ *\t|[\r\n]/.test(source)) return null;
  const value = source.trim();
  const named = /^\[((?:\\.|[^\[\]\\])*)\]\((?:<([^<>]+)>|([^\s<>]+))(?:[ \t]+(?:"[^"]*"|'[^']*'))?\)$/.exec(value);
  if (named && /[*_`<>]|~~|==|%%/.test(named[1])) return null;
  const href = named ? named[2] ?? named[3] : /^<(https?:\/\/[^<>]+)>$/i.exec(value)?.[1] ?? value;
  if (!/^https?:\/\/[^/?#]/i.test(href) || /[\s<>"'`\u0000-\u001f\\]/.test(href)) return null;
  if (named?.[3]) {
    let depth = 0;
    for (const char of href) {
      if (char === "(") depth++;
      if (char === ")" && --depth < 0) return null;
    }
    if (depth !== 0) return null;
  }
  try {
    const url = new URL(href);
    if (!url.hostname || url.username || url.password) return null;
    const label = named?.[1].replace(/\\([\\[\]])/g, "$1").trim();
    return label ? { href, label } : { href };
  } catch { return null; }
}
