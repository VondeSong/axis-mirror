import { ArrowUpRight, Check, Copy, Link2, X } from "lucide-react";
import type { ComponentPropsWithRef, MouseEventHandler, ReactNode, Ref } from "react";
export { PreviewTitle } from "./PreviewTitle";

/** Shared reading surface for search, tasks, and collected items. */
export function PreviewFrame({ children, className = "", label, cardRef, onMouseDown, empty, toolbar, paperScroll, overlay }: {
  children?: ReactNode;
  className?: string;
  label?: string;
  cardRef?: Ref<HTMLElement>;
  onMouseDown?: MouseEventHandler<HTMLElement>;
  empty?: ReactNode;
  toolbar?: ReactNode;
  paperScroll?: Pick<ComponentPropsWithRef<"div">, "className" | "ref" | "onScroll">;
  overlay?: ReactNode;
}) {
  const paper = <article className="preview-card" ref={cardRef}>{children}</article>;
  return <aside className={`preview-pane ${className}`} aria-label={label} onMouseDown={onMouseDown}>
    {empty ?? <>{toolbar}{paperScroll ? <div {...paperScroll}>{paper}</div> : paper}{overlay}</>}
  </aside>;
}

export function PreviewHeading({ source, actions, children, provider = "" }: {
  source: ReactNode; actions: ReactNode; children: ReactNode; provider?: string;
}) {
  return <div className={`preview-heading ${provider}`}>
    <div className="preview-heading-top">
      <div className="preview-source-row">{source}</div>
      {actions}
    </div>
    {children}
  </div>;
}

export function PreviewToolbar({ children, copied, onCopy, onOpen, openTitle, openDisabled, hideOpen = false, hideDefaultActions = false, onClose, closeLabel = "关闭预览", copyTitle="复制结果链接" }: {
  copyTitle?: string;
  children?: ReactNode;
  copied?: boolean;
  onCopy: () => void | Promise<void>;
  onOpen: () => void;
  openTitle: string;
  openDisabled?: boolean;
  hideOpen?: boolean;
  hideDefaultActions?: boolean;
  onClose?: () => void;
  closeLabel?: string;
}) {
  return <div className="preview-actions" role="group" aria-label="预览操作">
    {children}
    {!hideDefaultActions && <button type="button" className="preview-copy-action" title={copied ? "已复制" : copyTitle} aria-label={copied ? "已复制" : copyTitle} onClick={() => void onCopy()}>{copied ? <Check size={18} /> : copyTitle==="复制内容"?<Copy size={18}/>:<Link2 size={18} />}</button>}
    {!hideDefaultActions && !hideOpen && <button type="button" className="preview-open-action" title={openTitle} aria-label={openTitle} disabled={openDisabled} onClick={onOpen}><ArrowUpRight size={19} /></button>}
    {onClose && <button type="button" title={closeLabel} aria-label={closeLabel} onClick={onClose}><X size={17} /></button>}
  </div>;
}
