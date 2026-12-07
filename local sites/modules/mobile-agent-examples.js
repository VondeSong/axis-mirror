// The examples use the same session history, drafts and result actions as ordinary chats.
const mobileAgentExamples = (() => {
  const {cases, docs, web} = mobileAgentCaseData;
  const labels = { recall: "本机召回", report: "网页复核报告", interrupted: "核验中断恢复", zero: "零命中", readonly: "历史只读" };
  const sourceLinks = [
    "https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html",
    "https://www.w3.org/TR/wai-aria-1.2/#status",
    "https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Reference/Roles/log_role",
    "https://html.spec.whatwg.org/multipage/interactive-elements.html#the-details-element",
    "https://drafts.csswg.org/css-scroll-anchoring-1/",
    "https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/prefers-reduced-motion",
    "https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/"
];
  const iconNames = { fileSearch:"file-search", fileText:"file-text", checkSq:"square-check", alertTriangle:"triangle-alert" };
  const icon = name => `<i data-lucide="${iconNames[name] || name}" aria-hidden="true"></i>`;
  const inline = text => escapeHtml(text).replace(/\x60([^\x60]+)\x60/g, '<code class="inline-code">$1</code>');
  const badge = site => `<span class="favicon-chip fav-${site}" title="${site}">${({W3C:"W3", MDN:"M", WHATWG:"✓", WAI:"WAI", Hub:"H"})[site]}</span>`;
  function textFromHtml(html) {
    const doc = new DOMParser().parseFromString(html.replace(/<\/(li|p|h3)>/g, "</$1>\n"), "text/html");
    return doc.body.textContent.trim().replace(/\n\s+/g,"\n");
  }
  function reportText(rep) {
    return [rep.title, rep.summary, ...rep.tableRows.map(r => [r.item, r.decision, r.evidence, r.cite].join(" · ")),
      ...rep.bullets.map(b => b.title+" · "+b.body), ...rep.checklist.map(r => r.id + ". " + r.title)].join("\n");
  }
  function install() {
    for (const [key, item] of Object.entries(cases)) {
      const id = "case-" + key;
      if (state.agentSessions.some(s => s.id === id)) continue;
      const data = structuredClone(emptySession);
      for (const turn of item.turns) {
        data.agentMessages.push({id:turn.id+"-user", role:"user", text:turn.userText, contextMode:"auto-rag", example:key});
        data.agentMessages.push({id:turn.id, role:"assistant", example:key,
          provider:item.vendor === "DS" ? "deepseek" : "openai", modelName:item.modelShort,
          legacyOrigin:item.readOnly ? "原 VPS / Codex 只读快照" : undefined,
          text:turn.report ? reportText(turn.report) : turn.answerHtml ? textFromHtml(turn.answerHtml) : turn.interruptedCard.draftItems.join("\n")});
      }
      state.agentSessions.push({id, title:item.title, example:key, archived:false, legacyHandoff:item.readOnly, updated:"示例", data});
    }
  }
  function openCase(key) {
    if (!Object.hasOwn(cases, key)) return;
    state.pushStack = [];
    state.activeTab = "agents";
    state.activeSessionId = "case-" + key;
    closeSheet();
    renderAll();
    document.querySelector("#m-main").scrollTop = 0;
  }
  function groupNode(node) {
    if (node.type === "thought") return `<p class="cot-thought">${inline(node.text)}</p>`;
    if (node.type === "status") return `<div class="cot-mono-status">${escapeHtml(node.text)}</div>`;
    const context = node.type === "contextPrep";
    const body = context ? node.items.map(it => `<button type="button" class="ctx-item" data-process-doc="${it.id}">
      <span class="ctx-item-left">${icon(it.kind === "rule" ? "shield" : "file-text")}<span class="ctx-item-name">${escapeHtml(it.name)}</span>
      ${it.file ? `<span class="ctx-rule-pill">${it.file} · ${it.hash}</span>` : ""}</span><span class="ctx-item-meta">${it.meta || "查看"} ›</span></button>`).join("") ||
      '<div class="cot-mono-status">本轮检索已完成，未命中相关文档。</div>' : node.steps.map(step => {
        if (step.type === "status") return `<div class="cot-mono-status">${escapeHtml(step.text)}</div>`;
        const line = `<span class="tool-step-top">${icon(step.icon)}<span class="tool-step-label ${step.isWarning ? "is-warn" : ""}">${step.label}</span>
          ${step.countBadge ? `<span class="tool-step-badge">${step.countBadge}</span>` : ""}<span class="tool-step-extra">${step.techJson ? "技术记录 ›" : step.extra || ""}</span></span>
          <span class="tool-step-detail">${inline(step.detail)}</span>`;
        return step.techJson ? `<details data-disclosure="${step.id}"><summary class="tool-step">${line}</summary><pre class="tool-tech-json">${escapeHtml(step.techJson)}</pre></details>`
          : `<div class="tool-step">${line}</div>`;
      }).join("");
    return `<details class="cot-group" data-disclosure="${node.id}" ${node.openDefault ? "open" : ""}>
      <summary class="cot-group-head">${icon(context ? "layers" : node.icon)}<span class="cot-group-title">${node.summary || node.title}</span>
      ${node.badges ? `<span class="favicon-stack">${node.badges.map(badge).join("")}</span>` : ""}
      ${node.warnBadge ? `<span class="cot-warn-chip">${node.warnBadge}</span>` : ""}${icon("chevron-right")}</summary>
      <div class="cot-subrail">${body}</div></details>`;
  }
  function report(rep) {
    const citeIndexes = [1, 3, 5];
    return `<article class="ans-article"><h3>${rep.title}</h3><p>${inline(rep.summary)}</p>
      <div class="ans-table-card" tabindex="0" aria-label="复核对照表，可横向滚动"><table class="ans-table"><thead><tr><th>维度</th><th>推荐方案</th><th>依据与边界</th></tr></thead>
      <tbody>${rep.tableRows.map((r,i) => `<tr><th scope="row">${r.item}</th><td>${r.decision}</td><td>${r.evidence}<a class="cite-pill" href="${sourceLinks[citeIndexes[i]]}" target="_blank" rel="noopener noreferrer">${r.cite} ↗</a></td></tr>`).join("")}</tbody></table></div>
      <ul class="report-points">${rep.bullets.map(b=>`<li><strong>${b.title}</strong> · ${b.body}<a class="cite-pill" href="${sourceLinks[b.source]}" target="_blank" rel="noopener noreferrer">${b.cite} ↗</a></li>`).join("")}</ul>
      <div class="check-card"><div class="check-head"><span>桌面验证清单 · 示例 ${rep.checklist.length}/15 项</span><button class="check-toggle" type="button" aria-expanded="false" data-toggle-checks>展开全部</button></div>
      ${rep.checklist.map((c,i)=>`<div class="check-row" ${i>2 ? "data-more-check hidden" : ""}><span>${c.id}. ${c.title}</span><span class="check-env">${c.env}</span></div>`).join("")}</div></article>`;
  }
  function recovery(turn, resolved, readOnly) {
    const card = turn.interruptedCard;
    if (resolved) return `<article class="ans-article"><h3>已按可读范围重新核对 · 示例</h3><ol>${card.draftItems.map(t=>`<li>${t}</li>`).join("")}</ol><p>未授权的收件箱仍待确认。</p></article>`;
    return `<section class="rec-card"><div class="rec-head"><span class="rec-icon">${icon("alertTriangle")}</span><div><h3 class="rec-title">${card.title}</h3><p class="rec-desc">${card.desc}</p></div></div>
      <div class="rec-actions">${readOnly ? "" : `<button type="button" class="rec-btn-primary" data-process-resume>${icon("play")}继续完成</button>`}
      <button type="button" class="rec-btn-sec" data-process-scope>${icon("database")}核对资料范围</button></div>
      <details data-disclosure="int-draft"><summary class="rec-btn-sec">草稿预览 ${icon("chevron-right")}</summary>
      <div class="rec-draft-box"><div class="rec-draft-head"><strong>${card.draftTitle}</strong><span class="rec-draft-tag">未存入</span></div>
      <ul class="rec-draft-list">${card.draftItems.map(t=>`<li>${t}</li>`).join("")}</ul></div></details></section>`;
  }
  function render(msg, session) {
    const turn = cases[msg.example].turns.find(t=>t.id===msg.id);
    if (!turn) return "";
    const resolved = !!msg.resumed;
    const saved = state.savedNoteMsgIds[msg.id], task = state.convertedTaskMsgIds[msg.id];
    const hasResult = !turn.interruptedCard || resolved;
    const hasSources = !!turn.sourcesCount;
    return `<section class="agent-process" data-example-turn="${msg.example}" aria-label="公开工作过程示例">
      <div class="process-sr-only" role="status" data-play-status></div><div class="cot-root"><div class="cot-head"><button type="button" class="cot-toggle" data-process-toggle aria-controls="process-${turn.id}" aria-expanded="${turn.cotOpenDefault}">
        <span class="cot-time">用时 ${turn.duration}</span>${turn.statusBadge ? `<span class="cot-status-badge">${resolved ? "已续跑" : turn.statusBadge}</span>` : ""}
        ${turn.recallHint ? `<span class="cot-hint">· ${turn.recallHint}</span>` : ""}${icon("chevron-right")}</button>
        <button type="button" class="cot-more" aria-label="过程选项" aria-expanded="false" data-process-options>${icon("ellipsis")}</button></div>
        <div class="cot-options" hidden><div class="cot-opt-kv"><span>示例请求回执</span><span>${turn.httpReceipt}</span></div><div class="cot-opt-btns">
        <button type="button" class="cot-opt-btn" data-process-copy>${icon("copy")}复制过程摘要</button>${turn.interruptedCard && resolved && !session.archived ? '<button type="button" class="cot-opt-btn" data-process-rewind>重播中断示例</button>' : ""}${turn.report ? `<button type="button" class="cot-opt-btn" data-process-play>${icon("play")}回放流式过程</button>` : ""}${hasSources ? `<button type="button" class="cot-opt-btn" data-process-sources>查看来源</button>` : ""}</div></div>
        <div class="cot-rail" id="process-${turn.id}" ${turn.cotOpenDefault ? "" : "hidden"}>${turn.timeline.map(groupNode).join("")}</div></div>
      ${turn.report ? report(turn.report) : turn.interruptedCard ? recovery(turn, resolved, session.archived) : `<article class="ans-article">${turn.answerHtml}</article>`}
      ${hasResult ? `<div class="ans-footer"><div class="ans-actions">
        <button type="button" class="ans-act-btn" data-agent-copy="${msg.id}">${icon("copy")}复制</button>
        <button type="button" class="ans-act-btn" data-agent-save-note="${msg.id}">${icon("file-text")}${saved ? "查看日志" : "存入日志"}</button>
        <button type="button" class="ans-act-btn" data-agent-to-task="${msg.id}">${icon("checkSq")}${task ? "查看任务" : "创建任务"}</button></div>
        ${hasSources ? `<button type="button" class="ans-src-pill" data-process-sources>${icon(turn.sourceKind === "web" ? "globe" : "layers")}${turn.sourceKind === "web" ? "网页来源 7/14" : turn.sourcesCount+" 个来源"}</button>` : ""}</div>` : ""}</section>`;
  }
  function sheet(title, body, setup) {
    openSheet(box => {
      box.innerHTML = `<section class="process-sheet"><header><h2>${escapeHtml(title)}</h2><button type="button" data-process-close>完成</button></header><div class="process-sheet-body">${body}</div></section>`;
      box.querySelector("[data-process-close]").onclick = closeSheet;
      setup?.(box);
    });
  }
  function showDoc(id) {
    const doc = docs[id];
    if (doc) showSnapshot(doc);
  }
  function showSnapshot(doc) {
    sheet(doc.title, `<p class="cot-mono-status">${escapeHtml(doc.meta)} · 示例快照</p><p>${escapeHtml(doc.body)}</p>`);
  }
  function sources(turn) {
    if (turn.sourceKind === "web") {
      sheet("网页来源 · 示例 7/14 篇", `<input type="search" placeholder="筛选标题或域名" aria-label="筛选网页来源">${web.map((s,i)=>`<a class="process-source" target="_blank" rel="noopener noreferrer" href="${sourceLinks[i]}">${badge(s.badge)}<span>${s.title}<small>${s.host}</small></span>↗</a>`).join("")}<p data-no-source hidden>没有匹配的来源</p>`, box=>{
        box.querySelector("input").oninput = e=>{
          const query=e.target.value.trim().toLowerCase(), links=[...box.querySelectorAll(".process-source")];
          links.forEach(a=>a.hidden=!a.textContent.toLowerCase().includes(query));
          box.querySelector("[data-no-source]").hidden=links.some(a=>!a.hidden);
        };
      });
    } else {
      const items=turn.timeline.flatMap(n=>(n.items || []).filter(it=>it.kind==="doc"));
      sheet(`本轮资料 · ${items.length} 篇`,items.map(it=>`<button type="button" class="process-source" data-doc="${it.id}">${icon("file-text")}<span>${it.name}<small>${it.meta}</small></span>›</button>`).join(""),box=>{
        box.querySelectorAll("[data-doc]").forEach(btn=>btn.onclick=()=>showDoc(btn.dataset.doc));
      });
    }
  }
  function bind(container, session) {
    const choices = sessionData(session).cotExpandedMap;
    container.querySelectorAll("[data-example-turn]").forEach(root => {
      const turn = cases[root.dataset.exampleTurn].turns[0];
      const msg = sessionData(session).agentMessages.find(m=>m.id===turn.id);
      const toggle = root.querySelector("[data-process-toggle]");
      const rail = root.querySelector(".cot-rail");
      const setOpen = open => { toggle.setAttribute("aria-expanded", String(open)); rail.hidden = !open; };
      setOpen(choices[turn.id] ?? turn.cotOpenDefault);
      toggle.onclick = () => { choices[turn.id]=rail.hidden; setOpen(rail.hidden); persist(); };
      const options = root.querySelector("[data-process-options]");
      options.onclick = () => {
        const panel = root.querySelector(".cot-options");
        panel.hidden = !panel.hidden;
        options.setAttribute("aria-expanded", String(!panel.hidden));
      };
      root.querySelectorAll("[data-disclosure]").forEach(d=>{
        const key=d.dataset.disclosure;
        if (key in choices) d.open=choices[key];
        d.querySelector(":scope > summary").onclick=()=>{ choices[key]=!d.open; persist(); };
        d.ontoggle=()=>{ if (d.isConnected && choices[key]!==d.open) { choices[key]=d.open; persist(); } };
      });
      const checks = root.querySelector("[data-toggle-checks]");
      if (checks) {
        const setChecks = open => {
          checks.setAttribute("aria-expanded", String(open));
          checks.textContent = open ? "收起部分" : "展开全部";
          root.querySelectorAll("[data-more-check]").forEach(row => row.hidden=!open);
        };
        setChecks(Boolean(choices.checklist));
        checks.onclick=()=>{ choices.checklist=!choices.checklist; setChecks(choices.checklist); persist(); };
      }
      const play = root.querySelector("[data-process-play]");
      if (play) play.onclick = () => {
        if (play.disabled) return;
        const nodes = [...rail.children];
        const answer = root.querySelector(".ans-article");
        const actions = root.querySelector(".ans-footer");
        const time = root.querySelector(".cot-time");
        const status = root.querySelector("[data-play-status]");
        const timerStart = performance.now();
        let following = true, reviewed = false, index = 0;
        const pause = () => { following = false; reviewed = true; };
        const jump = document.getElementById("agent-jump-latest");
        const follow = () => { following = true; };
        const controller = new AbortController();
        const opts = { signal:controller.signal, passive:true };
        container.addEventListener("wheel", pause, opts);
        container.addEventListener("touchmove", pause, opts);
        container.addEventListener("keydown", pause, opts);
        rail.addEventListener("click", pause, opts);
        rail.addEventListener("focusin", pause, opts);
        toggle.addEventListener("click", pause, opts);
        jump.addEventListener("click", follow, opts);
        play.disabled = true;
        setOpen(true);
        root.querySelector(".cot-options").hidden = true;
        options.setAttribute("aria-expanded", "false");
        options.focus({preventScroll:true});
        nodes.forEach(n => n.hidden=true);
        answer.hidden = actions.hidden = true;
        time.classList.add("cot-shimmer");
        time.textContent="已处理 0 秒";
        status.textContent="正在回放网页复核";
        const tick = () => {
          if (!root.isConnected) { controller.abort(); return; }
          if (index < nodes.length) {
            const node = nodes[index++];
            node.hidden=false;
            time.textContent=`已处理 ${Math.floor((performance.now()-timerStart)/1000)} 秒`;
            if (node.matches(".cot-group")) status.textContent=node.querySelector("summary").textContent.trim();
            if (following) container.scrollTop=container.scrollHeight;
            setTimeout(tick, 650);
            return;
          }
          controller.abort();
          answer.hidden=actions.hidden=false;
          time.classList.remove("cot-shimmer");
          time.textContent="用时 "+turn.duration;
          if (following && !reviewed) { setOpen(false); choices[turn.id]=false; persist(); }
          if (following) container.scrollTop=container.scrollHeight;
          status.textContent="示例回放完成，复核报告已显示";
          play.disabled=false;
          syncAgentScroll();
        };
        tick();
      };
      root.querySelectorAll("[data-process-doc]").forEach(btn=>btn.onclick=()=>showDoc(btn.dataset.processDoc));
      root.querySelectorAll("[data-process-sources]").forEach(btn=>btn.onclick=()=>sources(turn));
      root.querySelector("[data-process-copy]").onclick=async()=>{
        const lines=turn.timeline.map(n=>n.text || [n.summary || n.title,...(n.items||[]).map(x=>x.name),...(n.steps||[]).map(x=>x.text || x.label+" · "+x.detail)].join("\n"));
        try { await navigator.clipboard.writeText([turn.httpReceipt,...lines].join("\n")); showToast("已复制工作过程摘要"); }
        catch { showToast("浏览器未允许复制，可选中过程文字复制"); }
      };
      const scope=root.querySelector("[data-process-scope]");
      if(scope) scope.onclick=()=>sheet("本轮资料范围",'<p>已读取 OS 工程材料与当前任务列表。滴答收件箱中的逾期任务未获授权。</p><button type="button" class="process-source" data-rule>OS 知识库工作规则 · ae2f4fc ›</button>',box=>box.querySelector("[data-rule]").onclick=()=>showDoc("rule-os"));
      const rewind=root.querySelector("[data-process-rewind]");
      if (rewind) rewind.onclick=()=>{ msg.resumed=false; msg.text=turn.interruptedCard.draftItems.join("\n"); renderAll(); };
      const resume=root.querySelector("[data-process-resume]");
      if(resume) resume.onclick=()=>{
        msg.resumed=true;
        msg.text="已按可读范围重新核对（示例）\n"+turn.interruptedCard.draftItems.join("\n");
        renderAll();
        showToast("已按原范围完成示例续跑，先前异常记录可回看");
      };
    });
  }
  function vendorIcon(vendor) {
    if (vendor === "deepseek") return '<span class="agent-vendor ds"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#0284C7" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 13.2C5.2 9.2 9.4 7 13.8 7.6c2.6.35 4.8 1.6 6.2 3.3-1.4.4-2.5 1.1-3.2 2.1.9.3 2 .3 3.1-.1-.9 2.6-3.7 4.6-7.6 4.6-4.1 0-7.2-1.8-8.8-4.3Z"/><circle cx="14.2" cy="11.2" r="1" fill="#0284C7"/></svg></span>';
    if (vendor === "openai") return '<span class="agent-vendor"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3.5a4.2 4.2 0 0 1 3.7 2.2l2.1 1.2a4.2 4.2 0 0 1 1.5 5.7 4.2 4.2 0 0 1-1.5 5.7l-2.1 1.2a4.2 4.2 0 0 1-7.4 0l-2.1-1.2a4.2 4.2 0 0 1-1.5-5.7 4.2 4.2 0 0 1 1.5-5.7l2.1-1.2A4.2 4.2 0 0 1 12 3.5Z"/><circle cx="12" cy="12" r="2.5"/></svg></span>';
    return icon(vendor === "archive" ? "archive" : "settings-2");
  }
  return {labels, install, openCase, render, bind, vendorIcon, showSnapshot};
})();
