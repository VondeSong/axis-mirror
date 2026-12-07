import {
  invoke } from "@tauri-apps/api/core";
import {
  Film,
  ImagePlus,
  LoaderCircle,
  Maximize2,
  Play,
  X,
} from "lucide-react";
import { CustomPageIcon as FileText } from "./CustomPageIcon";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ReactNode } from "react";
import type { Provider } from "./ProviderLabels";
import { formatFileSize } from "./FileFormatting";
import { isAxisAttachmentHref, nativeAxisAttachments } from "./AxisAttachmentSource";
import { fillAxisFileCard } from "./AxisAttachmentPresentation";
import { runtimeCapabilities } from "./RuntimePlatform";
import { LifecycleVideo } from "./LifecycleVideo";
import { useModalFocus } from "./useModalFocus";

type MarkdownMediaPreview = {
  source: string;
  mimeType: string;
  mediaType: "image" | "video";
};

type MarkdownResourceInfo = {
  title: string;
  mimeType: string;
  resourceType: "image" | "video" | "file";
  size?: number;
};

type ResourceLocation = { provider: Provider; spaceId: string; documentId: string; source: string };
export function isLocalEditorAttachment(provider: Provider, href?: string) {
  return runtimeCapabilities.localVault && provider === "obsidian" && !!href && isAxisAttachmentHref(href);
}
const pendingNoteReads = new Map<string, Promise<unknown>>();
async function withPreviewNote<T>(libraryId: string, documentId: string, active: () => boolean, action: () => Promise<T>) {
  try { return await action(); }
  catch (error) {
    if (String(error).replace(/^Error:\s*/, "") !== "请先打开这篇本地 Obsidian 笔记。") throw error;
    if (!active()) return;
    // A cold reading pane can show the indexed note before its first native snapshot.
    const key = JSON.stringify([libraryId, documentId]);
    let read = pendingNoteReads.get(key);
    if (!read) {
      read = invoke("load_preview_blocks", { libraryId, documentId, layoutVersion: 4, refreshCache: false })
        .finally(() => pendingNoteReads.delete(key));
      pendingNoteReads.set(key, read);
    }
    await read;
    if (active()) return action();
  }
}
function shareActiveResourceRead<T>(read: (location: ResourceLocation) => Promise<T>) {
  // Attachments can change independently of the Markdown. Share only an active read.
  const pending = new Map<string, Promise<T>>();
  return (location: ResourceLocation) => {
    const key = JSON.stringify([location.provider, location.spaceId, location.documentId, location.source]);
    const active = pending.get(key);
    if (active) return active;
    const request = read(location).finally(() => pending.delete(key));
    pending.set(key, request);
    return request;
  };
}

const readResourceInfo = shareActiveResourceRead(location => invoke<MarkdownResourceInfo>("local_markdown_resource_info", location));
const readPreviewImage = shareActiveResourceRead(location => invoke<MarkdownMediaPreview>("local_markdown_image", location));

function usePreviewNearViewport<T extends HTMLElement>() {
  const elementRef = useRef<T>(null);
  const [nearViewport, setNearViewport] = useState(false);
  useEffect(() => {
    const element = elementRef.current;
    if (!element || nearViewport) return;
    const root = element.closest(".preview-library-scroll") ?? element.closest(".preview-content");
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNearViewport(true);
          observer.disconnect();
        }
      },
      { root, rootMargin: "320px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [nearViewport]);
  return [elementRef, nearViewport] as const;
}

export function PreviewMarkdownMedia({
  src,
  alt,
  provider,
  spaceId,
  documentId,
  collectionKey,
  poster,
}: {
  src?: string;
  alt?: string;
  provider: Provider;
  spaceId: string;
  documentId: string;
  collectionKey?: string;
  poster?: string;
}) {
  const [viewportRef, nearViewport] = usePreviewNearViewport<HTMLSpanElement>();
  const [info, setInfo] = useState<MarkdownResourceInfo | undefined>();
  const [media, setMedia] = useState<MarkdownMediaPreview | undefined>(
    src?.startsWith("data:") ? { source: src, mimeType: "image/png", mediaType: "image" } : undefined,
  );
  const [videoCover,setVideoCover]=useState<string>();
  const [posterSource,setPosterSource]=useState<string>();
  const [videoActivated, setVideoActivated] = useState(false);
  const [videoLoading, setVideoLoading] = useState(false);
  const [imageExpanded, setImageExpanded] = useState(false);
  const [failed, setFailed] = useState("");
  const [retry, setRetry] = useState(0);
  const managed = !collectionKey && isLocalEditorAttachment(provider, src);
  const videoGeneration = useRef(0);
  const imageModalRef = useRef<HTMLDivElement>(null);
  useModalFocus({ active: imageExpanded, containerRef: imageModalRef, onDismiss: () => setImageExpanded(false) });

  useEffect(()=>{
    let cancelled=false;setPosterSource(undefined);
    if(nearViewport&&collectionKey&&poster)void invoke<MarkdownMediaPreview>("collection_media_preview",{key:collectionKey,url:poster}).then(value=>{if(!cancelled&&value.mediaType==="image")setPosterSource(value.source);}).catch(()=>{});
    return()=>{cancelled=true;};
  },[nearViewport,collectionKey,poster]);

  useEffect(() => {
    videoGeneration.current++;
    if (!nearViewport) return;
    let cancelled = false;
    const cancel = () => { cancelled = true; videoGeneration.current++; };
    setFailed("");
    setVideoCover(undefined);
    setInfo(undefined);
    setVideoActivated(false);
    setVideoLoading(false);
    setImageExpanded(false);
    if (!src || src.startsWith("data:")) {
      setMedia(src ? { source: src, mimeType: "image/png", mediaType: "image" } : undefined);
      return cancel;
    }
    setMedia(undefined);
    if (!collectionKey && isLocalEditorAttachment(provider, src)) {
      let objectUrl: string | undefined;
      void withPreviewNote(spaceId, documentId, () => !cancelled,
        () => nativeAxisAttachments.readImage({ libraryId: spaceId, documentId }, src)).then(blob => {
        if (cancelled || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setMedia({ source: objectUrl, mimeType: blob.type, mediaType: "image" });
      }).catch(reason => { if (!cancelled) setFailed(String(reason)); });
      return () => { cancel(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
    }
    if (collectionKey) {
      void invoke<MarkdownMediaPreview>("collection_media_preview", {key: collectionKey, url: src})
        .then(value => {
          if (cancelled) return;
          setInfo({ title: "播放视频", mimeType: value.mimeType, resourceType: value.mediaType });
          if (value.mediaType === "image") setMedia(value); else setVideoCover(value.source);
        }).catch(reason => { if (!cancelled) setFailed(String(reason)); });
      return cancel;
    }
    const arguments_ = {
      provider,
      spaceId,
      documentId,
      source: src,
    };
    // The image command already validates the attachment and rejects passive video reads.
    const didaImage = provider === "dida365" && /^[a-f\d]{24}\/[^/]+\.(?:png|jpe?g|gif|webp|bmp|avif)(?:[?#].*)?$/i.test(src);
    // Feishu's metadata command only validates the media token; the image command validates it too.
    const metadata = didaImage || provider === "feishu" ? Promise.resolve(undefined) :
      readResourceInfo(arguments_).catch(() => undefined);
    void metadata
      .then((resolvedInfo) => {
        if (cancelled) return;
        if (resolvedInfo) setInfo(resolvedInfo);
        if (resolvedInfo?.resourceType === "video") return;
        return readPreviewImage(arguments_)
          .then((resolvedMedia) => {
            if (cancelled) return;
            if (resolvedMedia.mediaType === "video") {
              setInfo({ title: alt || "播放视频", mimeType: resolvedMedia.mimeType, resourceType: "video" });
            } else setMedia(resolvedMedia);
          });
      }).catch((reason) => {
      if (cancelled) return;
      if (String(reason).includes("VIDEO_REQUIRES_ACTIVATION")) {
        setInfo({ title: alt || "播放视频", mimeType: "video/mp4", resourceType: "video" });
        return;
      }
      if (/^https?:\/\//i.test(src) && provider === "obsidian") {
        setMedia({ source: src, mimeType: "image/*", mediaType: "image" });
      } else {
        setFailed(String(reason).replace(/^Error:\s*/, "") || "媒体暂时无法加载");
      }
    });
    return cancel;
  }, [collectionKey, documentId, nearViewport, provider, spaceId, src, retry]);

  const activateVideo = () => {
    if (!src || videoActivated || videoLoading) return;
    const generation = videoGeneration.current;
    setVideoActivated(true);
    setVideoLoading(true);
    void (collectionKey
      ? invoke<MarkdownMediaPreview>("collection_media_preview", {key: collectionKey, url: src})
      : invoke<MarkdownMediaPreview>("local_markdown_image", {provider, spaceId, documentId, source: src, allowVideo: true})
    ).then(value => { if (videoGeneration.current === generation) setMedia(value); }).catch((reason) => {
      if (videoGeneration.current !== generation) return;
      setVideoActivated(false);
      setFailed(String(reason).replace(/^Error:\s*/, "") || "媒体暂时无法加载");
    }).finally(() => { if (videoGeneration.current === generation) setVideoLoading(false); });
  };

  if (!nearViewport) {
    return <span ref={viewportRef} className={managed ? "axis-attachment-canvas" : "preview-media-deferred"}>
      <ImagePlus size={18} />
      滚动到此处加载媒体
    </span>;
  }
  if (failed && managed) return <span className="axis-markdown-attachment">
    <span className="axis-attachment-canvas">{failed}</span>
    <button type="button" className="axis-attachment-retry" onClick={() => setRetry(n => n + 1)}>重试预览</button>
  </span>;
  if (failed) return <span className="preview-image-error">{posterSource?<img src={posterSource} alt="视频封面" style={{maxWidth:"100%",borderRadius:8}}/>:<ImagePlus size={16} />}<span>{failed}</span></span>;
  if (info?.resourceType === "video" && !media) {
    return <button type="button" className="preview-video-poster" onClick={activateVideo}>
      <span className="preview-video-cover" style={posterSource||videoCover?{position:"absolute",inset:0,opacity:1,transform:"none"}:undefined}>{posterSource?<img src={posterSource} alt="" style={{width:"100%",height:"100%",objectFit:"cover"}}/>:videoCover?<LifecycleVideo src={`${videoCover}#t=0.1`} muted playsInline preload="metadata" aria-hidden="true" style={{width:"100%",height:"100%",objectFit:"cover"}}/>:<Film size={34} />}</span>
      <span className={`preview-video-play${videoLoading ? " loading" : ""}`}>
        {videoLoading ? <LoaderCircle className="spin" size={24} /> : <Play size={22} fill="currentColor" />}
      </span>
      <span className="preview-video-label">{videoLoading ? "正在准备视频…" : alt || info.title || "播放视频"}</span>
    </button>;
  }
  if (!media) return <span className={managed ? "axis-attachment-canvas" : "preview-image-loading"}><LoaderCircle className="spin" size={16} />正在读取媒体…</span>;
  if (media.mediaType === "video") {
    return <LifecycleVideo key={media.source} className="preview-video" controls autoPlay preload="metadata" onError={() => setFailed("视频文件无法播放")}>
      <source src={media.source} type={media.mimeType} />
      当前系统无法播放此视频。
    </LifecycleVideo>;
  }
  const lightbox = imageExpanded && <div ref={imageModalRef} tabIndex={-1} className="preview-image-lightbox" role="dialog" aria-modal="true" aria-label={alt || "图片预览"} onMouseDown={(event) => {
      if (event.target === event.currentTarget) setImageExpanded(false);
    }}>
      <button type="button" className="preview-image-lightbox-close" onClick={() => setImageExpanded(false)} aria-label="关闭图片预览"><X size={22} /></button>
      <img src={media.source} alt={alt || "图片"} />
      {alt && <p>{alt}</p>}
    </div>;
  return <>
    <button type="button" className={managed ? "preview-image-zoom axis-attachment-canvas" : "preview-image-zoom"} onClick={() => setImageExpanded(true)} title="查看大图">
      <img src={media.source} alt={alt || "图片"} loading="lazy" decoding="async" onError={() => setFailed("图片数据无法解码")} />
      <span><Maximize2 size={15} />查看大图</span>
    </button>
    {managed && lightbox ? createPortal(lightbox, document.body) : lightbox}
  </>;
}

export const ATTACHMENT_EXTENSIONS = new Set([
  "xlsx", "xls", "docx", "doc", "pptx", "ppt", "pdf", "md", "txt", "log", "zip",
  "mp4", "m4v", "mov", "webm", "mp3", "m4a", "wav", "ogg",
]);

export function markdownNodeText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(markdownNodeText).join("");
  if (node && typeof node === "object" && "props" in node) {
    return markdownNodeText((node as { props?: { children?: ReactNode } }).props?.children);
  }
  return "";
}

export function attachmentExtension(value: string): string {
  const raw = value.split(/[?#]/)[0] ?? "";
  let clean = raw;
  try {
    clean = decodeURIComponent(raw);
  } catch {
    // Keep the original label when a file name contains a stray percent sign.
  }
  clean = clean.trim();
  return clean.match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toLowerCase() ?? "";
}

function AxisFileDetails({ label, size }: { label: string; size?: number }) {
  const content = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (content.current) fillAxisFileCard(content.current, label)(size);
  }, [label, size]);
  return <span ref={content} className="axis-attachment-file-content" />;
}

export function PreviewAttachmentLink({
  href,
  label,
  provider,
  spaceId,
  documentId,
  onOpen,
}: {
  href: string;
  label: string;
  provider: Provider;
  spaceId: string;
  documentId: string;
  onOpen: (href?: string) => void;
}) {
  const [viewportRef, nearViewport] = usePreviewNearViewport<HTMLAnchorElement>();
  const [info, setInfo] = useState<MarkdownResourceInfo | undefined>();
  const [openError, setOpenError] = useState("");
  const openGeneration = useRef(0);
  const managed = isLocalEditorAttachment(provider, href);
  useLayoutEffect(() => () => { openGeneration.current++; }, [provider, spaceId, documentId, href]);
  useEffect(() => {
    if (!nearViewport) return;
    let cancelled = false;
    setInfo(undefined);
    setOpenError("");
    const info = managed ? withPreviewNote(spaceId, documentId, () => !cancelled,
      () => nativeAxisAttachments.statFile({ libraryId: spaceId, documentId }, href))
      .then(stat => stat && ({ title: label, mimeType: "", resourceType: "file" as const, size: stat.size })) : readResourceInfo({
      provider,
      spaceId,
      documentId,
      source: href,
    });
    void info.then((value) => {
      if (!cancelled) setInfo(value);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [documentId, href, label, managed, nearViewport, provider, spaceId]);
  const title = managed ? label : info?.title || label;
  const extension = attachmentExtension(title) || attachmentExtension(label) || "file";
  const typeLabel = extension === "md" || extension === "txt" || extension === "log"
    ? "Text File"
    : `${extension.toUpperCase()} ${extension === "pdf" ? "Document" : "File"}`;
  return <a
    ref={viewportRef}
    className={managed ? "axis-attachment-card" : "preview-attachment-card"}
    title={managed ? "打开 " + label : undefined}
    href={href}
    onClick={(event) => {
      event.preventDefault();
      setOpenError("");
      if (provider === "craft") {
        void invoke<boolean>("open_craft_attachment", { spaceId, documentId, source: href })
          .then(opened => { if (!opened) onOpen(href); })
          .catch(reason => setOpenError(String(reason)));
      } else if (managed) {
        const generation = ++openGeneration.current;
        const active = () => generation === openGeneration.current;
        void withPreviewNote(spaceId, documentId, active,
          () => nativeAxisAttachments.openFile({ libraryId: spaceId, documentId }, href))
          .catch(reason => { if (active()) setOpenError(String(reason)); });
      } else onOpen(href);
    }}
  >
    {managed ? <><AxisFileDetails label={label} size={info?.size} />{openError && <span role="alert">{openError}</span>}</> : <><span className="preview-file-icon" data-extension={extension}>
      <FileText size={37} strokeWidth={1.35} />
      <small>{extension.toUpperCase()}</small>
    </span>
    <span className="preview-file-details">
      <strong>{title}</strong>
      <span>{typeLabel}</span>
      {info?.size !== undefined && <span>{formatFileSize(info.size)}</span>}
      {openError && <span role="alert">{openError}</span>}
    </span></>}
  </a>;
}
