import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Database,
  HardDrive,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ComponentType, ReactNode } from "react";
import { getAppIconOption, type AppIconId } from "./AppIcons";
import { useOperationStatus } from "./useOperationStatus";
import type { MobileSettingsPage } from "./useMobileOverlayHistory";
import "./MobileSettings.css";
import "./SyncHealthCenter.css";

export type CanonicalSettingsCategory = "general" | "libraries" | "cloud" | "ai" | "index" | "logs";
export type SettingsCategory = CanonicalSettingsCategory | "display" | "behavior" | "codex" | "mcp";

export function normalizeSettingsCategory(category: SettingsCategory): CanonicalSettingsCategory {
  if (category === "display" || category === "behavior") return "general";
  if (category === "codex" || category === "mcp") return "ai";
  return category;
}

export type SettingsDialogProps = {
  mobile?: boolean;
  mobilePage?: MobileSettingsPage | null;
  mobileLibraryTitle?: string;
  onOpenMobilePage?: (page: MobileSettingsPage) => void;
  externalModalOpen?: boolean;
  appIcon?: AppIconId;
  appVersion?: string;
  librariesHasIssue?: boolean;
  cloudStatusTone?: "ok" | "warn" | "idle";
  logsIssueCount?: number;
  canClose: boolean;
  category: SettingsCategory;
  children: ReactNode;
  onCategoryChange: (category: SettingsCategory) => void;
  onClose: () => void;
};

type SettingsCategoryMeta = {
  value: CanonicalSettingsCategory;
  label: string;
  desc: string;
  Icon: ComponentType<{ size?: number; className?: string }>;
  sepAfter?: boolean;
};

const MOBILE_SETTINGS_COPY: Record<string, [string, string]> = {
  libraries: ["资料库", "来源连接与同步频率"],
  cloud: ["云同步", "速记、阅读与闪卡"],
  general: ["通用与外观", "页面外观、阅读和操作偏好"],
  display: ["外观与阅读", "页面底色、字号与阅读偏好"],
  behavior: ["操作", "调整手机上的操作方式"],
  index: ["数据管理", "本机数据、缓存与备份"],
  logs: ["活动与日志", "查看同步记录和异常"],
};
const MOBILE_SETTINGS_PREFERENCES = ["general", "display", "behavior"];

const SETTINGS_CATEGORIES: SettingsCategoryMeta[] = [
  {
    value: "general",
    label: "通用与外观",
    desc: "调整界面外观、阅读排版、全局快捷键、窗口行为与原文打开方式",
    Icon: SlidersHorizontal,
  },
  {
    value: "libraries",
    label: "资料库与来源",
    desc: "管理全部知识资料库与阅读采集源，以及默认同步频率和识别策略",
    Icon: Database,
  },
  {
    value: "cloud",
    label: "跨设备云同步",
    desc: "通过阿里云 OSS 在多台设备间同步闪卡、阅读、速记与技能",
    Icon: Cloud,
  },
  {
    value: "ai",
    label: "AI 与扩展",
    desc: "管理多模型提供方、规则记忆入口及双向 MCP 工具接口",
    Icon: Sparkles,
  },
  {
    value: "index",
    label: "数据与备份",
    desc: "查看本地空间占用、清理缓存副本、整库备份换机与索引诊断",
    Icon: HardDrive,
    sepAfter: true,
  },
  {
    value: "logs",
    label: "活动与日志",
    desc: "查看资料库拉取与跨设备云同步健康状态、待处理异常重试、已跳过存档与诊断复制",
    Icon: Activity,
  },
];

type SettingsSearchEntry = {
  category: CanonicalSettingsCategory;
  title: string;
  desc: string;
  keywords: string;
};

const SETTINGS_SEARCH_INDEX: SettingsSearchEntry[] = [
  {
    category: "general",
    title: "应用图标款式（蓝紫磨砂等七款）",
    desc: "切换内置七款 axis 图标（蓝紫磨砂、鸢尾蓝、杏橙柔光、青瓷、暖橙、墨岚、朱漆）",
    keywords: "应用图标 图标更换 蓝紫磨砂 鸢尾蓝 杏橙柔光 青瓷 暖橙 墨岚 朱漆 axis icon",
  },
  {
    category: "general",
    title: "桌面左侧边栏、字号与阅读排版",
    desc: "开关侧边栏、任务状态样式、界面与列表字号、最近文档分组与预览正文比例",
    keywords: "侧边栏 任务 状态 图标 样式 字号 字体 界面 列表 预览 正文 加粗 排版 密度 缩放 font size 最近 分组",
  },
  {
    category: "general",
    title: "全局快捷键、托盘行为、扩词搜索与 CraftBridge 原文打开",
    desc: "录制唤醒快捷键、开机自启动与托盘隐藏、搜索建议、回车轻量扩词搜索及 Craft 原文定位方式",
    keywords: "快捷键 唤醒 shortcut hotkey 开机 自启动 托盘 隐藏 失焦 搜索 历史 扩词 轻量扩词 语义 路线 craft bridge 原文 打开 定位 滴答 排除 复核",
  },
  {
    category: "libraries",
    title: "已接入资料库、图标裁剪与排除目录",
    desc: "Craft、Obsidian、飞书、滴答清单状态、同步、改名、图标与 Obsidian 导出",
    keywords: "资料库 craft obsidian 飞书 滴答 图标 裁剪 改名 排除 监听 同步 导出 vault",
  },
  {
    category: "libraries",
    title: "添加或重新连接资料库",
    desc: "接入新的 Craft 空间、Obsidian 仓库、飞书文档/多维表格与滴答清单",
    keywords: "添加 连接 craft obsidian 飞书 多维表格 bitable 滴答 清单 mcp api",
  },
  {
    category: "libraries",
    title: "滴答来源清理",
    desc: "查看删前校验条件，管理「稍后读」归档后的原文删除策略",
    keywords: "阅读 采集 滴答 稍后读 自动删除 原内容 来源清理",
  },
  {
    category: "libraries",
    title: "单库自动同步计划与内容策略",
    desc: "设置单个资料库的同步频率、暂停/恢复同步与附件识别规则",
    keywords: "自动同步 频率 间隔 暂停 恢复 策略 ocr pdf 附件",
  },
  {
    category: "cloud",
    title: "跨设备云同步与阿里云 OSS 连接",
    desc: "配置云空间连接、立即同步、同步模式、凭据更新与空间迁移",
    keywords: "云同步 oss 阿里云 连接 凭据 bucket 立即同步 暂停 迁移",
  },
  {
    category: "cloud",
    title: "跨设备同步内容与附件策略",
    desc: "按模块开关闪卡、阅读、速记与技能同步，配置图片/视频/PDF 附件规则",
    keywords: "同步内容 附件 策略 图片 视频 pdf 流量 wifi 闪卡 阅读 速记 技能",
  },
  {
    category: "cloud",
    title: "同步设备管理与云端修复整理",
    desc: "管理已接入设备、检查点清理与云端历史整理",
    keywords: "设备 退休 恢复 检查点 清理 修复 诊断",
  },
  {
    category: "ai",
    title: "模型提供方、Codex 账号与默认推理设置",
    desc: "登录或切换 Codex 多账号、配置 DeepSeek 密钥、默认对话模型与推理强度",
    keywords: "codex 账号 模型 提供方 deepseek api key 密钥 登录 额度 默认 推理 强度 并发 后台",
  },
  {
    category: "ai",
    title: "共享记忆与工具授权",
    desc: "管理新对话的共享记忆、规则和外部工具入口",
    keywords: "共享记忆 规则 Playwright 独立浏览器 context7",
  },
  {
    category: "ai",
    title: "Hub 本地 MCP 服务与外部客户端注册",
    desc: "复制 STDIO 启动器路径并注册到 Codex、Claude 等外部 AI 工具",
    keywords: "mcp stdio 启动器 客户端 路径 注册 外部 工具 claude",
  },
  {
    category: "index",
    title: "Hub 数据目录、整库备份与换电脑迁移",
    desc: "查看数据路径、更改便携/自定义存储位置、备份恢复与换机授权副本",
    keywords: "数据目录 位置 迁移 便携 文件夹 空间 storage 备份 恢复 换电脑 加密 授权 导出 导入",
  },
  {
    category: "index",
    title: "本机阅读附件缓存与固定离线",
    desc: "预览可释放的缓存并查看固定保留的附件",
    keywords: "本机 阅读 附件 缓存 清理 空间 固定 离线",
  },
  {
    category: "index",
    title: "全局下载与识别策略（OCR / PDF）及索引清理",
    desc: "配置默认图片 OCR / PDF 提取规则、重新排队失败 OCR 与清理维护索引",
    keywords: "ocr pdf 识别 下载 内容策略 索引 维护 缓存 清理",
  },
  {
    category: "logs",
    title: "同步健康中心、待处理异常与已跳过存档",
    desc: "集中查看并单条重试/跳过 OCR 与下载失败项、阅读副本异常、各库同步明细与诊断复制",
    keywords: "活动 日志 同步记录 健康 异常 失败 重试 跳过 存档 诊断 下载 ocr 副本",
  },
];

export function SettingsDialog({
  mobile = false,
  mobilePage = null,
  mobileLibraryTitle,
  onOpenMobilePage,
  externalModalOpen = false,
  appIcon = "iris",
  appVersion = "v0.16.396",
  librariesHasIssue = false,
  cloudStatusTone = "idle",
  logsIssueCount = 0,
  canClose,
  category,
  children,
  onCategoryChange,
  onClose,
}: SettingsDialogProps) {
  const activeCategory = normalizeSettingsCategory(category);
  const activeAppIcon = getAppIconOption(appIcon);
  const { operationStatus } = useOperationStatus();
  const [searchQuery, setSearchQuery] = useState("");
  const categories = SETTINGS_CATEGORIES.filter(({ value }) => !mobile || value !== "ai");
  const activeMeta = SETTINGS_CATEGORIES.find(({ value }) => value === activeCategory) ?? SETTINGS_CATEGORIES[0];
  const trimmedSearch = mobile ? "" : searchQuery.trim();
  const searchMatches = useMemo(() => {
    if (!trimmedSearch) return [];
    const tokens = trimmedSearch.toLowerCase().split(/\s+/).filter(Boolean);
    return SETTINGS_SEARCH_INDEX.filter((entry) => {
      const catLabel = SETTINGS_CATEGORIES.find((item) => item.value === entry.category)?.label ?? "";
      const haystack = `${entry.title} ${entry.desc} ${entry.keywords} ${catLabel}`.toLowerCase();
      return tokens.every((token) => haystack.includes(token));
    });
  }, [trimmedSearch]);

  const overlayRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const canCloseRef = useRef(canClose);
  const onCloseRef = useRef(onClose);
  const externalModalOpenRef = useRef(externalModalOpen);
  const searchQueryRef = useRef(searchQuery);

  useLayoutEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [activeCategory, trimmedSearch]);

  useEffect(() => {
    canCloseRef.current = canClose;
    onCloseRef.current = onClose;
    externalModalOpenRef.current = externalModalOpen;
    searchQueryRef.current = searchQuery;
  }, [canClose, onClose, externalModalOpen, searchQuery]);

  useEffect(() => {
    const dialog = dialogRef.current;
    const overlay = overlayRef.current;
    if (!dialog || !overlay) return;

    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const siblings = Array.from(overlay.parentElement?.children ?? []).filter(
      (element): element is HTMLElement => element instanceof HTMLElement && element !== overlay,
    );
    const siblingState = siblings.map((element) => ({
      element,
      inert: element.inert,
      ariaHidden: element.getAttribute("aria-hidden"),
    }));
    siblings.forEach((element) => {
      element.inert = true;
      element.setAttribute("aria-hidden", "true");
    });

    const focusableSelector = [
      "button:not([disabled])",
      "[href]",
      "input:not([disabled])",
      "select:not([disabled])",
      "textarea:not([disabled])",
      "summary",
      "[tabindex]:not([tabindex='-1'])",
    ].join(",");
    const focusDialog = () => dialog.focus({ preventScroll: true });
    const handleFocusIn = (event: FocusEvent) => {
      if (externalModalOpenRef.current) return;
      if (!dialog.contains(event.target as Node)) focusDialog();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (externalModalOpenRef.current) return;
      if (event.key === "Escape") {
        if (searchQueryRef.current.trim()) {
          event.preventDefault();
          setSearchQuery("");
          return;
        }
        if (canCloseRef.current) {
          event.preventDefault();
          onCloseRef.current();
        }
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector))
        .filter((element) => {
          for (let ancestor: HTMLElement | null = element; ancestor; ancestor = ancestor.parentElement) {
            if (ancestor.hidden || ancestor.getAttribute("aria-hidden") === "true") return false;
            const style = window.getComputedStyle(ancestor);
            if (style.display === "none" || style.visibility === "hidden") return false;
            if (ancestor.tagName === "DETAILS" && !ancestor.hasAttribute("open")
              && !ancestor.querySelector(":scope > summary")?.contains(element)) return false;
          }
          return true;
        });
      if (!focusable.length) {
        event.preventDefault();
        focusDialog();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    focusDialog();
    document.addEventListener("focusin", handleFocusIn);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("focusin", handleFocusIn);
      document.removeEventListener("keydown", handleKeyDown);
      siblingState.forEach(({ element, inert, ariaHidden }) => {
        element.inert = inert;
        if (ariaHidden === null) element.removeAttribute("aria-hidden");
        else element.setAttribute("aria-hidden", ariaHidden);
      });
      previouslyFocused?.focus({ preventScroll: true });
    };
  }, []);

  if (mobile) {
    const mobileTitle = mobilePage?.library?.kind === "connect" ? "添加或重新连接资料库"
      : mobilePage ? mobileLibraryTitle || MOBILE_SETTINGS_COPY[activeCategory]?.[0] || activeMeta.label
      : "设置";
    const mobileGroups = [
      ["数据", categories.filter(({ value }) => !MOBILE_SETTINGS_PREFERENCES.includes(value))],
      ["偏好", categories.filter(({ value }) => MOBILE_SETTINGS_PREFERENCES.includes(value))],
    ] as const;
    return (
      <div ref={overlayRef} className="connection-overlay settings-overlay">
        <section
          ref={dialogRef}
          className="connection-card space-settings mobile-settings-shell"
          data-category={activeCategory}
          role="dialog"
          aria-modal="true"
          aria-labelledby="settings-dialog-title"
          tabIndex={-1}
        >
          <header className="mobile-settings-bar">
            <button className={mobilePage ? undefined : "mobile-settings-close"} type="button" onClick={onClose} disabled={!canClose} aria-label={mobilePage ? "返回" : "关闭"}>
              {mobilePage ? <ChevronLeft size={22} aria-hidden="true" /> : <X size={18} aria-hidden="true" />}
            </button>
            <h2 id="settings-dialog-title">{mobileTitle}</h2>
          </header>
          {mobilePage ? (
            <div ref={contentRef} key={mobileTitle} className="settings-detail mobile-settings-scroll" role="region" aria-label={mobileTitle} tabIndex={0}>
              {children}
            </div>
          ) : (
            <nav className="mobile-settings-scroll" aria-label="设置分类">
              {mobileGroups.map(([name, group]) => group.length > 0 && (
                <section key={name} className="mobile-settings-section" aria-label={name}>
                  <h3>{name}</h3>
                  <div className="mobile-settings-group">
                    {group.map(({ value, label, desc, Icon }) => {
                      const [title, description] = MOBILE_SETTINGS_COPY[value] ?? [label, desc];
                      return <button type="button" key={value} className="mobile-settings-row" data-settings-category={value} onClick={() => onOpenMobilePage?.({ category: value })}>
                        <span className="mobile-settings-row-icon"><Icon size={17} aria-hidden="true" /></span>
                        <span className="mobile-settings-row-copy"><strong>{title}</strong><small>{description}</small></span>
                        <ChevronRight size={16} aria-hidden="true" />
                      </button>;
                    })}
                  </div>
                </section>
              ))}
            </nav>
          )}
          <footer className={`settings-operation-status${operationStatus ? ` ${operationStatus.tone}` : ""}`} role={operationStatus?.tone === "error" ? "alert" : "status"} aria-label="操作状态">
            {operationStatus && <span title={operationStatus.text}>{operationStatus.text}</span>}
          </footer>
        </section>
      </div>
    );
  }

  return (
    <div ref={overlayRef} className="connection-overlay settings-overlay">
      <section
        ref={dialogRef}
        className="connection-card space-settings settings-desktop-shell"
        data-category={activeCategory}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-dialog-title"
        tabIndex={-1}
      >
        <button className="modal-close" onClick={onClose} disabled={!canClose} aria-label="关闭"><X size={17} /></button>
        <div className="settings-layout settings-desktop-layout">
          <aside className="settings-sidebar">
            <div className="settings-brand">
              <img className="hub-mark" src={activeAppIcon.markSrc} alt="" />
              <h2 id="settings-dialog-title">axis 设置</h2>
            </div>
            <div className="settings-search-box">
              <Search size={13} aria-hidden="true" />
              <input
                type="text"
                aria-label="搜索设置"
                placeholder="搜索设置…"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
              />
              {searchQuery && (
                <button
                  type="button"
                  className="settings-search-clear"
                  aria-label="清除设置搜索"
                  onClick={() => setSearchQuery("")}
                >
                  <X size={12} />
                </button>
              )}
            </div>
            <nav className="settings-category-tabs" aria-label="设置分类">
              {categories.map(({ value, label, Icon, sepAfter }) => (
                <div key={value} className="settings-nav-item-wrap">
                  <button
                    type="button"
                    className={!trimmedSearch && activeCategory === value ? "active" : ""}
                    aria-current={!trimmedSearch && activeCategory === value ? "page" : undefined}
                    onClick={() => {
                      setSearchQuery("");
                      onCategoryChange(value);
                    }}
                  >
                    <Icon size={15} className="settings-nav-ico" />
                    <span>{label}</span>
                    {value === "libraries" && librariesHasIssue && (
                      <i className="settings-nav-dot is-warn" title="有资料库同步待处理" aria-hidden="true" />
                    )}
                    {value === "cloud" && cloudStatusTone !== "idle" && (
                      <i
                        className={`settings-nav-dot ${cloudStatusTone === "ok" ? "is-ok" : "is-warn"}`}
                        title={cloudStatusTone === "ok" ? "云同步已连接" : "云同步已暂停或待处理"}
                        aria-hidden="true"
                      />
                    )}
                    {value === "logs" && logsIssueCount > 0 && (
                      <span className="settings-nav-count" title={`${logsIssueCount} 项同步异常待处理`}>
                        {logsIssueCount}
                      </span>
                    )}
                  </button>
                  {sepAfter && <div className="settings-nav-sep" role="separator" />}
                </div>
              ))}
            </nav>
            <div className="settings-sidebar-footer">
              <span>axis {appVersion}</span>
              <span className="settings-sidebar-saved">实时保存</span>
            </div>
          </aside>
          <div className="settings-main">
            <header className="settings-pane-header">
              <div className="settings-pane-heading">
                <h3 className="settings-pane-title">{trimmedSearch ? "搜索设置" : activeMeta.label}</h3>
                <p className="settings-pane-desc">
                  {trimmedSearch
                    ? `找到 ${searchMatches.length} 项相关设置，点击直达对应分类`
                    : activeMeta.desc}
                </p>
              </div>
            </header>
            <div
              ref={contentRef}
              className={`settings-detail${trimmedSearch ? " settings-searching" : ""}`}
              role="region"
              aria-label={trimmedSearch ? "搜索设置" : activeMeta.label}
              tabIndex={0}
            >
              {trimmedSearch && (
                <div className="settings-search-results" role="list" aria-label="设置搜索结果">
                  {searchMatches.length > 0 ? searchMatches.map((entry) => {
                    const cat = SETTINGS_CATEGORIES.find((item) => item.value === entry.category)!;
                    return (
                      <button
                        key={`${entry.category}:${entry.title}`}
                        type="button"
                        className="settings-search-hit"
                        onClick={() => {
                          setSearchQuery("");
                          onCategoryChange(entry.category);
                        }}
                      >
                        <span className="settings-search-hit-body">
                          <strong>{entry.title}</strong>
                          <small>{entry.desc}</small>
                        </span>
                        <span className="settings-search-hit-cat">{cat.label}<ChevronRight size={13} /></span>
                      </button>
                    );
                  }) : (
                    <div className="settings-search-empty">
                      <p>未找到与“{trimmedSearch}”匹配的设置项</p>
                      <button type="button" onClick={() => setSearchQuery("")}>清除搜索</button>
                    </div>
                  )}
                </div>
              )}
              <div className="settings-detail-inner" hidden={Boolean(trimmedSearch) && !externalModalOpen}>
                {children}
              </div>
            </div>
            <footer className={`settings-operation-status${operationStatus ? ` ${operationStatus.tone}` : ""}`} role={operationStatus?.tone === "error" ? "alert" : "status"} aria-label="操作状态">
              {operationStatus && <span title={operationStatus.text}>{operationStatus.text}</span>}
            </footer>
          </div>
        </div>
      </section>
    </div>
  );
}
