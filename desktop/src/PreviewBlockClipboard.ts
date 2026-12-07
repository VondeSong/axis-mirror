// A display row is a control with a full accessible label. Copy its selected
// text and inline formatting without putting the control or its label on the clipboard.
const displayText = ".preview-edit-text, .preview-edit-run[role=button]";
const listMarker = ".preview-edit-row:is([data-block-type=bullet], [data-block-type=numbered]) > span.preview-block-marker";
function elementOf(node: Node) {
  return node.nodeType === Node.ELEMENT_NODE ? node as Element : node.parentElement;
}

function selectedInline(control: Element, range: Range): Node | null {
  if (!range.intersectsNode(control)) return null;
  const part = range.cloneRange();
  if (!control.contains(range.startContainer)) part.setStart(control, 0);
  if (!control.contains(range.endContainer)) part.setEnd(control, control.childNodes.length);
  const text = part.toString();
  if (!text) return null;
  let inline: Node = document.createTextNode(text);
  for (let parent = control.parentElement; parent && !parent.matches(".preview-edit-row"); parent = parent.parentElement) {
    const tag = parent.matches("strong, em, mark") ? parent.localName : parent.matches(".preview-edit-link") ? "u" : "";
    if (!tag) continue;
    const wrapping = document.createElement(tag);
    if (tag === "mark") wrapping.style.backgroundColor = getComputedStyle(parent).backgroundColor;
    wrapping.append(inline);
    inline = wrapping;
  }
  return inline;
}

export function copyDisplaySelection(editor: HTMLElement, selection: Selection, clipboard: DataTransfer) {
  const range = selection.getRangeAt(0);
  // For a selection crossing an unfamiliar surface, preserve the entire visible
  // selection as text. Native HTML can include the full labels of partial controls.
  function copyMixedText() {
    if (![...editor.querySelectorAll(displayText)].some(control => range.intersectsNode(control))) return false;
    clipboard.setData("text/plain", selection.toString());
    return true;
  }
  const start = elementOf(range.startContainer);
  const end = elementOf(range.endContainer);
  const betweenMarkers = start?.closest(listMarker) && end?.closest(listMarker);
  const endpoint = betweenMarkers ? listMarker : displayText;
  const first = start?.closest(endpoint)?.closest(".preview-edit-row");
  const last = end?.closest(endpoint)?.closest(".preview-edit-row");
  if (!first || !last) return copyMixedText();
  const paper = first.parentElement;
  if (!paper?.matches(".preview-edit-document") || !editor.contains(paper) || last.parentElement !== paper) return copyMixedText();

  const html = document.createElement("div");
  const lines: string[] = [];
  let plainOnly = false;
  for (let row: Element | null = first; row; row = row.nextElementSibling) {
    if (!row.matches(".preview-edit-row") || row.querySelector("aside, textarea, [contenteditable]")) return copyMixedText();
    const controls = row.querySelectorAll(displayText);
    if (!controls.length) {
      const body = row.querySelector<HTMLElement>(":scope > .preview-edit-readonly");
      if (!body || betweenMarkers) return copyMixedText();
      lines.push(body.innerText);
      plainOnly = true;
      continue;
    }
    const tag = row.querySelector(".preview-edit-rich > :first-child")?.localName ?? row.getAttribute("data-block-type") ?? "";
    const block = document.createElement(/^h[1-6]$/.test(tag) ? tag : "span");
    if (block.localName !== "span") block.style.display = "inline";
    for (const control of controls) {
      const inline = selectedInline(control, range);
      if (inline) block.append(inline);
    }
    if (betweenMarkers) {
      const marker = row.querySelector(listMarker);
      if (!marker) return copyMixedText();
      const prefix = selectedInline(marker, range);
      if (prefix) block.prepend(prefix, block.hasChildNodes() ? " " : "");
    }
    if (lines.length) html.append(document.createElement("br"));
    lines.push(block.textContent ?? "");
    html.append(block);
    if (row === last) break;
  }
  clipboard.setData("text/plain", lines.join("\n"));
  if (!plainOnly) {
    html.style.whiteSpace = "pre-wrap";
    clipboard.setData("text/html", html.outerHTML);
  }
  return true;
}
