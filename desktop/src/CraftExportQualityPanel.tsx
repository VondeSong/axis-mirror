import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { useState } from "react";

export type CraftExportQuality = {
  qualityReportPath?: string;
  qualityPages?: Record<string, string[]>;
};

export function CraftExportQualityPanel({ result }: { result: CraftExportQuality }) {
  const [error, setError] = useState("");
  const path = result.qualityReportPath;
  if (!path) return null;
  const titleCounts = new Map<string, number>();
  const groups = Object.entries(result.qualityPages ?? {}).map(([key, issues]) => {
    const suffix = / · ([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/i.exec(key);
    const title = suffix ? key.slice(0, suffix.index) : key;
    titleCounts.set(title, (titleCounts.get(title) ?? 0) + 1);
    return { key, title, issues };
  });
  return <section aria-label="阅读库质量">
    {result.qualityPages && <details>
      <summary>阅读库质量 · {groups.length ? "有待核对项目" : "未发现问题"}</summary>
      {groups.map(({ key, title, issues }) => <details key={key}>
        <summary>{titleCounts.get(title) === 1 ? title : key}（{issues.length}）</summary>
        <ul>{issues.map((message, i) => <li key={i}>{message}</li>)}</ul>
      </details>)}
    </details>}
    <button type="button" onClick={async () => {
      setError("");
      try {
        await revealItemInDir(path);
      } catch (reason) {
        setError(`无法定位报告 ${path}（${String(reason)}）`);
      }
    }}>显示质量报告文件</button>
    {error && <p role="alert">{error}</p>}
  </section>;
}
