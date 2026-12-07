"use client";
import { useLayoutEffect, useRef } from "react";

/** The browser owns the selection and composing text. React only updates external changes. */
export function CraftDemoText({ text, label, onChange, onActivate, onFinish, onComposing }: {
  text: string; label: string; onChange: (text: string) => void;
  onActivate?: () => void; onFinish?: () => void; onComposing?: (value: boolean) => void;
}) {
  const element = useRef<HTMLSpanElement>(null);
  const composing = useRef(false);
  useLayoutEffect(() => {
    if (element.current && !composing.current && element.current.textContent !== text) {
      element.current.textContent = text;
    }
  }, [text]);
  return <span ref={element} className="pb-craft-text" contentEditable="plaintext-only" role="textbox"
    aria-label={label} suppressContentEditableWarning tabIndex={0} onFocus={onActivate}
    onCompositionStart={() => { composing.current = true; onComposing?.(true); }}
    onCompositionEnd={event => {
      composing.current = false;
      onComposing?.(false);
      onChange(event.currentTarget.textContent ?? "");
    }}
    onInput={event => { if (!composing.current) onChange(event.currentTarget.textContent ?? ""); }}
    onPaste={event => {
      event.preventDefault();
      const value = event.clipboardData.getData("text/plain").replace(/[\r\n]+/g, " ");
      if (value) document.execCommand("insertText", false, value);
    }}
    onKeyDown={event => {
      if (composing.current || event.nativeEvent.isComposing) return;
      if (event.key === "Enter") {
        event.preventDefault();
        event.currentTarget.blur();
        onFinish?.();
      }
    }} />;
}

export function readCraftDemoTitle(id: string, fallback: string) {
  if (typeof window === "undefined") return fallback;
  try { return localStorage.getItem("hub.preview-craft-title." + id) ?? fallback; }
  catch { return fallback; }
}
