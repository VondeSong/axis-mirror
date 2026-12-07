export const OPEN_QUICK_JOURNAL = "hub:open-quick-journal";
export const QUICK_JOURNAL_UPDATED = "hub:quick-journal-updated";
export const OPEN_JOURNAL_RECORD = "hub:open-journal-record";

export type JournalRecordTarget = {
  id: string;
  date?: string;
};

export function openQuickJournalCapture() {
  window.dispatchEvent(new CustomEvent(OPEN_QUICK_JOURNAL));
}

export function openJournalRecord(target: JournalRecordTarget) {
  window.dispatchEvent(new CustomEvent<JournalRecordTarget>(OPEN_JOURNAL_RECORD, { detail: target }));
}
