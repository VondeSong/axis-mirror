export type AppIconId =
  | "iris"
  | "cobalt"
  | "apricot"
  | "celadon"
  | "orange"
  | "molan"
  | "zhuqi";

export type AppIconOption = {
  id: AppIconId;
  label: string;
  isDefault?: boolean;
  tileSrc: string;
  markSrc: string;
};

export const DEFAULT_APP_ICON: AppIconId = "iris";

export const APP_ICON_OPTIONS: readonly AppIconOption[] = [
  {
    id: "iris",
    label: "蓝紫磨砂",
    isDefault: true,
    tileSrc: "/icons/axis/iris-tile.png",
    markSrc: "/icons/axis/iris-mark.png",
  },
  {
    id: "cobalt",
    label: "鸢尾蓝",
    tileSrc: "/icons/axis/cobalt-tile.png",
    markSrc: "/icons/axis/cobalt-mark.png",
  },
  {
    id: "apricot",
    label: "杏橙柔光",
    tileSrc: "/icons/axis/apricot-tile.png",
    markSrc: "/icons/axis/apricot-mark.png",
  },
  {
    id: "celadon",
    label: "青瓷",
    tileSrc: "/icons/axis/celadon-tile.png",
    markSrc: "/icons/axis/celadon-mark.png",
  },
  {
    id: "orange",
    label: "暖橙",
    tileSrc: "/icons/axis/orange-tile.png",
    markSrc: "/icons/axis/orange-mark.png",
  },
  {
    id: "molan",
    label: "墨岚",
    tileSrc: "/icons/axis/molan-tile.png",
    markSrc: "/icons/axis/molan-mark.png",
  },
  {
    id: "zhuqi",
    label: "朱漆",
    tileSrc: "/icons/axis/zhuqi-tile.png",
    markSrc: "/icons/axis/zhuqi-mark.png",
  },
];

const VALID_APP_ICON_SET = new Set<string>(APP_ICON_OPTIONS.map((item) => item.id));

export function normalizeAppIcon(value: unknown): AppIconId {
  if (typeof value === "string" && VALID_APP_ICON_SET.has(value.trim())) {
    return value.trim() as AppIconId;
  }
  return DEFAULT_APP_ICON;
}

export function getAppIconOption(value?: string): AppIconOption {
  const id = normalizeAppIcon(value);
  return APP_ICON_OPTIONS.find((item) => item.id === id) ?? APP_ICON_OPTIONS[0];
}

export function syncDocumentAppIcon(value?: string): void {
  if (typeof document === "undefined") return;
  const option = getAppIconOption(value);
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    link.type = "image/png";
    document.head.appendChild(link);
  }
  if (link.getAttribute("href") !== option.markSrc) {
    link.setAttribute("href", option.markSrc);
  }
}
