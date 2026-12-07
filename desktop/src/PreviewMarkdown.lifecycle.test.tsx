// @vitest-environment jsdom
import { act, StrictMode } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
import { PreviewAttachmentLink, PreviewMarkdownMedia } from "./PreviewMarkdown";
import type { Provider } from "./ProviderLabels";

function mediaHarness() {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const originalObserver = globalThis.IntersectionObserver;
  class Observer {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(element: Element) { this.callback([{ target: element, isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
    disconnect() {}
  }
  globalThis.IntersectionObserver = Observer as unknown as typeof IntersectionObserver;
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const renderContent = (content: ReactNode) => act(async () => root.render(content));
  return {
    host,
    renderContent,
    render: (src: string, provider: Provider = "craft") => renderContent(<PreviewMarkdownMedia src={src} provider={provider} spaceId="library" documentId="note" />),
    close: async () => { await act(async () => root.unmount()); host.remove(); globalThis.IntersectionObserver = originalObserver; delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT; },
  };
}

it("loads Feishu media directly from the command that validates the token and document", async () => {
  const harness = mediaHarness();
  invokeMock.mockReset();
  invokeMock.mockResolvedValue({ source: "image.png", mimeType: "image/png", mediaType: "image" });
  try {
    await harness.render("feishu-media://Abc_123", "feishu");
    expect(invokeMock.mock.calls.map(call => call[0])).toEqual(["local_markdown_image"]);
    expect(harness.host.querySelector("img")?.getAttribute("src")).toBe("image.png");
  } finally { await harness.close(); }
});

it("shares pending image bytes across mounts and reads them again after the request completes", async () => {
  const harness = mediaHarness();
  let finish!: (value: unknown) => void;
  const lookup = new Promise(resolve => { finish = resolve; });
  invokeMock.mockReset();
  invokeMock.mockImplementation((_command, { documentId }) => documentId === "other-note"
    ? Promise.resolve({ source: "other.png", mimeType: "image/png", mediaType: "image" }) : lookup);
  const image = (documentId: string, alt: string) => <PreviewMarkdownMedia src="feishu-media://abc"
    provider="feishu" spaceId="library" documentId={documentId} alt={alt} />;
  try {
    await harness.renderContent(<StrictMode>{image("note", "first")}{image("note", "second")}</StrictMode>);
    expect(invokeMock).toHaveBeenCalledTimes(1);
    await harness.renderContent(null);
    await harness.renderContent(<StrictMode>{image("other-note", "other")}{image("note", "returned")}</StrictMode>);
    expect(invokeMock).toHaveBeenCalledTimes(2);
    await act(async () => finish({ source: "original.png", mimeType: "image/png", mediaType: "image" }));
    expect(harness.host.querySelector('img[alt="other"]')?.getAttribute("src")).toBe("other.png");
    expect(harness.host.querySelector('img[alt="returned"]')?.getAttribute("src")).toBe("original.png");
    await harness.renderContent(null);
    invokeMock.mockResolvedValueOnce({ source: "edited.png", mimeType: "image/png", mediaType: "image" });
    await harness.renderContent(<StrictMode>{image("note", "after edit")}</StrictMode>);
    expect(invokeMock).toHaveBeenCalledTimes(3);
    expect(harness.host.querySelector("img")?.getAttribute("src")).toBe("edited.png");
  } finally { await harness.close(); }
});

it("keeps simultaneous user-activated video requests independent", async () => {
  const harness = mediaHarness();
  let finish!: (value: unknown) => void;
  const video = new Promise(resolve => { finish = resolve; });
  invokeMock.mockReset();
  invokeMock.mockImplementation(async command => command === "local_markdown_resource_info"
    ? { title: "clip", resourceType: "video", mimeType: "video/mp4" } : video);
  const media = <PreviewMarkdownMedia src="clip.mp4" provider="craft" spaceId="library" documentId="note" />;
  try {
    await harness.renderContent(<>{media}{media}</>);
    const buttons = [...harness.host.querySelectorAll<HTMLButtonElement>(".preview-video-poster")];
    expect(buttons).toHaveLength(2);
    await act(async () => buttons.forEach(button => button.click()));
    const reads = invokeMock.mock.calls.filter(([command]) => command === "local_markdown_image");
    expect(reads).toHaveLength(2);
    expect(reads.every(([, args]) => args.allowVideo === true)).toBe(true);
    await act(async () => finish({ source: "clip.mp4", mediaType: "video", mimeType: "video/mp4" }));
  } finally { await harness.close(); }
});

it("shares an active lookup across media and links only for the same resource in the same document and library", async () => {
  const harness = mediaHarness();
  let finish!: (value: unknown) => void;
  const lookup = new Promise(resolve => { finish = resolve; });
  invokeMock.mockReset();
  invokeMock.mockReturnValue(lookup);
  const link = (provider: Provider, spaceId: string, documentId: string, source: string) =>
    <PreviewAttachmentLink href={source} label={source} provider={provider} spaceId={spaceId} documentId={documentId} onOpen={() => {}} />;
  try {
    await harness.renderContent(<>
      <PreviewMarkdownMedia src="clip.mp4" provider="craft" spaceId="library" documentId="note" />
      {link("craft", "library", "note", "clip.mp4")}
      {link("craft", "library", "other-note", "clip.mp4")}
      {link("craft", "other-library", "note", "clip.mp4")}
      {link("obsidian", "library", "note", "clip.mp4")}
      {link("craft", "library", "note", "other.mp4")}
    </>);
    expect(invokeMock.mock.calls.map(call => call[0])).toEqual(Array(5).fill("local_markdown_resource_info"));
    await act(async () => finish({ title: "Clip", mimeType: "video/mp4", resourceType: "video" }));
    expect(harness.host.querySelector(".preview-video-label")?.textContent).toBe("Clip");
    expect(harness.host.querySelector(".preview-file-details strong")?.textContent).toBe("Clip");
  } finally { await harness.close(); }
});

it("reads attachment metadata again after edits, misses and moves", async () => {
  const harness = mediaHarness();
  invokeMock.mockReset();
  const render = (href: string) => harness.renderContent(<PreviewAttachmentLink href={href} label={href}
    provider="obsidian" spaceId="library" documentId="note" onOpen={() => {}} />);
  const title = () => harness.host.querySelector(".preview-file-details strong")?.textContent;
  try {
    invokeMock.mockResolvedValueOnce({ title: "Original", size: 1 });
    await render("a.pdf");
    expect(title()).toBe("Original");
    await harness.renderContent(null);
    invokeMock.mockResolvedValueOnce({ title: "Edited", size: 2 });
    await render("a.pdf");
    expect(title()).toBe("Edited");
    invokeMock.mockRejectedValueOnce(new Error("missing"));
    await render("moved/a.pdf");
    expect(title()).toBe("moved/a.pdf");
    await harness.renderContent(null);
    invokeMock.mockResolvedValueOnce({ title: "Moved", size: 2 });
    await render("moved/a.pdf");
    expect(title()).toBe("Moved");
    expect(invokeMock).toHaveBeenCalledTimes(4);
  } finally { await harness.close(); }
});

it("opens a named Dida image directly but waits for activation if its bytes are video", async () => {
  const harness = mediaHarness();
  invokeMock.mockReset();
  invokeMock.mockResolvedValue({ source: "local.mp4", mediaType: "video", mimeType: "video/mp4" });
  try {
    await harness.render("abcdef0123456789abcdef01/attachment.png", "dida365");
    expect(invokeMock.mock.calls.map(call => call[0])).toEqual(["local_markdown_image"]);
    expect(harness.host.querySelector(".preview-video-poster")).not.toBeNull();
    expect(harness.host.querySelector("video")).toBeNull();
  } finally { await harness.close(); }
});

it("does not issue a second image download after the image request fails", async () => {
  const harness = mediaHarness();
  invokeMock.mockReset();
  invokeMock.mockImplementation(async command => {
    if (command === "local_markdown_resource_info") return { title: "image.png", mimeType: "image/png", resourceType: "image" };
    if (command === "local_markdown_image") throw new Error("download interrupted");
    throw new Error(command);
  });
  try {
    await harness.render("https://r.craft.do/image");
    expect(invokeMock.mock.calls.filter(call => call[0] === "local_markdown_image")).toHaveLength(1);
    expect(harness.host.textContent).toContain("download interrupted");
  } finally { await harness.close(); }
});

it("does not start fallback downloading after leaving a failed metadata request", async () => {
  const harness = mediaHarness();
  let reject!: (reason: Error) => void;
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (command, args) => {
    if (command === "local_markdown_resource_info" && args.source === "https://r.craft.do/old") return new Promise((_, fail) => { reject = fail; });
    if (command === "local_markdown_resource_info") return { title: "video.mp4", mimeType: "video/mp4", resourceType: "video" };
    if (command === "local_markdown_image") return { source: "data:image/png;base64,aW1hZ2U=", mimeType: "image/png", mediaType: "image" };
    throw new Error(command);
  });
  try {
    await harness.render("https://r.craft.do/old");
    await harness.render("https://r.craft.do/current-video");
    await act(async () => { reject(new Error("metadata unavailable")); await Promise.resolve(); });
    expect(invokeMock.mock.calls.filter(call => call[0] === "local_markdown_image")).toHaveLength(0);
    expect(harness.host.querySelector(".preview-video-label")?.textContent).toBe("video.mp4");
  } finally { await harness.close(); }
});

it("uses one image fallback when current resource metadata is unavailable", async () => {
  const harness = mediaHarness();
  invokeMock.mockReset();
  invokeMock.mockImplementation(async command => {
    if (command === "local_markdown_resource_info") throw new Error("metadata unavailable");
    if (command === "local_markdown_image") return { source: "data:image/png;base64,aW1hZ2U=", mimeType: "image/png", mediaType: "image" };
    throw new Error(command);
  });
  try {
    await harness.render("https://r.craft.do/image");
    expect(invokeMock.mock.calls.filter(call => call[0] === "local_markdown_image")).toHaveLength(1);
    expect(harness.host.querySelector<HTMLImageElement>(".preview-image-zoom img")?.src).toBe("data:image/png;base64,aW1hZ2U=");
  } finally { await harness.close(); }
});

it("keeps a registered video on the play button when resource metadata fails", async () => {
  const harness = mediaHarness();
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (command, args) => {
    if (command === "local_markdown_resource_info") throw new Error("metadata unavailable");
    if (command === "local_markdown_image") {
      if (!args.allowVideo) throw new Error("VIDEO_REQUIRES_ACTIVATION");
      return { source: "video-local.mp4", mimeType: "video/mp4", mediaType: "video" };
    }
    throw new Error(command);
  });
  try {
    await harness.render("https://r.craft.do/video");
    expect(harness.host.querySelector("video.preview-video")).toBeNull();
    expect(harness.host.querySelector(".preview-video-poster")).not.toBeNull();
    const passive = invokeMock.mock.calls.filter(call => call[0] === "local_markdown_image");
    expect(passive).toHaveLength(1);
    expect(passive[0][1].allowVideo).not.toBe(true);
    await act(async () => harness.host.querySelector<HTMLButtonElement>(".preview-video-poster")!.click());
    const active = invokeMock.mock.calls.filter(call => call[0] === "local_markdown_image");
    expect(active).toHaveLength(2);
    expect(active[1][1].allowVideo).toBe(true);
    expect(harness.host.querySelector("video.preview-video")).not.toBeNull();
  } finally { await harness.close(); }
});

it("ignores a video activation that arrives after changing the resource", async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const originalObserver = globalThis.IntersectionObserver;
  class Observer {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(element: Element) { this.callback([{ target: element, isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
    disconnect() {}
  }
  globalThis.IntersectionObserver = Observer as unknown as typeof IntersectionObserver;
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  let finish!: (value: unknown) => void;
  invokeMock.mockReset(); invokeMock.mockImplementation(async (command, args) => {
    if (command === "local_markdown_resource_info") return { title: args.source, mimeType: "video/mp4", resourceType: "video" };
    if (command === "local_markdown_image") return new Promise(resolve => { finish = resolve; });
    throw new Error(command);
  });
  const render = async (src: string) => act(async () => root.render(<PreviewMarkdownMedia src={src} provider="obsidian" spaceId="library" documentId="note" />));
  try {
    await render("A.mp4");
    await act(async () => host.querySelector<HTMLButtonElement>(".preview-video-poster")!.click());
    await render("B.mp4");
    await act(async () => { finish({ source: "A-local.mp4", mimeType: "video/mp4", mediaType: "video" }); await Promise.resolve(); });
    expect(host.querySelector("video.preview-video")).toBeNull();
    expect(host.querySelector(".preview-video-label")?.textContent).toBe("B.mp4");
  } finally { await act(async () => root.unmount()); host.remove(); globalThis.IntersectionObserver = originalObserver; delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT; }
});
