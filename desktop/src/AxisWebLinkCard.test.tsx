// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import AxisMarkdownReading, { HubPreviewDocument } from "./AxisMarkdownReading";
import { parseAxisWebLink } from "./AxisWebLink";
import AxisWebLinkCard from "./AxisWebLinkCard";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", async original => ({
  ...await original<typeof import("@tauri-apps/api/core")>(), invoke,
}));
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  invoke.mockReset();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("accepts only one complete external link and preserves its Markdown target", () => {
  const href = "https://example.org/p_(one)?q=1#part";
  expect(parseAxisWebLink(href)).toEqual({ href });
  expect(parseAxisWebLink(`<${href}>`)).toEqual({ href });
  expect(parseAxisWebLink(`[参考资料](${href})`)).toEqual({ href, label: "参考资料" });
  expect(parseAxisWebLink(`[参考资料](${href} "提示")`)).toEqual({ href, label: "参考资料" });
  for (const text of [`说明 ${href}`, `${href}\n第二行`, "[one](https://a.test)[two](https://b.test)",
    "![图片](https://img.test/x.png)", "[[页面]]", "[LICENSE](axis-attachments/key.bin)", "mailto:name@example.org",
    "https://user:pass@private.example/", "https://", "https:///example.org", "    https://example.org",
    "\thttps://example.org", "https://example.org/`word`", "https://example.org/'text'", "`https://example.org`",
    ...["~~nested~~", "*nested*", "_nested_", "`literal`", "<span>x</span>", "==色==", "%%注%%"].map(label => `[${label}](${href})`)])
    expect(parseAxisWebLink(text)).toBeNull();
});

it.each([false, true])("separates a complete URL row from adjacent prose and preserves inline links (Hub %s)", async embedded => {
  const href = embedded ? "https://platform.openai.com/home?test=hub" : "https://platform.openai.com/home";
  const onOpen = vi.fn();
  const markdown = ["说明", href, "[资料](https://docs.example.org/a)", "正文中有 https://elsewhere.example.org/ok。", "",
    "- https://list.example.org", "", "```", "https://code.example.org", "```"].join("\r\n");
  invoke.mockResolvedValue({ title: "OpenAI Platform", image: "data:image/png;base64,QQ==", icon: "data:image/png;base64,Qg==" });
  await act(async () => root.render(embedded ?
    <HubPreviewDocument selected={{ provider: "obsidian", documentId: "note", spaceId: "vault", title: "note" }}
      markdown={markdown} hasSectionContext={false} matchTerms={["platform"]} onOpenLink={onOpen} /> :
    <AxisMarkdownReading markdown={markdown} />));
  const cards = host.querySelectorAll<HTMLAnchorElement>(".axis-web-card");
  expect(cards).toHaveLength(2);
  expect(cards[0].parentElement?.dataset.axisSourceLine).toBe("2");
  expect(cards[0].href).toBe(href);
  expect(cards[0].querySelector("strong")?.textContent).toBe("OpenAI Platform");
  expect(cards[0].querySelectorAll("img")).toHaveLength(2);
  expect(cards[1].querySelector("strong")?.textContent).toBe("资料");
  expect(host.querySelector("code")?.textContent).toContain("https://code.example.org");
  if (embedded) expect(cards[0].querySelector("mark")).not.toBeNull();
  await act(async () => cards[0].click());
  if (embedded) expect(onOpen).toHaveBeenCalledWith(href, "OpenAI Platform");
  else expect(invoke).toHaveBeenCalledWith("open_external_url", { url: href });
});

it("shows the loading skeleton, deduplicates duplicate cards, and ignores late previews after a target change", async () => {
  let finishFirst!: (value: unknown) => void;
  invoke.mockImplementation((_command, { url }: { url: string }) => url.includes("first.test") ?
    new Promise(done => { finishFirst = done; }) : Promise.reject(new Error("offline")));
  const first = "https://first.test/a", next = "https://another.test/b";
  await act(async () => root.render(<><AxisWebLinkCard href={first} /><AxisWebLinkCard href={first} /></>));
  expect(invoke).toHaveBeenCalledExactlyOnceWith("axis_web_link_preview", { url: first });
  expect(host.querySelectorAll("[data-loading] .axis-web-skeleton")).toHaveLength(2);
  await act(async () => root.render(<><AxisWebLinkCard href={next} /><AxisWebLinkCard href={first} /></>));
  await act(async () => finishFirst({ title: "First page", image: null, icon: null }));
  const cards = host.querySelectorAll<HTMLAnchorElement>(".axis-web-card");
  expect(cards[0].getAttribute("aria-busy")).toBe("false");
  expect(cards[0].href).toBe(next);
  expect(cards[0].querySelector("strong")?.textContent).toBe("another.test");
  expect(cards[0].textContent).toContain("another.test/b");
  expect(cards[1].querySelector("strong")?.textContent).toBe("First page");
});
