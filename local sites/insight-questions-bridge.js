const axisInsightQuestions = (() => {
  let readyFrame = null;
  let pending = null;

  function sendPending() {
    const frame = mountedEmbeds.insights;
    if (!pending || !frame || frame !== readyFrame || state.view !== 'insights') return;
    const target = new URL(EMBED_MODULES.insights.src, location.href);
    if (frame.src !== target.href || target.origin !== location.origin) return;
    // Local files have an opaque origin. Only the registered module window may
    // announce readiness; served previews additionally pin the destination origin.
    frame.contentWindow.postMessage(pending, target.protocol === 'file:' ? '*' : target.origin);
    pending = null;
  }

  function open(source) {
    pending = { type: 'axis-insight-question', source, discover: Boolean(source) };
    proModuleMode.insights = true;
    state.view = 'insights';
    renderAll();
    sendPending();
  }

  function ask(item, libraryId, kind, title = item.title) {
    open({
      id: item.id,
      title,
      kind: kind || item.docType || item.kind || 'document',
      libraryId,
      excerpt: (getDocPlainText(item).trim() || item.quote || item.excerpt || item.snippet || '').slice(0, 1200)
    });
  }

  function askFromPreview(ctx) {
    if (!ctx?.insightSource) return;
    const isSubpage = ctx.scrollElId === 'search-reader-scroll' && ctx.insightSource.id !== ctx.docId;
    ask(ctx.insightSource, ctx.lib, isSubpage ? 'subpage' : undefined, ctx.title);
  }

  function commands() {
    const commands = [];
    const add = (title, run) => commands.push({ type: '洞察', title, icon: 'sparkles', run });
    if (state.view === 'space') {
      const ids = state.spaceSurface === 'dual' ? state.readerPapers :
        Array.from(document.querySelectorAll('[data-space-row].selected'), row => row.dataset.spaceRow);
      for (const id of new Set(ids)) {
        const item = getSpaceNode(id);
        if (item && item.kind !== 'folder') add('从当前资料发现 · ' + item.title, () => ask(item, item.lib));
      }
    } else {
      const scrollId = {search: 'search-reader-scroll', favorites: 'fav-reader-scroll', journals: 'journal-preview-scroll'}[state.view];
      const ctx = state.previewActiveMeta;
      if (scrollId && ctx?.scrollElId === scrollId && ctx.insightSource && document.getElementById(scrollId))
        add('从当前资料发现 · ' + ctx.title, () => askFromPreview(ctx));
    }
    add('向洞察提问', () => open(null));
    return commands;
  }

  document.addEventListener('click', event => {
    const button = event.target.closest?.('[data-insight-source]');
    if (!button) return;
    const item = getSpaceNode(button.dataset.insightSource);
    if (item) ask(item, item.lib);
  });

  window.addEventListener('message', event => {
    const frame = mountedEmbeds.insights;
    const localFile = location.protocol === 'file:' && event.origin === 'null';
    if (!frame || event.source !== frame.contentWindow || (!localFile && event.origin !== location.origin)) return;
    if (event.data?.type === 'axis-insight-questions-ready') {
      readyFrame = frame;
      frame.contentWindow.postMessage({
        type: 'axis-insight-reading-options',
        entries: READING_ITEMS.filter(item => item.cached).map(({id,title,excerpt}) => ({id,title,excerpt}))
      }, localFile ? '*' : location.origin);
      sendPending();
    } else if (event.data?.type === 'hub-insights-ask-assistant' && state.view === 'insights') {
      const { paper, draft } = event.data;
      if (paper !== null && (!paper || typeof paper.title !== 'string' || !paper.title.trim())) return;
      if (!paper && (typeof draft !== 'string' || !draft.trim())) return;
      openQuickAssistant({ type: 'mount', focus: true, draft: typeof draft === 'string' ? draft : '', papers: paper ? [paper] : [] });
    }
  });

  return {
    askFromPreview,
    commands,
    cancelPending() { pending = null; }
  };
})();
