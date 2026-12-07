/* Axis mobile review. No network or build step is required to load this module. */
window.createAxisReview = function (options) {
  "use strict";
  const {state,cards,documents,escapeHtml:esc,renderAll,persist,showToast,openPushView,rememberRoute,demo=false}=options;
  const data=window.AxisReviewData, {types,ratings,stages}=data;
  const nameOf = id => data.deckPath(state.reviewDecks,id);
  const deckOf = id => state.reviewDecks.find(item=>item.id===id);
  const cardOf = id => cards.find(item=>item.id===id);
  const draftOf = id => state.inboxCards.find(item=>item.id===id);
  const sourceOf = card => documents.find(doc=>doc.id===card.docId);
  function suggestDeck(card) {
    const manual = draftTargetDeck.get(card.id);
    if (manual && deckOf(manual)) return deckOf(manual);
    const hay = data.searchText([card.source, card.front, card.back, ...(card.tags || [])].join(" "));
    const decks = state.reviewDecks.toSorted(deckSort);
    if (!decks.length) return null;
    const direct = decks.find(d => hay.includes(data.searchText(d.name)));
    if (direct) return direct;
    const rules = [
      { keys: ["liquid glass", "craft", "毛玻璃", "ui", "视觉", "交互"], match: "craft" },
      { keys: ["sqlite", "检索", "path_prefix", "架构", "范围", "longmemeval", "记忆"], match: "核心架构" },
      { keys: ["vps", "codex", "助手", "agent"], match: "vps" },
      { keys: ["oss", "同步", "速记", "容灾", "obsidian"], match: "同步" }
    ];
    for (const rule of rules) {
      if (rule.keys.some(k => hay.includes(k))) {
        const hit = decks.find(d => data.searchText(d.name).includes(rule.match));
        if (hit) return hit;
      }
    }
    if (lastUsedDeckId && deckOf(lastUsedDeckId)) return deckOf(lastUsedDeckId);
    return decks[0];
  }

  const nextStamp = item => Math.max(Date.now(), (item?.updatedAt ?? 0)+1);
  const dueCount = () => data.plan(state,cards).eligible;
  const label = (name, content) => '<label class="rv-field"><span>'+esc(name)+'</span>'+
    content.replace(/^<(input|select|textarea)\b/,'<$1 aria-label="'+esc(name)+'"')+'</label>';
  const attr = (text) => esc(text ?? "");
  const option = (value, name, current) => '<option value="'+attr(value)+'"'+(String(value)===String(current)?' selected':'')+'>'+esc(name)+'</option>';
  const action = (key,name,options={}) => '<button type="button" data-rv="'+key+'"'+
    (options.id===undefined ? '' : ' data-rv-id="'+attr(options.id)+'"')+
    (options.label ? ' aria-label="'+attr(options.label)+'"' : '')+
    ' class="rv-btn'+(options.primary?' rv-primary':'')+(options.ghost?' rv-ghost':'')+(options.sm?' rv-sm':'')+(options.danger?' rv-danger':'')+(options.cls?' '+options.cls:'')+'"'+
    (options.disabled?' disabled':'')+'>'+esc(name)+'</button>';
  const group = content => '<div class="rv-actions">'+content+'</div>';
  const toolbar = content => '<div class="rv-toolbar">'+content+'</div>';
  const empty = text => '<p class="rv-empty">'+esc(text)+'</p>';
  const note = text => '<p class="rv-note">'+esc(text)+'</p>';
  const metric = (value,title) => '<div><strong>'+esc(value)+'</strong><small>'+esc(title)+'</small></div>';
  const info = text => '<p class="rv-prose">'+esc(text)+'</p>';
  const checked = yes => yes ? " checked" : "";
  const typeOptions = (kind,all=false) => (all?option("all","所有题型",kind):"")+
    Object.entries(types).map(([key,name])=>option(key,name,kind)).join("");
  const selectDeck = (selected,blank,excluded=new Set()) => (blank ? option("",blank,selected) : "")+
    state.reviewDecks.filter(d=>!excluded.has(d.id)).sort(data.sortName).map(d=>option(d.id,nameOf(d.id),selected)).join("");
  const folderOptions = selected => option("","不归入文件夹",selected)+
    state.reviewFolders.toSorted(data.sortName).map(f=>option(f.id,f.name,selected)).join("");
  const scheduleFields = ["dueAt","intervalDays","lastReviewedAt","memory","repetitions","lapses"];
  const snapshotSchedule = card => Object.fromEntries(scheduleFields.map(key=>[key,card[key] ?? null]));
  const lastEvent = () => state.reviewEvents.find(event=>event.id===state.reviewRound?.last?.eventId);
  const rateUndoAvailable = () => {
    const last=state.reviewRound?.last, event=lastEvent(), card=cardOf(last?.id);
    return Boolean(event && card && card.lastReviewedAt===event.at && card.status!=="suspended" && !state.reviewRound.queue.includes(card.id));
  };

  const browse = {deckQuery:"", cardsQuery:"", type:"all", stage:"all", tag:"", sort:"due", ascending:"default", source:"", limit:40, selected:new Set(), selecting:false};
  const inbox = {query:"",type:"all",limited:24,manage:false,selected:new Set()};
  const expandedTree = () => new Set(state.reviewTreeOpen);
  function rememberTree(key, open) {
    const expanded=expandedTree();
    if (expanded.has(key)===open) return;
    if (open) expanded.add(key);else expanded.delete(key);
    state.reviewTreeOpen=[...expanded];
    persist();
  }
  let statsRange=7, heatmapScroll=null, deckUndo=null, modalRoot=null, modalReturn=null, modalBeforeClose=null, transferBusy=null;
  let studyMore=false, detailsOpen=new Set(), peekedDrafts=new Set(), draftTargetDeck=new Map(), lastUsedDeckId="", inboxUndo=null;

  function transaction(change,{message="",touch=true,redraw=true}={}) {
    const before=structuredClone(Object.fromEntries(data.keys.map(key=>[key,state[key]])));
    const originalCards=structuredClone(cards);
    const route={reviewSubTab:state.reviewSubTab,reviewDeck:state.reviewDeck,reviewDraftId:state.reviewDraftId};
    try {
      change();
      if (touch) state.reviewTransfer.changedAt=Math.max(Date.now(),state.reviewTransfer.changedAt+1);
      if (!persist()) throw Error("浏览器本机保存失败，原有闪卡记录已保留。");
    } catch (error) {
      Object.assign(state,before,route);
      cards.splice(0,cards.length,...originalCards);
      showToast(error.message || String(error));
      return false;
    }
    if (redraw) renderAll();
    if (message) showToast(message);
    return true;
  }

  function ensureModal() {
    if (modalRoot) return modalRoot;
    modalRoot=document.createElement("dialog");
    modalRoot.className="rv-dialog";
    modalRoot.setAttribute("aria-labelledby","rv-dialog-title");
    document.body.append(modalRoot);
    modalRoot.addEventListener("cancel",event=>{event.preventDefault(); dismissModal(false);});
    modalRoot.addEventListener("click",event=>{
      if (event.target.closest("[data-rv-dialog-close]") || (event.target===modalRoot && !modalRoot.classList.contains("rv-dialog-editor"))) dismissModal(false);
    });
    return modalRoot;
  }

  function panel(title, content, setup, beforeClose=null, options={}) {
    const root=ensureModal();
    if (!root.open) modalReturn=document.activeElement;
    modalBeforeClose=beforeClose;
    root.classList.toggle("rv-dialog-editor",Boolean(options.editor));
    root.classList.toggle("rv-dialog-fixed",Boolean(options.fixed));
    root.innerHTML=options.editor
      ? '<div class="rv-dialog-head"><button class="rv-btn rv-ghost rv-sm" type="button" data-rv-dialog-close aria-label="取消">取消</button>'+
        '<h2 id="rv-dialog-title">'+esc(title)+'</h2>'+
        (options.save ? '<button class="rv-btn rv-primary rv-sm" type="submit" form="rv-editor">保存</button>' : '<span></span>')+'</div>'+
        '<div class="rv-dialog-body">'+content+'</div>'
      : '<div class="rv-dialog-head"><h2 id="rv-dialog-title">'+esc(title)+'</h2>'+
        (options.save ? '<button class="rv-btn rv-primary rv-sm" type="submit" form="rv-editor">保存</button>' : '')+
        '<button class="rv-btn rv-ghost rv-sm" type="button" data-rv-dialog-close aria-label="关闭">关闭</button></div>'+
        '<div class="rv-dialog-body">'+content+'</div>';
    if (!root.open) root.showModal();
    setup?.(root.querySelector(".rv-dialog-body"));
    return root;
  }

  function dismissModal(force=false,restoreFocus=true) {
    if (!modalRoot?.open) return true;
    if (!force && modalBeforeClose?.()===false) return false;
    if (transferBusy) {transferBusy.abort(); transferBusy=null;}
    modalBeforeClose=null;
    modalRoot.close();
    if (restoreFocus && modalReturn?.isConnected) modalReturn.focus({preventScroll:true});
    modalReturn=null;
    return true;
  }

  function confirmPanel(title, message, onConfirm, {confirmText="确认", danger=false}={}) {
    panel(title, info(message)+toolbar('<span class="rv-toolbar-spacer"></span>'+
      '<button type="button" class="rv-btn rv-ghost rv-sm" data-rv-dialog-close>取消</button>'+
      '<button type="button" class="rv-btn rv-sm'+(danger?' rv-danger':' rv-primary')+'" data-rv-confirm-ok>'+esc(confirmText)+'</button>'),
      root=>{
        root.querySelector("[data-rv-confirm-ok]").onclick=()=>{
          dismissModal(true);
          onConfirm();
        };
      });
  }

  function openCardSource(card) {
    if (sourceOf(card)) {
      if (!dismissModal(false,false)) return;
      freezeClock();
      openPushView("doc-detail",card.docId);
    } else if (/^(https?:\/\/|obsidian:\/\/|craftdocs:\/\/)/i.test(card.sourcePath)) {
      window.open(card.sourcePath,"_blank","noopener,noreferrer");
    } else {
      panel("卡片来源",info(card.source || card.sourcePath || "这张卡片没有来源记录。")+
        (card.evidence?'<h3>来源依据</h3>'+info(card.evidence):""));
    }
  }

  const source = (card, compact=false) => (card.source || card.sourcePath || card.docId)
    ? '<button type="button" class="rv-btn rv-ghost rv-sm rv-source" data-card-source="'+attr(card.docId || card.id)+'">'+(compact?'来源':'↗ 来源'+
      (card.source?' · '+esc(card.source):''))+'</button>' : "";

  function bindSource(container,card) {
    container.querySelectorAll("[data-card-source]").forEach(button=>button.onclick=()=>openCardSource(card));
  }

  // Only render package-local files and user-selected media inline. External links open on demand.
  function localMedia(item) {
    return /^data:[\w.+/-]+;base64,/i.test(item.url) && !/^data:(?:image\/svg|text\/html)/i.test(item.url)
      || /^media\/[\w./-]+$/i.test(item.url) && !item.url.includes("..");
  }

  function mediaHtml(item) {
    const url=attr(item.url), title=attr(item.title || "附件");
    if (!localMedia(item)) {
      return /^https?:\/\//i.test(item.url) ? '<a class="rv-btn" href="'+url+'" target="_blank" rel="noopener noreferrer">'+title+'</a>'
        : note(item.title+" · 此附件需要原生 Hub 读取");
    }
    if (item.mimeType.startsWith("image/")) return '<a href="'+url+'" target="_blank" rel="noopener" aria-label="查看原图：'+title+'"><img loading="lazy" src="'+url+'" alt="'+title+'"></a>';
    if (item.mimeType.startsWith("audio/")) return '<audio controls preload="metadata" src="'+url+'" aria-label="'+title+'"></audio>';
    if (item.mimeType.startsWith("video/")) return '<video controls playsinline preload="metadata" src="'+url+'" aria-label="'+title+'"></video>';
    return '<a class="rv-btn" download="'+title+'" href="'+url+'">'+title+'</a>';
  }

  function media(card,placement,omitImage=false) {
    const items=card.media.filter(item=>(item.placement||"answer")===placement && (!omitImage || !item.mimeType.startsWith("image/")));
    return items.length ? '<div class="rv-media">'+items.map(mediaHtml).join("")+'</div>' : "";
  }

  const imageOf = card => card.media.find(item=>item.mimeType.startsWith("image/"));

  function occlusion(card,revealed=false,editing=false) {
    const image=imageOf(card);
    if (!image || !localMedia(image)) return image ? mediaHtml(image) : "";
    const regions=(card.cardData.occlusions || []).filter(data.validBox);
    return '<div class="rv-occlusion'+(revealed?' is-revealed':'')+(editing?' is-editor':'')+'">'+
      '<img src="'+attr(image.url)+'" draggable="false" alt="'+attr(image.title || "图片遮挡题")+'">'+
      regions.map((box,index)=>'<span class="rv-mask" style="left:'+box.x*100+'%;top:'+box.y*100+'%;width:'+box.width*100+
        '%;height:'+box.height*100+'%">'+(revealed?esc(box.label || ""):editing?index+1:"?")+'</span>').join("")+'</div>';
  }

  function tagHtml(card) {
    return card.tags.length?'<div class="rv-tags">'+card.tags.map(tag=>'<span>'+esc(tag)+'</span>').join("")+'</div>':"";
  }

  function clozeHtml(card, revealed=false) {
    if (card.cardType!=="cloze") return esc(card.front);
    const re=/\{\{c\d+::([^{}]+)\}\}|\{\{([^{}]+)\}\}/gi;
    let out="", last=0, match;
    while ((match=re.exec(card.front))) {
      out+=esc(card.front.slice(last,match.index));
      const parts=match[1]?match[1].split("::"):[match[2]];
      const answer=parts[0] ?? "", hint=parts[1];
      out+=revealed
        ? '<mark class="rv-cloze-reveal">'+esc(answer)+'</mark>'
        : '<span class="rv-cloze-blank">'+(hint?'［'+esc(hint)+'］':'［…］')+'</span>';
      last=re.lastIndex;
    }
    return out+esc(card.front.slice(last));
  }

  function cardContent(card,{details=false,answer=true}={}) {
    const image=card.cardType==="image_occlusion";
    return '<article class="rv-paper rv-card-content"><small>'+esc(types[card.cardType])+
      (card.deckId ? ' · '+esc(nameOf(card.deckId)) : '')+'</small><h2>'+clozeHtml(card,answer)+'</h2>'+
      media(card,"question",image)+(image?occlusion(card,answer):"")+
      (answer?'<section class="rv-answer"><h3>答案</h3>'+info(card.back)+media(card,"answer",image)+'</section>':"")+
      (answer && card.cardType==="multiple_choice" ? '<ol class="rv-objective">'+(card.cardData.options || []).map((item,index)=>
        '<li'+(index===card.cardData.correctIndex?' class="is-correct"':'')+'>'+esc(item)+(index===card.cardData.correctIndex?' ✓':'')+'</li>').join("")+'</ol>' : '')+
      (answer && card.cardType==="ordering" ? '<ol class="rv-objective">'+data.ordering(card).map(item=>'<li>'+esc(item)+'</li>').join("")+'</ol>' : '')+
      ((answer && (card.explanation || card.media.some(item=>item.placement==="explanation")))?'<h3>解释</h3>'+info(card.explanation)+media(card,"explanation",image):"")+
      (details && card.evidence?'<h3>依据</h3>'+info(card.evidence):'')+
      (details && typeof card.confidence==="number"?note('置信度 '+Math.round(card.confidence*100)+'%'):'')+
      (details?tagHtml(card)+source(card):'')+'</article>';
  }

  const timeText = date => Number.isFinite(date) && date>0 ? new Date(date).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}) : "—";
  const dateAt = (index, base=new Date()) => {const d=new Date(base); d.setDate(d.getDate()+index); return d;};
  const rateName = (rank) => ratings[rank-1];
  const interval = days => days<1 ? Math.round(days*1440)+" 分钟" : days+" 天";
  const percent = value => value==null ? "—" : Math.round(value*100)+"%";
  const reviewUtility = (extra="") => '<div class="rv-utility-links">'+extra+action("backup","备份与恢复",{ghost:true,sm:true})+action("sync","云同步 / 文件交换",{ghost:true,sm:true})+'</div>';
  const todayPlan = (deck="",children=false) => data.plan(state,cards,deck,children);
  const roundLabel = round => nameOf(round?.deck) || "全部牌组";
  const roundCurrent = () => cardOf(state.reviewRound?.queue[0]);

  function resetResponse(round,card=cardOf(round.queue[0])) {
    Object.assign(round,{face:"question",response:card ? data.initialResponse(card) : null,
      elapsedMs:0,startedAt:round.paused ? 0 : Date.now()});
  }

  function freezeClock(round=state.reviewRound) {
    if (!round?.queue.length || !round.startedAt) return;
    round.elapsedMs+=Math.max(0,Date.now()-round.startedAt);
    round.startedAt=0;
  }

  function resumeClock(round=state.reviewRound) {
    if (round?.queue.length && !round.paused && !round.startedAt) round.startedAt=Date.now();
  }

  function pauseRound(redirect=true) {
    const round=state.reviewRound;
    if (round) {freezeClock(round); round.paused=true;}
    if (redirect && state.reviewSubTab==="study") {state.reviewSubTab="today"; state.reviewDeck="";}
    studyMore=false;
  }

  function pruneRound(round=state.reviewRound) {
    if (!round?.queue.length) return;
    const previous=round.queue[0];
    round.queue=[...new Set(round.queue)].filter(id=>{
      const card=cardOf(id);
      const expected=round.scheduleKeys[id];
      return card && card.status!=="suspended" && (typeof expected==="number" ? (card.lastReviewedAt ?? 0)===expected : data.scheduleKey(card)===expected);
    });
    if (round.queue[0]!==previous) resetResponse(round);
    else if (roundCurrent()?.cardType==="ordering" && !round.response && round.face==="question") round.response=data.initialResponse(roundCurrent());
  }

  function begin(deck="",children=false,replace=false) {
    const existing=state.reviewRound;
    if (existing?.queue.length && !replace) {
      if (deck && (existing.deck!==deck || existing.includeSubdecks!==children)) {
        confirmPanel("切换复习范围","结束当前未完成的一轮并复习所选牌组？已保存的评分会保留。",()=>begin(deck,children,true),{confirmText:"开始新一轮"});
        return;
      }
    }
    if (!existing?.queue.length || replace) {
      const next=data.makeRound(state,cards,deck,children);
      if (!next) {showToast("这个范围目前没有可开始的卡片"); return;}
      state.reviewRound=next;
    }
    const round=state.reviewRound;
    pruneRound(round);
    round.paused=false;
    resumeClock(round);
    state.reviewDeck=round.deck;
    state.reviewSubTab="study";
    studyMore=false;
    renderAll();
  }

  function grantExtra(deck="",children=false) {
    const plan=todayPlan(deck,children), quantity=Math.min(5,plan.newWaiting);
    if (!quantity || state.reviewRound?.queue.length || !state.reviewPrefs.limit) return;
    const today=data.day();
    if (transaction(()=>{
      const prefs=state.reviewPrefs;
      state.reviewPrefs={...prefs,day:today,extra:(prefs.day===today?prefs.extra:0)+quantity};
    },{touch:false,redraw:false})) begin(deck,children,true);
  }

  function rate(card,rank) {
    const round=state.reviewRound;
    if (!card || roundCurrent()!==card || round.face!=="answer" || round.paused) return;
    if (!Number.isInteger(rank) || rank<1 || rank>4) return;
    const at=Math.max(Date.now(),(card.lastReviewedAt ?? 0)+1);
    const event={id:data.id(),cardId:card.id,rating:rank,at,elapsedMs:round.elapsedMs+Math.max(0,round.startedAt?at-round.startedAt:0),
      newCard:data.isNew(card),updatedAt:at};
    transaction(()=>{
      round.last={id:card.id,eventId:event.id,before:snapshotSchedule(card),response:round.response};
      Object.assign(card,data.nextSchedule(card,rank,at),{updatedAt:nextStamp(card)});
      state.reviewEvents.push(event);
      round.queue.shift(); round.ratedCount++;
      resetResponse(round);
      studyMore=false;
    });
  }

  function undoRating() {
    if (!rateUndoAvailable()) return;
    transaction(()=>{
      const round=state.reviewRound,last=round.last,event=lastEvent(),card=cardOf(last.id);
      if (event.legacy) {
        Object.assign(card,{dueAt:0,intervalDays:0,lastReviewedAt:null,memory:null,repetitions:0,lapses:0});
        Object.assign(card,last.before);
        const previousRank=["重来","困难","良好","简单"].indexOf(last.prior?.label)+1;
        if (previousRank && card.lastReviewedAt) state.reviewEvents.push({...event,id:data.id(),rating:previousRank,at:card.lastReviewedAt});
      } else Object.assign(card,last.before);
      card.updatedAt=nextStamp(card);
      data.markDeleted(state,"reviewEvents",event);
      state.reviewEvents=state.reviewEvents.filter(item=>item.id!==event.id);
      round.queue.unshift(card.id);
      round.scheduleKeys[card.id]=data.scheduleKey(card);
      round.ratedCount=Math.max(0,round.ratedCount-1);
      Object.assign(round,{last:null,face:"answer",response:last.response,paused:false,startedAt:Date.now(),elapsedMs:0});
      state.reviewDeck=round.deck;
      state.reviewSubTab="study";
      studyMore=false;
    },{message:"已撤销上一次评分"});
  }

  function preferencesPanel() {
    const prefs=state.reviewPrefs;
    const draw=()=>{
      const cur=state.reviewPrefs;
      panel("复习偏好",
        '<div class="rv-pref-group"><span class="rv-eyebrow">单轮复习张数</span><div class="rv-pref-pills">'+
        [10,20,50,100,0].map(n=>'<button type="button" class="rv-btn" data-rv-set-pref="session" data-val="'+n+'" aria-pressed="'+(cur.session===n)+'">'+(n?n+" 张":"全部")+'</button>').join("")+
        '</div></div>'+
        '<div class="rv-pref-group"><span class="rv-eyebrow">每日新卡额度</span><div class="rv-pref-pills">'+
        [0,5,10,20,50].map(n=>'<button type="button" class="rv-btn" data-rv-set-pref="limit" data-val="'+n+'" aria-pressed="'+(cur.limit===n)+'">'+(n?n+" 张":"不限")+'</button>').join("")+
        '</div></div>'+
        note("修改后立即生效；若当日存在等候新卡，可在今日计划中临时追加本机额度（单次最多 5 张）。"),
        root=>{
          root.querySelectorAll("[data-rv-set-pref]").forEach(btn=>btn.onclick=()=>{
            const key=btn.dataset.rvSetPref, val=Number(btn.dataset.val);
            if (transaction(()=>{state.reviewPrefs[key]=val;state.reviewPrefs.updatedAt=nextStamp(state.reviewPrefs);},
              {touch:key==="limit",message:"复习偏好已更新",redraw:false})) {
              renderAll();
              draw();
            }
          });
        });
    };
    draw();
  }

  function previewRound(deck,children) {
    const round=state.reviewRound;
    const candidates=round?.queue.length ? round.queue.map(cardOf).filter(Boolean) : todayPlan(deck,children).cards;
    if (!candidates.length) return;
    let index=0, reveal=false;
    const draw=()=>{
      const card=candidates[index];
      panel("预览本轮 · "+(index+1)+" / "+candidates.length,
        '<div class="rv-preview-scroll">'+note("预览模式不会提交评分或改变调度")+
        cardContent(card,{answer:reveal})+'</div>'+
        '<div class="rv-preview-dock">'+
          action("preview-prev","上一张",{disabled:index===0,sm:true})+
          action("preview-answer",reveal?"收起答案":"查看答案",{primary:!reveal,sm:true})+
          action("preview-next","下一张",{disabled:index>=candidates.length-1,sm:true})+
        '</div>',
        root=>{
          root.querySelector('[data-rv="preview-prev"]').onclick=()=>{index--;reveal=false;draw();};
          root.querySelector('[data-rv="preview-next"]').onclick=()=>{index++;reveal=false;draw();};
          root.querySelector('[data-rv="preview-answer"]').onclick=()=>{reveal=!reveal;draw();};
        },null,{fixed:true});
    };
    draw();
  }

  function futureDays(stats) {
    const rows=Array.from({length:7},(_,index)=>{
      const d=dateAt(index), date=data.day(d), count=stats.future.get(date) ?? 0;
      const wd=index===0?"今":index===1?"明":["日","一","二","三","四","五","六"][d.getDay()];
      return {date,count,wd,isToday:index===0};
    });
    const max=Math.max(1,...rows.map(r=>r.count));
    const W=280, H=54, topY=18, baseY=48;
    const pts=rows.map((r,i)=>({
      x: Math.round((i + 0.5) * (W / 7) * 10) / 10,
      y: Math.round((baseY - (r.count / max) * (baseY - topY)) * 10) / 10,
      ...r
    }));
    const smooth=pts.reduce((d,p,i,a)=>{
      if (i===0) return `M ${p.x} ${p.y}`;
      const prev=a[i-1], cx=(prev.x+p.x)/2;
      return `${d} C ${cx} ${prev.y}, ${cx} ${p.y}, ${p.x} ${p.y}`;
    },"");
    const area=`${smooth} L ${pts.at(-1).x} ${baseY} L ${pts[0].x} ${baseY} Z`;
    const gid="rv-wk-grad";
    return '<div class="rv-week-spark" role="img" aria-label="未来 7 天到期卡片走势">'+
      '<div class="rv-week-plot">'+
        '<svg viewBox="0 0 '+W+' '+H+'" preserveAspectRatio="none">'+
          '<defs><linearGradient id="'+gid+'" x1="0" y1="0" x2="0" y2="1">'+
            '<stop offset="0%" stop-color="var(--m-accent)" stop-opacity="0.16"/>'+
            '<stop offset="100%" stop-color="var(--m-accent)" stop-opacity="0.0"/>'+
          '</linearGradient></defs>'+
          '<line x1="12" y1="'+baseY+'" x2="'+(W-12)+'" y2="'+baseY+'" stroke="var(--rv-hairline)" stroke-width="1" vector-effect="non-scaling-stroke"/>'+
          '<path d="'+area+'" fill="url(#'+gid+')"/>'+
          '<path d="'+smooth+'" fill="none" stroke="var(--m-accent)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>'+
        '</svg>'+
        '<div class="rv-week-pts">'+pts.map(p=>
          '<div class="rv-week-pt'+(p.count?'':' is-zero')+'" style="--y:'+(p.y/H*100).toFixed(2)+'%" title="'+p.date+' · '+p.count+' 张">'+
            '<span class="rv-week-pt-val">'+p.count+'</span>'+
            '<span class="rv-week-pt-dot"></span></div>'
        ).join("")+'</div>'+
      '</div>'+
      '<div class="rv-week-axis">'+pts.map(p=>'<span class="'+(p.isToday?'is-today':'')+'">'+esc(p.wd)+'</span>').join("")+'</div></div>';
  }

  function today() {
    const stats=data.stats(state,cards), plan=todayPlan(), round=state.reviewRound;
    const hasRound=Boolean(round?.queue.length), dueDecks=state.reviewDecks.filter(deck=>todayPlan(deck.id).eligible>0);
    const roundPct=hasRound && round.total ? Math.round((round.total-round.queue.length)/round.total*100) : 0;
    const undoCard=rateUndoAvailable() ? cardOf(state.reviewRound?.last?.id) : null;
    const length=round?.queue.length || plan.cards.length;
    const est=stats.meanMs && length ? " · 约 "+Math.max(1,Math.ceil(stats.meanMs*length/60000))+" 分钟" : "";
    const summaryLine=hasRound
      ? roundLabel(round)+" · 已评 "+round.ratedCount+" / "+round.total+" · 剩余 "+round.queue.length+" 张"+est
      : "旧卡 "+plan.mature+" · 新卡 "+plan.newAvailable+(plan.newWaiting?" · 等候 "+plan.newWaiting:"")+est;
    const inboxCount = state.inboxCards.length;
    const inboxBanner = inboxCount
      ? '<button type="button" class="rv-inbox-banner" data-rv="inbox">'+
        '<span class="rv-inbox-banner-left"><span class="rv-inbox-banner-dot" aria-hidden="true"></span>'+
        '<span><strong class="rv-num">'+inboxCount+'</strong> 张 AI 候选卡待确认</span></span>'+
        '<span class="rv-inbox-banner-cta">去审核 ›</span></button>'
      : "";
    const weekTotal = Array.from({length:7},(_,i)=>stats.future.get(data.day(dateAt(i))) ?? 0).reduce((a,b)=>a+b,0);
    const isEmpty = !hasRound && plan.eligible === 0;
    const checkIcon = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
    const heroBody = isEmpty
      ? '<div class="rv-today-empty">'+
          '<div class="rv-empty-badge'+(cards.length?' is-done':'')+'">'+checkIcon+'</div>'+
          '<h2>'+(cards.length===0?"还没有闪卡":plan.newWaiting?"今日额度已学完":"今日复习已全部清空")+'</h2>'+
          note(cards.length===0
            ? "从资料库文档提炼，或手动新建第一张闪卡。"
            : plan.newWaiting
              ? "还有 "+plan.newWaiting+" 张新卡等候，可临时追加本机当日额度。"
              : (Number.isFinite(stats.nextDue)?"下一批到期："+timeText(stats.nextDue):"当前没有已安排的待复习卡片。"))+
          '<div class="rv-today-cta">'+
            (cards.length===0
              ? action("new-card","新建卡片",{primary:true})+action("decks","查看牌库",{sm:true})
              : plan.newWaiting
                ? action("extra","再学 "+Math.min(5,plan.newWaiting)+" 张新卡",{primary:true})+action("decks","查看牌库",{sm:true})
                : action("decks","查看牌库",{primary:true})+action("stats","学习数据",{sm:true}))+
          '</div></div>'
      : '<div class="rv-today-count"><strong>'+plan.eligible+'</strong><span>张待复习</span></div>'+
        note(summaryLine)+
        (hasRound?'<div class="rv-progress-track" aria-hidden="true"><div class="rv-progress-fill" style="width:'+roundPct+'%"></div></div>':"")+
        '<div class="rv-today-cta">'+
          action("start",hasRound?"继续本轮":"开始复习",{primary:true})+
          (length?action("preview","预览",{sm:true}):"")+
          (plan.newWaiting && !hasRound ? action("extra","+"+Math.min(5,plan.newWaiting)+" 新卡",{sm:true}) : "")+
          (hasRound?action("end","结束",{ghost:true,danger:true,sm:true}):"")+
        '</div>';
    return inboxBanner+'<section class="rv-paper rv-today rv-today-hero">'+
      '<div class="rv-eyebrow-row"><span class="rv-eyebrow">'+esc(new Intl.DateTimeFormat("zh-CN",{month:"long",day:"numeric",weekday:"long"}).format(new Date()))+'</span>'+
      '<div class="rv-actions" style="gap:6px;">'+(hasRound?'<span class="rv-status-dot is-active">已暂停</span>':'')+action("prefs","偏好",{ghost:true,sm:true})+'</div></div>'+
      heroBody+
      (undoCard?'<div class="rv-undo-bar"><span>上次评分 · '+esc(undoCard.front.slice(0,22))+'</span>'+action("undo","撤销",{ghost:true,sm:true})+'</div>':"")+
      '<div class="rv-stat-strip">'+
        '<div class="rv-stat-cell"><strong>'+esc(plan.studied+(plan.dailyLimit?"/"+plan.dailyLimit:""))+'</strong><small>今日新卡</small></div>'+
        '<div class="rv-stat-cell"><strong>'+esc(stats.todayReviews)+'</strong><small>今日评分</small></div>'+
        '<div class="rv-stat-cell"><strong>'+esc(timeText(stats.nextDue))+'</strong><small>下一批到期</small></div>'+
      '</div></section>'+
      (dueDecks.length?'<section class="rv-group"><div class="rv-section-label"><span>按牌组复习</span><span class="rv-num">'+dueDecks.length+'</span></div>'+
        '<div class="rv-inset-list">'+dueDecks.map(deck=>{
          const count=todayPlan(deck.id).eligible;
          const isCurrent=hasRound && round.deck===deck.id;
          return '<div class="rv-inset-row'+(isCurrent?' is-active-round':'')+'">'+
            '<button type="button" class="rv-inset-row-btn" data-deck="'+attr(deck.id)+'">'+
            '<span class="rv-inset-row-title">'+esc(nameOf(deck.id))+'</span>'+
            '<span class="rv-inset-row-sub">待复习 '+count+' 张'+(isCurrent?' · 进行中':'')+'</span></button>'+
            action("direct-deck",(isCurrent?"继续":"开始"),{id:deck.id,sm:true,primary:isCurrent})+'</div>';
        }).join("")+'</div></section>':"")+
      '<section class="rv-paper rv-week-card"><div class="rv-head"><h3>未来 7 天节奏</h3><small class="rv-num">预计 '+weekTotal+' 张</small></div>'+
      futureDays(stats)+'</section>';
  }

  function answerUI(card,round) {
    if (card.cardType==="multiple_choice" && Array.isArray(card.cardData.options) && card.cardData.options.length>1) {
      return '<div class="rv-choices">'+card.cardData.options.map((text,index)=>{
        const result=round.face==="answer" ? index===card.cardData.correctIndex?" is-correct":round.response===index?" is-wrong":"" :
          round.response===index?" is-selected":"";
        return '<button type="button" data-rv="choice" data-rv-id="'+index+'" class="rv-btn'+result+'"'+(round.face==="answer"?" disabled":"")+'>'+
          esc(String.fromCharCode(65+index)+". "+text)+(result===" is-correct"?" ✓":result===" is-wrong"?" ×":"")+'</button>';
      }).join("")+'</div>';
    }
    if (round.face==="answer") return "";
    if (card.cardType==="typed_answer") return '<form class="rv-typed" data-rv-typed>'+label("输入答案",'<input name="answer" value="'+attr(round.response)+'" autocomplete="off" placeholder="输入答案后检查">')+
      '<button class="rv-btn rv-primary" type="submit"'+(String(round.response ?? "").trim()?"":" disabled")+'>检查答案</button></form>';
    if (card.cardType==="ordering" && data.ordering(card).length>1) {
      const response=round.response ?? data.initialResponse(card);
      return '<ol class="rv-order">'+response.map((item,index)=>'<li><span>'+esc(item)+'</span>'+
        '<button type="button" class="rv-btn" data-rv="order-up" data-rv-id="'+index+'" aria-label="上移 '+attr(item)+'"'+(index===0?" disabled":"")+' data-rv-focus="order-up-'+index+'">↑</button>'+
        '<button type="button" class="rv-btn" data-rv="order-down" data-rv-id="'+index+'" aria-label="下移 '+attr(item)+'"'+(index===response.length-1?" disabled":"")+' data-rv-focus="order-down-'+index+'">↓</button></li>').join("")+'</ol>';
    }
    return "";
  }

  function objective(card,round) {
    if (card.cardType==="multiple_choice" && Number.isInteger(round.response)) return round.response===card.cardData.correctIndex;
    if (card.cardType==="typed_answer") return Boolean(data.searchText(round.response) && data.searchText(round.response)===data.searchText(card.back));
    if (card.cardType==="ordering" && Array.isArray(round.response)) return data.ordering(card).every((item,index)=>item===round.response[index])
      && data.ordering(card).length===round.response.length;
    return null;
  }

  function study() {
    const round=state.reviewRound, card=roundCurrent();
    if (!card) {
      const stats=data.stats(state,cards), extra=todayPlan(round.deck,round.includeSubdecks).newWaiting;
      const checkIcon='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
      return '<div class="rv-study-header"><div class="rv-study-topbar">'+action("home","‹ 返回",{ghost:true,sm:true})+
        '<div class="rv-study-progress-meta"><span>'+esc(roundLabel(round))+'</span><strong>已完成</strong></div>'+
        '<span class="rv-study-topbar-slot" aria-hidden="true"></span></div>'+
        '<div class="rv-progress-track" aria-hidden="true"><div class="rv-progress-fill" style="width:100%"></div></div></div>'+
        '<div class="rv-study-stage"><section class="rv-paper rv-complete-card">'+
        '<div class="rv-empty-badge is-done">'+checkIcon+'</div>'+
        '<small class="rv-eyebrow">'+esc(roundLabel(round))+'</small>'+
        '<h2>本轮复习完成</h2>'+
        note("评分与复习进度已保存在本机。")+
        '<div class="rv-stat-strip rv-stat-strip-2">'+
          '<div class="rv-stat-cell"><strong>'+round.ratedCount+' 张</strong><small>本轮已评</small></div>'+
          '<div class="rv-stat-cell"><strong>'+esc(Number.isFinite(stats.nextDue)?timeText(stats.nextDue):"暂无")+'</strong><small>下一批到期</small></div>'+
        '</div>'+
        '<div class="rv-complete-actions">'+
          action("home","返回今日计划",{primary:true})+
          (extra?action("extra","再学 "+Math.min(5,extra)+" 张新卡",{id:round.deck}):"")+
          (rateUndoAvailable()?action("undo","撤销上一次评分",{ghost:true}):"")+
        '</div></section></div>';
    }
    const revealed=round.face==="answer", result=objective(card,round);
    const image=card.cardType==="image_occlusion";
    const clickFlip=["qa","cloze","image_occlusion"].includes(card.cardType);
    const isOrdering=card.cardType==="ordering" && data.ordering(card).length>1;
    const isChoice=card.cardType==="multiple_choice" && card.cardData.options?.length>=2;
    const customReveal=isChoice || isOrdering || card.cardType==="typed_answer";
    const undoCard=rateUndoAvailable() ? cardOf(round.last?.id) : null;
    const answered=revealed ? '<div class="rv-answer"><div class="rv-answer-head"><h3>答案</h3>'+
      action("hide-answer","翻回题面",{ghost:true,sm:true})+'</div>'+
      (result===null?"":'<p class="rv-result '+(result?"is-correct":"is-wrong")+'">'+(result?"作答正确":"作答有误，请对照答案")+
        (card.cardType==="typed_answer" && !result?" · 你的答案："+esc(round.response):"")+'</p>')+
      (card.cardType==="qa" && typeof round.response==="string" && round.response ? note("我的回答 · "+round.response):"")+
      (card.cardType==="ordering" ? '<ol class="rv-objective">'+data.ordering(card).map(item=>'<li>'+esc(item)+'</li>').join("")+'</ol>':info(card.back))+
      media(card,"answer",image)+(card.explanation?'<blockquote>'+esc(card.explanation)+'</blockquote>':"")+media(card,"explanation",image)+
      (card.sourceChanged?note("来源笔记曾变化，建议核对内容。"):"")+'</div>' : "";
    const currentNum=Math.min(round.total,round.total-round.queue.length+1);
    const pct=round.total ? Math.round((round.total-round.queue.length)/round.total*100) : 0;
    const dockContent=revealed
      ? (result===null?"":note("客观题判定：建议"+(result?rateName(3):rateName(1))))+
        '<div class="rv-ratings" role="group" aria-label="复习评分">'+ratings.map((name,index)=>{
          const rank=index+1, next=data.nextSchedule(card,rank);
          return '<button type="button" data-rate-card="'+rank+'" class="rating-'+rank+((result===true&&rank===3 || result===false&&rank===1)?' recommended':'')+'">'+
            '<strong>'+name+'</strong><small>'+interval(next.intervalDays)+'</small></button>';
        }).join("")+'</div>'
      : (!customReveal
          ? action("reveal",image?"揭晓原图":"查看答案",{primary:true,cls:"rv-dock-primary"})
          : isOrdering
            ? action("reveal","检查顺序",{primary:true,cls:"rv-dock-primary"})
            : "");
    return '<div class="rv-study-header"><div class="rv-study-topbar">'+action("pause","‹ 退出",{ghost:true,sm:true})+
      '<div class="rv-study-progress-meta"><span>'+esc(roundLabel(round))+'</span><strong>'+currentNum+' / '+round.total+'</strong></div>'+
      action("edit","编辑",{id:card.id,ghost:true,sm:true})+'</div>'+
      '<div class="rv-progress-track" role="progressbar" aria-label="本轮进度" aria-valuemin="0" aria-valuemax="'+round.total+'" aria-valuenow="'+(round.total-round.queue.length)+'"><div class="rv-progress-fill" style="width:'+pct+'%"></div></div></div>'+
      '<div class="rv-study-stage">'+
      (undoCard?'<div class="rv-undo-bar"><span>刚评完 · '+esc(undoCard.front.slice(0,20))+'</span>'+action("undo","撤销",{ghost:true,sm:true})+'</div>':"")+
      '<article class="rv-paper rv-study-card" id="flashcard-surface" data-card-type="'+card.cardType+'"'+(clickFlip?' data-rv-flip':'')+'>'+
      '<div class="rv-study-card-meta"><span>'+esc(types[card.cardType])+'</span><span class="rv-num">'+(revealed?"答案":"问题")+' · 剩余 '+round.queue.length+'</span></div>'+
      '<h2 class="rv-study-question">'+clozeHtml(card,revealed)+'</h2>'+
      media(card,"question",image)+(image?occlusion(card,revealed):"")+answerUI(card,round)+answered+
      (!revealed && clickFlip?'<p class="rv-flip-hint">轻点卡片或下方按钮查看答案</p>':"")+'</article>'+
      '<div class="rv-tools">'+source(card,false)+'<details class="rv-disclosure" data-rv-study-more'+(studyMore?" open":"")+'><summary>更多复习操作</summary>'+
      group(action("later","稍后再看",{disabled:round.queue.length<2,sm:true})+action("pause","暂停复习",{sm:true})+
        action("suspend","暂停此卡",{id:card.id,sm:true})+action("feedback","反馈",{id:card.id,sm:true})+
        (rateUndoAvailable()?action("undo","撤销评分",{sm:true}):""))+'</details></div></div>'+
      (dockContent?'<div class="rv-study-dock rv-rating-dock">'+dockContent+'</div>':"");
  }


  function deckSort(left,right) {
    return Number(Boolean(right.pinned))-Number(Boolean(left.pinned)) || data.sortName(left,right);
  }

  function deckRows() {
    const query=browse.deckQuery;
    const byFolder=new Map();
    const byParent=new Map();
    const deckIds=new Set(state.reviewDecks.map(deck=>deck.id));
    const folderIds=new Set(state.reviewFolders.map(folder=>folder.id));
    const expanded=expandedTree();
    for (const deck of state.reviewDecks) {
      const hasParent=deck.parentId!==deck.id && deckIds.has(deck.parentId);
      const group=hasParent ? byParent : byFolder;
      const key=hasParent ? deck.parentId : folderIds.has(deck.folderId) ? deck.folderId : "";
      if (!group.has(key)) group.set(key,[]);
      group.get(key).push(deck);
    }
    for (const group of [byFolder,byParent]) {
      for (const siblings of group.values()) siblings.sort(deckSort);
    }

    const folderClosedIcon='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>';
    const folderOpenIcon='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/></svg>';
    const deckIcon='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="7" width="14" height="12" rx="2.5"/><path d="M7 7V5.5A2.5 2.5 0 0 1 9.5 3h9A2.5 2.5 0 0 1 21 5.5v9A2.5 2.5 0 0 1 18.5 17H17"/></svg>';

    const renderDeck = (deck, indent=false, showAll=false) => {
      const children=byParent.get(deck.id) ?? [];
      const key="deck:"+deck.id;
      const isOpen=Boolean(query)||expanded.has(key);
      const matches=showAll || !query || data.contains(deck.name,query);
      const nested=isOpen ? children.map(child=>renderDeck(child,false,matches)).filter(Boolean) : [];
      if (!matches && !nested.length) return "";
      const count=data.scopedCards(state,cards,deck.id).length;
      const due=todayPlan(deck.id).eligible;
      const toggle=children.length
        ? '<button type="button" class="rv-tree-chevron rv-tree-toggle" data-rv="toggle-folder" data-rv-id="'+attr(key)+
          '" aria-label="'+attr((isOpen?"收起 ":"展开 ")+deck.name+"的子牌组")+'" aria-expanded="'+isOpen+'">›</button>'
        : "";
      return '<div class="rv-deck-branch"><div class="rv-tree-row'+(indent?' rv-tree-root-indent':'')+'">'+toggle+
        '<button type="button" class="rv-tree-btn" data-deck="'+attr(deck.id)+'">'+
          '<span class="rv-tree-icon">'+deckIcon+'</span>'+
          '<span class="rv-tree-label">'+(deck.pinned?'📌 ':'')+esc(deck.name)+'</span>'+
          (due?'<span class="rv-tree-due" title="待复习 '+due+' 张">'+due+'</span>':'')+
          '<span class="rv-tree-count">'+count+'</span>'+
        '</button>'+
        action("deck-menu","⋯",{id:deck.id,ghost:true,sm:true,label:deck.name+"的更多操作"})+'</div>'+
        (nested.length?'<div class="rv-tree-children">'+nested.join("")+'</div>':"")+'</div>';
    };

    const folders = state.reviewFolders.toSorted(deckSort).map(folder=>{
      const listed = byFolder.get(folder.id) ?? [];
      const folderHit = query && data.contains(folder.name, query);
      const matching = listed.map(deck=>renderDeck(deck,false,folderHit)).filter(Boolean);
      if (query && !folderHit && !matching.length) return "";
      const key="folder:"+folder.id, isOpen=Boolean(query) || expandedTree().has(key);
      const totalCards = listed.reduce((total,deck)=>total+data.scopedCards(state,cards,deck.id,true).length,0);
      return '<div class="rv-tree-folder">'+
        '<div class="rv-tree-row">'+
          '<button type="button" class="rv-tree-btn" data-rv="toggle-folder" data-rv-id="'+attr(key)+'" aria-expanded="'+isOpen+'">'+
            '<span class="rv-tree-chevron">›</span>'+
            '<span class="rv-tree-icon">'+(isOpen?folderOpenIcon:folderClosedIcon)+'</span>'+
            '<span class="rv-tree-label is-folder">'+esc(folder.name)+'</span>'+
            '<span class="rv-tree-count">'+totalCards+'</span>'+
          '</button>'+
          action("folder-menu","⋯",{id:folder.id,ghost:true,sm:true,label:folder.name+"的更多操作"})+
        '</div>'+
        (isOpen ? '<div class="rv-tree-children">'+(matching.join("") || empty("文件夹中暂无牌组"))+'</div>' : '')+
      '</div>';
    }).join("");

    const loose = (byFolder.get("") ?? []).map(d=>renderDeck(d,true)).filter(Boolean).join("");
    const content = folders + loose;
    return content ? '<div class="rv-lib-tree">'+content+'</div>' : empty(query?"没有符合条件的牌组":"还没有牌组");
  }

  function library() {
    return '<section class="rv-paper"><div class="rv-head"><h2>牌库</h2>'+
      action("all-cards","全部卡片 ("+cards.length+")",{ghost:true,sm:true})+'</div>'+
      toolbar(action("new-deck","新建牌组",{primary:true,sm:true})+action("new-card","新建卡片",{sm:true})+
        '<span class="rv-toolbar-spacer"></span>'+action("new-folder","新建文件夹",{ghost:true,sm:true}))+
      (deckUndo?'<div class="rv-undo-bar"><span>已移动「'+esc(deckOf(deckUndo.id)?.name || "")+'」</span>'+action("deck-undo","撤销",{ghost:true,sm:true})+'</div>':"")+
      '<input class="rv-search-input" type="search" aria-label="搜索牌组" data-rv-filter="deckQuery" data-rv-focus="deck-query" value="'+attr(browse.deckQuery)+'" placeholder="搜索牌组名称或父级"></section>'+
      '<div class="rv-group" data-rv-deck-rows aria-label="牌组与文件夹">'+deckRows()+'</div>';
  }

  function changeRoute(next,deck="",draft="",sourceId="") {
    if (next!=="study") pauseRound(false);
    Object.assign(state,{reviewSubTab:next,reviewDeck:deck,reviewDraftId:draft,reviewSourceId:sourceId});
    if (next==="deck" || next==="all-cards") {
      Object.assign(browse,{cardsQuery:"", type:"all", stage:"all", tag:"", sort:"due", ascending:"default", source:sourceId, limit:40});
      browse.selected.clear(); browse.selecting=false;
    }
    renderAll();
  }

  function hierarchyMenu(kind,id) {
    const isDeck=kind==="deck", item=(isDeck?state.reviewDecks:state.reviewFolders).find(item=>item.id===id);
    if (!item) return;
    panel(item.name,group((isDeck?action("h-open","打开牌组",{id}):"")+
      (isDeck?action("h-new","新建子牌组",{id}):action("h-new","在此新建牌组",{id}))+action("h-edit","重命名与移动",{id})+
      action("h-pin",item.pinned?"取消置顶":"置顶",{id})+action("h-delete",isDeck?"删除牌组":"删除文件夹",{danger:true,id})),root=>{
      root.querySelector('[data-rv="h-open"]')?.addEventListener("click",()=>{dismissModal(true);changeRoute("deck",id);});
      root.querySelector('[data-rv="h-new"]')?.addEventListener("click",()=>hierarchyEditor("deck","",isDeck?id:"",isDeck?item.folderId:id));
      root.querySelector('[data-rv="h-edit"]').onclick=()=>hierarchyEditor(kind,id);
      root.querySelector('[data-rv="h-pin"]').onclick=()=>{
        if (transaction(()=>{item.pinned=!item.pinned;item.updatedAt=nextStamp(item);},{message:item.pinned?"已取消置顶":"已置顶"})) dismissModal(true);
      };
      root.querySelector('[data-rv="h-delete"]').onclick=()=>{
        const own=cards.filter(card=>card.deckId===id);
        const nested=state.reviewDecks.filter(deck=>deck.parentId===id);
        const explanation=isDeck ? "删除「"+item.name+"」及其中 "+own.length+" 张卡片和对应评分？"+
          (nested.length?"其 "+nested.length+" 个直属子牌组会移到上一级。":"") : "删除文件夹「"+item.name+"」？里面的牌组会移到根目录。";
        confirmPanel(isDeck?"删除牌组":"删除文件夹",explanation,()=>{
          transaction(()=>{
            const key=isDeck?"reviewDecks":"reviewFolders";
            data.markDeleted(state,key,item);
            state[key]=state[key].filter(row=>row.id!==id);
            if (isDeck) {
              for (const child of nested) Object.assign(child,{parentId:item.parentId,folderId:item.folderId,updatedAt:nextStamp(child)});
              removeCards(own.map(card=>card.id));
              delete state.reviewViews[id];
              if (state.reviewDeck===id) {state.reviewSubTab="decks";state.reviewDeck="";}
            } else {
              state.reviewDecks.filter(deck=>deck.folderId===id).forEach(deck=>Object.assign(deck,{folderId:"",updatedAt:nextStamp(deck)}));
            }
          },{message:isDeck?"已删除牌组":"已删除文件夹"});
        },{confirmText:"确认删除",danger:true});
      };
    });
  }

  function hierarchyEditor(kind,id="",parentId="",folderId="") {
    const isDeck=kind==="deck";
    const list=isDeck?state.reviewDecks:state.reviewFolders, existing=list.find(item=>item.id===id);
    const blocked=isDeck&&existing?data.descendants(state.reviewDecks,id):new Set();
    panel(existing?(isDeck?"编辑牌组":"编辑文件夹"):(isDeck?(parentId?"新建子牌组":"新建牌组"):"新建文件夹"),
      '<form class="rv-form" data-rv-hierarchy>'+label(isDeck?"牌组名称":"文件夹名称",'<input name="name" maxlength="80" required value="'+attr(existing?.name)+'">')+
      (isDeck?label("父牌组",'<select name="parent">'+selectDeck(existing?.parentId ?? parentId,"无（根目录）",blocked)+'</select>')+
        label("文件夹",'<select name="folder">'+folderOptions(existing?.folderId ?? folderId)+'</select>'):"")+
      '<p class="rv-error" role="alert" hidden></p><button type="submit" class="rv-btn rv-primary">'+(existing?"保存":"创建")+'</button></form>',root=>{
      const form=root.querySelector("form");
      if (isDeck) {
        const syncParent=()=>{form.elements.folder.disabled=Boolean(form.elements.parent.value);};
        form.elements.parent.onchange=syncParent; syncParent();
      }
      form.onsubmit=event=>{
        event.preventDefault();
        const value=form.elements.name.value.trim();
        const parent=isDeck?form.elements.parent.value:"";
        const folder=isDeck?(parent?deckOf(parent)?.folderId ?? "":form.elements.folder.value):"";
        const duplicate=list.some(item=>item.id!==id && data.searchText(item.name)===data.searchText(value)
          && (!isDeck || item.parentId===parent && item.folderId===folder));
        if (!value || duplicate || blocked.has(parent)) {
          const error=form.querySelector('[role="alert"]');
          error.hidden=false;error.textContent=!value?"请输入名称":duplicate?"此位置已有同名项目":"不能移到自己的子层级"; return;
        }
        const recordId=existing?.id || data.id(), oldPath=existing&&isDeck?{parentId:existing.parentId,folderId:existing.folderId}:null;
        const moved=oldPath && (oldPath.parentId!==parent || oldPath.folderId!==folder);
        if (transaction(()=>{
          const row={...existing,id:recordId,name:value,updatedAt:nextStamp(existing)};
          if (isDeck) Object.assign(row,{parentId:parent,folderId:folder});
          if (existing) list.splice(list.indexOf(existing),1,row);else list.push(row);
          if (isDeck) {
            const nested = data.descendants(state.reviewDecks,row.id);
            for (const child of state.reviewDecks) {
              if (child.id!==row.id && nested.has(child.id) && child.folderId!==folder)
                Object.assign(child,{folderId:folder,updatedAt:nextStamp(child)});
            }
            cards.filter(card=>card.deckId===row.id).forEach(card=>{card.deck=row.name;});
          }
        },{message:existing?"已保存":"已创建",redraw:false})) {
          if (moved) deckUndo={id:recordId,...oldPath};
          if (parent) rememberTree("deck:"+parent,true);
          if (folder) rememberTree("folder:"+folder,true);
          dismissModal(true);
          if (isDeck && !existing) changeRoute("deck",recordId); else renderAll();
        }
      };
    });
  }

  function undoDeckMove() {
    const info=deckUndo, deck=deckOf(info?.id);
    if (!deck || (info.parentId && !deckOf(info.parentId)) || (info.folderId && !state.reviewFolders.some(f=>f.id===info.folderId))) {
      deckUndo=null; renderAll(); showToast("原位置已不存在"); return;
    }
    if (data.descendants(state.reviewDecks,deck.id).has(info.parentId)) { showToast("原位置已成为其子牌组"); return; }
    if (transaction(()=>{
      const childIds=data.descendants(state.reviewDecks,deck.id);
      Object.assign(deck,{parentId:info.parentId,updatedAt:nextStamp(deck)});
      state.reviewDecks.filter(row=>childIds.has(row.id)).forEach(row=>Object.assign(row,{folderId:info.folderId,updatedAt:nextStamp(row)}));
    },{message:"已撤销牌组移动",redraw:false})) {deckUndo=null;renderAll();}
  }

  const viewKey = () => state.reviewDeck || "*";
  const viewState = () => state.reviewViews[viewKey()] ?? {active:"default",items:[
    {...data.initialView(),id:"default",name:"列表",layout:"list"},
    {...data.initialView(),id:"gallery",name:"画廊",layout:"grid"}
  ]};
  const view = () => {const s=viewState();return s.items.find(item=>item.id===s.active) ?? s.items[0];};
  const layouts = {list:"列表",grid:"画廊"};
  const visibleKeys = {back:"答案",explanation:"解释",type:"题型",stage:"状态",deck:"牌组",source:"来源",sourcePath:"来源路径",tags:"标签",confidence:"置信度",media:"附件"};
  const viewValue = (card,key) => ({
    back:card.back,explanation:card.explanation, type:types[card.cardType],stage:stages[data.stage(card)],
    deck:nameOf(card.deckId), source:card.source,sourcePath:card.sourcePath,tags:card.tags.join(" · "),
    confidence:card.confidence==null?"":percent(card.confidence),media:card.media.length?card.media.length+" 个附件":""
  })[key] ?? card.customFields?.[key.slice(7)] ?? "";
  const scopedForBrowser = () => data.scopedCards(state,cards,state.reviewDeck,view().subdecks);

  function filterCards() {
    const {cardsQuery,type,stage,tag,sort,ascending}=browse, current=view();
    const source=state.reviewSourceId || browse.source;
    const now=Date.now();
    const results=scopedForBrowser().filter(card=>{
      if (!current.showAll && data.stage(card,now)==="mastered") return false;
      if (stage!=="all" && (stage==="leech"?card.lapses<2:stage==="dueToday"?!data.isDue(card,now):data.stage(card,now)!==stage)) return false;
      if (type!=="all" && card.cardType!==type && !(type==="image" && card.cardType==="image_occlusion")
        && !card.media.some(item=>item.mimeType.startsWith(type+"/"))) return false;
      if (tag && !card.tags.includes(tag)) return false;
      if (source && card.docId!==source) return false;
      return !cardsQuery || data.contains([card.front,card.back,card.explanation,card.source,card.sourcePath,...card.tags,
        ...Object.values(card.customFields)].join(" "),cardsQuery);
    });
    const sorted = results.sort((a,b)=>{
      if (sort==="updated") return b.updatedAt-a.updatedAt;
      if (sort==="newest") return b.createdAt-a.createdAt;
      if (sort==="question") return a.front.localeCompare(b.front,"zh-CN");
      if (sort==="type") return types[a.cardType].localeCompare(types[b.cardType],"zh-CN");
      if (sort==="stability") return (b.memory?.stability ?? -1)-(a.memory?.stability ?? -1);
      if (sort==="difficulty") return (b.memory?.difficulty ?? -1)-(a.memory?.difficulty ?? -1);
      if (sort==="lapses") return b.lapses-a.lapses;
      return Number(!data.isDue(a,now))-Number(!data.isDue(b,now)) || a.dueAt-b.dueAt || b.createdAt-a.createdAt || a.id.localeCompare(b.id);
    });
    const defaultAsc=["due","question","type"].includes(sort);
    return ascending==="default" || (ascending==="yes")===defaultAsc ? sorted : sorted.reverse();
  }

  function updateView(patch) {
    const current=viewState(), active=view();
    return transaction(()=>{state.reviewViews[viewKey()]={...current,items:current.items.map(item=>item.id===active.id?{...item,...patch}:item)};},{touch:false});
  }

  function switchView(actionType,id) {
    const current=structuredClone(viewState()), active=view();
    if (actionType==="select") current.active=id;
    else if (actionType==="delete") {
      if (current.items.length<2) return;
      confirmPanel("删除视图","删除当前视图「"+active.name+"」？卡片会保留。",()=>{
        current.items=current.items.filter(item=>item.id!==active.id);current.active=current.items[0].id;
        browse.selected.clear();
        transaction(()=>{state.reviewViews[viewKey()]=current;},{touch:false,message:"已删除视图"});
      },{confirmText:"删除",danger:true});
      return;
    } else {
      const nextId=data.id();
      const next=actionType==="duplicate" ? {...structuredClone(active),name:active.name+" 副本",id:nextId}
        : {...data.initialView(),name:"新视图",id:nextId};
      current.active=nextId;current.items=[...current.items,next];
    }
    browse.selected.clear();
    transaction(()=>{state.reviewViews[viewKey()]=current;},{touch:false});
  }

  function viewConfig() {
    const current=view(), fields={...visibleKeys};
    for (const key of new Set(scopedForBrowser().flatMap(card=>Object.keys(card.customFields)))) fields["custom:"+key]=key;
    panel("配置当前视图",'<form class="rv-form" data-rv-view-form>'+
      label("视图名称",'<input name="name" value="'+attr(current.name)+'" maxlength="60" required>')+
      '<div class="rv-form-grid">'+label("布局",'<select name="layout">'+Object.entries(layouts).map(([name,text])=>option(name,text,current.layout)).join("")+'</select>')+
      label("密度",'<select name="density">'+[['compact','紧凑'],['comfortable','标准'],['spacious','宽松']].map(([key,text])=>option(key,text,current.density)).join("")+'</select>')+'</div>'+
      '<label class="rv-check"><input name="showAll" type="checkbox"'+checked(current.showAll)+'>显示所有卡片</label>'+
      '<details class="rv-disclosure"><summary>画廊展示</summary>'+
      '<label class="rv-check"><input name="cover" type="checkbox"'+checked(current.cover!==false)+'>图片作为封面</label>'+
      label("封面显示方式",'<select name="coverMode">'+option("crop","裁剪",current.coverMode || "crop")+option("fit","适应",current.coverMode)+'</select>')+
      '<label class="rv-check"><input name="fullTitle" type="checkbox"'+checked(current.fullTitle)+'>完整显示标题</label>'+
      '<label class="rv-check"><input name="wrap" type="checkbox"'+checked(current.wrap)+'>属性内容换行显示</label>'+
      '<label class="rv-check"><input name="hideNames" type="checkbox"'+checked(current.hideNames)+'>隐藏属性名</label>'+
      '<label class="rv-check"><input name="compactProps" type="checkbox"'+checked(current.compactProps!==false)+'>紧凑排列属性</label></details>'+
      '<details class="rv-disclosure"><summary>显示属性</summary><div class="rv-form-grid">'+Object.entries(fields).map(([key,text])=>
        '<label class="rv-check"><input name="property" type="checkbox" value="'+attr(key)+'"'+checked(!current.hidden.includes(key))+'>'+esc(text)+'</label>').join("")+'</div></details>'+
      '<details class="rv-disclosure"><summary>条件颜色</summary><div data-rv-colors></div>'+action("view-add-color","添加条件")+'</details>'+
      '<button type="submit" class="rv-btn rv-primary">保存视图</button></form>'+
      group(action("view-duplicate","复制视图")+action("view-delete","删除视图",{disabled:viewState().items.length<2,danger:true})),root=>{
      const form=root.querySelector("form"), box=root.querySelector("[data-rv-colors]");
      const rules=structuredClone(current.colorRules);
      const conditions={equals:"等于",contains:"包含",not_contains:"不包含",is_empty:"为空",is_not_empty:"不为空"};
      const colors={blue:"蓝",green:"绿",amber:"橙",rose:"红",violet:"紫"};
      const draw=()=>{
        box.innerHTML=rules.map((rule,index)=>'<div class="rv-form-grid rv-color-form">'+
          label("字段",'<select data-key="field">'+Object.entries(fields).map(([key,text])=>option(key,text,rule.field)).join("")+'</select>')+
          label("条件",'<select data-key="operator">'+Object.entries(conditions).map(([key,text])=>option(key,text,rule.operator)).join("")+'</select>')+
          label("匹配值",'<input data-key="value" value="'+attr(rule.value)+'">')+
          label("颜色",'<select data-key="color">'+Object.entries(colors).map(([key,text])=>option(key,text,rule.color)).join("")+'</select>')+
          action("view-remove-color","移除条件",{id:index})+'</div>').join("");
        [...box.children].forEach((row,index)=>{
          row.oninput=event=>{if (event.target.dataset.key) rules[index][event.target.dataset.key]=event.target.value;};
          row.querySelector("button").onclick=()=>{rules.splice(index,1);draw();};
        });
      };
      draw(); root.querySelector('[data-rv="view-add-color"]').onclick=()=>{rules.push({field:"stage",operator:"equals",value:"待复习",color:"blue"});draw();};
      form.onsubmit=event=>{
        event.preventDefault();
        const fd=new FormData(form), selected=fd.getAll("property");
        if (updateView({name:fd.get("name").trim() || layouts[fd.get("layout")],layout:fd.get("layout"),density:fd.get("density"),
          showAll:fd.has("showAll"),subdecks:false,hidden:Object.keys(fields).filter(key=>!selected.includes(key)),colorRules:rules,
          cover:fd.has("cover"),coverMode:fd.get("coverMode"),fullTitle:fd.has("fullTitle"),wrap:fd.has("wrap"),
          hideNames:fd.has("hideNames"),compactProps:fd.has("compactProps")})) dismissModal(true);
      };
      root.querySelector('[data-rv="view-duplicate"]').onclick=()=>{switchView("duplicate");dismissModal(true);};
      root.querySelector('[data-rv="view-delete"]').onclick=()=>{switchView("delete");dismissModal(true);};
    });
  }

  function colorFor(card) {
    const current=view();
    const rule=current.colorRules.find(rule=>{
      const value=data.searchText(viewValue(card,rule.field)), target=data.searchText(rule.value);
      return ({equals:value===target,contains:value.includes(target),not_contains:!value.includes(target),is_empty:!value,is_not_empty:Boolean(value)})[rule.operator];
    });
    return ["blue","green","amber","rose","violet"].includes(rule?.color) ? " rv-color-"+rule.color : "";
  }

  function stagePillClass(st) {
    return st==="due" ? " is-due" : st==="mastered" ? " is-mastered" : st==="suspended" ? " is-suspended" : "";
  }

  function libraryCard(card,isGallery=false) {
    const current=view(), header=data.front(card), st=data.stage(card);
    const image=imageOf(card);
    const check=browse.selecting?'<input type="checkbox" data-rv-card-select="'+attr(card.id)+'"'+
      checked(browse.selected.has(card.id))+' aria-label="选择 '+attr(header)+'">':"";
    if (isGallery) {
      const thumb=current.cover!==false && !current.hidden.includes("media") && image && localMedia(image)
        ? '<div class="rv-gallery-cover-wrap">'+(card.cardType==="image_occlusion"?occlusion(card):'<img class="rv-cover rv-cover-'+(current.coverMode==="fit"?"fit":"crop")+
          '" loading="lazy" src="'+attr(image.url)+'" alt="'+attr(image.title)+'">')+'</div>' : "";
      const excerpt=!current.hidden.includes("back") && card.back
        ? '<div class="rv-gallery-excerpt">'+esc(card.back)+'</div>' : "";
      const extraKeys=["explanation","deck","source","sourcePath","confidence",...Object.keys(card.customFields).map(k=>"custom:"+k)]
        .filter(k=>!current.hidden.includes(k));
      const extraProps=extraKeys.map(k=>{
        const val=viewValue(card,k);
        return val ? '<span class="rv-tag-pill">'+(current.hideNames?"":esc(visibleKeys[k] || k.slice(7))+" · ")+esc(val)+'</span>' : "";
      }).join("");
      const pills=[
        !current.hidden.includes("stage") ? '<span class="rv-tag-pill'+stagePillClass(st)+'">'+esc(stages[st])+'</span>' : "",
        !current.hidden.includes("type") ? '<span class="rv-tag-pill">'+esc(types[card.cardType])+'</span>' : "",
        !current.hidden.includes("tags") && card.tags[0] ? '<span class="rv-tag-pill">'+esc(card.tags[0])+'</span>' : "",
        extraProps
      ].filter(Boolean).join("");
      return '<article class="rv-gallery-card'+colorFor(card)+(current.fullTitle?'':' rv-limit-title')+'">'+
        (browse.selecting?'<label class="rv-check" style="min-height:24px;">'+check+'选择</label>':'')+
        thumb+
        '<button type="button" class="rv-gallery-title" data-rv="detail" data-rv-id="'+attr(card.id)+'">'+esc(header)+'</button>'+
        excerpt+
        (pills?'<div class="rv-gallery-footer">'+pills+'</div>':'')+
      '</article>';
    }
    const meta=[
      !current.hidden.includes("stage") ? '<span class="rv-tag-pill'+stagePillClass(st)+'">'+esc(stages[st])+'</span>' : "",
      !current.hidden.includes("type") ? '<span>'+esc(types[card.cardType])+'</span>' : "",
      !current.hidden.includes("tags") && card.tags.length ? '<span>'+esc(card.tags.slice(0,2).join(" "))+'</span>' : ""
    ].filter(Boolean).join("");
    return '<div class="rv-list-row'+colorFor(card)+'">'+
      (browse.selecting?check:"")+
      '<button type="button" class="rv-list-row-main" data-rv="detail" data-rv-id="'+attr(card.id)+'">'+
        '<span class="rv-list-row-title">'+esc(header)+'</span>'+
        (meta?'<span class="rv-list-row-meta">'+meta+'</span>':'')+
      '</button>'+
      '<span style="color:var(--rv-subtle);font-size:15px;flex:none;">›</span></div>';
  }

  function cardList() {
    const all=filterCards(), visible=all.slice(0,browse.limit), current=view();
    const isGallery=current.layout==="grid";
    const output = isGallery
      ? '<div class="rv-gallery">'+visible.map(card=>libraryCard(card,true)).join("")+'</div>'
      : '<div class="rv-inset-list">'+visible.map(card=>libraryCard(card,false)).join("")+'</div>';
    return '<div class="rv-section-label"><span>'+all.length+' 张卡片'+(browse.selected.size?' · 已选 '+browse.selected.size+' 张':'')+'</span></div>'+
      (browse.selecting?toolbar(action("select-all","全选",{sm:true,disabled:!all.length})+action("clear-cards","取消",{ghost:true,sm:true})+
        '<span class="rv-toolbar-spacer"></span>'+action("batch-cards","批量管理 ("+browse.selected.size+")",{primary:true,sm:true,disabled:!browse.selected.size})): "")+
      (visible.length?output:empty("没有符合当前条件的卡片"))+
      (visible.length<all.length?group(action("more-cards","显示更多卡片",{sm:true})):"");
  }

  function cardsBrowser(deck) {
    const current=view(), round=state.reviewRound, hasRound=round?.queue.length;
    const plan=todayPlan(deck?.id || "",current.subdecks);
    const scoped=scopedForBrowser(), availableTags=[...new Set(scoped.flatMap(card=>card.tags))].sort();
    const availableSources=[...new Set(scoped.map(card=>card.docId).filter(Boolean))];
    const count=state.reviewDeck?scoped.length:cards.length;
    const hasSubdecks=deck ? state.reviewDecks.some(d=>d.parentId===deck.id) : false;
    const hasFilter=browse.type!=="all" || browse.stage!=="all" || Boolean(browse.tag) || browse.sort!=="due" || browse.ascending!=="default" || Boolean(browse.source);
    const filterOpen=detailsOpen.has("filters");
    const reviewBtn = hasRound && round.deck===(deck?.id || "")
      ? action("start","继续本轮",{primary:true,sm:true})
      : plan.cards.length
        ? action(hasRound?"switch-deck":"direct-deck","复习",{id:deck?.id || "",primary:true,sm:true})
        : !hasRound && plan.newWaiting
          ? action("extra","+"+Math.min(5,plan.newWaiting)+" 新卡",{id:deck?.id || "",primary:true,sm:true})
          : "";
    return '<div class="rv-head">'+action("decks","‹ 牌库",{ghost:true,sm:true})+
      '<span style="font-size:14px;font-weight:600;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">'+esc(deck ? deck.name : "全部卡片")+'</span>'+
      '<div class="rv-actions" style="flex:0 0 auto;gap:4px;">'+
      (deck?action("deck-menu","⋯",{id:deck.id,ghost:true,sm:true}):"")+
      action("new-card","新建",{primary:true,sm:true})+'</div></div>'+
      '<section class="rv-paper"><div class="rv-deck-summary"><div class="rv-deck-summary-meta">'+
      (deck && nameOf(deck.id)!==deck.name ? '<small class="rv-eyebrow">'+esc(nameOf(deck.id))+'</small>' : '')+
      '<h2>'+esc(deck?.name || "全部卡片")+'</h2>'+
      '<span class="rv-deck-summary-sub">'+count+' 张 · '+plan.eligible+' 待复习'+(scoped.filter(c=>c.status==="suspended").length?' · '+scoped.filter(c=>c.status==="suspended").length+' 暂停':'')+'</span>'+
      '</div><div class="rv-actions" style="flex:0 0 auto;gap:4px;">'+
      (hasRound && round.deck!==(deck?.id || "") ? action("start","继续原轮",{ghost:true,sm:true}) : "")+
      (plan.cards.length?action("preview","预览",{id:deck?.id || "",ghost:true,sm:true}):"")+
      reviewBtn+'</div></div>'+
      (hasSubdecks?'<label class="rv-check rv-subdeck-toggle"><input type="checkbox" data-rv-subdecks'+checked(current.subdecks)+'><span>包含子牌组（计入卡片列表与本轮计划）</span></label>':"")+
      '</section>'+
      (state.reviewSourceId ? '<section class="rv-paper"><div class="rv-head"><h3>来源 · '+esc(documents.find(doc=>doc.id===state.reviewSourceId)?.title || state.reviewSourceId)+'</h3></div>'+
        note("精确匹配 "+filterCards().length+" 张卡片")+
        toolbar(action("clear-source","显示全部",{sm:true})+action("return-document","返回原文",{id:state.reviewSourceId,ghost:true,sm:true}))+'</section>':"")+
      '<section class="rv-paper rv-browser-bar">'+
      '<div class="rv-browser-search-row">'+
        '<input class="rv-search-input" type="search" aria-label="搜索卡片内容" data-rv-filter="cardsQuery" data-rv-focus="cards-query" value="'+attr(browse.cardsQuery)+'" placeholder="搜索问题、答案、标签">'+
        '<button type="button" class="rv-btn rv-sm'+(filterOpen?' rv-primary':'')+'" data-rv="toggle-filters">筛选'+(hasFilter?'<i class="rv-filter-dot"></i>':'')+'</button>'+
      '</div>'+
      toolbar(
        '<div class="rv-db-tabs" role="tablist" aria-label="视图切换">'+viewState().items.map(item=>
          '<button type="button" class="rv-db-tab" data-rv="select-view" data-rv-id="'+attr(item.id)+'" aria-pressed="'+(item.id===viewState().active)+'">'+esc(item.name)+'</button>').join("")+'</div>'+
        '<span class="rv-toolbar-spacer"></span>'+
        action("view-config","属性",{ghost:true,sm:true})+
        action("scoped-quality","质量",{ghost:true,sm:true,disabled:!count})+
        action("select-cards",browse.selecting?"完成":"多选",{ghost:true,sm:true})
      )+
      (filterOpen ? '<div class="rv-browser-panel"><div class="rv-form-grid">'+
        label("题型",'<select data-rv-filter="type">'+typeOptions(browse.type,true)+option("image","含图片",browse.type)+option("video","含视频",browse.type)+'</select>')+
        label("学习状态",'<select data-rv-filter="stage">'+option("all","全部",browse.stage)+Object.entries(stages).map(([value,title])=>option(value,title,browse.stage)).join("")+
          option("dueToday","今日到期",browse.stage)+option("leech","高遗忘难点",browse.stage)+'</select>')+
        label("标签",'<select data-rv-filter="tag">'+option("","所有标签",browse.tag)+availableTags.map(tag=>option(tag,tag,browse.tag)).join("")+'</select>')+
        label("排序",'<select data-rv-filter="sort">'+[["due","到期优先"],["updated","最近更新"],["newest","最新创建"],["question","问题名称"],
          ["type","卡片题型"],["stability","稳定性"],["difficulty","难度"],["lapses","遗忘次数"]].map(([key,text])=>option(key,text,browse.sort)).join("")+'</select>')+
        label("方向",'<select data-rv-filter="ascending">'+option("default","默认",browse.ascending)+option("yes","升序",browse.ascending)+option("no","降序",browse.ascending)+'</select>')+
        (state.reviewSourceId?"":label("来源文档",'<select data-rv-filter="source">'+option("","所有来源",browse.source)+
          availableSources.map(id=>option(id,documents.find(doc=>doc.id===id)?.title || id,browse.source)).join("")+'</select>'))+
        '</div>'+(hasFilter?group(action("reset-card-filters","重置筛选",{ghost:true,sm:true})):'')+'</div>' : '')+
      '</section>'+
      '<div class="rv-library-list rv-density-'+current.density+'" data-rv-card-list>'+cardList()+'</div>';
  }

  function removeCards(ids) {
    const removing=new Set(ids);
    cards.filter(card=>removing.has(card.id)).forEach(card=>data.markDeleted(state,"cards",card));
    const events=state.reviewEvents.filter(event=>removing.has(event.cardId));
    for (const event of events) data.markDeleted(state,"reviewEvents",event);
    state.reviewEvents=state.reviewEvents.filter(event=>!removing.has(event.cardId));
    for (let index=cards.length-1; index>=0;index--) if (removing.has(cards[index].id)) cards.splice(index,1);
    pruneRound();
  }

  function applyStage(card,key) {
    const now=Date.now();
    if (key==="new") {
      Object.assign(card,{status:"active",dueAt:now,intervalDays:0,repetitions:0,lapses:0});
    } else if (key==="due") {
      Object.assign(card,{status:"active",dueAt:now,intervalDays:Math.max(1,card.intervalDays),repetitions:Math.max(1,card.repetitions)});
    } else if (key==="learning" || key==="mastered") {
      const learning=key==="learning", delay=learning?1:30;
      Object.assign(card,{status:"active",dueAt:now+delay*data.dayMs,intervalDays:learning?1:Math.max(30,card.intervalDays),
        repetitions:Math.max(learning?1:3,card.repetitions)});
    } else card.status=key==="suspended"?"suspended":"active";
    card.updatedAt=nextStamp(card);
  }

  function cardStageMenu(card) {
    panel("学习状态",note("当前状态 · "+stages[data.stage(card)])+group(
      (card.status==="suspended"?action("card-stage","恢复此卡",{id:"resume"}):action("card-stage","暂停此卡",{id:"suspended"}))+
      Object.entries(stages).filter(([key])=>key!=="suspended").map(([key,text])=>action("card-stage",text,{id:key})).join("")), root=>{
      root.querySelectorAll('[data-rv="card-stage"]').forEach(button=>button.onclick=()=>{
        const value=button.dataset.rvId;
        const apply=()=>transaction(()=>{applyStage(card,value);pruneRound();},{message:"已更新学习状态"});
        if (value==="new") confirmPanel("设为新卡","设为新卡并重置当前学习间隔？历史评分会保留。",apply,{confirmText:"确认重置"});
        else if (apply()) dismissModal(true);
      });
    });
  }

  function batchCards() {
    const selected=cards.filter(card=>browse.selected.has(card.id));
    if (!selected.length) return;
    panel("管理 "+selected.length+" 张卡片",'<form class="rv-form">'+
      label("移入牌组",'<select name="deck">'+selectDeck("","保持原牌组")+'</select>')+
      label("添加标签（逗号分隔）",'<input name="tags">')+
      '<div class="rv-form-grid">'+label("自定义字段",'<input name="fieldKey">')+label("字段值",'<input name="fieldValue">')+'</div>'+
      label("学习状态",'<select name="status">'+option("","保持原状态","")+option("suspended","暂停","")+option("resume","恢复","")+'</select>')+
      '<button class="rv-btn rv-primary" type="submit">应用修改</button></form>'+
      group(action("delete-selected","删除所选卡片",{danger:true})),root=>{
      root.querySelector("form").onsubmit=event=>{
        event.preventDefault();
        const values=new FormData(event.currentTarget), target=deckOf(values.get("deck")), tags=parseTags(values.get("tags")), status=values.get("status");
        const fieldName=values.get("fieldKey").trim();
        if (!target && !tags.length && !status && !fieldName) {showToast("请选择需要修改的字段"); return;}
        if (transaction(()=>{
          for (const card of selected) {
            if (target) Object.assign(card,{deckId:target.id,deck:target.name});
            if (tags.length) card.tags=[...new Set([...card.tags,...tags])];
            if (fieldName) card.customFields={...card.customFields,[fieldName]:values.get("fieldValue")};
            if (status) applyStage(card,status);
            card.updatedAt=nextStamp(card);
          }
          pruneRound();
        },{message:"已修改 "+selected.length+" 张卡片"})) dismissModal(true);
      };
      root.querySelector('[data-rv="delete-selected"]').onclick=()=>{
        confirmPanel("删除所选卡片","删除所选 "+selected.length+" 张卡片及其评分记录？",()=>{
          if (transaction(()=>removeCards(selected.map(card=>card.id)),{message:"已删除所选卡片",redraw:false})) {
            browse.selected.clear();renderAll();
          }
        },{confirmText:"确认删除",danger:true});
      };
    });
  }

  function duplicateCard(card) {
    const now=Date.now();
    const copy = data.cleanCard({...structuredClone(card),id:data.id(),createdAt:now,updatedAt:now,generation:{source:"manual"},
      deckId:"",deck:"",dueAt:now,intervalDays:0,lastReviewedAt:null,memory:null,repetitions:0,lapses:0,status:"active"},true);
    if (transaction(()=>{state.inboxCards.unshift(copy);},{redraw:false,message:"副本已保存到 AI 收件箱"})) {
      dismissModal(true);
      renderAll();
    }
  }

  function detail(container,id) {
    const card=cardOf(id);
    if (!card) {container.innerHTML=empty("此卡片已不可用");return;}
    const schedule='<dl class="rv-card-parameters"><div><dt>学习状态</dt><dd>'+stages[data.stage(card)]+'</dd></div>'+
      '<div><dt>下次到期</dt><dd>'+timeText(card.dueAt)+'</dd></div><div><dt>当前间隔</dt><dd>'+interval(card.intervalDays)+'</dd></div>'+
      '<div><dt>遗忘次数</dt><dd>'+card.lapses+'</dd></div><div><dt>稳定性</dt><dd>'+(card.memory?.stability?.toFixed(2) ?? "—")+'</dd></div>'+
      '<div><dt>难度</dt><dd>'+(card.memory?.difficulty?.toFixed(2) ?? "—")+'</dd></div></dl>';
    container.innerHTML='<div class="rv-work">'+cardContent(card,{details:true})+
      (Object.keys(card.customFields).length?'<section class="rv-paper"><h3>自定义字段</h3><dl class="rv-card-parameters">'+
        Object.entries(card.customFields).map(([key,value])=>'<div><dt>'+esc(key)+'</dt><dd>'+esc(value)+'</dd></div>').join("")+'</dl></section>':"")+
      '<section class="rv-paper"><h3>学习记录</h3>'+schedule+'</section>'+
      group(action("edit","编辑卡片",{primary:true,id})+action("stage","学习状态",{id})+action("feedback","反馈",{id})+
        action("duplicate-card","复制为新卡",{id})+action("delete-card","删除",{danger:true,id}))+'</div>';
    bindSource(container,card);
    bindActions(container.querySelector(".rv-work"));
  }


  const parseTags = value => [...new Set(String(value ?? "").split(/[,，\n]+/).map(tag=>tag.trim()).filter(Boolean))];
  const placementLabels={question:"问题",answer:"答案",explanation:"解释"};
  const placements = selected => Object.entries(placementLabels).map(([key,name])=>option(key,name,selected)).join("");
  const field = (name,value,attributes="") => '<input name="'+name+'" value="'+attr(value)+'" '+attributes+'>';
  const area = (name,value,attributes="") => '<textarea name="'+name+'" '+attributes+'>'+esc(value ?? "")+'</textarea>';

  function editor(id="",isDraft=false,recover=false) {
    const original=id?(isDraft?draftOf(id):cardOf(id)):null;
    if (id && !original && !recover) {showToast("原卡片已不存在");return;}
    const pending=state.reviewEditorDraft;
    if (pending && !recover && (pending.id!==id || pending.isDraft!==isDraft)) {
      confirmPanel("替换未保存草稿","当前有另一张未保存的卡片草稿，继续编辑会替换它。",()=>{
        state.reviewEditorDraft=null; persist(); editor(id,isDraft,false);
      },{confirmText:"继续编辑"});
      return;
    }
    const defaultDeckId = state.reviewDeck && deckOf(state.reviewDeck) ? state.reviewDeck : (lastUsedDeckId && deckOf(lastUsedDeckId) ? lastUsedDeckId : (state.reviewDecks[0]?.id || ""));
    let value=structuredClone(recover ? pending.value : data.cleanCard(original ?? {id:"",cardType:"qa",deckId:defaultDeckId},isDraft));
    if (recover && !original && id) {id="";isDraft=false;showToast("原卡片已移除，草稿可另存至收件箱");}
    const base=structuredClone(value), changedFromStored=Boolean(recover);
    const stageChanged= () => JSON.stringify(value)!==JSON.stringify(base) || changedFromStored;
    let placement="answer", importing=false;
    const openProps=new Set();
    if (value.explanation) openProps.add("explanation");
    if (value.source || value.sourcePath || value.docId || value.tags.length) openProps.add("source");
    if (Object.keys(value.customFields).length) openProps.add("fields");
    if (value.media.length) openProps.add("media");
    const typeBeforeEdit=original?.cardType;
    const choice=()=>value.cardData.options ||= ["",""];
    const regions=()=>value.cardData.occlusions ||= [];
    const remember=()=>{
      if (!stageChanged()) {
        if (state.reviewEditorDraft?.id===id && state.reviewEditorDraft?.isDraft===isDraft) {
          state.reviewEditorDraft=null;persist();
        }
        return;
      }
      state.reviewEditorDraft={id,isDraft,value:structuredClone(value),updatedAt:Date.now()};
      persist();
    };
    const stateFields=["cardType","question","answer","explanation","deck","source","sourcePath","document","tags"];

    function closeEditor() {
      if (importing) return false;
      if (!stageChanged()) return true;
      panel("保留编辑草稿？",note("可在复习页面找回未保存内容。")+group(action("leave-ed","保留草稿",{primary:true})+
        action("discard-ed","丢弃草稿",{danger:true})+action("resume-ed","继续编辑")),root=>{
        root.querySelector('[data-rv="leave-ed"]').onclick=()=>{remember();dismissModal(true);renderAll();};
        root.querySelector('[data-rv="discard-ed"]').onclick=()=>{
          if (transaction(()=>{state.reviewEditorDraft=null;},{touch:false})) dismissModal(true);
        };
        root.querySelector('[data-rv="resume-ed"]').onclick=()=>draw();
      },()=>{draw();return false;});
      return false;
    }

    async function importFiles(files,where) {
      if (!files.length || importing) return;
      if (files.length+value.media.length>8) {showToast("一张卡最多保存 8 个附件");return;}
      if (files.some(file=>file.size>2*1024*1024 || String(file.type).includes("svg"))) {
        showToast("文件原型的单个附件上限为 2 MB，图片请使用 PNG、JPEG 等格式");return;
      }
      importing=true;
      modalRoot.querySelector('[form="rv-editor"]').disabled=true;
      try {
        const loaded=await Promise.all(files.map(file=>new Promise((resolve,reject)=>{
          const reader=new FileReader();
          reader.onload=()=>resolve({title:file.name,mimeType:file.type||"application/octet-stream",url:String(reader.result),
            byteSize:file.size,placement:where});
          reader.onerror=()=>reject(Error("无法读取 "+file.name));
          reader.readAsDataURL(file);
        })));
        value.media.push(...loaded);
        remember();
      } catch(error) {showToast(error.message);}
      finally {importing=false; if (modalRoot.open) draw();}
    }

    function editorAnswer() {
      const kind=value.cardType;
      if (kind==="multiple_choice") {
        return '<fieldset class="rv-disclosure"><legend>选项 · 选择圆点标记正确答案</legend>'+choice().map((item,index)=>
          '<div class="rv-edit-row"><input type="radio" name="correct" value="'+index+'" aria-label="选项 '+(index+1)+' 是正确答案"'+
          checked((value.cardData.correctIndex ?? 0)===index)+'><input data-option="'+index+'" aria-label="选项 '+(index+1)+'" value="'+attr(item)+'">'+
          (choice().length>2?action("delete-option","移除",{id:index}):"")+'</div>').join("")+
          action("add-option","添加选项",{disabled:choice().length>=8})+'</fieldset>';
      }
      if (kind==="image_occlusion") return '<fieldset class="rv-disclosure"><legend>图片与遮挡区域</legend>'+
        label("选择遮挡图片",'<input type="file" data-rv-occlusion-image accept="image/png,image/jpeg,image/webp,image/gif,image/bmp">')+
        (imageOf(value) ? note("在图片上按住并拖动以绘制遮挡框。")+occlusion(value,false,true):"")+
        regions().map((box,index)=>'<div class="rv-edit-row"><input data-box-label="'+index+'" placeholder="区域名称（选填）" aria-label="区域 '+(index+1)+' 名称" value="'+attr(box.label)+'">'+
          action("delete-box","移除遮挡区",{id:index})+'</div>').join("")+
        label("揭晓说明（选填）",area("answer",value.back,'rows="2"'))+'</fieldset>';
      return (kind==="cloze"?note("将需隐藏的词写成 {{词语}}，也支持 {{c1::词语::提示}}。"):"")+
        label(kind==="ordering"?"正确顺序（每行一项）":kind==="typed_answer"?"标准答案":"答案",area("answer",value.back,'rows="3"'));
    }

    function draw() {
      const title=id?(isDraft?"编辑候选草稿":"编辑卡片"):"新建卡片";
      panel(title,'<form id="rv-editor" class="rv-form">'+
        '<div class="rv-editor-props">'+
          label("题型",'<select name="cardType">'+typeOptions(value.cardType)+'</select>')+
          (!isDraft?label("牌组",'<select name="deck">'+selectDeck(value.deckId || defaultDeckId,"请选择牌组")+'</select>'):label("位置",'<input value="AI 候选区" disabled>'))+
        '</div>'+
        '<div class="rv-editor-canvas">'+
          label("问题",area("question",value.front,'rows="3" placeholder="输入要回忆的问题或概念…" data-editor-question'))+
          editorAnswer()+
        '</div>'+
        (openProps.has("explanation") ? '<div class="rv-editor-prop-block"><div class="rv-editor-prop-head"><span>解释说明</span></div>'+
          area("explanation",value.explanation,'rows="2" placeholder="补充记忆背景或推导过程"')+'</div>' : '')+
        (openProps.has("source") ? '<div class="rv-editor-prop-block"><div class="rv-editor-prop-head"><span>来源与标签</span></div>'+
          '<div class="rv-form-grid">'+label("来源标题",field("source",value.source,'placeholder="文档或书籍名称"'))+
          label("标签（逗号分隔）",field("tags",value.tags.join(", "),'placeholder="#架构, #复习"'))+'</div>'+
          label("关联本地文档",'<select name="document">'+option("","未关联",value.docId)+
            documents.map(doc=>option(doc.id,doc.title,value.docId)).join("")+'</select>')+
          label("来源路径或链接",field("sourcePath",value.sourcePath,'placeholder="https:// 或本地路径"'))+'</div>' : '')+
        (openProps.has("fields") ? '<div class="rv-editor-prop-block"><div class="rv-editor-prop-head"><span>自定义字段</span>'+action("add-field","+ 添加",{ghost:true,sm:true})+'</div>'+
          '<div data-rv-custom-fields></div></div>' : '')+
        (openProps.has("media") ? '<div class="rv-editor-prop-block"><div class="rv-editor-prop-head"><span>附件'+(value.media.length?' ('+value.media.length+')':'')+'</span></div>'+
          note("支持图片、音视频或文档（≤2 MB，最多 8 个），也可直接粘贴图片。")+
          '<div class="rv-form-grid">'+label("显示位置",'<select name="placement">'+placements(placement)+'</select>')+
          label("添加文件",'<input type="file" data-rv-file multiple>')+'</div>'+
          '<div class="rv-media-editor">'+value.media.map((item,index)=>'<div class="rv-edit-row"><span>'+esc(item.title)+'</span>'+
            '<select data-rv-media-place="'+index+'" aria-label="'+attr(item.title)+' 显示位置">'+placements(item.placement || "answer")+'</select>'+
            action("remove-media","移除",{id:index,sm:true})+'</div>').join("")+'</div></div>' : '')+
        '<div class="rv-editor-chips">'+
          (!openProps.has("explanation")?'<button type="button" class="rv-editor-chip" data-rv-prop="explanation">+ 解释</button>':'')+
          (!openProps.has("source")?'<button type="button" class="rv-editor-chip" data-rv-prop="source">+ 来源与标签</button>':'')+
          (!openProps.has("media")?'<button type="button" class="rv-editor-chip" data-rv-prop="media">+ 附件</button>':'')+
          (!openProps.has("fields")?'<button type="button" class="rv-editor-chip" data-rv-prop="fields">+ 自定义字段</button>':'')+
        '</div>'+
        '<p class="rv-error" role="alert" hidden></p></form>',
        root=>bindEditor(root),closeEditor,{editor:true,save:true});
    }

    let pairs=Object.entries(value.customFields);
    const readPairs=()=>{value.customFields=Object.fromEntries(pairs.filter(([key])=>key.trim()).map(([key,val])=>[key.trim(),val]));};
    function bindEditor(root) {
      const form=root.querySelector("form"), custom=root.querySelector("[data-rv-custom-fields]");
      const setError=message=>{const error=form.querySelector('[role="alert"]');error.hidden=false;error.textContent=message;};
      const drawPairs=()=>{
        if (!custom) return;
        custom.innerHTML=pairs.map(([key,val],index)=>'<div class="rv-edit-row"><input data-pair-key="'+index+'" aria-label="字段名" placeholder="字段名" value="'+attr(key)+'">'+
          '<input data-pair-value="'+index+'" aria-label="字段值" placeholder="值" value="'+attr(val)+'">'+action("remove-field","移除",{id:index,sm:true})+'</div>').join("");
        custom.querySelectorAll('[data-rv="remove-field"]').forEach(button=>button.onclick=()=>{pairs.splice(Number(button.dataset.rvId),1);readPairs();remember();drawPairs();});
      };
      drawPairs();
      root.querySelector('[data-rv="add-field"]')?.addEventListener("click",()=>{pairs.push(["",""]);drawPairs();custom?.querySelector("div:last-child input")?.focus();});
      root.querySelectorAll("[data-rv-prop]").forEach(btn=>btn.onclick=()=>{
        const p=btn.dataset.rvProp;
        openProps.add(p);
        if (p==="fields" && !pairs.length) pairs.push(["",""]);
        draw();
      });
      const setValue = target => {
        if (target.hasAttribute("data-option")) choice()[Number(target.dataset.option)]=target.value;
        if (target.hasAttribute("data-box-label")) regions()[Number(target.dataset.boxLabel)].label=target.value;
        if (target.hasAttribute("data-pair-key")) {pairs[Number(target.dataset.pairKey)][0]=target.value;readPairs();}
        if (target.hasAttribute("data-pair-value")) {pairs[Number(target.dataset.pairValue)][1]=target.value;readPairs();}
        if (!stateFields.includes(target.name)) return;
        const key=({question:"front",answer:"back",deck:"deckId",document:"docId"})[target.name] || target.name;
        value[key]=key==="tags"?parseTags(target.value):target.value;
      };
      form.oninput=event=>{setValue(event.target);remember();};
      form.onchange=event=>{
        const target=event.target;
        setValue(target);
        if (target.name==="cardType") {remember();draw();return;}
        if (target.name==="correct") value.cardData.correctIndex=Number(target.value);
        if (target.name==="placement") placement=target.value;
        if (target.dataset.rvMediaPlace!==undefined) value.media[Number(target.dataset.rvMediaPlace)].placement=target.value;
        if (target.matches("[data-rv-file],[data-rv-occlusion-image]")) void importFiles([...target.files],target.matches("[data-rv-occlusion-image]")?"question":placement);
        remember();
      };
      form.onpaste=event=>{
        const files=[...event.clipboardData.files].filter(file=>file.type.startsWith("image/"));
        if (!files.length) return;
        event.preventDefault();
        void importFiles(files,event.target.name==="question"?"question":event.target.name==="explanation"?"explanation":"answer");
      };
      form.querySelector('[data-rv="add-option"]')?.addEventListener("click",()=>{choice().push("");remember();draw();});
      form.querySelectorAll('[data-rv="delete-option"]').forEach(button=>button.onclick=()=>{
        const index=Number(button.dataset.rvId), old=value.cardData.correctIndex ?? 0;
        choice().splice(index,1);value.cardData.correctIndex=old===index?0:old>index?old-1:old; remember();draw();
      });
      form.querySelectorAll('[data-rv="delete-box"]').forEach(button=>button.onclick=()=>{regions().splice(Number(button.dataset.rvId),1);remember();draw();});
      form.querySelectorAll('[data-rv="remove-media"]').forEach(button=>button.onclick=()=>{
        const before=imageOf(value);
        value.media.splice(Number(button.dataset.rvId),1);
        if (before!==imageOf(value)) value.cardData.occlusions=[];
        remember();draw();
      });
      const canvas=form.querySelector(".rv-occlusion.is-editor");
      if (canvas) {
        let start=null, preview=null;
        const point=event=>{
          const rect=canvas.getBoundingClientRect();
          return [Math.min(1,Math.max(0,(event.clientX-rect.left)/rect.width)),Math.min(1,Math.max(0,(event.clientY-rect.top)/rect.height))];
        };
        const box=event=>{
          const [x,y]=point(event);
          return {x:Math.min(x,start[0]),y:Math.min(y,start[1]),width:Math.abs(x-start[0]),height:Math.abs(y-start[1])};
        };
        canvas.onpointerdown=event=>{
          if (event.button!==0) return;
          start=point(event);canvas.setPointerCapture(event.pointerId);
          preview=document.createElement("span"); preview.className="rv-mask rv-mask-preview"; canvas.append(preview);
        };
        canvas.onpointermove=event=>{
          if (!start) return;
          const b=box(event);
          Object.assign(preview.style,{left:b.x*100+"%",top:b.y*100+"%",width:b.width*100+"%",height:b.height*100+"%"});
        };
        canvas.onpointercancel=()=>{start=null;preview?.remove();};
        canvas.onpointerup=event=>{
          if (!start) return;
          const b=box(event);start=null;preview.remove();
          if (b.width>.02 && b.height>.02) {regions().push(b);remember();draw();}
        };
      }
      form.onkeydown=event=>{
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==="s") {event.preventDefault();form.requestSubmit();}
      };
      form.onsubmit=event=>{
        event.preventDefault();
        if (importing) return;
        const next=structuredClone(value), kind=next.cardType;
        next.front=next.front.trim();next.back=next.back.trim();
        if ([...next.front].length<3) {setError("请填写至少 3 个字符的问题");form.elements.question.focus();return;}
        if (!isDraft && !deckOf(next.deckId)) {setError("请选择卡片所属牌组");return;}
        if (kind==="multiple_choice") {
          const options=choice().map(item=>item.trim()), correctIndex=value.cardData.correctIndex ?? 0;
          if (options.some(text=>!text) || new Set(options.map(data.searchText)).size!==options.length || !options[correctIndex]) {
            setError("请补全至少两个不重复的选项并标记正确选项");return;
          }
          next.cardData={options,correctIndex};next.back=options[correctIndex];
        } else if (kind==="ordering") {
          const items=next.back.split(/\r?\n/).map(item=>item.trim()).filter(Boolean);
          if (items.length<2 || items.length!==new Set(items).size) {setError("请逐行填写至少两个不同的排序步骤");return;}
          next.cardData={items};next.back=items.join("\n");
        } else if (kind==="image_occlusion") {
          if (!imageOf(next) || !regions().length) {setError("请添加图片并绘制至少一个遮挡区域");return;}
          next.cardData={occlusions:regions()};next.back ||= "查看原图";
        } else {
          if (!next.back) {setError("请填写闪卡答案");return;}
          next.cardData={};
        }
        const existing=id?(isDraft?draftOf(id):cardOf(id)):null;
        if (id && existing?.updatedAt!==original.updatedAt) {setError("卡片已变化，请保留草稿后重新打开");return;}
        const stamp=nextStamp(existing);
        const targetDeck = !isDraft ? deckOf(next.deckId) : null;
        const row=data.cleanCard({...existing,...next,id:id||data.id(),
          ...(targetDeck ? {deckId:targetDeck.id,deck:targetDeck.name,dueAt:existing?.dueAt ?? stamp} : {}),
          createdAt:existing?.createdAt || stamp,updatedAt:stamp,
          ...(original?{}:{generation:{source:"manual"}})},isDraft);
        if (transaction(()=>{
          if (!existing) {
            cards.unshift(row);
            if (targetDeck) lastUsedDeckId = targetDeck.id;
          } else if (isDraft) state.inboxCards.splice(state.inboxCards.indexOf(existing),1,row);
          else {
            row.deck=deckOf(row.deckId).name;
            if (targetDeck) lastUsedDeckId = targetDeck.id;
            cards.splice(cards.indexOf(existing),1,row);
            if (state.reviewRound?.queue[0]===row.id
              && (row.front!==existing.front || row.back!==existing.back || typeBeforeEdit!==row.cardType
                || JSON.stringify(row.cardData)!==JSON.stringify(existing.cardData) || JSON.stringify(row.media)!==JSON.stringify(existing.media)))
              resetResponse(state.reviewRound,row);
          }
          state.reviewEditorDraft=null;
        },{redraw:false,message:!original && targetDeck ? "已加入「"+targetDeck.name+"」" : "已保存卡片"})) {
          dismissModal(true);
          renderAll();
        }
      };
    }

    const current=pending && pending.id===id && pending.isDraft===isDraft;
    if (current && !recover) {
      panel("发现上次的草稿",info(pending.value.front || "新建卡片")+group(action("recover-ed","恢复草稿",{primary:true})+
        action("discard-ed","丢弃草稿",{danger:true})),root=>{
        root.querySelector('[data-rv="recover-ed"]').onclick=()=>editor(id,isDraft,true);
        root.querySelector('[data-rv="discard-ed"]').onclick=()=>{
          if (transaction(()=>{state.reviewEditorDraft=null;},{redraw:false,touch:false})) draw();
        };
      });
    } else draw();
  }

  function inboxCards() {
    return state.inboxCards.filter(card=>(inbox.type==="all" || card.cardType===inbox.type)
      && (!inbox.query || data.contains([card.front,card.back,card.explanation,card.source,card.sourcePath,...card.tags].join(" "),inbox.query)));
  }

  function inboxList() {
    const filtered=inboxCards(), shown=filtered.slice(0,inbox.limited);
    const controls=inbox.manage ? '<section class="rv-paper"><div class="rv-form-grid">'+
      label("搜索候选卡",'<input class="rv-search-input" type="search" data-rv-inbox-filter="query" value="'+attr(inbox.query)+'" data-rv-focus="inbox-query" placeholder="搜索问题、答案或来源">')+
      label("筛选题型",'<select data-rv-inbox-filter="type">'+typeOptions(inbox.type,true)+'</select>')+'</div>'+
      '<label class="rv-check"><input type="checkbox" data-rv-inbox-select-all'+checked(shown.length&&shown.every(card=>inbox.selected.has(card.id)))+
      (shown.length?"":" disabled")+'>全选当前 '+shown.length+' 张</label>'+
      toolbar(action("inbox-batch-accept","选牌组入库",{primary:true,sm:true,disabled:!inbox.selected.size})+
        action("inbox-batch-remove","移除所选",{danger:true,ghost:true,sm:true,disabled:!inbox.selected.size})+
        '<span class="rv-toolbar-spacer"></span>'+
        action("inbox-clear-selection","取消选择",{ghost:true,sm:true,disabled:!inbox.selected.size}))+
      note("共 "+filtered.length+" 张匹配 · 已选 "+inbox.selected.size+" 张")+'</section>':"";
    return controls+shown.map(card=>{
      const isOpen=peekedDrafts.has(card.id);
      const srcLabel=card.source || (card.generation.source==="manual"?"手动草稿":"AI 候选");
      const hasSource=Boolean(card.source || card.sourcePath || card.docId);
      const sourceEl=hasSource
        ? '<button type="button" class="rv-inbox-source-link" data-card-source="'+attr(card.docId || card.id)+'">'+esc(srcLabel)+'</button>'
        : '<span class="rv-inbox-source-link" style="cursor:default;">'+esc(srcLabel)+'</span>';
      const target=suggestDeck(card);
      const deckChip=target
        ? '<button type="button" class="rv-deck-chip" data-rv="draft-pick-deck" data-rv-id="'+attr(card.id)+'" title="更换目标牌组"><span>→</span><span class="rv-deck-chip-name">'+esc(target.name)+'</span><span>▾</span></button>'
        : action("draft-pick-deck","选牌组",{id:card.id,sm:true});
      return '<article class="rv-paper rv-inbox-card" data-rv-draft="'+attr(card.id)+'">'+
        (inbox.manage?'<label class="rv-check"><input type="checkbox" data-rv-inbox-select="'+attr(card.id)+'"'+checked(inbox.selected.has(card.id))+
        ' aria-label="选择草稿 '+attr(card.front)+'">选择</label>':"")+
        '<div class="rv-inbox-meta"><span class="rv-inbox-type">'+esc(types[card.cardType])+'</span><span>·</span>'+sourceEl+'</div>'+
        '<h3 class="rv-inbox-question">'+esc(data.front(card))+'</h3>'+
        '<button type="button" class="rv-inbox-peek-btn" data-rv="draft-peek" data-rv-id="'+attr(card.id)+'" aria-expanded="'+isOpen+'">'+
        '<span class="rv-inbox-peek-text">'+esc(card.back)+'</span></button>'+
        '<div class="rv-inbox-bar">'+
        action("draft-quick-accept","采纳",{id:card.id,primary:true,sm:true,disabled:!target})+
        deckChip+
        '<span class="rv-toolbar-spacer"></span>'+
        action("draft-detail","详情",{id:card.id,ghost:true,sm:true})+
        action("draft-remove","移除",{id:card.id,ghost:true,danger:true,sm:true})+'</div></article>';
    }).join("")+(shown.length?"":empty(state.inboxCards.length?"没有匹配的候选卡":"已全部审核完成"))+
      (filtered.length>shown.length?group(action("inbox-more","显示更多草稿")):"");
  }

  function inboxPage() {
    const filtered=inboxCards();
    const canAcceptAll=filtered.length>0 && state.reviewDecks.length>0;
    const undoHtml=inboxUndo
      ? '<div class="rv-undo-bar"><span>'+esc(inboxUndo.label)+'</span>'+action("inbox-undo","撤销",{ghost:true,sm:true})+'</div>'
      : "";
    return '<div class="rv-head">'+action("home","‹ 返回今日",{ghost:true,sm:true})+'<h2 style="font-size:15.5px;text-align:center;">待确认候选卡</h2>'+
      '<small class="rv-mono" style="min-width:48px;text-align:end;">'+state.inboxCards.length+' 张</small></div>'+
      undoHtml+
      '<section class="rv-paper">'+
      toolbar((canAcceptAll?action("inbox-accept-all","全部采纳 ("+filtered.length+")",{primary:true,sm:true}):action("new-card","新建卡片",{primary:true,sm:true}))+
        action("inbox-manage",inbox.manage?"完成整理":"筛选与批量",{sm:true})+
        '<span class="rv-toolbar-spacer"></span>')+
      '<details class="rv-disclosure"><summary>导入候选卡文件</summary>'+
        note("可导入 Axis 候选卡 JSON，或从文档详情页点击「提炼卡」送入待审。")+
        label("选择候选卡文件",'<input type="file" data-rv-draft-import accept=".json,application/json">')+
        group(action("draft-template","下载模板",{sm:true}))+'</details></section>'+
      '<div class="rv-group" data-rv-inbox-list>'+inboxList()+'</div>';
  }

  function generation(card) {
    const gen=card.generation, ruleNames=(gen.rules || []).map?.(rule=>rule.title || rule.text || "") || [];
    return '<details class="rv-disclosure"><summary>制卡依据与版本</summary>'+
      note("提交方式 · "+(({manual:"手动新建",document:"本地材料草稿",import:"候选文件导入"})[gen.source] || "旧草稿"))+
      (gen.batchId?info("批次 "+gen.batchId):"")+
      (gen.ruleVersion?info("规则版本 "+gen.ruleVersion):"")+
      (ruleNames.length?info("适用规则 · "+ruleNames.filter(Boolean).join("；")):"")+
      (gen.exception?info("例外 · "+gen.exception):"")+
      (gen.exclusions?.length?info("批次排除 · "+gen.exclusions.join("；")):"")+
      (!Object.keys(gen).length?note("这份旧草稿没有提交时的规则快照。"):"")+'</details>';
  }

  function draftDetail() {
    const current=draftOf(state.reviewDraftId);
    const list=inboxCards(), index=list.indexOf(current);
    if (!current) return empty("这份草稿已处理")+group(action("inbox","返回候选卡"));
    const target=suggestDeck(current);
    return '<div class="rv-head">'+action("inbox","‹ 返回候选卡",{ghost:true,sm:true})+'<small class="rv-mono">'+(index<0?"":(index+1)+" / "+list.length)+'</small></div>'+
      cardContent(current,{details:true})+'<div class="rv-paper">'+generation(current)+
      toolbar(action("draft-quick-accept",target?"采纳至「"+target.name+"」":"采纳",{primary:true,sm:true,id:current.id,disabled:!target})+
        action("draft-pick-deck","换牌组",{id:current.id,sm:true}))+
      toolbar(action("draft-detail","上一张",{id:list[index-1]?.id,ghost:true,sm:true,disabled:index<=0})+
        action("draft-detail","下一张",{id:list[index+1]?.id,ghost:true,sm:true,disabled:index<0||index>=list.length-1})+
        '<span class="rv-toolbar-spacer"></span>'+
        action("draft-edit","编辑",{id:current.id,ghost:true,sm:true})+
        action("draft-feedback","反馈",{id:current.id,ghost:true,sm:true})+
        action("draft-remove","移除",{danger:true,ghost:true,sm:true,id:current.id}))+'</div>';
  }

  function resolveDrafts(ids,deckOrMap) {
    const selected=new Set(ids), live=state.inboxCards.filter(card=>selected.has(card.id));
    if (!live.length) {showToast("选中的草稿已经处理");return false;}
    const isMap = deckOrMap instanceof Map;
    const isAdopt = Boolean(deckOrMap);
    const duplicate=isAdopt ? live.filter(draft=>cardOf(draft.id)) : [];
    if (duplicate.length) {showToast("所选草稿中有卡片已存在于牌库，请先核对重复项");return false;}
    const adoptedSnapshots = [];
    const ok = transaction(()=>{
      for (const draft of live) {
        if (isAdopt) {
          const d = isMap ? deckOrMap.get(draft.id) : deckOrMap;
          if (!d) continue;
          const added = data.cleanCard({...draft,deckId:d.id,deck:d.name,dueAt:Date.now(),updatedAt:nextStamp(draft)});
          cards.push(added);
          adoptedSnapshots.push({draft:structuredClone(draft), cardId:added.id, adoptedAt:added.updatedAt});
          lastUsedDeckId = d.id;
        }
        data.markDeleted(state,"inboxCards",draft);
      }
      state.inboxCards=state.inboxCards.filter(card=>!selected.has(card.id));
      if (selected.has(state.reviewDraftId)) Object.assign(state,{reviewSubTab:"inbox",reviewDraftId:""});
    },{redraw:false,message:isAdopt?(isMap?"已采纳 "+live.length+" 张候选卡至各自推荐牌组":"已加入「"+nameOf(deckOrMap.id)+"」"):"已移除 "+live.length+" 张草稿"});
    if (ok && isAdopt && adoptedSnapshots.length) {
      inboxUndo = {
        items: adoptedSnapshots,
        label: isMap
          ? "已采纳 "+adoptedSnapshots.length+" 张卡片至推荐牌组"
          : "已入库至「"+deckOrMap.name+"」"
      };
    }
    return ok;
  }

  function undoInboxAdopt() {
    if (!inboxUndo?.items?.length) return;
    const batch = inboxUndo.items;
    if (batch.some(item=>cardOf(item.cardId)?.updatedAt!==item.adoptedAt || draftOf(item.draft.id))) {
      inboxUndo=null;
      renderAll();
      showToast("入库后的卡片已变更，无法撤销本次采纳");
      return;
    }
    if (transaction(()=>{
      const ids = new Set(batch.map(x=>x.cardId));
      removeCards([...ids]);
      for (const item of [...batch].reverse()) {
        const latestDeletion=state.reviewTombstones.reduce((latest,tombstone)=>
          tombstone.id===item.draft.id && ["cards","inboxCards"].includes(tombstone.kind)
            ? Math.max(latest,tombstone.updatedAt) : latest,0);
        state.inboxCards.unshift({...item.draft,updatedAt:Math.max(nextStamp(item.draft),latestDeletion+1)});
      }
    },{redraw:false,message:"已撤销采纳，卡片已退回待确认列表"})) {
      inboxUndo = null;
      renderAll();
    }
  }

  function adoptDrafts(ids, changeOnly=false) {
    const live=[...new Set(ids)].filter(id=>draftOf(id));
    if (!live.length) return;
    const hidden=live.filter(id=>!inboxCards().some(card=>card.id===id)).length;
    const initialSelected = live.length===1 ? (suggestDeck(draftOf(live[0]))?.id || "") : "";
    panel(changeOnly ? "更换目标牌组" : "选择目标牌组",
      note((changeOnly?"为这张候选卡指定入库牌组":"将 "+live.length+" 张卡片加入牌组")+(hidden?"（含 "+hidden+" 张筛选外草稿）":""))+
      '<form class="rv-form"><input class="rv-search-input" type="search" name="query" aria-label="搜索目标牌组" placeholder="搜索牌组名称或父级">'+
      '<div class="rv-deck-picker-list" data-rv-deck-list role="radiogroup" aria-label="目标牌组"></div>'+
      '<p class="rv-note" data-rv-deck-empty hidden></p>'+
      '<div class="rv-actions"><button type="submit" class="rv-btn rv-primary" value="adopt" disabled>确认入库</button>'+
      (changeOnly?'<button type="submit" class="rv-btn" value="set">仅修改预选牌组</button>':'')+
      '</div></form>',root=>{
      const form=root.querySelector("form"), adoptBtn=form.querySelector('[value="adopt"]'), listBox=root.querySelector("[data-rv-deck-list]");
      let selectedId=initialSelected;
      const sync=()=>{
        const query=form.elements.query.value;
        const found=state.reviewDecks.toSorted(deckSort).filter(deck=>data.contains(nameOf(deck.id),query));
        if (!found.some(deck=>deck.id===selectedId)) selectedId=found.length===1 ? found[0].id : "";
        listBox.hidden=!found.length;
        listBox.innerHTML=found.map(deck=>{
          const cnt=data.scopedCards(state,cards,deck.id).length;
          return '<label class="rv-deck-picker-item"><input type="radio" name="deck" value="'+attr(deck.id)+'"'+checked(deck.id===selectedId)+'>'+
            '<span class="rv-deck-picker-name">'+esc(nameOf(deck.id))+'</span>'+
            '<span class="rv-deck-picker-count">'+cnt+' 张</span></label>';
        }).join("");
        const status=root.querySelector("[data-rv-deck-empty]");
        status.hidden=Boolean(found.length);
        status.textContent=state.reviewDecks.length?"没有匹配的牌组":"请先在牌库中新建牌组";
        adoptBtn.disabled=!selectedId;
      };
      form.elements.query.oninput=sync;
      listBox.onchange=event=>{
        if (event.target.name==="deck") { selectedId=event.target.value; adoptBtn.disabled=!selectedId; }
      };
      sync();
      form.onsubmit=event=>{
        event.preventDefault();
        const deck=deckOf(selectedId);
        if (!deck) return;
        if (event.submitter?.value==="set") {
          live.forEach(id=>draftTargetDeck.set(id, deck.id));
          lastUsedDeckId = deck.id;
          dismissModal(true); renderAll();
          showToast("已将目标牌组设为「"+deck.name+"」");
          return;
        }
        if (resolveDrafts(live,deck)) {live.forEach(id=>{inbox.selected.delete(id);draftTargetDeck.delete(id);});dismissModal(true);renderAll();}
      };
    });
  }

  function rejectDrafts(ids) {
    const live=ids.filter(id=>draftOf(id));
    if (!live.length) return;
    confirmPanel("移除候选卡","移除 "+live.length+" 张待确认候选卡？已加入牌库的卡片不受影响。",()=>{
      if (resolveDrafts(live,null)) {live.forEach(id=>inbox.selected.delete(id));renderAll();}
    },{confirmText:"移除",danger:true});
  }

  function addFromDocument(doc) {
    const question="《"+doc.title+"》的核心要点是什么？";
    if (state.reviewQuality.some(entry=>entry.kind==="feedback" && entry.excludeTarget && data.searchText(entry.snapshot.front)===data.searchText(question))) {
      showToast("质量反馈已排除此记忆目标，可在质量记录中恢复");return;
    }
    if (state.inboxCards.some(card=>card.docId===doc.id && card.front===question) || cards.some(card=>card.docId===doc.id && card.front===question)) {
      showToast("这个文档已有同一张候选卡");return;
    }
    const rules=state.reviewQuality.filter(rule=>rule.kind==="rule" && rule.enabled &&
      (rule.scopeType==="global" || rule.scopeType==="topic" && data.contains(doc.title+" "+doc.snippet,rule.scopeValue)));
    const stamp=Date.now();
    const row=data.cleanCard({id:data.id(),front:question,back:doc.snippet,docId:doc.id,
      source:(doc.libraryName || "资料库")+" / "+(doc.folderPath || doc.title),evidence:doc.snippet,createdAt:stamp,updatedAt:stamp,
      generation:{source:"document",rules:structuredClone(rules),ruleVersion:rules.length?Math.max(...rules.map(row=>row.updatedAt)):null}},true);
    transaction(()=>{state.inboxCards.unshift(row);},{redraw:false,message:"已根据本地材料建立候选草稿，待收件箱确认"});
  }

  async function importCandidates(file) {
    if (!file) return;
    try {
      if (file.size>5*1024*1024) throw Error("候选卡文件超过 5 MB");
      const payload=JSON.parse(await file.text());
      if (payload.format!=="axis-flashcard-drafts" || payload.version!==1 || !Array.isArray(payload.cards) || !payload.cards.length)
        throw Error("请选择使用 Axis 候选卡格式的 JSON 文件");
      const stamp=Date.now(), batchId=data.id();
      const result=payload.cards.map(item=>{
        if (typeof item?.question!=="string" || [...item.question.trim()].length<3 || typeof item.answer!=="string" || !item.answer.trim())
          throw Error("每张候选卡需要问题与答案");
        const clean=data.cleanCard({id:data.id(),front:item.question.trim(),back:item.answer.trim(),source:item.sourceTitle,
          sourcePath:item.sourcePath,docId:item.sourceDocumentId,explanation:item.explanation,tags:Array.isArray(item.tags)?item.tags.map(String):[],
          evidence:typeof item.evidence==="string"?item.evidence:"",createdAt:stamp,updatedAt:stamp,generation:{source:"import",batchId},
          cardType:item.cardType,cardData:item.cardData,confidence:typeof item.confidence==="number"&&item.confidence>=0&&item.confidence<=1?item.confidence:undefined},true);
        if (!["qa","cloze","typed_answer"].includes(clean.cardType) &&
            !(clean.cardType==="multiple_choice" && Array.isArray(clean.cardData.options) && clean.cardData.options.length>=2
              && clean.cardData.options.every(o=>typeof o==="string"&&o.trim()) && Number.isInteger(clean.cardData.correctIndex)
              && clean.cardData.options[clean.cardData.correctIndex]) &&
            !(clean.cardType==="ordering" && Array.isArray(clean.cardData.items) && clean.cardData.items.length>=2 && clean.cardData.items.every(o=>typeof o==="string"&&o.trim())))
          throw Error("结构化候选卡缺少合法选项或顺序。图片遮挡卡可从备份导入或在本机编辑器建立。");
        return clean;
      });
      transaction(()=>{state.inboxCards.unshift(...result);},{message:"已导入 "+result.length+" 张候选草稿"});
    } catch(error) {showToast("导入失败："+error.message);}
  }


  const reasons={"low-value":"不值得记忆","goal-mismatch":"不符合学习目标",incorrect:"错误或过时",
    ambiguous:"问法不清楚",compound:"一张卡问得太多",duplicate:"重复内容",media:"答案或附件有问题",positive:"这张卡很好"};

  function ruleFields(rule) {
    const scopes={global:"所有制卡任务",deck:"指定牌组",topic:"指定主题"};
    return label("规则名称",field("title",rule.title,'maxlength="120"'))+
      label("以后如何制卡",area("text",rule.text,'rows="3" maxlength="4000" required'))+
      label("适用范围",'<select name="scopeType">'+Object.entries(scopes).map(([key,name])=>option(key,name,rule.scopeType)).join("")+'</select>')+
      '<div data-rule-deck>'+label("适用牌组",'<select name="deckScope">'+selectDeck(rule.scopeValue,"请选择牌组")+'</select>')+'</div>'+
      '<div data-rule-topic>'+label("适用主题",field("topicScope",rule.scopeValue))+'</div>'+
      label("学习目标关键词（选填）",field("learningGoal",rule.learningGoal))+
      label("例外条件",area("exceptions",rule.exceptions,'rows="2"'))+
      label("希望出现的例子",area("positiveExample",rule.positiveExample,'rows="2"'))+
      label("不希望出现的例子",area("negativeExample",rule.negativeExample,'rows="2"'))+
      '<label class="rv-check"><input type="checkbox" name="enabled"'+checked(rule.enabled!==false)+'>启用规则</label>';
  }

  function bindRuleFields(form) {
    const update=()=>{
      form.querySelector("[data-rule-deck]").hidden=form.elements.scopeType.value!=="deck";
      form.querySelector("[data-rule-topic]").hidden=form.elements.scopeType.value!=="topic";
    };
    form.elements.scopeType.onchange=update;update();
  }

  function readRule(form,prior={},optional=false) {
    const fd=new FormData(form), scopeType=fd.get("scopeType"), text=fd.get("text").trim();
    const scopeValue=scopeType==="deck"?fd.get("deckScope"):scopeType==="topic"?fd.get("topicScope").trim():"";
    if (!text) {
      if (optional) return null;
      throw Error("请填写制卡规则内容");
    }
    if (scopeType==="deck"&&!deckOf(scopeValue)||scopeType==="topic"&&!scopeValue) throw Error("请填写规则适用范围");
    return {...prior,id:prior.id || data.id(),kind:"rule",text,scopeType,scopeValue,title:fd.get("title").trim(),
      learningGoal:fd.get("learningGoal").trim(),exceptions:fd.get("exceptions").trim(),positiveExample:fd.get("positiveExample").trim(),
      negativeExample:fd.get("negativeExample").trim(),enabled:fd.has("enabled"),updatedAt:nextStamp(prior)};
  }

  function feedback(card,isDraft) {
    panel("反馈这张卡片",info(card.front)+'<form class="rv-form">'+
      label("反馈类型",'<select name="reason">'+Object.entries(reasons).map(([key,name])=>option(key,name,"")).join("")+'</select>')+
      label("我的反馈",area("comment","","rows=\"3\" maxlength=\"4000\""))+
      '<label class="rv-check" data-rv-exclude><input name="exclude" type="checkbox">避免再次生成这个记忆目标</label>'+
      '<details class="rv-disclosure" data-rv-feedback-rule><summary>同时记录制卡规则</summary>'+
      ruleFields({scopeType:isDraft?"global":"deck",scopeValue:card.deckId,enabled:true}).replace(' maxlength="4000" required',' maxlength="4000"')+'</details>'+
      '<p class="rv-error" hidden role="alert"></p><div class="rv-actions">'+
      '<button type="submit" class="rv-btn rv-primary" name="action" value="record">记录并继续</button>'+
      (!isDraft?'<button type="submit" class="rv-btn" name="action" value="pause">记录并暂停此卡</button>'+
        '<button type="submit" class="rv-btn" name="action" value="edit">记录后编辑</button>':"")+'</div></form>',root=>{
      const form=root.querySelector("form"), fields=form.querySelector("[data-rv-feedback-rule]");
      bindRuleFields(form);
      form.elements.reason.onchange=()=>{form.querySelector("[data-rv-exclude]").hidden=form.elements.reason.value==="positive";};
      form.onsubmit=event=>{
        event.preventDefault();
        const values=new FormData(form), mode=event.submitter?.value || "record", timestamp=Date.now();
        let rule=null;
        try {if (fields.open) rule=readRule(form,{},true);}
        catch(error) {const target=form.querySelector('[role="alert"]');target.hidden=false;target.textContent=error.message;return;}
        const id=data.id(), reason=values.get("reason");
        if (transaction(()=>{
          state.reviewQuality.push({id,kind:"feedback",cardId:card.id,draft:isDraft,reason,comment:values.get("comment").trim(),
            action:mode,status:"open",excludeTarget:reason!=="positive"&&values.has("exclude"),snapshot:structuredClone(card),createdAt:timestamp,updatedAt:timestamp});
          if (rule) state.reviewQuality.push({...rule,feedbackId:id});
          if (mode==="pause") {applyStage(card,"suspended");pruneRound();}
        },{message:mode==="pause"?"已记录反馈并暂停此卡":"反馈已保存到本机",redraw:false})) {
          dismissModal(true);renderAll();
          if (mode==="edit") editor(card.id,isDraft);
        }
      };
    });
  }

  const scopeName = rule => rule.scopeType==="global"?"所有制卡任务":rule.scopeType==="deck"?nameOf(rule.scopeValue)||"原牌组":rule.scopeValue;
  const qualityRecords = kind => state.reviewQuality.filter(item=>item.kind===kind).toSorted((a,b)=>b.updatedAt-a.updatedAt);
  const qualityReport = (scope=cards) => {
    const withSource=scope.filter(c=>c.source || c.sourcePath || c.docId), keys=new Set();
    const sources=new Set(withSource.map(c=>c.docId || c.sourcePath || c.source));
    let duplicate=0,low=0,unknown=0;
    for (const card of scope) {
      const key=data.searchText(card.front)+"\n"+data.searchText(card.back);
      if (keys.has(key)) duplicate++;else keys.add(key);
      if (typeof card.confidence!=="number") unknown++; else if (card.confidence<0.6) low++;
    }
    return '<div class="rv-metrics">'+metric(scope.length?percent(withSource.length/scope.length):"—","来源覆盖率")+
      metric(withSource.length+" / "+scope.length,sources.size+" 个来源")+
      metric(scope.length?percent(duplicate/scope.length):"—","重复率 · "+duplicate+" 张")+
      metric(low,"低置信度")+metric(unknown,"置信度未记录")+'</div><h3>题型分布</h3><dl class="rv-card-parameters">'+
      Object.entries(types).map(([type,title])=>'<div><dt>'+title+'</dt><dd>'+scope.filter(card=>card.cardType===type).length+'</dd></div>').join("")+'</dl>';
  };

  function ruleEditor(rule={scopeType:"global",enabled:true}) {
    panel(rule.id?"编辑制卡规则":"新建制卡规则",'<form class="rv-form">'+ruleFields(rule)+
      '<p class="rv-error" role="alert" hidden></p><button type="submit" class="rv-btn rv-primary">保存规则</button></form>',root=>{
      const form=root.querySelector("form");bindRuleFields(form);
      form.onsubmit=event=>{
        event.preventDefault();
        try {
          const next=readRule(form,rule);
          if (transaction(()=>{state.reviewQuality=state.reviewQuality.filter(item=>item.id!==next.id).concat(next);},{redraw:false,message:"制卡规则已保存"}))
            qualityPanel("rules");
        } catch(error) {const target=form.querySelector('[role="alert"]');target.hidden=false;target.textContent=error.message;}
      };
    });
  }

  function qualityText() {
    return "# 闪卡质量与制卡偏好\n\n## 制卡规则\n"+qualityRecords("rule").map(rule=>
      "### "+(rule.title||"制卡规则")+"\n- 状态："+(rule.enabled?"启用":"停用")+"\n- 范围："+scopeName(rule)+"\n\n"+rule.text+
      (rule.learningGoal?"\n- 学习目标："+rule.learningGoal:"")+(rule.exceptions?"\n- 例外："+rule.exceptions:"")+
      (rule.positiveExample?"\n- 正例："+rule.positiveExample:"")+(rule.negativeExample?"\n- 反例："+rule.negativeExample:"")).join("\n\n")+
      "\n\n## 反馈记录\n"+qualityRecords("feedback").map(record=>
        "- "+record.snapshot.front+" · "+reasons[record.reason]+" · "+(record.status==="open"?"待处理":"已处理")+
        (record.comment?"\n  "+record.comment:"")).join("\n")+"\n";
  }

  function qualityPanel(tab="feedback",filter="all") {
    const entries=qualityRecords("feedback"), rules=qualityRecords("rule"), changes=qualityRecords("history");
    const tabs={feedback:"反馈记录",rules:"制卡规则",ai:"AI 改进",history:"修改历史",document:"质量文档"};
    let body="";
    if (tab==="feedback") {
      const today=Date.now(), span=30*data.dayMs;
      const count=(reason,start,end)=>entries.filter(r=>r.reason===reason && today-r.createdAt>=start*span && today-r.createdAt<end*span).length;
      body=qualityReport()+'<details class="rv-disclosure"><summary>最近 30 天反馈变化</summary><dl class="rv-card-parameters">'+
        Object.entries(reasons).map(([key,name])=>'<div><dt>'+name+'</dt><dd>'+count(key,1,2)+' → '+count(key,0,1)+'</dd></div>').join("")+'</dl></details>'+
        label("筛选反馈状态",'<select data-rv-quality-filter>'+option("all","全部反馈",filter)+option("open","待处理",filter)+option("resolved","已处理",filter)+'</select>')+
        entries.filter(record=>filter==="all"||filter===record.status).map(record=>'<article class="rv-paper"><small>'+
          esc(reasons[record.reason] || record.reason)+" · "+(record.status==="open"?"待处理":"已处理")+'</small><h3>'+esc(record.snapshot.front)+'</h3>'+
          info(record.comment)+note(record.excludeTarget?"已排除此记忆目标":"")+
          '<details class="rv-disclosure"><summary>提交时的卡片快照</summary>'+cardContent(record.snapshot,{details:true})+'</details>'+
          group(action("quality-feedback-status",record.status==="open"?"标记已处理":"重新打开",{id:record.id})+
            (record.reason!=="positive"?action("quality-exclude",record.excludeTarget?"取消排除此目标":"排除此目标",{id:record.id}):"")+
            (cardOf(record.cardId)?action("quality-original","查看原卡",{id:record.cardId}):""))+'</article>').join("")+
        (!entries.length?empty("复习或查看收件箱草稿时，可记录反馈。"):"");
    } else if (tab==="rules") {
      body=group(action("quality-new-rule","新建规则",{primary:true}))+
        rules.map(rule=>'<article class="rv-paper"><h3>'+esc(rule.title || "制卡规则")+'</h3><small>'+
          esc(scopeName(rule))+' · '+(rule.enabled?"生效":"停用")+'</small>'+info(rule.text)+
          (rule.exceptions?info("例外 · "+rule.exceptions):"")+
          group(action("quality-edit-rule","编辑",{id:rule.id})+action("quality-rule-toggle",rule.enabled?"停用":"启用",{id:rule.id})+
          action("quality-rule-impact","查看影响范围",{id:rule.id}))+'</article>').join("")+
        (!rules.length?empty("暂无制卡规则"):"");
    } else if (tab==="ai") body=qualityAI();
    else if (tab==="history") {
      body=changes.map(record=>'<article class="rv-paper"><small>'+timeText(record.updatedAt)+'</small><h3>'+esc(record.title)+'</h3>'+
        '<details class="rv-disclosure"><summary>查看修改前后</summary>'+info(record.before)+info(record.after)+'</details>'+
        (cardOf(record.cardId)?group(action("quality-original","打开卡片",{id:record.cardId})):"")+'</article>').join("")+
        (!changes.length?empty("暂无通过 AI 建议确认的修改记录"):"");
    } else body=group(action("quality-download","导出质量文档",{primary:true}))+'<pre class="rv-document">'+esc(qualityText())+'</pre>';
    panel("质量与制卡偏好",'<nav class="rv-local-tabs" aria-label="质量功能">'+Object.entries(tabs).map(([key,name])=>
      '<button type="button" class="rv-btn" data-rv-quality-tab="'+key+'" aria-pressed="'+(tab===key)+'">'+name+'</button>').join("")+'</nav>'+
      note("记录保存在浏览器本机。可通过文件交换合并到其他设备。")+body,root=>{
      root.querySelectorAll("[data-rv-quality-tab]").forEach(button=>button.onclick=()=>qualityPanel(button.dataset.rvQualityTab));
      root.querySelector("[data-rv-quality-filter]")?.addEventListener("change",event=>qualityPanel(tab,event.target.value));
      root.querySelectorAll("[data-rv]").forEach(button=>button.onclick=()=>{
        const key=button.dataset.rv,id=button.dataset.rvId;
        const item=state.reviewQuality.find(row=>row.id===id);
        if (key==="quality-new-rule") ruleEditor();
        if (key==="quality-edit-rule") ruleEditor(item);
        if (key==="quality-original") {dismissModal(true);openPushView("card-detail",id);}
        if (key==="quality-download") data.download("Axis-闪卡质量与制卡偏好.md",qualityText(),"text/markdown;charset=utf-8");
        if (key==="quality-rule-impact") {
          const affected=cards.filter(card=>item.scopeType==="global"||
            item.scopeType==="deck"&&card.deckId===item.scopeValue||item.scopeType==="topic"&&data.contains(card.tags.join(" "),item.scopeValue));
          panel("规则影响范围",note(scopeName(item)+" · "+affected.length+" 张现有卡")+affected.slice(0,50).map(card=>info(card.front)).join("")+
            (affected.length>50?note("预览前 50 张。"):"")+group(action("quality-back","返回规则")),body=>{
              body.querySelector("button").onclick=()=>qualityPanel("rules");
            });
        }
        if (["quality-feedback-status","quality-exclude","quality-rule-toggle"].includes(key) && transaction(()=>{
          if (key==="quality-feedback-status") item.status=item.status==="open"?"resolved":"open";
          if (key==="quality-exclude") item.excludeTarget=!item.excludeTarget;
          if (key==="quality-rule-toggle") item.enabled=!item.enabled;
          item.updatedAt=nextStamp(item);
        },{redraw:false})) qualityPanel(tab,filter);
        if (key==="ai-export") exportRequest(item);
        if (key==="ai-ignore") resolveProposal(item,false);
        if (key==="ai-accept") resolveProposal(item,true,root.querySelector('[data-ai-schedule="'+CSS.escape(id)+'"]')?.value);
      });
      root.querySelector("[data-rv-quality-request]")?.addEventListener("submit",event=>{
        event.preventDefault();
        const fd=new FormData(event.currentTarget), task=event.submitter?.value || "audit";
        const request={id:data.id(),kind:"request",task,deckId:fd.get("deck"),goal:fd.get("goal").trim(),
          status:"pending",updatedAt:Date.now()};
        if (transaction(()=>{state.reviewQuality.push(request);},{redraw:false,message:"已建立本地整理请求"})) qualityPanel("ai");
      });
      root.querySelector("[data-rv-quality-import]")?.addEventListener("change",event=>void importProposals(event.target.files[0]));
    });
  }

  function qualityAI() {
    const requests=qualityRecords("request"), proposals=qualityRecords("proposal");
    return note("创建请求后下载材料，交给能够阅读 JSON 的 AI；取得建议后可导入并逐条确认。离线原型不连接 Hub MCP。")+
      '<form class="rv-form" data-rv-quality-request>'+label("整理范围",'<select name="deck">'+selectDeck("","全部牌组")+'</select>')+
      label("当前学习目标",field("goal",""))+'<div class="rv-actions">'+
      '<button class="rv-btn" type="submit" value="summarize">从反馈整理规则建议</button><button class="rv-btn" type="submit" value="audit">检查现有卡片</button></div></form>'+
      requests.map(request=>'<article class="rv-paper"><h3>'+(request.task==="audit"?"卡片检查":"反馈整理")+'</h3>'+
        note((request.status==="completed"?"已收到建议":"尚待导入建议")+" · "+(nameOf(request.deckId)||"全部牌组"))+
        group(action("ai-export","下载请求材料",{id:request.id}))+'</article>').join("")+
      '<details class="rv-disclosure"><summary>导入 AI 建议</summary>'+label("选择建议文件",'<input type="file" data-rv-quality-import accept=".json,application/json">')+'</details>'+
      proposals.map(item=>'<article class="rv-paper"><h3>'+(item.type==="rule"?"规则建议":"卡片改写")+'</h3>'+
        note(({pending:"待确认",accepted:"已接受",ignored:"已忽略"})[item.status])+info(item.reason)+
        (item.type==="rule"?info(item.rule.title)+info(item.rule.text)+note("范围 · "+scopeName(item.rule)):
          '<div class="rv-comparison"><section><h4>修改前</h4>'+info(item.before.front)+info(item.before.back)+'</section>'+
          '<section><h4>建议修改后</h4>'+info(item.after.front)+info(item.after.back)+info(item.after.explanation)+'</section></div>'+
          (item.evidence?info(item.evidence):"")+
          (item.status==="pending"?label("采用方式",'<select data-ai-schedule="'+attr(item.id)+'">'+option("new","另存新卡并重新学习","new")+
            option("keep","替换内容并保留调度","new")+'</select>'):""))+
        (item.status==="pending"?group(action("ai-accept","接受建议",{primary:true,id:item.id})+action("ai-ignore","忽略建议",{id:item.id})):"")+'</article>').join("")+
      (!proposals.length?empty("尚无待确认建议"):"");
  }

  function exportRequest(request) {
    if (!request) return;
    const scope=data.scopedCards(state,cards,request.deckId,true);
    const scopeIds=new Set(scope.map(card=>card.id));
    const content={format:"axis-flashcard-quality-request",version:1,
      request,cards:scope.map(({id,front,back,explanation,cardType,source,sourcePath,evidence,updatedAt})=>({id,front,back,explanation,cardType,source,sourcePath,evidence,updatedAt})),
      feedback:qualityRecords("feedback").filter(item=>!request.deckId||scopeIds.has(item.cardId)).map(({id,cardId,reason,comment,excludeTarget})=>({id,cardId,reason,comment,excludeTarget})),
      rules:qualityRecords("rule").filter(rule=>rule.enabled),
      outputTemplate:{format:"axis-flashcard-quality-proposals",version:1,requestId:request.id,proposals:[
        {type:"card",cardId:"填写请求中的卡片 ID",expectedUpdatedAt:"填写请求中的 updatedAt 数字",reason:"说明修改原因",evidence:"来自原始资料的依据",after:{front:"新问题",back:"新答案",explanation:"新解释"}},
        {type:"rule",reason:"规则来源",rule:{title:"名称",text:"制卡规则",scopeType:"global",scopeValue:"",exceptions:""}}]}};
    data.download("Axis-闪卡质量请求-"+request.id.slice(0,8)+".json",JSON.stringify(content,null,2));
  }

  async function importProposals(file) {
    if (!file) return;
    try {
      if (file.size>5*1024*1024) throw Error("建议文件超过 5 MB");
      const value=JSON.parse(await file.text()), request=qualityRecords("request").find(item=>item.id===value.requestId);
      if (!request || value.format!=="axis-flashcard-quality-proposals" || value.version!==1 || !Array.isArray(value.proposals) || !value.proposals.length)
        throw Error("请选择对应本地整理请求的建议 JSON");
      const scopeIds=new Set(data.scopedCards(state,cards,request.deckId,true).map(card=>card.id));
      const result=value.proposals.map((item,index)=>{
        if (typeof item?.reason!=="string" || !item.reason.trim()) throw Error("建议需要提供可核对的原因");
        const draft={id:request.id+"-proposal-"+index,kind:"proposal",type:item.type,status:"pending",reason:item.reason,updatedAt:Date.now()};
        if (item.type==="rule") {
          const rule=item.rule, scope=rule?.scopeType;
          if (!rule?.text?.trim() || !["global","deck","topic"].includes(scope) || scope==="deck"&&!deckOf(rule.scopeValue) || scope==="topic"&&!rule.scopeValue?.trim())
            throw Error("有一条规则建议的内容或作用范围无效");
          return {...draft,rule:{title:String(rule.title ?? ""),text:rule.text,scopeType:scope,scopeValue:String(rule.scopeValue ?? ""),
            learningGoal:String(rule.learningGoal ?? ""),exceptions:String(rule.exceptions ?? ""),
            positiveExample:String(rule.positiveExample ?? ""),negativeExample:String(rule.negativeExample ?? "")}};
        }
        const card=cardOf(item.cardId);
        if (item.type!=="card" || !card || !scopeIds.has(card.id) || item.expectedUpdatedAt!==card.updatedAt
            || !["qa","cloze","typed_answer"].includes(card.cardType)
            || typeof item.after?.front!=="string" || item.after.front.trim().length<3 || typeof item.after.back!=="string" || !item.after.back.trim())
          throw Error("卡片版本、范围或建议内容不匹配。当前可导入问答、填空和输入题的改写。");
        return {...draft,cardId:card.id,expectedUpdatedAt:card.updatedAt,evidence:String(item.evidence ?? ""),
          before:{front:card.front,back:card.back,explanation:card.explanation},after:{front:item.after.front.trim(),back:item.after.back.trim(),
            explanation:String(item.after.explanation ?? "")}};
      });
      if (transaction(()=>{
        const seen=new Set(state.reviewQuality.map(item=>item.id));
        state.reviewQuality.push(...result.filter(item=>!seen.has(item.id)));
        Object.assign(request,{status:"completed",updatedAt:nextStamp(request)});
      },{redraw:false,message:"已读取 "+result.length+" 条建议，请逐条确认"})) qualityPanel("ai");
    } catch(error) {showToast("无法导入建议："+error.message);}
  }

  function resolveProposal(item,accept,schedule="new") {
    if (!item || item.status!=="pending") return;
    if (transaction(()=>{
      let cardId="";
      if (accept && item.type==="rule") state.reviewQuality.push({...item.rule,id:data.id(),kind:"rule",enabled:true,updatedAt:Date.now()});
      if (accept && item.type==="card") {
        const card=cardOf(item.cardId);
        if (!card || card.updatedAt!==item.expectedUpdatedAt) throw Error("原卡片版本已变化，请重新取得建议");
        if (schedule==="keep") {
          Object.assign(card,item.after,{updatedAt:nextStamp(card)});
          if (roundCurrent()?.id===card.id) resetResponse(state.reviewRound,card);
          cardId=card.id;
        } else {
          cardId=data.id();
          const now=Date.now();
          cards.push(data.cleanCard({...card,...item.after,id:cardId,createdAt:now,updatedAt:now,dueAt:now,
            lastReviewedAt:null,memory:null,status:"active",repetitions:0,lapses:0,intervalDays:0}));
        }
      }
      Object.assign(item,{status:accept?"accepted":"ignored",updatedAt:nextStamp(item),resultCardId:cardId});
      if (accept) state.reviewQuality.push({id:data.id(),kind:"history",cardId,title:item.type==="rule"?"采用规则建议":"采用卡片改写",
        before:item.before ? item.before.front+"\n"+item.before.back : "",after:item.after ? item.after.front+"\n"+item.after.back : item.rule.text,
        updatedAt:Date.now()});
    },{redraw:false,message:accept?"已采用建议":"已忽略建议"})) {renderAll();qualityPanel("ai");}
  }

  function statsPage() {
    const stats=data.stats(state,cards), plan=todayPlan(), end=new Date(), max=Math.max(1,...stats.daily.values());
    const trend=Array.from({length:statsRange},(_,index)=>{const key=data.day(dateAt(index-statsRange+1,end));return [key,stats.daily.get(key) ?? 0];});
    const yr=Array.from({length:364},(_,index)=>{const key=data.day(dateAt(index-363,end));return [key,stats.daily.get(key) ?? 0];});
    const workload=state.reviewDecks.map(deck=>({id:deck.id,label:nameOf(deck.id),total:cards.filter(card=>card.deckId===deck.id).length,
      due:cards.filter(card=>card.deckId===deck.id&&data.isDue(card)).length})).filter(d=>d.total).sort((a,b)=>b.due-a.due).slice(0,8);
    const bar=(fraction,label)=>'<span class="rv-bar" aria-hidden="true"><i style="width:'+Math.max(0,Math.min(100,100*fraction))+'%"></i></span><small class="rv-mono">'+esc(label)+'</small>';
    const curve=stats.curve.length?'<svg role="img" aria-label="复习后 0 至 45 天的平均可提取性" viewBox="0 0 312 100">'+
      '<path d="M 10 7 V 90 H 300" fill="none" stroke="currentColor" opacity=".18"/>'+
      '<polyline points="'+stats.curve.map(([day,p])=>(10+day*290/45)+","+(7+(1-p)*78)).join(" ")+'" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'+
      '</svg><dl class="rv-card-parameters">'+stats.curve.map(([day,p])=>'<div><dt>'+day+' 天</dt><dd>'+percent(p)+'</dd></div>').join("")+'</dl>':
      empty("完成评分后显示基于记忆状态的曲线。");
    const prefs=state.reviewPrefs, sync=state.reviewTransfer;
    const ruleCount=qualityRecords("rule").filter(r=>r.enabled).length;
    const openFb=qualityRecords("feedback").filter(f=>f.status==="open").length;
    const prefSummary=(prefs.session?prefs.session+" 张/轮":"全量")+" · "+(prefs.limit?"新卡 "+prefs.limit:"新卡不限");
    const syncSummary=sync.changedAt>sync.lastExport?"有待导出变更":"已同步";
    const rowItem=(key,title,sub)=>'<button type="button" class="rv-inset-row" data-rv="'+key+'" style="width:100%;">'+
      '<span class="rv-inset-row-title">'+esc(title)+'</span>'+
      '<span class="rv-inset-row-sub">'+esc(sub)+' ›</span></button>';
    return '<section class="rv-paper"><div class="rv-head"><h3>掌握概览</h3><small class="rv-mono">'+(demo?"示例数据 · ":"")+cards.length+' 张总卡</small></div>'+
      '<div class="rv-metrics">'+
        metric(stats.total,"累计评分")+metric(percent(stats.retention),"自评记得率")+
        metric(stats.meanStability==null?"—":stats.meanStability.toFixed(1)+" 天","平均稳定性")+
        '<button type="button" data-rv="open-leeches" style="text-align:start;background:var(--rv-subtle-bg);border:0.5px solid var(--rv-hairline);border-radius:10px;padding:9px 10px;cursor:pointer;font:inherit;color:inherit;min-height:0;"><strong>'+esc(stats.leeches)+'</strong><small>高遗忘难点 ›</small></button>'+
      '</div>'+
      '<div class="rv-stat-strip">'+
        '<div class="rv-stat-cell"><strong>'+stats.learned+'</strong><small>长期复习</small></div>'+
        '<div class="rv-stat-cell"><strong>'+stats.learning+'</strong><small>学习中</small></div>'+
        '<div class="rv-stat-cell"><strong>'+stats.newCards+' / '+stats.suspended+'</strong><small>新卡 / 暂停</small></div>'+
      '</div></section>'+
      '<section class="rv-group"><div class="rv-section-label"><span>质量与系统工具</span></div>'+
      '<div class="rv-inset-list">'+
        rowItem("quality","质量与制卡偏好",ruleCount+" 规则 · "+openFb+" 待处理")+
        rowItem("prefs","复习偏好",prefSummary)+
        rowItem("inbox","AI 候选卡与导入",state.inboxCards.length+" 待审")+
        rowItem("backup","备份与恢复","本机 JSON")+
        rowItem("sync","云同步 / 文件交换",syncSummary)+
        (demo?"":'<a class="rv-inset-row rv-demo-link" href="?review-demo=1" target="_blank" rel="noopener">'+
          '<span class="rv-inset-row-title">查看数据填充示例</span><span class="rv-inset-row-sub">示例 ›</span></a>')+
      '</div></section>'+
      '<section class="rv-paper"><div class="rv-head"><h3>复习趋势</h3><div class="rv-segment">'+[7,30,90].map(days=>
        '<button type="button" class="rv-btn rv-sm" data-rv="stats-range" data-rv-id="'+days+'" aria-pressed="'+(statsRange===days)+'">'+days+'天</button>').join("")+'</div></div>'+
      '<div class="rv-trend" role="img" aria-label="过去 '+statsRange+' 天的每日评分">'+trend.map(([date,count])=>
        '<span title="'+date+' · '+count+' 次" style="--rv-level:'+Math.max(4,100*count/max)+'%"></span>').join("")+'</div>'+
      '<div class="rv-head"><small class="rv-mono">'+trend[0][0]+'</small><small class="rv-mono">'+trend.at(-1)[0]+'</small></div></section>'+
      '<section class="rv-paper"><h3>评分分布</h3>'+stats.counts.map((count,index)=>
        '<div class="rv-bar-row"><span>'+rateName(index+1)+'</span>'+bar(stats.total?count/stats.total:0,count+" 次")+'</div>').join("")+'</section>'+
      '<section class="rv-paper"><div class="rv-head"><h3>记忆曲线</h3><small class="rv-mono">目标 90% · 近30天 '+percent(stats.recentRetention)+'</small></div>'+
      '<div class="rv-curve">'+curve+'</div></section>'+
      '<section class="rv-paper"><h3>学习日历</h3><div class="rv-heatmap" role="img" aria-label="过去 52 周的复习记录">'+
        yr.map(([date,count])=>'<i title="'+date+' · '+count+' 次" data-level="'+Math.min(4,count?Math.max(1,Math.ceil(count/max*4)):0)+'"></i>').join("")+
      '</div><details class="rv-disclosure"><summary>查看每日复习明细</summary><div class="rv-day-table"><table class="rv-table"><thead><tr><th>日期</th><th>次数</th></tr></thead><tbody>'+
        yr.toReversed().map(([date,count])=>'<tr><td class="rv-mono">'+date+'</td><td class="rv-mono">'+count+'</td></tr>').join("")+
      '</tbody></table></div></details></section>'+
      '<section class="rv-paper"><h3>牌组负荷</h3>'+note("包含到期新卡，今日计划另受每日新卡额度限制。")+
      (workload.length?workload.map(deck=>'<div class="rv-load">'+action("deck",deck.label,{id:deck.id,ghost:true,sm:true})+bar(deck.due/deck.total,deck.due+"/"+deck.total)+'</div>').join(""):
        empty("牌组中还没有卡片"))+'</section>';
  }


  function useBackupStore(mode,request) {
    return new Promise((resolve,reject)=>{
      const open=indexedDB.open(demo ? "axis-review-backups-demo-v11" : "axis-review-backups-v1",1);
      open.onupgradeneeded=()=>open.result.createObjectStore("files",{keyPath:"id"});
      open.onerror=()=>reject(open.error);
      open.onsuccess=()=>{
        const db=open.result, tx=db.transaction("files",mode);
        const result=request(tx.objectStore("files"));
        tx.oncomplete=()=>{db.close();resolve(result.result);};
        tx.onabort=tx.onerror=()=>{db.close();reject(tx.error || Error("本机备份记录不可用"));};
      };
    });
  }

  let backups=null;
  let backupHistoryError="";
  const backupMeta = file => {
    const d=file.data;
    return {cards:d.cards.length,decks:d.reviewDecks.length,drafts:d.inboxCards.length,reviews:d.reviewEvents.length,
      media:[...d.cards,...d.inboxCards].reduce((sum,card)=>sum+card.media.length,0),quality:d.reviewQuality.length};
  };
  const checksumData = async file => {
    const content=JSON.stringify(file.data);
    const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(content));
    return [...new Uint8Array(digest)].map(byte=>byte.toString(16).padStart(2,"0")).join("");
  };
  async function validateFile(text) {
    const file=data.readSnapshot(text);
    if (file.checksum && (typeof file.checksum!=="string" || file.checksum!==await checksumData(file)))
      throw Error("文件校验值不匹配，请重新取得完整备份");
    return file;
  }

  function backupRows(meta) {
    return '<div class="rv-metrics">'+metric(meta.cards,"牌库卡片")+metric(meta.decks,"牌组")+metric(meta.drafts,"收件箱")+
      metric(meta.reviews,"复习记录")+metric(meta.media,"附件引用")+metric(meta.quality,"质量记录")+'</div>';
  }

  function transferPanel(mode="backup",notice="") {
    const backup=mode==="backup", sync=state.reviewTransfer;
    const status=backup ?
      note("包含闪卡、牌组、评分、收件箱、复习偏好、质量记录及浏览器内附件。合并预览确认后才写入。") :
      note("原生 Android 使用 Hub 的 OSS 内容同步。此离线原型通过导出和合并交换文件在不同浏览器间传递闪卡；记录不会上传到云端。")+
        '<div class="rv-metrics">'+metric(sync.changedAt>sync.lastExport?"有待导出的本机变更":"没有待导出的本机变更","发送端状态")+
        metric(timeText(sync.lastExport),"上次生成交换文件")+metric(timeText(sync.lastMerge),"上次合并交换文件")+'</div>';
    panel(backup?"闪卡备份与恢复":"云同步 / 文件交换",
      status+(notice?'<p class="rv-note" role="status">'+esc(notice)+'</p>':"")+
      group(action("backup-export",backup?"创建并导出本机备份":"导出交换文件",{primary:true}))+
      label(backup?"选择要恢复的 Axis 备份":"选择其他设备的 Axis 交换文件",
        '<input type="file" data-rv-backup-file accept=".json,application/json">')+
      '<p class="rv-error" data-rv-transfer-error hidden role="alert"></p><div class="rv-actions" data-rv-transfer-progress hidden>'+
        '<span role="status">正在读取并校验文件…</span>'+action("transfer-stop","停止")+'</div>'+
      (backup?'<details class="rv-disclosure" open><summary>本机备份记录</summary><div data-rv-backup-history></div></details>'+
        note("此页面读取 Axis JSON。Android 的 .hubfc 归档请在原生 Hub 恢复。"):""),root=>{
        const exportButton=root.querySelector('[data-rv="backup-export"]'), fileInput=root.querySelector("[data-rv-backup-file]");
        const progress=root.querySelector("[data-rv-transfer-progress]"), error=root.querySelector("[data-rv-transfer-error]");
        const history=root.querySelector("[data-rv-backup-history]");
        const report=message=>{error.hidden=!message;error.textContent=message;};
        if (backup) {
          const draw=()=>{
            history.innerHTML=(backupHistoryError?note(backupHistoryError):"")+
              (backups==null?note("正在读取…"):backups.length?backups.map(row=>'<article class="rv-paper"><h3>'+esc(timeText(row.createdAt))+'</h3>'+
                note(row.meta.cards+" 张卡片 · "+row.meta.reviews+" 条评分 · "+Math.ceil(row.text.length/1024)+" KB")+
                group(action("history-export","下载此备份",{id:row.id})+action("history-restore","查看恢复预览",{id:row.id})+
                  action("history-remove","删除备份记录",{id:row.id,danger:true}))+'</article>').join(""):empty("还没有本机备份"));
            history.querySelectorAll("[data-rv]").forEach(btn=>btn.onclick=async()=>{
              const row=backups.find(item=>item.id===btn.dataset.rvId);
              if (!row) return;
              if (btn.dataset.rv==="history-export") data.download(row.name,row.text);
              else if (btn.dataset.rv==="history-restore") {
                try {const file=await validateFile(row.text);if (root.isConnected) restorePreview(file,mode);}
                catch(e) {report(e.message);}
              } else {
                confirmPanel("删除备份记录","删除浏览器中的这份备份记录？已下载到本地的文件仍保留。",async()=>{
                  try {await useBackupStore("readwrite",table=>table.delete(row.id));backups=backups.filter(item=>item.id!==row.id);transferPanel(mode,"已删除备份记录");}
                  catch(e) {transferPanel(mode,e.message);}
                },{confirmText:"删除",danger:true});
              }
            });
          };
          draw();
          if (!backups) void useBackupStore("readonly",table=>table.getAll()).then(items=>{
            backups=items.sort((a,b)=>b.createdAt-a.createdAt);if (root.isConnected) draw();
          }).catch(()=>{backups=[];backupHistoryError="无法读取本机备份记录。仍可直接下载或导入备份文件。";if (root.isConnected) draw();});
        }
        exportButton.onclick=async()=>{
          exportButton.disabled=true;report("");
          try {
            const started=Date.now(), sentThrough=sync.changedAt, file=data.snapshot(state,cards,mode);
            file.checksum=await checksumData(file);
            const text=JSON.stringify(file,null,2), date=data.day(new Date(started));
            const name="Axis-闪卡-"+(backup?"备份-":"交换-")+date+"-"+String(started).slice(-6)+".json";
            if (!root.isConnected || !modalRoot.open) return;
            data.download(name,text);
            let status="已生成下载文件，请查看浏览器下载。";
            if (backup) {
              const row={id:data.id(),createdAt:started,name,text,meta:backupMeta(file)};
              try {
                await useBackupStore("readwrite",table=>table.add(row));
                if (backups) backups=[row,...backups];
              } catch {status+=" 浏览器未保存备份历史，已生成的下载文件仍可使用。";}
            } else transaction(()=>{state.reviewTransfer.lastExport=Math.max(started,sentThrough);},{touch:false,redraw:false});
            if (root.isConnected && modalRoot.open) transferPanel(mode,status);
          } catch(e) {report("导出失败："+e.message);}
          finally {exportButton.disabled=false;}
        };
        fileInput.onchange=()=>{
          const file=fileInput.files[0];
          if (!file) return;
          report("");
          if (file.size>30*1024*1024) {report("此原型一次最多读取 30 MB");return;}
          const reader=new FileReader();
          transferBusy=reader;progress.hidden=false;fileInput.disabled=true;
          const finish=()=>{
            if (transferBusy===reader) transferBusy=null;
            progress.hidden=true; fileInput.disabled=false; fileInput.value="";
          };
          reader.onabort=finish;
          reader.onerror=()=>{finish();report("未能读取该文件");};
          reader.onload=async()=>{
            try {
              const incoming=await validateFile(String(reader.result));
              if (!root.isConnected || !modalRoot.open || transferBusy!==reader) return;
              if (incoming.kind!==mode) throw Error(backup?"请选择 Axis 备份文件":"请选择 Axis 交换文件");
              finish(); restorePreview(incoming,mode);
            } catch(e) {finish();report("无法预览："+e.message);}
          };
          reader.readAsText(file);
        };
        root.querySelector('[data-rv="transfer-stop"]').onclick=()=>{
          if (transferBusy?.readyState===FileReader.LOADING) transferBusy.abort();
          transferBusy=null;progress.hidden=true;fileInput.disabled=false;fileInput.value="";
          report("已停止读取，闪卡资料未改变。");
        };
      });
  }

  function restorePreview(file,mode) {
    let preview;
    try {preview=data.merge(state,cards,file);}
    catch(error) {transferPanel(mode,error.message);return;}
    panel(mode==="backup"?"核对恢复预览":"核对交换预览",
      note("文件时间 · "+timeText(file.createdAt))+backupRows(backupMeta(file))+
      note("合并预计新增 "+preview.counts.added+"、更新 "+preview.counts.updated+"、删除 "+preview.counts.deleted+" 条记录。以 ID 和修改时间合并。")+
      note("本机正在进行的复习和编辑草稿优先保留。")+
      group(action("transfer-confirm","确认合并",{primary:true})+action("transfer-back","返回")),root=>{
        root.querySelector('[data-rv="transfer-back"]').onclick=()=>transferPanel(mode);
        root.querySelector('[data-rv="transfer-confirm"]').onclick=()=>{
          if (transaction(()=>{
            const result=data.merge(state,cards,file).result;
            cards.splice(0,cards.length,...result.cards);
            delete result.cards;
            Object.assign(state,result);
            if (mode==="transfer") state.reviewTransfer.lastMerge=Date.now();
            pruneRound();
          },{redraw:false,message:"闪卡文件已合并"})) {renderAll();transferPanel(mode,"闪卡文件已合并。");}
        };
      });
  }

  function draftRecovery() {
    const saved=state.reviewEditorDraft;
    return saved && state.reviewSubTab!=="study" ? '<section class="rv-paper rv-draft-recovery"><h3>有一份未保存的闪卡草稿</h3>'+
      info(saved.value.front || "新建卡片")+group(action("recover","找回草稿",{primary:true})+action("discard","丢弃草稿",{danger:true}))+'</section>':"";
  }

  function optButtons(container,selector,handler) {
    container.querySelectorAll(selector).forEach(element=>element.addEventListener("change",handler));
  }

  function filterChange(container,input,change){
    const focus=input.dataset.rvFocus, a=input.selectionStart, b=input.selectionEnd;
    const top=container.scrollTop;
    change();
    if (focus) {
      const replacement=container.querySelector('[data-rv-focus="'+focus+'"]');
      replacement?.focus({preventScroll:true});
      if (a!==null) replacement?.setSelectionRange(a,b);
    }
    container.scrollTop=top;
  }

  function bindActions(container) {
    container.onclick=event=>{
      const tab=event.target.closest("[data-review-subtab]");
      if (tab) {changeRoute(tab.dataset.reviewSubtab);return;}
      const deckLink=event.target.closest("[data-deck]");
      if (deckLink) {changeRoute("deck",deckLink.dataset.deck);return;}
      const rating=event.target.closest("[data-rate-card]");
      if (rating) {rate(roundCurrent(),Number(rating.dataset.rateCard));return;}
      const button=event.target.closest("[data-rv]");
      if (!button) {
        if (event.target.closest("[data-rv-flip]") && !window.getSelection()?.toString() && !event.target.closest("button, input, a, video, audio, summary, textarea")) {
          const round=state.reviewRound;
          round.face=round.face==="question"?"answer":"question";
          renderAll();
        }
        return;
      }
      const id=button.dataset.rvId, key=button.dataset.rv, card=cardOf(id), round=state.reviewRound;
      const current=roundCurrent();
      const scopeChildren=view().subdecks;
      switch(key) {
        case "home": changeRoute("today");break;
        case "decks": changeRoute("decks");break;
        case "inbox": changeRoute("inbox");break;
        case "all-cards": changeRoute("all-cards");break;
        case "open-leeches": changeRoute("all-cards"); browse.stage="leech"; detailsOpen.add("filters"); renderAll(); break;
        case "clear-source": changeRoute("all-cards");break;
        case "return-document": openPushView("doc-detail",id);break;
        case "deck": if (deckOf(id)) changeRoute("deck",id);break;
        case "start": begin();break;
        case "direct-deck": begin(id || "",state.reviewSubTab==="deck"&&scopeChildren);break;
        case "switch-deck":
          confirmPanel("开始新一轮","结束当前未完成的一轮并复习此范围？已保存的评分会保留。",()=>begin(id || "",scopeChildren,true),{confirmText:"开始新一轮"});
          break;
        case "extra": grantExtra(id || "",state.reviewSubTab==="deck"?scopeChildren:state.reviewSubTab==="study"&&round?.includeSubdecks);break;
        case "preview": previewRound(id || "",state.reviewSubTab==="deck"&&scopeChildren);break;
        case "stats": changeRoute("stats");break;
        case "prefs": preferencesPanel();break;
        case "toggle-filters": if (detailsOpen.has("filters")) detailsOpen.delete("filters"); else detailsOpen.add("filters"); renderAll(); break;
        case "stats-range": statsRange=Number(id);renderAll();break;
        case "undo": undoRating();break;
        case "pause": pauseRound();renderAll();break;
        case "end":
          confirmPanel("结束本轮复习","结束当前未完成的一轮？已保存的评分会保留。",()=>{
            transaction(()=>{state.reviewRound=null;state.reviewSubTab="today";state.reviewDeck="";},{touch:false,message:"已结束本轮"});
          },{confirmText:"结束本轮",danger:true});
          break;
        case "reveal": if (current && round.face==="question") {round.face="answer";renderAll();}break;
        case "hide-answer": if (current && round.face==="answer") {round.face="question";renderAll();}break;
        case "choice":
          if (current && round.face==="question") {round.response=Number(id);round.face="answer";renderAll();}
          break;
        case "order-up":
        case "order-down": {
          if (!current || round.face!=="question") break;
          const index=Number(id), to=index+(key==="order-up"?-1:1), response=round.response;
          if (!Array.isArray(response) || to<0 || to>=response.length) break;
          [response[index],response[to]]=[response[to],response[index]];renderAll();
          container.querySelector('[data-rv-focus="'+key+'-'+to+'"]:not(:disabled)')?.focus({preventScroll:true});
          break;
        }
        case "later":
          if (round?.queue.length>1) {round.queue.push(round.queue.shift());resetResponse(round);studyMore=false;renderAll();}
          break;
        case "suspend":
          if (card) transaction(()=>{applyStage(card,"suspended");pruneRound();},{message:"已暂停此卡，可在牌库学习状态中恢复"});
          break;
        case "stage": if (card) cardStageMenu(card);break;
        case "detail": if (card) openPushView("card-detail",id);break;
        case "delete-card":
          if (card) confirmPanel("删除卡片","删除这张卡片及其所有评分记录？",()=>transaction(()=>removeCards([id]),{message:"已删除卡片"}),{confirmText:"删除",danger:true});
          break;
        case "new-card": editor();break;
        case "edit": if (card) editor(id);break;
        case "new-deck": hierarchyEditor("deck");break;
        case "new-folder": hierarchyEditor("folder");break;
        case "deck-menu": hierarchyMenu("deck",id);break;
        case "folder-menu": event.preventDefault(); hierarchyMenu("folder",id);break;
        case "deck-undo": undoDeckMove();break;
        case "view-config": viewConfig();break;
        case "select-view": switchView("select", id);break;
        case "toggle-folder": { const open = !expandedTree().has(id); rememberTree(id, open); renderAll(); break; }
        case "duplicate-card": if (card) duplicateCard(card);break;
        case "view-add": switchView("add");break;
        case "scoped-quality": panel("生成质量报告",qualityReport(scopedForBrowser()));break;
        case "reset-card-filters":
          Object.assign(browse,{cardsQuery:"",type:"all",stage:"all",tag:"",sort:"due",ascending:"default",source:state.reviewSourceId,limit:40});
          renderAll();break;
        case "select-cards": browse.selecting=!browse.selecting;browse.selected.clear();renderAll();break;
        case "select-all": filterCards().forEach(card=>browse.selected.add(card.id));renderAll();break;
        case "clear-cards": browse.selected.clear();browse.selecting=false;renderAll();break;
        case "batch-cards": batchCards();break;
        case "more-cards": browse.limit+=40;renderAll();break;
        case "inbox-manage": inbox.manage=!inbox.manage;renderAll();break;
        case "inbox-more": inbox.limited+=24;renderAll();break;
        case "inbox-clear-selection": inbox.selected.clear();renderAll();break;
        case "inbox-batch-accept": adoptDrafts([...inbox.selected]);break;
        case "inbox-batch-remove": rejectDrafts([...inbox.selected]);break;
        case "draft-detail": if (draftOf(id)) changeRoute("draft","",id);break;
        case "draft-peek": {
          const expanded = !peekedDrafts.has(id);
          if (expanded) peekedDrafts.add(id);
          else peekedDrafts.delete(id);
          button.setAttribute("aria-expanded",String(expanded));
          break;
        }
        case "draft-edit": if (draftOf(id)) editor(id,true);break;
        case "draft-pick-deck": adoptDrafts([id], true);break;
        case "draft-quick-accept": {
          const d = draftOf(id), target = d ? suggestDeck(d) : null;
          if (d && target && resolveDrafts([id], target)) { inbox.selected.delete(id); draftTargetDeck.delete(id); renderAll(); }
          break;
        }
        case "inbox-accept-all": {
          const list = inboxCards();
          const map = new Map();
          for (const item of list) { const t = suggestDeck(item); if (t) map.set(item.id, t); }
          if (map.size && resolveDrafts([...map.keys()], map)) { inbox.selected.clear(); renderAll(); }
          break;
        }
        case "inbox-undo": undoInboxAdopt(); break;
        case "draft-accept": adoptDrafts([id]);break;
        case "draft-remove": rejectDrafts([id]);break;
        case "draft-template":
          data.download("Axis-候选卡模板.json",JSON.stringify({format:"axis-flashcard-drafts",version:1,cards:[
            {question:"填写问题",answer:"填写答案",explanation:"选填",sourceTitle:"材料标题",evidence:"源文依据",cardType:"qa",tags:[]}]},null,2));
          break;
        case "feedback": if (card) feedback(card,false);break;
        case "draft-feedback": if (draftOf(id)) feedback(draftOf(id),true);break;
        case "quality": qualityPanel();break;
        case "backup": transferPanel();break;
        case "sync": transferPanel("transfer");break;
        case "recover":
          if (state.reviewEditorDraft) editor(state.reviewEditorDraft.id,state.reviewEditorDraft.isDraft,true);
          break;
        case "discard":
          confirmPanel("丢弃草稿","丢弃这份未保存的编辑草稿？",()=>transaction(()=>{state.reviewEditorDraft=null;},{touch:false,message:"已丢弃草稿"}),{confirmText:"丢弃",danger:true});
          break;
      }
    };
  }

  function render(container) {
    for (const item of container.querySelectorAll('[data-rv-open]')) {
      if (item.open) detailsOpen.add(item.dataset.rvOpen);
      else detailsOpen.delete(item.dataset.rvOpen);
    }
    const route=state.reviewSubTab;
    if (route==="study" && (!state.reviewRound || state.reviewRound.paused)) {state.reviewSubTab="today";state.reviewDeck="";}
    const active=state.reviewSubTab;
    const tab=(active==="decks"||active==="deck"||active==="all-cards")?"decks":active==="stats"?"stats":"today";
    const tabs={today:["今日",dueCount()],decks:["牌库",state.reviewDecks.length],stats:["数据",null]};
    const hideTopTabs=["study","inbox","draft","deck","all-cards"].includes(active);
    const navigation=hideTopTabs?"":'<nav class="rv-local-tabs" aria-label="复习视图">'+Object.entries(tabs).map(([key,[name,count]])=>
      '<button type="button" class="rv-btn" aria-pressed="'+(tab===key)+'" data-review-subtab="'+key+'">'+name+(count===null?"":' <small>'+count+'</small>')+'</button>').join("")+'</nav>';
    let content="";
    if (active==="study") {pruneRound();if (!state.pushStack.length && !document.hidden) resumeClock();content=study();}
    else if (active==="decks") content=library();
    else if (active==="deck" || active==="all-cards") content=cardsBrowser(deckOf(state.reviewDeck));
    else if (active==="inbox") content=inboxPage();
    else if (active==="draft") content=draftDetail();
    else if (active==="stats") content=statsPage();
    else content=today();
    container.innerHTML='<div class="rv-work rv-screen-'+active+'">'+navigation+draftRecovery()+content+'</div>';
    bindActions(container.querySelector('.rv-work'));
    const heatmap=container.querySelector(".rv-heatmap");
    if (heatmap) {
      heatmap.scrollLeft=heatmapScroll ?? heatmap.scrollWidth;
      heatmap.onscroll=()=>{ heatmapScroll=heatmap.scrollLeft; };
    }
    container.querySelectorAll("[data-rv-open]").forEach(item=>item.ontoggle=()=>{
      if (!item.isConnected) return;
      if (item.open) detailsOpen.add(item.dataset.rvOpen);else detailsOpen.delete(item.dataset.rvOpen);
    });
    container.querySelectorAll("[data-rv-tree]").forEach(item=>item.ontoggle=()=>{
      if (!item.isConnected || browse.deckQuery) return;
      rememberTree(item.dataset.rvTree,item.open);
    });
    container.querySelectorAll("[data-deck-card]").forEach(item=>{
      const card=cardOf(item.dataset.deckCard);
      if (card) bindSource(item,card);
      item.ontoggle=()=>{
        if (!item.isConnected) return;
        const expanded=new Set(state.expandedReviewCards);
        if (item.open) expanded.add(item.dataset.deckCard);else expanded.delete(item.dataset.deckCard);
        state.expandedReviewCards=[...expanded];
        rememberRoute();
      };
    });
    container.querySelectorAll("[data-rv-draft]").forEach(item=>bindSource(item,draftOf(item.dataset.rvDraft)));
    if (active==="draft" && draftOf(state.reviewDraftId)) bindSource(container,draftOf(state.reviewDraftId));
    if (active==="study") {
      const current=roundCurrent(), round=state.reviewRound;
      if (current) bindSource(container,current);
      const disclosure=container.querySelector("[data-rv-study-more]");
      if (disclosure) disclosure.ontoggle=()=>{if(disclosure.isConnected) studyMore=disclosure.open;};
      const form=container.querySelector("[data-rv-typed]");
      if (form) {
        form.elements.answer.oninput=()=>{
          round.response=form.elements.answer.value;
          form.querySelector('[type="submit"]').disabled=!round.response.trim();persist();
        };
        form.onsubmit=event=>{event.preventDefault();if (round.response?.trim()) {round.face="answer";renderAll();}};
      }
    }
    if (active==="study" && state.reviewRound?.face==="answer") {
      const stage=container.querySelector(".rv-study-stage"), answer=stage?.querySelector(".rv-answer");
      if (answer && answer.getBoundingClientRect().top >= stage.getBoundingClientRect().bottom - 48)
        stage.scrollTop += answer.getBoundingClientRect().top - stage.getBoundingClientRect().top - 14;
    }
    optButtons(container,"[data-rv-pref]",event=>{
      const input=event.target, key=input.dataset.rvPref,value=Number(input.value);
      transaction(()=>{state.reviewPrefs[key]=value;state.reviewPrefs.updatedAt=nextStamp(state.reviewPrefs);},
        {touch:key==="limit",message:"复习偏好已保存"});
    });
    optButtons(container,"[data-rv-subdecks]",event=>{browse.selected.clear();updateView({subdecks:event.target.checked});});
    optButtons(container,"[data-rv-view-select]",event=>switchView("select",event.target.value));
    optButtons(container,"[data-rv-card-select]",event=>{
      const input=event.target;
      if (input.checked) browse.selected.add(input.dataset.rvCardSelect);else browse.selected.delete(input.dataset.rvCardSelect);
      renderAll();
    });
    optButtons(container,"[data-rv-inbox-select]",event=>{
      const input=event.target;
      if (input.checked) inbox.selected.add(input.dataset.rvInboxSelect);else inbox.selected.delete(input.dataset.rvInboxSelect);
      renderAll();
    });
    optButtons(container,"[data-rv-inbox-select-all]",event=>{
      const checked=event.target.checked;
      inboxCards().slice(0,inbox.limited).forEach(card=>{if (checked) inbox.selected.add(card.id);else inbox.selected.delete(card.id);});
      renderAll();
    });
    container.querySelectorAll("[data-rv-filter],[data-rv-inbox-filter]").forEach(input=>{
      input.addEventListener(input.tagName==="INPUT"?"input":"change",()=>{
        filterChange(container,input,()=>{
          if (input.dataset.rvInboxFilter) {
            inbox[input.dataset.rvInboxFilter]=input.value;inbox.limited=24;
          } else {
            browse[input.dataset.rvFilter]=input.value;browse.limit=40;
          }
          renderAll();
        });
      });
    });
    optButtons(container,"[data-rv-draft-import]",event=>void importCandidates(event.target.files[0]));
  }

  function restoreRoute(route) {
    browse.source=route.reviewSourceId || "";
    if (state.reviewDeck && !deckOf(state.reviewDeck)) state.reviewDeck=state.reviewDecks.find(deck=>deck.name===state.reviewDeck)?.id || "";
    if (state.activeTab!=="review") return;
    const round=state.reviewRound;
    if (!("reviewRoundId" in route) && route.reviewSubTab==="today" && route.cardFlipped && !round) {
      const legacy=data.makeRound(state,cards,state.reviewDeck,false);
      if (legacy) {
        legacy.face="answer";state.reviewRound=legacy;state.reviewSubTab="study";
      }
    } else if (state.reviewSubTab==="study") {
      if (round?.id===route.reviewRoundId) {
        pruneRound(round);round.paused=false;
        if (state.pushStack.length) freezeClock(round);else resumeClock(round);
      } else {state.reviewSubTab="today";state.reviewDeck="";}
    }
  }

  function initialize(fresh) {
    data.initialize(state,cards,fresh);
    state.reviewTreeOpen ||= [];
    if (state.reviewRound) state.reviewRound.startedAt=0;
    pruneRound();
    document.addEventListener("visibilitychange",()=>{
      if (document.hidden) {freezeClock();persist();}
      else if (state.activeTab==="review" && state.reviewSubTab==="study" && !state.pushStack.length) resumeClock();
    });
    window.addEventListener("pagehide",()=>{freezeClock();persist();});
  }

  function demoStudy() {
    state.activeTab="review";state.reviewSubTab="today";state.reviewDeck="";
    state.reviewRound=state.reviewRound?.queue.length ? state.reviewRound : data.makeRound(state,cards,"",false);
    if (state.reviewRound) {
      state.reviewRound.face="answer";state.reviewRound.paused=false;state.reviewSubTab="study";resumeClock();
    }
    renderAll();
  }

  function openDocumentCards(id) {
    rememberRoute();
    state.activeTab="review";
    state.pushStack=[];
    state.collectionQuery="";
    changeRoute("all-cards","","",id);
  }

  return {entry:render,detail,dueCount,initialize,pauseRound,restoreRoute,demoStudy,addFromDocument,openDocumentCards,
    dismissModal,dialogOpen:()=>Boolean(modalRoot?.open)};
};
