import type { Paragraph, PhrasingContent, Root, RootContent } from "mdast";
import { parseAxisAttachment } from "./AxisAttachmentSource";
import { parseAxisWebLink } from "./AxisWebLink";

/** Soft breaks may put several card lines and adjacent prose in one paragraph. */
export function remarkAxisAttachmentRows() {
  return (tree: Root, file: { value: unknown }) => {
    const source = String(file.value);
    const blocks: RootContent[] = [];
    for (const block of tree.children) {
      if (block.type !== "paragraph") { blocks.push(block); continue; }
      let prose: PhrasingContent[] = [];
      let separated = false;
      function flush() {
        if (!prose.length) return;
        const head = prose[0], tail = prose[prose.length - 1];
        if (separated && head.type === "text" && /^[\r\n]/.test(head.value)) {
          head.value = head.value.replace(/^(?:\r\n|[\r\n])/, "");
          if (head.position) {
            const start = head.position.start;
            const offset = start.offset;
            head.position = { ...head.position, start: { line: start.line + 1, column: 1,
              offset: offset === undefined ? undefined : offset + (source.startsWith("\r\n", offset) ? 2 : 1) } };
          }
        }
        if (tail.type === "text") tail.value = tail.value.replace(/(?:\r\n|[\r\n])$/, "");
        prose = prose.filter(node => node.type !== "text" || node.value);
        if (prose.length) blocks.push({ type: "paragraph", children: prose,
          position: prose[0].position && prose[prose.length - 1].position
            ? { start: prose[0].position!.start, end: prose[prose.length - 1].position!.end } : undefined });
        prose = [];
      }
      for (const child of block.children) {
        const start = child.position?.start.offset, end = child.position?.end.offset;
        if ((child.type !== "image" && child.type !== "link") || start === undefined || end === undefined) { prose.push(child); continue; }
        const literal = source.slice(start, end);
        const wholeLine = (start === 0 || /[\r\n]/.test(source[start - 1])) && (end === source.length || /[\r\n]/.test(source[end]));
        const attachment = wholeLine ? parseAxisAttachment(literal) : null;
        let webLink = child.type === "link" && parseAxisWebLink(literal);
        if (webLink && !wholeLine) {
          let left = start, right = end;
          while (left > 0 && source[left - 1] === " ") left--;
          while (right < source.length && /[ \t]/.test(source[right])) right++;
          if (start - left > 3 || (left > 0 && !/[\r\n]/.test(source[left - 1])) ||
              (right < source.length && !/[\r\n]/.test(source[right]))) webLink = null;
        }
        if (!attachment && !webLink) { prose.push(child); continue; }
        flush();
        separated = true;
        if (attachment) child.data = { ...child.data, hProperties: { ...child.data?.hProperties, axisAttachmentName: attachment.name } };
        const row: Paragraph = { type: "paragraph", children: [child], position: child.position,
          data: { hProperties: webLink ? { axisWebHref: webLink.href, axisWebLabel: webLink.label } :
            { axisAttachmentRow: attachment!.image ? "image" : "file" } } };
        blocks.push(row);
      }
      if (separated) flush();
      else blocks.push(block);
    }
    tree.children = blocks;
  };
}
