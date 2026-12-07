import type { AxisAttachment, AxisAttachmentBackend, AxisAttachmentTarget } from "./AxisAttachmentSource";
import { formatDataSize } from "./DataManagementFormat";
import "./AxisAttachmentPresentation.css";

/** Both the Markdown reader and the ProseMirror node view use the original label. */
export function fillAxisFileCard(host: HTMLElement, name: string) {
  const type = (name.match(/\.([^./\\\s]+)$/u)?.[1] || name).toUpperCase();
  const icon = document.createElement("span");
  icon.className = "axis-attachment-file-icon";
  icon.setAttribute("aria-hidden", "true");
  const badge = icon.appendChild(document.createElement("small"));
  badge.textContent = Array.from(type).slice(0, 4).join("");
  const details = document.createElement("span");
  details.className = "axis-attachment-file-details";
  details.appendChild(document.createElement("strong")).textContent = name;
  details.appendChild(document.createElement("span")).textContent = type + " File";
  const size = details.appendChild(document.createElement("small"));
  host.replaceChildren(icon, details);
  return (bytes?: number) => {
    size.textContent = bytes !== undefined && Number.isFinite(bytes) && bytes >= 0 ? formatDataSize(bytes) : "";
  };
}

function whenNear(element: HTMLElement, load: () => void) {
  if (typeof IntersectionObserver === "undefined") { load(); return; }
  const observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); load(); }
  }, { rootMargin: "320px" });
  observer.observe(element);
  return () => observer.disconnect();
}

export function mountAxisAttachment(host: HTMLElement, file: Pick<AxisAttachment, "href" | "name" | "image">,
  target: () => AxisAttachmentTarget | null, backend: AxisAttachmentBackend,
  report: (message: string) => void, original?: File) {
  let active = true;
  let objectUrl: string | undefined;
  let retry: HTMLButtonElement | undefined;
  const button = host.appendChild(document.createElement("button"));
  button.type = "button";
  button.className = file.image ? "axis-attachment-canvas" : "axis-attachment-card";
  button.title = "打开 " + file.name;
  if (file.image) button.setAttribute("aria-label", button.title);
  button.onclick = () => {
    const location = target();
    if (location) void backend.openFile(location, file.href).catch(reason => { if (active) report(String(reason)); });
  };
  const clearUrl = () => {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = undefined;
  };
  const failed = (message: string) => {
    if (!active) return;
    clearUrl();
    button.textContent = file.name;
    button.title = message;
    retry = host.appendChild(document.createElement("button"));
    retry.className = "axis-attachment-retry";
    retry.type = "button";
    retry.textContent = "重试预览";
    retry.title = message;
    retry.onclick = () => { retry?.remove(); retry = undefined; void showImage(); };
  };
  async function showImage() {
    const location = target();
    if (!location) return;
    try {
      const blob = original ?? await backend.readImage(location, file.href);
      if (!active) return;
      const image = document.createElement("img");
      image.alt = file.name;
      image.decoding = "async";
      image.onerror = () => failed("无法解码图片");
      button.title = "打开 " + file.name;
      image.src = objectUrl = URL.createObjectURL(blob);
      button.replaceChildren(image);
    } catch (reason) { failed("无法预览：" + String(reason)); }
  }
  let stop: (() => void) | undefined;
  if (file.image) {
    button.textContent = file.name;
    if (original) void showImage();
    else stop = whenNear(button, showImage);
  } else {
    const setSize = fillAxisFileCard(button, file.name);
    if (backend.statFile) stop = whenNear(button, () => {
      const location = target();
      if (location) void backend.statFile?.(location, file.href).then(info => {
        if (active) setSize(info.size);
      }).catch(() => {});
    });
  }
  return () => {
    active = false;
    stop?.();
    clearUrl();
    button.remove();
    retry?.remove();
  };
}

/** Pair existing sibling rows without changing Markdown, node positions or grip ownership. */
export function observeAxisImageRows(paper: HTMLElement | null) {
  if (!paper) return;
  const documentRows = paper.children;
  function ratio(row: HTMLElement) {
    const image = row.querySelector<HTMLImageElement>(".axis-attachment-canvas > img");
    return image?.naturalWidth && image.naturalHeight ? image.naturalWidth / image.naturalHeight : 1;
  }
  function measure(first: HTMLElement, second: HTMLElement) {
    const a = ratio(first), b = ratio(second);
    const share = Math.min(.76, Math.max(.24, a / (a + b)));
    for (const row of [first, second]) {
      row.style.setProperty("--axis-pair-share", (share * 100) + "%");
      row.style.setProperty("--axis-pair-height", (100 / (a + b)) + "cqi");
      row.style.setProperty("--axis-pair-max-height", a < 1 && b < 1 ? "80cqi" : "45cqi");
    }
  }
  function layout() {
    let run: HTMLElement[] = [];
    function flush() {
      let i = run.length % 2;
      if (i) {
        delete run[0].dataset.axisPair;
        run[0].style.removeProperty("--axis-pair-share");
        run[0].style.removeProperty("--axis-pair-height");
        run[0].style.removeProperty("--axis-pair-max-height");
      }
      for (; i < run.length; i += 2) {
        run[i].dataset.axisPair = "first";
        run[i + 1].dataset.axisPair = "last";
        measure(run[i], run[i + 1]);
      }
      run = [];
    }
    for (const row of documentRows) {
      if (row instanceof HTMLElement && row.classList.contains("axis-attachment-image-row")) {
        row.toggleAttribute("data-axis-portrait", ratio(row) < 1);
        run.push(row);
      }
      else { flush(); if (row instanceof HTMLElement) delete row.dataset.axisPair; }
    }
    flush();
  }
  const loaded = (event: Event) => {
    if (!(event.target instanceof HTMLImageElement)) return;
    const row = event.target.closest<HTMLElement>(".axis-attachment-image-row");
    if (row?.parentElement !== paper) return;
    row.toggleAttribute("data-axis-portrait", ratio(row) < 1);
    if (!row.dataset.axisPair) return;
    const first = row.dataset.axisPair === "first" ? row : row.previousElementSibling;
    const last = first?.nextElementSibling;
    if (first instanceof HTMLElement && last instanceof HTMLElement) measure(first, last);
  };
  layout();
  const observer = new MutationObserver(records => {
    if (records.some(record => record.target === paper || (record.type === "attributes" &&
      record.target.parentElement === paper && (record.target as Element).matches(".axis-attachment-image-row, [data-axis-pair]")))) layout();
  });
  observer.observe(paper, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
  paper.addEventListener("load", loaded, true);
  return () => { observer.disconnect(); paper.removeEventListener("load", loaded, true); };
}
