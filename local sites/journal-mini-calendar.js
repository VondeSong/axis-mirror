function journalCalendarRange(state) {
  if (state.journalSelectedDate) return state.journalSelectedDate;
  const daily = !state.journalView || state.journalView === 'stream';
  return daily && state.journalPeriod === 'month' ? state.journalMonth || '' : '';
}

function bindJournalDraftSelection(editor, state) {
  if (!editor) return;
  const selection = () => editor.ownerDocument.getSelection();
  const nodePath = node => {
    const path = [];
    while (node !== editor) {
      path.unshift(Array.prototype.indexOf.call(node.parentNode.childNodes, node));
      node = node.parentNode;
    }
    return path;
  };
  editor.addEventListener('blur', () => {
    const range = selection();
    if (!range || !editor.contains(range.anchorNode) || !editor.contains(range.focusNode)) return;
    state.journalDraftSelection = {
      html: editor.innerHTML,
      anchor: nodePath(range.anchorNode), anchorOffset: range.anchorOffset,
      focus: nodePath(range.focusNode), focusOffset: range.focusOffset,
    };
  });
  // The calendar keeps keyboard focus until the user returns to the composer.
  const saved = state.journalDraftSelection;
  if (!saved || saved.html !== editor.innerHTML) {
    delete state.journalDraftSelection;
    return;
  }
  editor.addEventListener('focus', () => {
    if (editor.innerHTML !== saved.html) return;
    const resolve = path => path.reduce((node, index) => node?.childNodes[index], editor);
    const anchor = resolve(saved.anchor);
    const focus = resolve(saved.focus);
    const limit = node => node?.nodeType === 3 ? node.length : node?.childNodes.length;
    if (anchor && focus && saved.anchorOffset <= limit(anchor) && saved.focusOffset <= limit(focus)) {
      selection()?.setBaseAndExtent(anchor, saved.anchorOffset, focus, saved.focusOffset);
    }
  }, { once: true });
}

function createJournalMiniCalendar(state, dayMap, rerender) {
  const navToday = state.journals.find(day => day.isToday)?.date || state.activeJournalDate;
  const monthKey = state.journalCalendarFocus?.slice(0, 7) || state.journalSelectedDate?.slice(0, 7) || state.journalMonth || navToday.slice(0, 7);
  const [navYear, navMonth] = monthKey.split('-').map(Number);
  const navFirstWeekday = new Date(navYear, navMonth - 1, 1).getDay();
  const navDays = new Date(navYear, navMonth, 0).getDate();
  const navDayKey = date => [String(date.getFullYear()).padStart(4, '0'), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-');
  const navTabDate = [state.journalCalendarFocus, state.journalSelectedDate, navToday].find(date => date?.startsWith(monthKey)) || monthKey + '-01';
  const navRecorded = Object.entries(dayMap).filter(([date, info]) => date.startsWith(monthKey) && (info.entries || info.tasks)).length;
  const selectedPeek = state.journalSelectedDate?.startsWith(monthKey) ? (dayMap[state.journalSelectedDate] || { entries: 0, tasks: 0, doneTasks: 0 }) : null;
  const html = `<section class="journal-mini-calendar" aria-label="日志日历">
  <header>
    <strong aria-live="polite">${navYear} 年 ${navMonth} 月</strong>
    <div class="journal-mini-actions">
      <button type="button" data-j-cal-step="-1" aria-label="上个月" title="上个月"${navYear === 100 && navMonth === 1 ? ' disabled' : ''}><i data-lucide="chevron-left"></i></button>
      <button type="button" id="btn-j-cal-today" aria-label="回到今天" title="回到今天"><i data-lucide="circle-dot"></i></button>
      <button type="button" data-j-cal-step="1" aria-label="下个月" title="下个月"${navYear === 9999 && navMonth === 12 ? ' disabled' : ''}><i data-lucide="chevron-right"></i></button>
    </div>
  </header>
  <div class="inset-group journal-mini-paper">
    <div class="journal-mini-week" aria-hidden="true">${[...'日一二三四五六'].map(day => `<span>${day}</span>`).join('')}</div>
    <div class="journal-mini-dates" role="group" aria-label="${navYear}年${navMonth}月日期">
      ${Array.from({length: navDays}, (_, index) => {
        const date = monthKey + '-' + String(index + 1).padStart(2, '0');
        const info = dayMap[date];
        const today = date === navToday;
        const label = `${date}${today ? '，今天' : ''}，${info?.entries || 0} 条日志，${info?.tasks || 0} 项任务`;
        const isDense = (info?.entries || 0) >= 2;
        return `<button type="button" class="journal-mini-cell${isDense ? ' is-dense' : ''}" data-j-cal-day="${date}" aria-label="${label}" title="${label}" aria-pressed="${state.journalSelectedDate === date}" tabindex="${date === navTabDate ? 0 : -1}" ${today ? 'aria-current="date"' : ''} ${!index ? `style="grid-column-start:${navFirstWeekday + 1}"` : ''}>
          <span>${index + 1}</span><span class="journal-mini-dots" aria-hidden="true">${info?.entries ? '<i></i>' : ''}${info?.tasks ? `<i class="${info.doneTasks === info.tasks ? 'done' : 'pending'}"></i>` : ''}</span>
        </button>`;
      }).join('')}
    </div>
    <footer><span>${selectedPeek ? `${state.journalSelectedDate.slice(5)} · ${selectedPeek.entries} 日志 · ${selectedPeek.doneTasks}/${selectedPeek.tasks} 任务` : `${navRecorded} 天有记`}</span>
      ${selectedPeek ? `<button type="button" id="btn-j-cal-clear">${!state.journalView || state.journalView === 'stream' ? '查看全月' : '清除日期'}</button>` :
        journalCalendarRange(state).length === 7 ? '<button type="button" id="btn-j-cal-all">查看全部日期</button>' : ''}
    </footer>
  </div>
</section>`;
  function bind(stage) {
    bindJournalDraftSelection(stage.querySelector('#journal-rich-editor[contenteditable="true"]'), state);
    function focusDate(date) {
      state.journalCalendarFocus = date;
      rerender();
      stage.querySelector(`[data-j-cal-day="${date}"]`)?.focus({preventScroll: true});
    }
    function selectDay(date, toggle) {
      state.journalSelectedDate = toggle && state.journalSelectedDate === date ? null : date;
      state.journalMonth = date.slice(0, 7);
      state.journalPeriod = state.journalSelectedDate ? 'day' : 'month';
      focusDate(date);
    }
    stage.querySelectorAll('[data-j-cal-step]').forEach(button => button.addEventListener('click', () => {
      const next = new Date(navYear, navMonth - 1 + Number(button.dataset.jCalStep), 1);
      state.journalMonth = navDayKey(next).slice(0, 7);
      state.journalSelectedDate = null;
      state.journalPeriod = 'month';
      state.journalCalendarFocus = state.journalMonth + '-01';
      rerender();
      stage.querySelector(`[data-j-cal-step="${button.dataset.jCalStep}"]:not(:disabled)`)?.focus({preventScroll: true});
    }));
    const navDates = stage.querySelector('.journal-mini-dates');
    navDates?.addEventListener('click', event => {
      const date = event.target.closest('[data-j-cal-day]')?.dataset.jCalDay;
      if (!date) return;
      selectDay(date, true);
    });
    navDates?.addEventListener('keydown', event => {
      const button = event.target.closest('[data-j-cal-day]');
      if (!button || event.altKey || event.ctrlKey || event.metaKey) return;
      const date = new Date(navYear, navMonth - 1, Number(button.dataset.jCalDay.slice(8)));
      const delta = {ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -date.getDay(), End: 6 - date.getDay()}[event.key];
      if (delta !== undefined) date.setDate(date.getDate() + delta);
      else if (event.key === 'PageUp' || event.key === 'PageDown') {
        const day = date.getDate();
        date.setDate(1);
        date.setMonth(date.getMonth() + (event.key === 'PageUp' ? -1 : 1));
        date.setDate(Math.min(day, new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()));
      } else return;
      event.preventDefault();
      event.stopPropagation();
      if (date.getFullYear() < 100 || date.getFullYear() > 9999) return;
      const target = navDayKey(date);
      if (!target.startsWith(monthKey)) { focusDate(target); return; }
      state.journalCalendarFocus = target;
      navDates.querySelector('[tabindex="0"]').tabIndex = -1;
      const nextButton = navDates.querySelector(`[data-j-cal-day="${target}"]`);
      nextButton.tabIndex = 0;
      nextButton.focus({preventScroll: true});
    });
    stage.querySelector('#btn-j-cal-today')?.addEventListener('click', () => selectDay(navToday, false));
    stage.querySelector('#btn-j-cal-clear')?.addEventListener('click', () => {
      state.journalSelectedDate = null;
      state.journalMonth = monthKey;
      state.journalPeriod = 'month';
      focusDate(state.journalCalendarFocus || navTabDate);
    });
    stage.querySelector('#btn-j-cal-all')?.addEventListener('click', () => {
      state.journalPeriod = 'all';
      focusDate(state.journalCalendarFocus || navTabDate);
    });
  }
  return { html, bind };
}
