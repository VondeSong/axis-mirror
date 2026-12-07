import { invoke } from "@tauri-apps/api/core";

export function verifyModuleSearchDocument(kind: "reading" | "flashcard", id: string): Promise<string> {
  return invoke<string>("module_search_document", { kind, id });
}

export function consumeJournalMobileAction(): Promise<{ action: string; recordId: string }> {
  return invoke<{ action: string; recordId: string }>("journal_mobile_action");
}
