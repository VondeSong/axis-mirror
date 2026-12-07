// @vitest-environment jsdom
import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../local sites/journal-mini-calendar.js"), "utf8");

it("restores a backwards rich-text selection across calendar renders without moving focus from the date", () => {
  const bind = new Function(source + "\nreturn bindJournalDraftSelection;")();
  const state = {};
  const host = document.createElement("main");
  document.body.append(host);
  function render(html) {
    host.innerHTML = '<button>日期</button><div tabindex="0" contenteditable="true"></div>';
    const editor = host.lastElementChild;
    editor.innerHTML = html;
    bind(editor, state);
    return editor;
  }
  try {
    const html = "alpha <b>bravo</b> charlie";
    const original = render(html);
    original.focus();
    document.getSelection().setBaseAndExtent(original.lastChild, 2, original.querySelector("b").firstChild, 1);
    host.firstElementChild.focus();
    render(html);
    const restored = render(html);
    host.firstElementChild.focus();
    expect(document.activeElement.textContent).toBe("日期");
    // jsdom's focus() collapses the selection after all focus listeners have run.
    // Exercise the listener directly. The Chrome regression uses actual focus navigation.
    restored.dispatchEvent(new FocusEvent("focus"));
    const range = document.getSelection();
    expect(range.anchorNode).toBe(restored.lastChild);
    expect(range.anchorOffset).toBe(2);
    expect(range.focusNode).toBe(restored.querySelector("b").firstChild);
    expect(range.focusOffset).toBe(1);
    expect(range.toString()).toBe("ravo c");
    restored.dispatchEvent(new FocusEvent("blur"));
    render("");
    expect(state.journalDraftSelection).toBeUndefined();
  } finally {
    host.remove();
  }
});

it("keeps the daily journal in the chosen month across empty months, year changes and date clearing", () => {
  const host = document.createElement("main");
  const dates = ["2026-11-22", "2027-01-03", "2027-01-08"];
  const activity = Object.fromEntries(dates.map(date => [date, { entries: 1, tasks: 0, doneTasks: 0 }]));
  const state = { activeJournalDate: dates[0], journals: [], journalView: "stream", journalPeriod: "all", journalMonth: "2026-11" };
  const { createJournalMiniCalendar, journalCalendarRange } = new Function(
    source + "\nreturn { createJournalMiniCalendar, journalCalendarRange };",
  )();
  const render = () => {
    const calendar = createJournalMiniCalendar(state, activity, render);
    host.innerHTML = calendar.html;
    calendar.bind(host);
  };
  const visible = () => dates.filter(date => date.startsWith(journalCalendarRange(state)));
  const click = selector => {
    const button = host.querySelector(selector);
    expect(button, selector).not.toBeNull();
    button.click();
  };

  render();
  expect(visible()).toEqual(dates);
  click('[data-j-cal-day="2026-11-22"]');
  click('[data-j-cal-step="1"]');
  expect(visible()).toEqual([]);
  expect(host.querySelector('[aria-pressed="true"]')).toBeNull();
  click('[data-j-cal-step="1"]');
  expect(visible()).toEqual(dates.slice(1));
  click('[data-j-cal-day="2027-01-03"]');
  expect(visible()).toEqual([dates[1]]);
  click("#btn-j-cal-clear");
  expect(visible()).toEqual(dates.slice(1));
  click('[data-j-cal-step="1"]');
  click('[data-j-cal-day="2027-02-04"]');
  click("#btn-j-cal-clear");
  expect(visible()).toEqual([]);
  state.journalView = "calendar";
  expect(visible()).toEqual(dates);
  state.journalView = "stream";
  expect(visible()).toEqual([]);
  click("#btn-j-cal-all");
  expect(visible()).toEqual(dates);
});
