import { useState } from "react";

const pages = [
  { title: "活动说明", body: "活动面向社区读者，请提前准备一本想交流的书。", sensitive: false },
  { title: "场地指南", body: "请从东侧入口签到。", sensitive: true },
];

export function CraftSharePackage({ space }: { space: string }) {
  const [selected, setSelected] = useState<string[]>([]);
  const [allowMap, setAllowMap] = useState(false);
  const [removeLink, setRemoveLink] = useState(false);
  const [receipt, setReceipt] = useState("");
  const scope = pages.filter(page => selected.includes(page.title));
  const hasGuide = scope.some(page => page.sensitive);
  const includeMap = hasGuide && allowMap;
  const ready = scope.length > 0 && (!hasGuide || removeLink);

  function download() {
    if (!ready) return;
    const map = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 80" width="240" role="img" aria-label="东侧入口示意"><rect width="240" height="80" fill="#eef2fa"/><text x="20" y="46">东侧入口 → 签到处</text></svg>';
    const html = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>社区活动分享包</title><main>' +
      scope.map(page => '<article><h1>' + page.title + '</h1><p>' + page.body + '</p>' + (page.sensitive && includeMap ? map : '') + '</article>').join('') + '</main></html>';
    const url = URL.createObjectURL(new Blob([html], {type: "text/html;charset=utf-8"}));
    const link = document.createElement("a");
    link.href = url;
    link.download = "社区活动-示例分享包.html";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setReceipt(`已请求下载独立 HTML 分享包，含 ${scope.length} 页、${includeMap ? 1 : 0} 件附件，已移除 ${hasGuide ? 1 : 0} 个敏感链接。可离线打开检查后自行发送。`);
  }

  return <section className="craft-export-section" aria-label="选页生成本地分享包">
    <h4>{space} · 选页生成本地分享包</h4>
    <p>以下为社区活动示例。仅勾选的正文和允许的附件会写入下载文件。原件、清单、内部材料和回收站均排除。</p>
    {pages.map(page => <label key={page.title} style={{display:"block",padding:"6px 0"}}>
      <input type="checkbox" checked={selected.includes(page.title)} onChange={e => {
        setSelected(e.target.checked ? [...selected, page.title] : selected.filter(title => title !== page.title));
        if (page.sensitive) { setAllowMap(false); setRemoveLink(false); }
        setReceipt("");
      }}/> {page.title}
    </label>)}
    {hasGuide && <div className="craft-export-issues"><strong>场地指南 · 分享前检查</strong>
      <p>报名入口含临时访问参数。移除整个地址后保留签到说明。</p>
      <label><input type="checkbox" checked={removeLink} onChange={e => {setRemoveLink(e.target.checked); setReceipt("");}}/> 移除敏感链接</label>
      <p><label><input type="checkbox" checked={allowMap} onChange={e => {setAllowMap(e.target.checked); setReceipt("");}}/> 允许附带入口示意图</label></p>
    </div>}
    <p>本次范围 · {scope.map(p => p.title).join("、") || "尚未选页"} · {includeMap ? 1 : 0} 件附件</p>
    <button type="button" className="ce-btn ce-primary" disabled={!ready} onClick={download}>下载示例分享包</button>
    {receipt && <p role="status">{receipt}</p>}
  </section>;
}
