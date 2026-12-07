// Local Axis prototype. Finding IDs link to the existing demo records; nothing invokes a model.
function mountInsightFlows({ items, go, notify, newQuestion }) {
  const byId = id => document.getElementById(id);
  const dialog = byId('flow-dialog');
  const content = byId('flow-dialog-content');
  const storageKey = 'axis.prototype.insights.workflows.v1.';
  const read = (key, fallback) => {
    try { return JSON.parse(localStorage.getItem(storageKey + key)) ?? fallback; }
    catch { return fallback; }
  };
  function write(key, value) {
    try { localStorage.setItem(storageKey + key, JSON.stringify(value)); }
    catch { notify('浏览器未允许持久保存，本次修改仅在当前页面有效'); }
  }
  const node = (tag, text, parent, cls) => {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (cls) el.className = cls;
    parent.append(el);
    return el;
  };
  function btn(parent, label, action, cls = 'btn-ghost') {
    const b = node('button', label, parent, cls);
    b.type = 'button'; b.onclick = action;
    return b;
  }
  function field(parent, title, tag, value) {
    const label = node('label', '', parent, 'flow-field');
    node('span', title, label);
    const el = node(tag, '', label);
    el.value = value || '';
    return el;
  }
  function select(parent, title, values, current) {
    const el = field(parent, title, 'select');
    for (const v of values) el.add(new Option(v[1], v[0]));
    el.value = current ?? values[0][0];
    return el;
  }
  function check(parent, text, checked) {
    const l = node('label', '', parent, 'flow-check');
    const el = node('input', '', l); el.type = 'checkbox'; el.checked = checked;
    node('span', text, l); return el;
  }
  let returnFocus;
  function open(title, trigger = document.activeElement) {
    if (!dialog.open) returnFocus = trigger;
    byId('flow-dialog-title').textContent = title;
    content.replaceChildren();
    if (!dialog.open) dialog.showModal();
  }
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    if (returnFocus?.isConnected) returnFocus.focus({preventScroll:true});
  });
  dialog.addEventListener('click', ev => {
    if (ev.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) dialog.close();
  });

  const library = row => row.sourcePath.split(' · ')[0];
  const libraries = () => [...new Set([...items().map(library),'滴答清单'])];
  const find = id => items().find(item => item.id === id);
  const noteKey = n => JSON.stringify([n.libraryId, n.documentId, n.pageId ?? null]);
  const noteCatalog = () => [
    ...items().map(item => ({
      locator: { kind: 'note', libraryId: 'lib-' + library(item), documentId: item.id, pageId: null },
      title: item.sourceNote,
      path: item.sourcePath.split(' · ').slice(1).join(' / ') || (item.sourceNote + '.md'),
      libraryName: library(item),
    })),
    {
      locator: { kind: 'note', libraryId: 'obs-notes-personal', documentId: 'doc-checklist-a', pageId: null },
      title: '发布前核对清单',
      path: '工程/发布前核对清单.md',
      libraryName: '项目笔记',
    },
    {
      locator: { kind: 'note', libraryId: 'craft-notes-team', documentId: 'doc-checklist-b', pageId: 'page-deliverables' },
      title: '发布前核对清单（子页）',
      path: '交付规范/发布前核对清单',
      libraryName: '项目笔记',
    },
  ];
  const readingSourceCatalog = [
    { id: 'bookmarks', name: 'X 书签', connected: true, count: 18 },
    { id: 'likes', name: 'X 喜欢', connected: true, count: 9 },
    { id: 'telegram', name: 'Telegram', connected: true, count: 6 },
    { id: 'dida', name: '滴答稍后读', connected: false, count: 0 },
  ];
  let scope = read('scope', { libs: null, readIds: [], notePages: [], notePageLabels: {}, observe: false, dailyLimit: 30, readingSources: [] });
  if (!Number.isSafeInteger(scope.dailyLimit) || scope.dailyLimit < 1) scope.dailyLimit = 30;
  if (!Array.isArray(scope.readingSources)) scope.readingSources = [];
  if (!Array.isArray(scope.notePages)) scope.notePages = [];
  if (!scope.notePageLabels || typeof scope.notePageLabels !== 'object') scope.notePageLabels = {};
  let clues = [];
  let session;
  let toolsRoot;
  let hasQuestion = false;
  let readings = [];
  let recent = read('recent', null);
  const scopeText = s => {
    const manualParts = [
      Array.isArray(s.libs) && s.libs.length ? s.libs.length + ' 个库' : '',
      s.notePages?.length ? s.notePages.length + ' 篇单篇笔记' : '',
      s.readIds?.length ? s.readIds.length + ' 条阅读' : '',
    ].filter(Boolean);
    const autoLabel = s.readingSources?.length ? s.readingSources.length + ' 个阅读来源(仅今后新增)' : '';
    if (manualParts.length && autoLabel) return '已限定 ' + manualParts.join('、') + ' · 自动观察 ' + autoLabel;
    if (manualParts.length) return '已限定 ' + manualParts.join('、');
    if (autoLabel) return '工作区可查库 · 自动观察 ' + autoLabel;
    return '工作区可查库';
  };
  const noteAllowed = (row, current) => Boolean(current.notePages?.some(n => n.documentId === row.id));
  const hasExplicitManualScope = s => (Array.isArray(s.libs) && s.libs.length > 0) || Boolean(s.notePages?.length) || Boolean(s.readIds?.length);
  const questionItemsForScope = () => items().filter(row => !hasExplicitManualScope(scope) || (Array.isArray(scope.libs) && scope.libs.includes(library(row))) || noteAllowed(row, scope));
  const questionItems = () => {
    const current = session || scope;
    const starts = session?.clues || clues;
    return items().filter(row => (!hasExplicitManualScope(current) || (Array.isArray(current.libs) && current.libs.includes(library(row))) || noteAllowed(row, current)) || starts.includes(row.id));
  };
  const accessDescription = s => [
    '可查库：' + ((s.libs || []).join('、') || '未授权整库'),
    '单篇笔记：' + ((s.notePages || []).map(n => s.notePageLabels?.[noteKey(n)]?.title || n.documentId).join('、') || '无'),
    '阅读收藏：' + (readings.filter(r => s.readIds?.includes(r.id)).map(r => r.title).join('、') || '无'),
    '起点线索：' + (s.clues.map(id => find(id)?.sourceNote).filter(Boolean).join('、') || '无')
  ].join('；');
  function updateAction(mode) {
    const action = byId('new-question');
    if (mode === undefined) mode = document.querySelector('.mode-btn.active[id^="mode-"]')?.id.slice(5);
    const secondary = mode === 'ASK' && hasQuestion;
    action.classList.toggle('hidden', mode !== 'DISCOVERIES' && !secondary);
    action.classList.toggle('btn-primary', !secondary);
    action.classList.toggle('btn-ghost', secondary);
  }
  function renderQuestionTools(el, hasResult) {
    toolsRoot = el; hasQuestion = hasResult;
    el.replaceChildren();
    if (hasResult) {
      node('span', '沿用本次调查的范围与起点线索', el, 'flow-note');
      return;
    }
    btn(el, clues.length ? '起点线索（' + clues.length + '）' : '＋ 添加线索', e => openClues(e.currentTarget));
    btn(el, '范围：' + scopeText(scope) + ' ▾', e => openScope(e.currentTarget));
    if (clues.length) node('small', clues.map(id => find(id)?.sourceNote).filter(Boolean).join('、'), el);
  }
  function refreshTools() { if (toolsRoot) renderQuestionTools(toolsRoot, hasQuestion); }
  function openClues(trigger) {
    open('添加本次起点线索', trigger);
    node('p', '勾选这次提问可以使用的具体笔记。查找范围会继续沿用。', content, 'flow-note');
    const selected = new Set(clues);
    for (const item of items()) {
      const el = check(content, item.sourceNote + ' · ' + library(item), selected.has(item.id));
      el.onchange = () => el.checked ? selected.add(item.id) : selected.delete(item.id);
    }
    btn(content, '使用所选线索', () => {
      clues = [...selected]; refreshTools(); returnFocus = byId('view-ASK').querySelector('textarea'); dialog.close();
    }, 'btn-primary');
  }
  function openScope(trigger) {
    open('查找范围与自动观察', trigger);
    const names = libraries();
    const catalog = noteCatalog();
    const duplicateLibraryNames = (() => {
      const idsByName = new Map();
      for (const item of catalog) {
        const set = idsByName.get(item.libraryName) || new Set();
        set.add(item.locator.libraryId);
        idsByName.set(item.libraryName, set);
      }
      return new Set([...idsByName.entries()].filter(([, ids]) => ids.size > 1).map(([name]) => name));
    })();
    const checked = new Set(Array.isArray(scope.libs) ? scope.libs : []);
    const readingIds = new Set(scope.readIds || []);
    let selectedNotes = [...(scope.notePages || [])];
    let selectedNoteLabels = { ...(scope.notePageLabels || {}) };
    let draftNotes = [];
    let noteQuery = '';
    let subscribedSources = [...(scope.readingSources || [])];
    let pendingSource = null;

    function persistScope(nextObserve) {
      const hasAny = checked.size > 0 || selectedNotes.length > 0 || readingIds.size > 0 || subscribedSources.length > 0;
      const parsedLimit = Number(limitField.value.trim());
      const dailyLimit = /^\d+$/.test(limitField.value.trim()) && Number.isSafeInteger(parsedLimit) && parsedLimit >= 1
        ? parsedLimit : (scope.dailyLimit || 30);
      scope = {
        libs: checked.size ? [...checked] : null,
        readIds: [...readingIds],
        notePages: selectedNotes,
        notePageLabels: selectedNoteLabels,
        readingSources: subscribedSources,
        observe: hasAny ? Boolean(nextObserve) : false,
        dailyLimit,
      };
      write('scope', scope);
      refreshTools();
      reviewForm?.onchange?.();
    }

    const permBox = node('div', '', content, 'flow-status-box');
    const group = node('div', '', content, 'flow-options');
    node('p', '勾选要授权整库查找的示例库。未勾选任何整库/单篇/阅读时，手动提问默认使用工作区可查库；自动观察须显式选择范围。', group, 'flow-note');
    const boxes = [];
    for (const name of names) {
      const el = check(group, name, checked.has(name)); boxes.push(el);
      el.onchange = () => {
        el.checked ? checked.add(name) : checked.delete(name);
        renderNotePages(); update(); persistScope(watch.checked);
      };
    }
    btn(group, '恢复工作区范围', () => {
      checked.clear();
      readingIds.clear();
      selectedNotes = [];
      selectedNoteLabels = {};
      draftNotes = [];
      subscribedSources = [];
      pendingSource = null;
      boxes.forEach(el => { el.checked = false; });
      noteFeedback.textContent = '已恢复工作区范围，并关闭自动观察（不会回退到全库自动观察）。';
      renderNotePages(); renderReadingSources(); update(); persistScope(false);
    });

    const noteSection = node('section', '', content, 'flow-note-pages');
    const noteActiveBox = node('div', '', noteSection);
    const noteDetail = node('details', '', noteSection);
    const noteSummary = node('summary', '', noteDetail);
    const notePickerBody = node('div', '', noteDetail, 'flow-source-panel');
    const noteFeedback = node('p', '', noteSection, 'flow-note');
    noteFeedback.setAttribute('role', 'status');

    function formatNoteLocation(locator, label) {
      const libName = label?.libraryName || locator.libraryId;
      const source = duplicateLibraryNames.has(libName) || !label?.libraryName
        ? libName + '（' + locator.libraryId + '）'
        : libName;
      const path = label?.path || locator.documentId;
      const pageSuffix = locator.pageId ? ' · 页面 ' + locator.pageId : '';
      return source + ' · ' + path + pageSuffix;
    }

    function renderNotePages() {
      noteSummary.textContent = '选择单篇笔记' + (selectedNotes.length ? ' · 已选 ' + selectedNotes.length + ' 篇' : '');
      noteActiveBox.replaceChildren();
      if (selectedNotes.length) {
        const activeWrap = node('div', '', noteActiveBox, 'flow-note-active');
        node('strong', '已授权的单篇笔记（' + selectedNotes.length + '）', activeWrap);
        node('small', checked.size === 0
          ? '仅授权这些具体笔记，不扩大到所在整库；移除最后一篇且无其他范围时将关闭自动观察。'
          : '与已选资料库按真实权限取并集；取消整库授权后仍保留这些单篇笔记。', activeWrap);
        for (const locator of selectedNotes) {
          const key = noteKey(locator);
          const meta = selectedNoteLabels[key] || catalog.find(c => noteKey(c.locator) === key);
          const title = meta?.title || locator.documentId;
          const inLib = checked.has(meta?.libraryName);
          const row = node('div', '', activeWrap, 'flow-source-row');
          const info = node('div', '', row);
          node('strong', title + (inLib ? '（已在已选整库中）' : '（仅授权此单篇）'), info);
          node('small', formatNoteLocation(locator, meta), info);
          btn(row, '移除', () => {
            selectedNotes = selectedNotes.filter(item => noteKey(item) !== key);
            delete selectedNoteLabels[key];
            const becameEmpty = !checked.size && !readingIds.size && !selectedNotes.length && !subscribedSources.length;
            noteFeedback.textContent = becameEmpty
              ? '已移除单篇笔记「' + title + '」。当前已无观察范围，自动观察已关闭且不会回退到全库自动观察。'
              : '已移除单篇笔记「' + title + '」。';
            renderNotePages(); update(); persistScope(becameEmpty ? false : watch.checked);
          });
        }
      }

      notePickerBody.replaceChildren();
      node('p', '按标题、路径或来源库名查找受权笔记。勾选后需确认才会写入范围；取消不做任何变更。', notePickerBody, 'flow-note');
      const searchInput = node('input', '', notePickerBody);
      searchInput.type = 'search';
      searchInput.placeholder = '搜索标题、路径或资料库名';
      searchInput.setAttribute('aria-label', '按标题、路径或资料库名查找');
      searchInput.value = noteQuery;
      searchInput.oninput = () => { noteQuery = searchInput.value; renderNoteResults(); };

      const listWrap = node('div', '', notePickerBody, 'flow-note-list');
      const confirmWrap = node('div', '', notePickerBody);

      function renderNoteResults() {
        listWrap.replaceChildren();
        const kw = noteQuery.trim().toLowerCase();
        const matched = catalog.filter(item => !kw || [item.title, item.path, item.libraryName, item.locator.libraryId].some(t => t.toLowerCase().includes(kw)));
        if (!matched.length) {
          node('p', '没有找到匹配的受权笔记。', listWrap, 'flow-note');
        }
        const existingKeys = new Set(selectedNotes.map(noteKey));
        const draftKeys = new Set(draftNotes.map(item => noteKey(item.locator)));
        for (const item of matched) {
          const key = noteKey(item.locator);
          const already = existingKeys.has(key);
          const staged = draftKeys.has(key);
          const row = node('label', '', listWrap, 'flow-note-choice');
          const cb = node('input', '', row);
          cb.type = 'checkbox';
          cb.checked = already || staged;
          cb.disabled = already;
          cb.onchange = () => {
            if (cb.checked) draftNotes = [...draftNotes, item];
            else draftNotes = draftNotes.filter(d => noteKey(d.locator) !== key);
            renderConfirm();
          };
          const copy = node('div', '', row);
          node('strong', item.title + (already ? '（已加入）' : staged ? '（待确认）' : ''), copy);
          node('small', formatNoteLocation(item.locator, item), copy);
        }
        renderConfirm();
      }

      function renderConfirm() {
        confirmWrap.replaceChildren();
        if (!draftNotes.length) return;
        const box = node('div', '', confirmWrap, 'flow-source-confirm');
        node('strong', '确认将 ' + draftNotes.length + ' 篇单篇笔记加入洞察范围？', box);
        for (const item of draftNotes) {
          const info = node('div', '', box);
          node('strong', item.title + (checked.has(item.libraryName) ? '（已在已选整库中）' : ''), info);
          node('small', item.libraryName + '（' + item.locator.libraryId + '） · ' + item.path + (item.locator.pageId ? ' · 页面 ' + item.locator.pageId : ''), info);
        }
        const totalAfter = selectedNotes.length + draftNotes.length;
        node('p', checked.size === 0
          ? '确认后实际范围：仅授权 ' + totalAfter + ' 篇单篇笔记（不授权任何整库，也不扩大到同库其他笔记）。'
          : '确认后实际范围：' + checked.size + ' 个整库 + ' + totalAfter + ' 篇单篇笔记；单篇笔记仅精确授权自身。', box, 'flow-note');
        const actions = node('div', '', box, 'flow-actions');
        btn(actions, '取消', () => {
          draftNotes = [];
          renderNoteResults();
        });
        btn(actions, '确认加入范围', () => {
          const existingKeys = new Set(selectedNotes.map(noteKey));
          const additions = draftNotes.filter(item => !existingKeys.has(noteKey(item.locator)));
          for (const item of additions) {
            selectedNotes.push(item.locator);
            selectedNoteLabels[noteKey(item.locator)] = { title: item.title, path: item.path, libraryName: item.libraryName };
          }
          draftNotes = [];
          noteFeedback.textContent = '已加入 ' + additions.length + ' 篇单篇笔记（共 ' + selectedNotes.length + ' 篇），仅授权所选单篇，不扩大到所在整库。';
          renderNotePages(); update(); persistScope(watch.checked);
        }, 'btn-primary');
      }
      renderNoteResults();
    }

    if (readings.length) {
      const detail = node('details','',content);
      node('summary','逐项授权阅读收藏',detail);
      for (const entry of readings) {
        const el = check(detail,entry.title,readingIds.has(entry.id));
        el.onchange = () => { el.checked ? readingIds.add(entry.id) : readingIds.delete(entry.id); update(); persistScope(watch.checked); };
      }
    }
    const sourceDetail = node('details', '', content);
    const sourceSummary = node('summary', '', sourceDetail);
    const sourceBody = node('div', '', sourceDetail, 'flow-source-panel');
    function renderReadingSources() {
      sourceSummary.textContent = '按来源观察今后新增收藏' + (subscribedSources.length ? ' · 已授权 ' + subscribedSources.length + ' 个' : '');
      sourceBody.replaceChildren();
      node('p', '默认关闭。开启后仅观察授权生效后新同步的收藏，不回溯历史收藏，也不扩大手动查找范围；可随时撤回。', sourceBody, 'flow-note');
      for (const src of readingSourceCatalog) {
        const row = node('div', '', sourceBody, 'flow-source-row');
        const active = subscribedSources.find(s => s.id === src.id);
        const info = node('div', '', row);
        node('strong', src.name, info);
        node('small', (src.connected ? '已连接' : '未连接') + ' · 示例 ' + src.count + ' 条' + (active ? ' · 仅观察授权后新增' : ''), info);
        if (active) {
          btn(row, '撤回授权', () => {
            subscribedSources = subscribedSources.filter(s => s.id !== src.id);
            if (pendingSource?.id === src.id) pendingSource = null;
            renderReadingSources(); update(); persistScope(watch.checked);
          });
        } else {
          const grantBtn = btn(row, '授权今后新增', () => {
            pendingSource = src; renderReadingSources();
          });
          grantBtn.disabled = !src.connected;
        }
      }
      if (pendingSource) {
        const box = node('div', '', sourceBody, 'flow-source-confirm');
        node('strong', '确认授权「' + pendingSource.name + '」今后新增收藏？', box);
        node('p', '只观察确认后新增的收藏，不回溯此前的 ' + pendingSource.count + ' 条历史收藏，也不会自动加入手动提问范围。', box, 'flow-note');
        const actions = node('div', '', box, 'flow-actions');
        btn(actions, '取消', () => { pendingSource = null; renderReadingSources(); });
        btn(actions, '确认授权今后新增', () => {
          subscribedSources = [...subscribedSources.filter(s => s.id !== pendingSource.id),
            { id: pendingSource.id, name: pendingSource.name, authorizedAt: Date.now() }];
          pendingSource = null; renderReadingSources(); update(); persistScope(watch.checked);
        }, 'btn-primary');
      }
    }
    const watch = check(content, '资料变化时自动观察', scope.observe);
    const limitField = field(content, '每日自动调查上限（次 / 24 小时）', 'input', String(scope.dailyLimit || 30));
    limitField.type = 'number'; limitField.min = '1'; limitField.step = '1';
    const limitError = node('p', '', content, 'flow-note');
    limitError.setAttribute('role', 'alert');
    const statusBox = node('div', '', content, 'flow-status-box');
    const hint = node('p', '', content, 'flow-note');
    function update() {
      const hasAnyScope = checked.size > 0 || selectedNotes.length > 0 || readingIds.size > 0 || subscribedSources.length > 0;
      watch.disabled = !hasAnyScope;
      if (watch.disabled) watch.checked = false;
      const parsedLimit = Number(limitField.value.trim());
      const validLimit = /^\d+$/.test(limitField.value.trim()) && Number.isSafeInteger(parsedLimit) && parsedLimit >= 1;
      limitError.textContent = validLimit ? '' : '每日调查上限须为正整数';

      permBox.replaceChildren();
      node('strong', '当前生效权限', permBox);
      const permDl = node('dl', '', permBox, 'flow-status-metrics');
      const manualParts = [
        checked.size ? checked.size + ' 个整库' : '',
        selectedNotes.length ? selectedNotes.length + ' 篇单篇笔记' + (!checked.size ? '（仅限所选单篇，不含所在整库）' : '') : '',
        readingIds.size ? readingIds.size + ' 条单条阅读' : '',
      ].filter(Boolean);
      const manualText = manualParts.length
        ? manualParts.join('、') + (subscribedSources.length ? '（不含按来源订阅的 ' + subscribedSources.length + ' 个阅读来源）' : '')
        : subscribedSources.length
          ? '工作区可查库（按来源订阅仅用于自动观察今后新增，不加入手动提问）'
          : '工作区可查库';
      const autoParts = [
        checked.size ? checked.size + ' 个整库' : '',
        selectedNotes.length ? selectedNotes.length + ' 篇单篇笔记（精确到所选单篇）' : '',
        readingIds.size ? readingIds.size + ' 条单条阅读' : '',
        subscribedSources.length ? subscribedSources.length + ' 个阅读来源（仅今后新增）' : '',
      ].filter(Boolean);
      const autoText = autoParts.length
        ? autoParts.join('、') + ' · ' + (watch.checked ? '已开启' : '已关闭')
        : '未选观察范围（已关闭，不会回退到全库自动观察）';
      for (const [k, v] of [['手动提问', manualText], ['自动观察', autoText]]) {
        const r = node('div', '', permDl); node('dt', k, r); node('dd', v, r);
      }

      statusBox.replaceChildren();
      const head = watch.checked ? '运行中 · 原型演示（无积压）' : watch.disabled ? '已关闭（未选范围）' : '已关闭';
      node('strong', '观察状态：' + head, statusBox);
      if (!watch.checked) {
        node('p', !hasAnyScope
          ? '当前未选择观察范围，自动观察处于关闭状态，不会监听资料变化或回退全库。'
          : '自动观察当前已关闭，不监听资料变化。每日上限配置将在开启后生效（当前 ' + (validLimit ? parsedLimit : scope.dailyLimit) + ' 次/24 小时，5 次/10 分钟）。', statusBox, 'flow-note');
      } else {
        const dl = node('dl', '', statusBox, 'flow-status-metrics');
        for (const [k, v] of [['积压', '无积压（原型无真实后台队列）'], ['待重试', '无'], ['已隔离', '无'], ['限额', '0 / ' + (validLimit ? parsedLimit : scope.dailyLimit) + ' 次（24 小时） · 0 / 5 次（10 分钟）']]) {
          const r = node('div', '', dl); node('dt', k, r); node('dd', v, r);
        }
      }
      hint.textContent = watch.disabled ? '先明确勾选至少一个库、单篇笔记、阅读条目或阅读来源，才可开启自动观察。' : '仅对明确勾选的资料启用观察。这里演示设置，实际同步与撤权由桌面端执行。';
      saveBtn.disabled = !validLimit;
    }
    const saveBtn = btn(content, '保存并关闭', () => {
      const parsedLimit = Number(limitField.value.trim());
      if (!/^\d+$/.test(limitField.value.trim()) || !Number.isSafeInteger(parsedLimit) || parsedLimit < 1) {
        limitError.textContent = '每日调查上限须为正整数';
        return;
      }
      persistScope(watch.checked);
      if (activeMode === 'ASK') returnFocus = byId('view-ASK').querySelector('textarea');
      dialog.close();
    }, 'btn-primary');
    watch.onchange = () => { update(); persistScope(watch.checked); };
    limitField.oninput = update;
    renderNotePages();
    renderReadingSources();
    update();
  }

  let topics = read('topics', []);
  let review = read('review', null);
  let reviews = read('preparations', review ? [review] : []);
  let editingReview = review && !review.result && !review.status;
  let reviewTimer;
  let reviewForm;
  const dateParts = (date = new Date()) => new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).format(date).replace(' ', 'T');
  const tomorrow = () => dateParts(new Date(Date.now() + 86400000)).slice(0,10);
  const summaryOf = row => row.body.split('\n\n')[0];
  const fromFinding = row => ({
    workId: row.id, itemId: row.id, title: row.title, body: summaryOf(row), scope: row.sourcePath
  });
  function trackFinding(id) {
    const row = find(id);
    if (row) trackQuestion(fromFinding(row));
  }
  function trackQuestion(seed) {
    const existing = topics.find(entry => entry.workId === seed.workId);
    if (existing?.active && existing.until > Date.now()) { notify('已在留意这个问题'); return; }
    const record = {
      ...existing, ...seed, id: existing?.id || 'topic-' + crypto.randomUUID(),
      since: Date.now(), until: Date.now() + 7 * 86400000, events: [], active: true
    };
    topics = [record, ...topics.filter(entry => entry.id !== record.id)];
    write('topics', topics);
    renderAll();
    notify('已开始留意后续变化',() => {
      topics = topics.filter(t => t.id !== record.id);
      if (existing) topics.push(existing);
      write('topics',topics); renderAll();
    });
  }
  function editTopic(seed = {}) {
    open(seed.id ? '编辑留意问题' : '留意一个问题', byId('view-TOPICS').querySelector('.btn-primary'));
    const title = field(content, '想持续留意什么问题？', 'input', seed.title);
    const trigger = field(content, '什么变化值得回看（选填）', 'input', seed.trigger);
    const save = btn(content, seed.id ? '更新留意问题' : '开始留意', () => {
      const existing = topics.find(entry => entry.id === seed.id);
      const id = existing?.id || 'topic-' + crypto.randomUUID();
      const record = { ...seed, id, workId: seed.workId || id, title: title.value.trim(),
        trigger: trigger.value.trim(), scope: seed.scope || scopeText(scope),
        grants: seed.grants || { libs:[...(scope.libs ?? libraries())], clues:[], readIds:[...(scope.readIds || [])] },
        since: Date.now(), until: Date.now() + 7 * 86400000, events:[], active:true };
      topics = [record,...topics.filter(entry => entry.id !== id)];
      const linked = questionItemsForScope().find(row => AxisInsightQuestions.relates(row,record.title));
      if (linked) {
        record.itemId = linked.id;
        if (linked.quote !== linked.diffUpdated) saveReview(linked,'UPGRADE');
        record.body = linked.body;
      }
      record.firstCheck = linked ? '首轮已核对出处' : questionItemsForScope().length ? '首轮已查，暂无新发现' : '本次范围缺少可读资料，首轮未完成';
      record.active = !!linked || !!questionItemsForScope().length;
      write('topics',topics); dialog.close(); go('TOPICS');
    },'btn-primary');
    node('p','在本次授权内留意 7 天，最多复查 3 次。可随时暂停。',content,'flow-note');
    title.oninput = () => { save.disabled = !title.value.trim(); }; title.oninput(); title.focus();
  }
  function applyWatchedChange(row, allowed) {
    const stamp = row.id + ':' + row.diffUpdated;
    let changed = false;
    for (const t of topics) {
      const related = t.itemId === row.id || (!t.itemId && AxisInsightQuestions.relates(row,t.title));
      if (!related || !t.active || t.until <= Date.now() || (t.events || []).length >= 3 || t.events?.includes(stamp)) continue;
      const authorized = t.itemId === row.id || t.grants?.libs?.includes(library(row)) || t.grants?.clues?.includes(row.id);
      if (!authorized) continue;
      allowed.add(row.id);
      t.events = [...(t.events || []),stamp];
      changed = true;
    }
    if (changed) write('topics',topics);
  }
  function renderTopics() {
    const root = byId('topics-grid'); root.replaceChildren();
    node('p','演示资料 · 只在关联资料有变化时复查，最长 7 天、最多 3 次。',root,'flow-note');
    if (!topics.length) {
      node('h2', '从已有问题继续留意', root);
      const matches = items().slice(0,3);
      if (!recent && !matches.length) {
        node('p','先向资料提问，或直接留意一个具体问题。',root);
        btn(root,'先去向资料提问',newQuestion); return;
      }
      if (recent && (!recent.activeId || find(recent.activeId))) btn(root, '留意最近调查 · ' + recent.questionTitle, () => trackQuestion({
        title: recent.questionTitle, workId: recent.workId, itemId: recent.activeId, body: find(recent.activeId)?.body || '',
        scope: accessDescription(recent.session), grants:recent.session
      }), 'flow-source');
      for (const row of matches) btn(root, '留意 · ' + row.title, () => trackFinding(row.id), 'flow-source');
      return;
    }
    for (const t of topics) {
      const box = node('article','',root,'flow-card');
      const row = t.itemId && find(t.itemId);
      if (t.itemId && !row) { node('p','原事项资料当前不可用',box); continue; }
      const rounds = (t.events || []).length;
      const on = t.active && t.until > Date.now() && rounds < 3;
      node('small',on ? '正在留意 · 已复查 ' + rounds + ' / 3 次' : '已暂停',box);
      node('h2',t.title,box);
      if (t.firstCheck) node('small',t.firstCheck,box);
      if (row || t.body) node('p',row ? summaryOf(row) : t.body,box);
      if (t.trigger) node('p','回看条件：' + t.trigger,box);
      node('p','演示原事项 ' + t.workId + (t.scope ? ' · ' + t.scope : ''),box,'flow-note');
      const actions = node('div','',box,'flow-actions');
      btn(actions,on ? '暂停留意' : '继续留意',() => {
        if (on) { t.active = false; t.until = 0; write('topics',topics); renderTopics(); }
        else trackQuestion(t);
      });
      btn(actions,'编辑问题',() => editTopic(t));
      btn(actions,'取消留意',() => {
        topics = topics.filter(entry => entry.id !== t.id); write('topics',topics); renderAll();
        notify('已取消留意',() => { topics.unshift(t); write('topics',topics); renderAll(); });
      });
    }
  }

  function reviewResult(current, row) {
    const sources = current.source === 'work' ? (row ? [row] : []) : current.source === 'workspace'
      ? items().filter(r => current.itemIds.includes(r.id)) : items().filter(r => [r.quote,r.diffUpdated].filter(Boolean).includes(current.text.trim()));
    const selected = current.question ? sources.filter(r => AxisInsightQuestions.relates(r,current.question) || current.question.includes(r.sourceNote)) : sources;
    const inPeriod = selected.filter(r => !current.month || (r.updatedAt.startsWith(current.month) && r.updatedAt.replace(' ','T') <= current.cutoff));
    const citations = inPeriod.map(r => ({id:r.id,note:r.sourceNote,position:r.lineRange,quote:r.quote,revision:r.revision}));
    const counts = {read:sources.length,matched:inPeriod.length};
    if (current.source === 'work' && !row) return {title:'回顾未完成',note:'关联事项的关键来源当前不可读。',citations:[],counts,incomplete:true};
    if (!inPeriod.length) return { title:current.month ? '这个时间范围内材料不足' : '已查过，没有值得留下的新发现',
      note:current.month ? '未找到日期与本次问题都相符的演示出处。' : '当前演示材料没有支持进一步判断的出处。', citations,counts };
    if (current.mode === '对比去年同期') return { title:'缺少去年同期材料，暂时无法比较', note:'以下是本期可核对的出处。',citations,counts };
    if (inPeriod.length === 1) return {title:inPeriod[0].title,note:inPeriod[0].body,citations,counts};
    return {title:'本次有 ' + inPeriod.length + ' 条记录可对照原文',note:'这些记录涉及不同事项，现有示例不足以归纳共同趋势。',citations,counts};
  }
  function saveCurrentReview() {
    reviews = [review,...reviews.filter(entry => entry.workId !== review.workId)];
    write('preparations',reviews); write('review',review);
  }
  function runReview() {
    clearTimeout(reviewTimer);
    const current = review;
    current.status = 'running'; editingReview = false;
    saveCurrentReview(); renderReview();
    reviewTimer = setTimeout(() => {
      if (current !== review || review.status !== 'running') return;
      current.result = reviewResult(current,current.source === 'work' ? find(current.itemId) : null);
      current.status = 'done'; saveCurrentReview(); renderReview();
    },550);
  }
  function openChanges() {
    open('演示资料变化',byId('btn-more-menu'));
    node('p','选择一份演示来源的变更。原型将在本次范围内调查，核对出处后自动更新发现。',content,'flow-note');
    const message = node('p','',content); message.setAttribute('role','status');
    btn(content,'台架首轮试验记录更新',() => {
      const row = find('INS-01');
      if (!row) { message.textContent = '原笔记无法读取，本次未完成。'; return; }
      const grants = new Set(scope.libs === null || scope.libs.includes(library(row)) ? [row.id] : []);
      applyWatchedChange(row,grants);
      if (!grants.has(row.id)) { message.textContent = '当前资料范围未包含这份记录。'; return; }
      message.textContent = investigateFinding(row.id);
      renderTopics();
    });
    node('h3','小桥图书馆 · 产品文档示例',content);
    for (const [key,title] of insightLibraryDemo.scenarios) btn(content,title,() => {
      const result = insightLibraryDemo.run(key,scope);
      message.textContent = result.kind === 'found' ? '已自动留下发现：' + result.title : result.text;
      renderAll(); syncHostState(); syncHostActiveItem();
    },'flow-source');
  }
  function renderReview() {
    const root = byId('review-workflow');
    if (review && !editingReview && ['running','paused'].includes(review.status)) {
      root.replaceChildren(); reviewForm = null;
      const box = node('div','',root,'flow-card');
      const running = review.status === 'running' && !!reviewTimer;
      node('h2',running ? '正在核对回顾材料' : '回顾未完成',box);
      node('p',running ? '本页正在比对演示范围与出处。' : '问题、材料与原范围已保留。',box);
      btn(box,running ? '停止回顾' : '继续回顾',() => {
        if (!running) { runReview(); return; }
        clearTimeout(reviewTimer); reviewTimer = null; review.status = 'paused'; saveCurrentReview(); renderReview();
      });
      return;
    }
    if (review && !editingReview) {
      root.replaceChildren(); reviewForm = null;
      const box = node('article','',root,'flow-card');
      if (reviews.length > 1) {
        const picker = select(box,'过去的回顾',reviews.map(entry => [entry.workId,entry.question || entry.mode]), review.workId);
        picker.onchange = () => { review = reviews.find(entry => entry.workId === picker.value); editingReview = !review.result; write('review',review); renderReview(); };
      }
      node('small',review.result.incomplete ? '演示回顾 · 未完成' : '演示回顾 · 已完成',box);
      node('h2',review.result.title,box);
      const sourceRow = review.source === 'work' ? find(review.itemId) : null;
      if (review.source === 'work' && !sourceRow) { node('p','原事项来源不可访问',box); return; }
      const sourceText = sourceRow ? summaryOf(sourceRow) : review.text;
      node('p',review.result.note,box);
      if (review.result.counts) {
        const table = node('table','',box,'prop-table');
        const head = table.createTHead().insertRow(), values = table.createTBody().insertRow();
        for (const [label,value] of [['可查示例记录',review.result.counts.read],['符合本次口径',review.result.counts.matched],['未纳入',review.result.counts.read-review.result.counts.matched]]) {
          node('th',label,head); node('td',String(value),values);
        }
      }
      for (const ref of review.result.citations) {
        const cited = find(typeof ref === 'string' ? ref : ref.id);
        if (cited) {
          node('small',(ref.note || cited.sourceNote) + ' · ' + (ref.position || cited.lineRange),box);
          node('blockquote',ref.quote || cited.quote,box);
        }
      }
      node('p', sourceRow ? '接续原事项 ' + sourceRow.id + ' · ' + sourceRow.title : review.source === 'workspace' ? '沿用本次授权范围' : '1 份贴入材料 · ' + review.nature,box);
      if (review.month) node('p',review.mode + ' · ' + review.month + ' · 截止 ' + review.cutoff.replace('T',' ') + '（上海）',box);
      if (review.facets?.length) node('p','切面：' + review.facets.join('、'),box);
      const detail = node('details','',box); node('summary','查看原文与版本 · v' + review.version,detail);
      node('blockquote', sourceText || '本次使用已授权的范围，没有贴入材料。',detail);
      for (const version of review.previous || []) {
        const past = node('details','',detail);
        node('summary','v' + version.version + ' · ' + (version.question || version.mode),past);
        node('blockquote',version.source === 'work' ? sourceText : version.text,past);
      }
      const actions = node('div','',box,'flow-actions');
      btn(actions,'调整材料再回顾',() => { editingReview = true; renderReview(); });
      btn(actions,'开始另一份回顾',() => { editingReview = 'new'; renderReview(); });
      return;
    }
    if (reviewForm?.isConnected) return;
    root.replaceChildren();
    const saved = editingReview === true ? review : null;
    const form = node('form','',root,'flow-card'); reviewForm = form;
    const modes = ['开放探索','本月回顾','对比去年同期'];
    const mode = select(form,'回顾方式',modes.map(x => [x,x]),saved?.mode);
    const question = field(form,'想弄清什么（选填）','input',saved?.question);
    const scopeButton = btn(form,'范围：' + scopeText(scope) + ' ▾',e => openScope(e.currentTarget));
    scopeButton.classList.add('review-scope');
    const extra = node('details','',form); node('summary','补充材料或口径（选填）',extra);
    const dates = node('div','',extra,'flow-dates');
    const now = dateParts();
    const month = field(dates,'月份','input'); month.type = 'month'; month.value = saved?.month || now.slice(0,7);
    const cutoff = field(dates,'截止时间（上海）','input'); cutoff.type = 'datetime-local'; cutoff.value = saved?.cutoff || now;
    const dateOnly = check(dates,'仅按日期比较',saved?.dateOnly ?? true);
    const material = select(extra,'这次看哪些资料',[['workspace','沿用已授权范围'],['paste','贴入本次材料'],['work','接续已有事项']],saved?.source);
    const paste = node('div','',extra);
    const text = field(paste,'本次材料','textarea',saved?.text);
    const nature = select(paste,'材料性质',['性质未明确','本人记录','转贴','引用'].map(x=>[x,x]),saved?.nature);
    const work = node('div','',extra);
    const source = select(work,'沿用原事项范围与预算',[['','请选择演示事项'],...items().map(r=>[r.id,r.title])],saved?.itemId);
    const hint = node('p','',form,'flow-note');
    const save = node('button','开始回顾',form,'btn-primary'); save.type = 'submit';
    function sync() {
      dates.hidden = mode.value === modes[0]; paste.hidden = material.value !== 'paste'; work.hidden = material.value !== 'work';
      const missing = material.value === 'work' ? !find(source.value) : material.value === 'paste' ? !text.value.trim() : !questionItemsForScope().length && !scope.readIds?.length;
      scopeButton.textContent = '范围：' + scopeText(scope) + ' ▾';
      const needDate = !dates.hidden && (!month.value || !cutoff.value || cutoff.value.slice(0,7) < month.value);
      hint.textContent = missing ? '请选择可查范围、具体事项或贴入一段材料。' : needDate ? '请填写月份及有效的截止时间。' : '演示调查在本页完成，结果自动保存在此浏览器。';
      save.disabled = missing || needDate;
    }
    form.oninput = sync; form.onchange = sync; sync();
    form.onsubmit = e => {
      e.preventDefault(); if (save.disabled) return;
      const prior = material.value === 'work' ? reviews.find(entry => entry.workId === source.value) : saved?.source === 'paste' ? saved : null;
      const { previous = [], ...snapshot } = prior || {};
      review = { workId: material.value === 'work' ? source.value : prior?.workId || 'review-' + crypto.randomUUID(),
        mode: mode.value, source: material.value, itemId: material.value === 'work' ? source.value : '', itemIds: questionItemsForScope().map(r=>r.id), text: paste.hidden ? '' : text.value.trim(),
        nature: nature.value, question: question.value.trim(), month: dates.hidden ? '' : month.value, cutoff: dates.hidden ? '' : cutoff.value,
        dateOnly: !dates.hidden && dateOnly.checked, facets: [],
        version: prior ? prior.version + 1 : 1, previous: prior ? [snapshot,...previous] : [] };
      runReview();
      byId('view-REVIEW').scrollTop = 0;
    };
  }
  return { questionItems, topicCount: () => topics.length, openScope, openClues, renderQuestionTools,
    updateAction, setQuestionActive(value) { hasQuestion = value; updateAction(activeMode); },
    startSession(source) {
      const linked = source && items().find(item => item.id === source.id);
      session = { libs: [...(scope.libs ?? (hasExplicitManualScope(scope) ? [] : libraries()))], notePages: [...(scope.notePages || [])], notePageLabels: { ...(scope.notePageLabels || {}) },
        clues: [...new Set([...clues,...(linked ? [linked.id] : [])])],
        label: scopeText(scope), readIds: [...(scope.readIds || [])] };
    },
    setReadings(entries) { readings = entries.filter(item => ['id','title','excerpt'].every(key => typeof item?.[key] === 'string')); },
    readingFor(question) {
      return readings.find(item => session?.readIds?.includes(item.id) && question.includes(item.title));
    },
    clueForQuestion() { return session?.clues?.length === 1 ? find(session.clues[0]) : null; },
    resetSession() { session = null; clues = []; }, sessionScope: () => session?.label || scopeText(scope),
    originalAccess: () => session ? accessDescription(session) : scopeText(scope),
    remember(data) { recent = { ...data, session }; write('recent',recent); }, recent: () => recent,
    restoreSession(data) { session = data.session; clues = [...session.clues]; },
    grants: () => session, openChanges,
    trackFinding, trackQuestion, editTopic, renderTopics, renderReview, tomorrow
  };
}

