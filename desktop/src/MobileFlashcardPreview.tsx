import { useEffect, useRef, useState, type ReactNode } from "react";
import { loadFlashcardReviewPlan, loadFlashcardsByIds } from "./FlashcardQueries";
import { initialReviewResponse } from "./FlashcardReviewSession";
import type { Flashcard } from "./FlashcardTypes";

type Response = ReturnType<typeof initialReviewResponse>;
export type StudyFaceRenderer = (card: Flashcard, response: Response, controls: {
  flipInFooter?: boolean;
  setAnswerVisible: (visible: boolean) => void;
  setSelectedChoice: (choice: number) => void;
  setTypedResponse: (text: string) => void;
  setOrderingResponse: (update: (items: string[]) => string[]) => void;
}) => ReactNode;

export function MobileFlashcardPreview({disabled, queue = [], limit = 5, renderFace}: {renderFace: StudyFaceRenderer; disabled: boolean; queue?: Flashcard[]; limit?: number}) {
  const [cards, setCards] = useState<Flashcard[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [index, setIndex] = useState(0);
  const [response, setResponse] = useState(() => initialReviewResponse());
  const setRevealed = (answerVisible: boolean) => setResponse(old => ({...old, answerVisible}));
  const dialog = useRef<HTMLDialogElement>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => {mounted.current = false;}; }, []);
  useEffect(() => {
    if (!cards || !dialog.current) return;
    const previous = document.activeElement;
    dialog.current.showModal();
    return () => {dialog.current?.close(); if (previous instanceof HTMLElement) previous.focus();};
  }, [cards]);
  const open = async () => {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const next = queue.length ? [...queue] : await loadFlashcardsByIds((await loadFlashcardReviewPlan(null, limit)).sessionIds);
      if (!mounted.current) return;
      setIndex(0); setResponse(initialReviewResponse(next[0])); setCards(next);
    } catch (reason) {if (mounted.current) setError(`无法读取预览：${String(reason)}`);}
    finally {if (mounted.current) setBusy(false);}
  };
  const card = cards?.[index];
  return <><button type="button" disabled={disabled || busy} onClick={() => void open()}>{busy ? "正在读取…" : "预览"}</button>{error && <p role="alert">{error}</p>}
    {cards && <dialog className="flashcard-mobile-preview" ref={dialog} aria-label="今日卡片堆预览" onCancel={() => setCards(null)}>
      <header><strong>今日预览{card && ` · ${index + 1} / ${cards.length}`}</strong><button type="button" onClick={() => setCards(null)}>关闭</button></header>
      {card ? <><section className="flashcard-preview-body" key={card.id}>
        <p>预览模式不会提交评分或改变调度</p>
        <article>{renderFace(card, response, {
          flipInFooter: true,
          setAnswerVisible: setRevealed,
          setSelectedChoice: selectedChoice => setResponse(old => ({...old, selectedChoice})),
          setTypedResponse: typedResponse => setResponse(old => ({...old, typedResponse})),
          setOrderingResponse: update => setResponse(old => ({...old, orderingResponse: update(old.orderingResponse)})),
        })}</article>
      </section>
      <footer><button type="button" disabled={index===0} onClick={() => {setIndex(index-1);setResponse(initialReviewResponse(cards[index-1]));}}>上一张</button>
          <button type="button" aria-pressed={response.answerVisible} onClick={() => setRevealed(!response.answerVisible)}>{response.answerVisible ? "翻回题面" : "揭晓答案"}</button>
          <button type="button" disabled={index===cards.length-1} onClick={() => {setIndex(index+1);setResponse(initialReviewResponse(cards[index+1]));}}>下一张</button></footer></> : <p>当前没有可预览的待学习卡片。</p>}
    </dialog>}
  </>;
}
