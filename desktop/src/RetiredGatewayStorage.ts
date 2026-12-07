export function readRetiredHandoffSelections() {
  const entries: { origin: string; report: string; files: string[] }[] = [];
  const prefix = "hub-handoff-selection:";
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(prefix)) continue;
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "null");
      if (Array.isArray(saved?.files)) entries.push({
        origin: key.slice(prefix.length),
        report: typeof saved.report === "string" ? saved.report : "",
        files: saved.files.filter((file: unknown): file is string => typeof file === "string"),
      });
    } catch { /* A damaged selection does not hide the remaining entries. */ }
  }
  return entries;
}
