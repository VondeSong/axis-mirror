import { MobileHarvestDecision, localHarvestKey, localHarvestReceipts, type HarvestDraft } from "./MobileHarvestDecision";
import { mobileTasks } from "./MobileInsightTasks";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { runtimeCapabilities } from "./RuntimePlatform";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Hourglass,
  Link2,
  Loader2,
  RefreshCw,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import type { QuickJournalItem } from "./JournalRecords";
import type { LibrarySummary, SearchResult } from "./SearchTypes";
import type { UnifiedTask } from "./TaskWorkspacePresentation";
import { normalizeResults } from "./SearchResultNormalization";
import { codexSelectionLabel, openCodexSuiteSettings, useCodexSuite } from "./CodexSuite";
import {
  clueFingerprint,
  documentMaterial,
  extractClues,
  extractExplicitClues,
  harvestUnits,
  isModelUnavailableError,
  isReferenceMaterial,
  journalMaterial,
  matchExisting,
  native,
  nextMonday,
  parseWaitFromText,
  shiftDay,
  todayKey,
  type Clue,
  type HarvestInputUnit,
} from "./ActionEvidence";
import {
  HARVEST_RULE_VERSION,
  defaultHarvestSourcePrefs,
  emptyHarvestCache,
  emptyMeta,
  identity,
  pruneHarvestCache,
  read,
  resolveHarvestDocLibraryIds,
  write,
  type ActionMeta,
  type Decision,
  type HarvestClueItem,
  type HarvestMemoryAudit,
  type HarvestSourcePrefs,
  type HarvestUnitCache,
  type HarvestUnitRecord,
  type Wait,
} from "./ActionState";
import { Materials } from "./ActionMaterials";
import { collectHarvestTasks, findHarvestCandidates } from "./HarvestTaskCandidates";
import { ActionMemoryDialog } from "./ActionMemoryDialog";
import { sourceNoteStatus, type TaskNoteAction } from "./TaskPlanningSource";

type AdoptionOptions = Pick<Decision, "projectId" | "priority">;
type DecisionMap = Record<string, Decision>;
type AdoptionMode = "backlog" | "today" | "wait";
type Receipt = { state: string; task?: UnifiedTask; error?: string; sourceId?: string };
type AiStatus = "idle" | "scanning" | "deferred" | "ready" | "degraded";
type MemoryProjectSummary = { id: string; name: string };
type MemoryEntrySummary = { projectId: string; title: string; body: string };
type RawHarvestDoc = SearchResult & {
  unitId: string;
  contentHash: string;
  sectionHeading?: string;
  prevHeading?: string;
  nextHeading?: string;
  chunkIndex?: number;
  totalChunks?: number;
  truncated?: boolean;
};
type DisplayClue = {
  clue: Clue;
  harvest?: HarvestClueItem;
  tier: number;
};
type PendingAppendPreview = {
  mode: "link" | "resolveWait" | "recovery";
  task: UnifiedTask;
  clue: Clue;
  noteText: string;
  targetWait?: Wait;
  nextStepText?: string;
  pending?: Decision;
  prepared?: TaskNoteAction;
  prepareError?: string;
};
type SplitReceipt = {
  local: { status: "ok" | "cancelled" | "unchanged"; text: string };
  remote: { status: "ok" | "cancelled" | "pending" | "error"; text: string };
  task?: UnifiedTask;
};

const CLUES_PER_PAGE = 3;
const HARVEST_MAX_UNITS_PER_BATCH = 3;
const HARVEST_MAX_CHARS_PER_BATCH = 10_000;
const HARVEST_DEBOUNCE_MS = 180;
const MAX_DOC_PAGES = 12;
const DOCS_PER_PAGE = 40;
const LOOKBACK_OPTIONS: Array<{ days: number; label: string }> = [
  { days: 14, label: "近 14 天" },
  { days: 30, label: "近 30 天" },
  { days: 90, label: "近 90 天" },
  { days: 0, label: "全部历史" },
];

function providerShortLabel(provider: string) {
  if (provider === "feishu") return "飞书";
  if (provider === "craft") return "Craft";
  if (provider === "obsidian") return "Obsidian";
  return provider;
}

function formatSyncTime(raw: string | undefined, day: string): string {
  const trimmed = raw?.trim();
  if (!trimmed) return "尚未同步";
  let dt: Date | null = null;
  if (/^\d{10,13}$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num) && num > 0) {
      dt = new Date(trimmed.length <= 10 ? num * 1000 : num);
    }
  } else if (/^\d{4}-\d{2}-\d{2}[T\s]/.test(trimmed)) {
    dt = new Date(trimmed);
  }
  if (dt && Number.isFinite(dt.getTime())) {
    const dateStr = todayKey(dt);
    const hh = String(dt.getHours()).padStart(2, "0");
    const mm = String(dt.getMinutes()).padStart(2, "0");
    if (dateStr === day) return `今天 ${hh}:${mm}`;
    return `${dateStr.slice(5).replace("-", "/")} ${hh}:${mm}`;
  }
  return trimmed;
}

const GENERIC_PROJECT_TOKENS = new Set([
  "开发", "项目", "专题", "工程", "资料", "整理", "工作", "验证", "验收", "计划", "研究",
  "管理", "测试", "联合", "原始", "dev", "project", "work", "docs", "test",
]);

function containsProjectToken(haystack: string, token: string): boolean {
  if (!token) return false;
  if (!/^[a-z0-9_-]+$/i.test(token)) return haystack.includes(token);
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![a-z0-9_])${escaped}(?![a-z0-9_])`, "i").test(haystack);
}

function projectCoreTokens(cleanName: string): string[] {
  const rawTokens = cleanName.split(/[\s/_·-]+/).filter((part) => part.length >= 2);
  const cores: string[] = [];
  for (const tok of rawTokens) {
    if (GENERIC_PROJECT_TOKENS.has(tok)) continue;
    let stripped = tok;
    for (const suffix of GENERIC_PROJECT_TOKENS) {
      if (stripped.endsWith(suffix) && stripped.length > suffix.length + 1) {
        stripped = stripped.slice(0, stripped.length - suffix.length);
      }
    }
    const candidate = stripped.trim();
    if (candidate.length >= 2 && !GENERIC_PROJECT_TOKENS.has(candidate)) {
      cores.push(candidate);
    }
  }
  return cores;
}

function matchUnitMemoryProject(
  unit: Pick<HarvestInputUnit, "path" | "title" | "sectionHeading" | "text">,
  projects: MemoryProjectSummary[],
): string {
  if (!projects.length) return "";
  const header = [unit.path || "", unit.title || "", unit.sectionHeading || ""].join("\n").toLowerCase();
  const full = `${header}\n${unit.text.toLowerCase()}`;
  const matchExact = (haystack: string) =>
    projects.filter((project) => {
      const clean = project.name.trim().toLowerCase();
      if (clean.length < 2) return false;
      if (containsProjectToken(haystack, clean)) return true;
      const tokens = clean.split(/[\s/_·-]+/).filter((part) => part.length >= 2);
      return tokens.length > 0 && tokens.every((tok) => containsProjectToken(haystack, tok));
    });
  const matchCore = (haystack: string) =>
    projects.filter((project) => {
      const clean = project.name.trim().toLowerCase();
      if (clean.length < 2) return false;
      return projectCoreTokens(clean).some((core) => containsProjectToken(haystack, core));
    });
  for (const hits of [matchExact(header), matchCore(header), matchExact(full), matchCore(full)]) {
    if (hits.length === 1) return hits[0].id;
    if (hits.length > 1) return "";
  }
  return "";
}

function packUnitBatch(units: HarvestInputUnit[]): HarvestInputUnit[] {
  const batch: HarvestInputUnit[] = [];
  let chars = 0;
  const targetProject = units[0]?.memoryProjectId ?? "";
  for (const unit of units) {
    // Isolate project scopes into separate model calls so Project A never leaks into Project B.
    if ((unit.memoryProjectId ?? "") !== targetProject) continue;
    const len = unit.text.length;
    if (batch.length > 0 && (batch.length >= HARVEST_MAX_UNITS_PER_BATCH || chars + len > HARVEST_MAX_CHARS_PER_BATCH)) {
      break;
    }
    batch.push(unit);
    chars += len;
  }
  return batch;
}

export function ActionHarvester({
  tasks,
  meta,
  journals,
  scope,
  libraries,
  day,
  onUpdate,
  onRefresh,
  onSelect,
  onOpenLocalTask,
  onOpen,
  onCount,
  planFull = false,
  revision,
}: {
  tasks: UnifiedTask[];
  meta?: (t: UnifiedTask) => ActionMeta;
  journals: QuickJournalItem[];
  scope: string[] | null;
  libraries: LibrarySummary[];
  day: string;
  onUpdate: (task: UnifiedTask, change: (m: ActionMeta) => ActionMeta) => Promise<void>;
  onRefresh: () => Promise<unknown>;
  onSelect: (t: UnifiedTask) => void;
  onOpenLocalTask?: (id:string)=>void;
  onOpen?: (r: SearchResult) => void;
  onCount?: (n: number) => void;
  planFull?: boolean;
  revision: number;
}) {
  const harvestDrafts = useRef(new Map<string, HarvestDraft>());
  const [docs, setDocs] = useState<RawHarvestDoc[]>([]),
    [totalDocCount, setTotalDocCount] = useState(0),
    [docsSettled, setDocsSettled] = useState(false),
    [readError, setReadError] = useState(""),
    [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(""),
    [msg, setMsg] = useState(""),
    [messageKey, setMessageKey] = useState(""),
    [toast, setToast] = useState<{ text: string; error?: boolean } | null>(null),
    [pendingAppend, setPendingAppend] = useState<PendingAppendPreview | null>(null),
    [splitReceipt, setSplitReceipt] = useState<SplitReceipt | null>(null),
    [mobileReceipt, setMobileReceipt] = useState<{task: UnifiedTask; linked: boolean} | null>(null),
    [mobileClue, setMobileClue] = useState<string>(()=>runtimeCapabilities.mobile ? window.history.state?.hubHarvestClue || "" : ""),
    [showScanOptions, setShowScanOptions] = useState(false),
    [opened, setOpen] = useState(()=>runtimeCapabilities.mobile && !!window.history.state?.hubMobileHarvest),
    [target, setTarget] = useState("");
  const [edits, setEdits] = useState<Record<string, string>>({}),
    [panelKey, setPanelKey] = useState(""),
    [panelMode, setPanelMode] = useState<AdoptionMode>("backlog"),
    [adoptToday, setAdoptToday] = useState(false),
    [adoptProject, setAdoptProject] = useState(""),
    [adoptPriority, setAdoptPriority] = useState<0 | 5>(0),
    [who, setWho] = useState(""),
    [what, setWhat] = useState(""),
    [review, setReview] = useState(day),
    [blocking, setBlocking] = useState(false);
  const [limit, setLimit] = useState(CLUES_PER_PAGE),
    [picker, setPicker] = useState(""),
    [matchSearch, setMatchSearch] = useState("");
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [harvestCache, setHarvestCache] = useState<HarvestUnitCache>(() =>
    read<HarvestUnitCache>("clues.harvest.v2", emptyHarvestCache()),
  );
  const [sourcePrefs, setSourcePrefs] = useState<HarvestSourcePrefs>(() => ({
    ...defaultHarvestSourcePrefs(),
    ...read<Partial<HarvestSourcePrefs>>("harvester.sources.v1", {}),
  }));
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [aiStatus, setAiStatus] = useState<AiStatus>("idle");
  const [aiProgress, setAiProgress] = useState({ done: 0, total: 0 });
  const [aiReason, setAiReason] = useState("");
  const [scannedOpen, setScannedOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);

  useEffect(() => {
    if (!sourcesOpen && !picker && !panelKey) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (
        document.querySelector(
          'dialog[open], [aria-modal="true"], .result-context-menu, .agent-panel:not([hidden])',
        )
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (picker) {
        setPicker("");
        setMatchSearch("");
      } else if (panelKey) {
        setPanelKey("");
      } else if (sourcesOpen) {
        setSourcesOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [sourcesOpen, picker, panelKey]);
  const [memoryProjects, setMemoryProjects] = useState<MemoryProjectSummary[]>([]);
  const [memoryProjectsReady, setMemoryProjectsReady] = useState(false);
  const memoryEntriesRef = useRef<MemoryEntrySummary[]>([]);

  const sourceLibraries = useMemo(
    () =>
      libraries.filter(
        (lib) => lib.provider === "feishu" || lib.provider === "craft" || lib.provider === "obsidian",
      ),
    [libraries],
  );
  const scopeKey = JSON.stringify(scope);
  const selectedDocLibraryIds = useMemo(() => {
    const picked = resolveHarvestDocLibraryIds(sourceLibraries, sourcePrefs);
    return scope ? picked.filter((id) => scope.includes(id)) : picked;
  }, [sourceLibraries, sourcePrefs, scopeKey]);
  const selectedDocLibraries = useMemo(() => {
    const idSet = new Set(selectedDocLibraryIds);
    return sourceLibraries.filter((lib) => idSet.has(lib.id));
  }, [sourceLibraries, selectedDocLibraryIds]);
  const effectiveDocScope = useMemo<string[] | null>(
    () => (sourceLibraries.length > 0 ? selectedDocLibraryIds : scope),
    [sourceLibraries.length, selectedDocLibraryIds, scope],
  );
  const effectiveDocScopeKey = JSON.stringify([effectiveDocScope, sourcePrefs.lookbackDays]);

  async function saveSourcePrefs(next: HarvestSourcePrefs) {
    setSourcePrefs(next);
    degradedRef.current = false;
    await write("harvester.sources.v1", next);
  }

  function isLibraryEnabled(lib: LibrarySummary) {
    if (lib.provider === "feishu") {
      return !sourcePrefs.disabledLibraryIds.includes(lib.id);
    }
    return sourcePrefs.enabledLibraryIds.includes(lib.id);
  }

  async function toggleLibrarySource(lib: LibrarySummary) {
    const currentlyEnabled = isLibraryEnabled(lib);
    if (lib.provider === "feishu") {
      const disabledLibraryIds = currentlyEnabled
        ? [...new Set([...sourcePrefs.disabledLibraryIds, lib.id])]
        : sourcePrefs.disabledLibraryIds.filter((id) => id !== lib.id);
      await saveSourcePrefs({ ...sourcePrefs, disabledLibraryIds });
    } else {
      const enabledLibraryIds = currentlyEnabled
        ? sourcePrefs.enabledLibraryIds.filter((id) => id !== lib.id)
        : [...new Set([...sourcePrefs.enabledLibraryIds, lib.id])];
      await saveSourcePrefs({ ...sourcePrefs, enabledLibraryIds });
    }
  }

  useEffect(() => {
    let active = true;
    const loadProjects = () => {
      void invoke<{
        projects?: MemoryProjectSummary[];
        entries?: Array<{ state?: string; projectId?: string; title?: string; body?: string }>;
      }>("shared_memory", {
        args: { action: "status", prepareRuntime: false },
      })
        .then((view) => {
          if (!active) return;
          const list = Array.isArray(view?.projects)
            ? view.projects.filter(
                (item): item is MemoryProjectSummary =>
                  Boolean(item) && typeof item.id === "string" && typeof item.name === "string",
              )
            : [];
          const entries = Array.isArray(view?.entries)
            ? view.entries
                .filter((item) => item && item.state === "active" && typeof item.body === "string" && item.body.trim())
                .map((item) => ({
                  projectId: typeof item.projectId === "string" ? item.projectId.trim() : "",
                  title: typeof item.title === "string" ? item.title.trim() : "",
                  body: item.body!.trim(),
                }))
            : [];
          memoryEntriesRef.current = entries;
          setMemoryProjects(list);
          setMemoryProjectsReady(true);
        })
        .catch(() => {
          if (active) setMemoryProjectsReady(true);
        });
    };
    loadProjects();
    window.addEventListener("hub:shared-memory-content-changed", loadProjects);
    let unlisten: (() => void) | undefined;
    if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
      void import("@tauri-apps/api/event")
        .then(({ listen }) => listen("hub-shared-memory-changed", () => loadProjects()))
        .then((fn) => {
          if (active) unlisten = fn;
          else fn();
        })
        .catch(() => {});
    }
    return () => {
      active = false;
      window.removeEventListener("hub:shared-memory-content-changed", loadProjects);
      unlisten?.();
    };
  }, [revision]);

  const suite = useCodexSuite();
  const activeHarvestJob = useMemo(
    () =>
      suite.jobs?.find(
        (job) => job.workflow === "action-harvest" && (job.state === "running" || job.state === "queued"),
      ),
    [suite.jobs],
  );
  const hasForegroundJob = useMemo(
    () =>
      Boolean(
        suite.jobs?.some(
          (job) => job.workflow !== "action-harvest" && (job.state === "running" || job.state === "queued"),
        ),
      ),
    [suite.jobs],
  );
  const effectiveModelLabel = useMemo(() => {
    if (suite.error) return "模型状态异常";
    if (!suite.loaded || !suite.settings) return "读取模型设置…";
    const selection = activeHarvestJob
      ? {
          ...suite.settings,
          provider: activeHarvestJob.provider ?? suite.settings.provider,
          model: activeHarvestJob.model,
          reasoningEffort: activeHarvestJob.reasoningEffort,
          fast: activeHarvestJob.fast,
        }
      : suite.settings;
    return codexSelectionLabel(selection);
  }, [suite.error, suite.loaded, suite.settings, activeHarvestJob]);

  const lock = useRef(false);
  const liveRef = useRef(true);
  const bgRunRef = useRef(0);
  const bgActiveRef = useRef(false);
  const degradedRef = useRef(false);
  const harvestCacheRef = useRef(harvestCache);
  harvestCacheRef.current = harvestCache;
  const lastScopeKey = useRef(effectiveDocScopeKey);

  useEffect(() => {
    liveRef.current = true;
    return () => {
      liveRef.current = false;
      bgRunRef.current += 1;
      bgActiveRef.current = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    if (lastScopeKey.current !== effectiveDocScopeKey) {
      lastScopeKey.current = effectiveDocScopeKey;
      setDocs([]);
      setTotalDocCount(0);
      setDocsSettled(false);
      setPanelKey("");
      degradedRef.current = false;
      setAiStatus("idle");
      setAiReason("");
    }
    setReadError("");

    if (sourceLibraries.length > 0 && Array.isArray(effectiveDocScope) && effectiveDocScope.length === 0) {
      setDocs([]);
      setTotalDocCount(0);
      setDocsSettled(true);
      return () => {
        live = false;
      };
    }

    (async () => {
      try {
        let cursor: unknown = null;
        let accumulated: Record<string, unknown>[] = [];
        let reportedTotalDocs = 0;
        for (let page = 0; page < MAX_DOC_PAGES; page += 1) {
          const response = await native<unknown>("workbenchDocuments", {
            scope: effectiveDocScope,
            lookbackDays: sourcePrefs.lookbackDays,
            paginated: true,
            docLimit: DOCS_PER_PAGE,
            ...(cursor ? { cursor } : {}),
          });
          if (!live) return;
          if (Array.isArray(response)) {
            accumulated = response as Record<string, unknown>[];
            reportedTotalDocs = new Set(accumulated.map((r) => String(r.documentId || r.id))).size;
            break;
          }
          const pageObj = (response || {}) as {
            units?: unknown[];
            hasMore?: boolean;
            nextCursor?: unknown;
            totalDocs?: number;
          };
          const pageUnits = Array.isArray(pageObj.units) ? (pageObj.units as Record<string, unknown>[]) : [];
          accumulated.push(...pageUnits);
          if (typeof pageObj.totalDocs === "number") {
            reportedTotalDocs = pageObj.totalDocs;
          }
          if (!pageObj.hasMore || !pageObj.nextCursor) break;
          cursor = pageObj.nextCursor;
        }
        if (!live) return;
        const rawById = new Map<string, Record<string, unknown>>();
        for (const row of accumulated) {
          if (row && typeof row === "object" && typeof row.id === "string") {
            rawById.set(row.id, row);
          }
        }
        const normalized = normalizeResults(accumulated).map((result): RawHarvestDoc => {
          const raw = rawById.get(result.id);
          const rawSnippet = typeof raw?.snippet === "string" ? raw.snippet : result.snippet;
          const unitId =
            typeof raw?.unitId === "string" && raw.unitId.trim()
              ? raw.unitId
              : `doc:${result.libraryId}:${result.documentId || result.id}`;
          const contentHash =
            typeof raw?.contentHash === "string" && raw.contentHash.trim()
              ? raw.contentHash
              : clueFingerprint({
                  material: { id: unitId, title: result.documentTitle || result.title, text: rawSnippet, result },
                });
          const sectionHeading = typeof raw?.sectionHeading === "string" ? raw.sectionHeading : "";
          const prevHeading = typeof raw?.prevHeading === "string" ? raw.prevHeading : "";
          const nextHeading = typeof raw?.nextHeading === "string" ? raw.nextHeading : "";
          return {
            ...result,
            snippet: rawSnippet,
            unitId,
            contentHash,
            sectionHeading: sectionHeading || undefined,
            prevHeading: prevHeading || undefined,
            nextHeading: nextHeading || undefined,
            chunkIndex: typeof raw?.chunkIndex === "number" ? raw.chunkIndex : undefined,
            totalChunks: typeof raw?.totalChunks === "number" ? raw.totalChunks : undefined,
            truncated: Boolean(raw?.truncated),
          };
        });
        setDocs(normalized);
        setTotalDocCount(
          reportedTotalDocs || new Set(normalized.map((item) => `${item.libraryId}:${item.documentId || item.id}`)).size,
        );
        setDocsSettled(true);
      } catch (e) {
        if (live) {
          setReadError(String(e));
          setDocsSettled(true);
        }
      }
    })();

    return () => {
      live = false;
    };
  }, [effectiveDocScopeKey, sourceLibraries.length, revision]);

  const allUnits = useMemo<HarvestInputUnit[]>(() => {
    const cutoff = (() => {
      if (sourcePrefs.lookbackDays === 0) return "";
      const limitDate = new Date(day + "T12:00:00");
      limitDate.setDate(limitDate.getDate() - Math.max(0, sourcePrefs.lookbackDays - 1));
      return todayKey(limitDate);
    })();
    const units: HarvestInputUnit[] = [];
    if (sourcePrefs.includeJournals) {
      for (const j of journals) {
        if (cutoff && j.record.date < cutoff) continue;
        const material = journalMaterial(j);
        if (!material.text.trim()) continue;
        const unitId = `journal:${j.libraryId}:${j.record.id}`;
        const base = {
          unitId,
          contentHash: clueFingerprint({ material }),
          title: material.title,
          sourceKind: "journal" as const,
          provider: "journal",
          date: j.record.date,
          text: material.text,
          material,
        };
        units.push({
          ...base,
          memoryProjectId: matchUnitMemoryProject(base, memoryProjects),
        });
      }
    }
    for (const d of docs) {
      const material = documentMaterial(d);
      if (!material.text.trim()) continue;
      const sourceKind = isReferenceMaterial(material) ? "reference" : "note";
      const base = {
        unitId: d.unitId,
        contentHash: d.contentHash,
        title: d.sectionHeading ? `${material.title} · ${d.sectionHeading}` : material.title,
        path: d.path && d.path !== "未分类" ? d.path : undefined,
        sectionHeading: d.sectionHeading,
        prevHeading: d.prevHeading,
        nextHeading: d.nextHeading,
        chunkIndex: d.chunkIndex,
        totalChunks: d.totalChunks,
        sourceKind: sourceKind as "note" | "reference",
        provider: d.provider,
        date: material.date,
        text: material.text,
        material,
      };
      units.push({
        ...base,
        memoryProjectId: matchUnitMemoryProject(base, memoryProjects),
      });
    }
    return units;
  }, [day, journals, docs, memoryProjects, sourcePrefs.includeJournals, sourcePrefs.lookbackDays]);

  // All units in the user's selected libraries use the unified action-harvest Skill.
  const aiUnits = allUnits;
  const activeUnitIds = useMemo(() => new Set(aiUnits.map((unit) => unit.unitId)), [aiUnits]);
  const activeUnitIdsRef = useRef(activeUnitIds);
  activeUnitIdsRef.current = activeUnitIds;

  const pendingUnits = useMemo(
    () =>
      aiUnits.filter((unit) => {
        const cached = harvestCache.units[unit.unitId];
        return (
          !cached ||
          cached.contentHash !== unit.contentHash ||
          cached.ruleVersion !== HARVEST_RULE_VERSION
        );
      }),
    [aiUnits, harvestCache.units],
  );
  const pendingUnitsRef = useRef(pendingUnits);
  pendingUnitsRef.current = pendingUnits;
  const pendingKey = useMemo(
    () => pendingUnits.map((unit) => `${unit.unitId}:${unit.contentHash}`).join("|"),
    [pendingUnits],
  );

  const scannedRecords = useMemo<Array<{ unit: HarvestInputUnit; record: HarvestUnitRecord }>>(() => {
    const out: Array<{ unit: HarvestInputUnit; record: HarvestUnitRecord }> = [];
    for (const unit of aiUnits) {
      const record = harvestCache.units[unit.unitId];
      if (record && record.contentHash === unit.contentHash && record.ruleVersion === HARVEST_RULE_VERSION) {
        out.push({ unit, record });
      }
    }
    return out;
  }, [aiUnits, harvestCache.units]);

  const recentAudits = useMemo(
    () =>
      [...scannedRecords]
        .filter(
          (row): row is { unit: HarvestInputUnit; record: HarvestUnitRecord & { memoryAudit: HarvestMemoryAudit } } =>
            Boolean(row.record.memoryAudit),
        )
        .sort((a, b) => b.record.scannedAt - a.record.scannedAt)
        .map((row) => ({ unitTitle: row.unit.title, audit: row.record.memoryAudit })),
    [scannedRecords],
  );

  const workingMemory = useMemo(
    () => collectHarvestTasks(tasks, day, task => meta ? meta(task) : read<ActionMeta>("task." + identity(task), emptyMeta())),
    [tasks, day, meta, tick, revision],
  );
  const workingMemoryRef = useRef(workingMemory);
  workingMemoryRef.current = workingMemory;

  const decisions = useMemo(() => read<DecisionMap>("clues", {}), [tick, revision]);
  const retryClues = useMemo(
    () =>
      Object.values(decisions)
        .filter(
          (d) =>
            d.clue &&
            ((d.state === "linking" && tasks.some((t) => identity(t) === d.taskKey)) ||
              (["creating", "unknown"].includes(d.state) &&
                d.libraryId &&
                (!scope || scope.includes(d.libraryId)))),
        )
        .map((d) => d.clue!),
    [decisions, tasks, scopeKey],
  );

  const displayClues = useMemo<DisplayClue[]>(() => {
    const byKey = new Map<string, DisplayClue>();
    const put = (entry: DisplayClue) => {
      if (["linked", "ignored"].includes(decisions[entry.clue.key]?.state)) return;
      const existing = byKey.get(entry.clue.key);
      if (!existing || entry.tier < existing.tier) byKey.set(entry.clue.key, entry);
    };

    for (const clue of retryClues) {
      put({ clue, tier: 0 });
    }

    for (const unit of aiUnits) {
      const record = harvestCache.units[unit.unitId];
      const hit =
        record &&
        record.contentHash === unit.contentHash &&
        record.ruleVersion === HARVEST_RULE_VERSION;
      if (hit) {
        for (const item of record.items) {
          const clue: Clue = {
            key: item.key,
            title: item.title,
            material: {
              ...unit.material,
              originId: unit.material.id,
              id: item.key,
              text: item.quote,
            },
          };
          const tier =
            item.resolveWaitId
              ? 0
              : item.verdict !== "uncertain" && item.confidence === "high"
                ? 1
                : 2;
          put({ clue, harvest: item, tier });
        }
      } else {
        // Instant 0ms fallback before AI finishes or when offline/degraded.
        const fallbackClues =
          aiStatus === "degraded" || unit.sourceKind === "reference"
            ? extractExplicitClues([unit.material])
            : extractClues([unit.material]);
        for (const clue of fallbackClues) {
          put({ clue, tier: 3 });
        }
      }
    }

    return [...byKey.values()].sort((a, b) => a.tier - b.tier);
  }, [retryClues, aiUnits, harvestCache.units, decisions, aiStatus]);

  const clues = useMemo(() => displayClues.map((row) => row.clue), [displayClues]);
  const harvestByKey = useMemo(
    () => new Map(displayClues.filter((row) => row.harvest).map((row) => [row.clue.key, row.harvest!])),
    [displayClues],
  );

  const hasLocalTasks = runtimeCapabilities.mobile && !!onOpenLocalTask;
  const savedLocal = useMemo(() => hasLocalTasks ? localHarvestReceipts(mobileTasks()) : [], [hasLocalTasks, tick, revision]);
  const handledKeys = new Set(savedLocal.map(row => localHarvestKey(row.entry.key)));
  const pendingClues = savedLocal.length ? clues.filter(c=>!handledKeys.has(localHarvestKey(c.key))) : clues;
  useEffect(() => {
    onCount?.(pendingClues.length);
  }, [pendingClues.length, onCount]);

  const matchCacheRef = useRef<{ tasks: UnifiedTask[]; map: Map<string, UnifiedTask[]> }>({
    tasks: [],
    map: new Map(),
  });
  const possibleMatches = useMemo(() => {
    if (matchCacheRef.current.tasks !== tasks) {
      matchCacheRef.current = { tasks, map: new Map() };
    }
    const cache = matchCacheRef.current.map;
    const map = new Map<string, UnifiedTask[]>();
    for (const row of displayClues) {
      const cacheKey = `${row.clue.key}\u0000${row.clue.title}`;
      let keywordMatches = cache.get(cacheKey);
      if (!keywordMatches) {
        keywordMatches = matchExisting(row.clue, tasks);
        cache.set(cacheKey, keywordMatches);
      }
      const relatedId = row.harvest?.relatedTaskId;
      const relatedTask = relatedId
        ? tasks.find((task) => task.status === "open" && (identity(task) === relatedId || task.id === relatedId))
        : undefined;
      if (relatedTask) {
        const sameTitle = tasks.filter(task => task.status === "open" && task.title.trim() === relatedTask.title.trim());
        map.set(row.clue.key, [...new Set([relatedTask, ...sameTitle, ...keywordMatches])]);
      } else {
        map.set(row.clue.key, keywordMatches);
      }
    }
    return map;
  }, [displayClues, tasks]);

  const matchCount = [...possibleMatches.values()].filter((matches) => matches.length).length;
  const duplicateTaskGroups = useMemo(() => {
    const counts = new Map<string, number>();
    for (const task of tasks) {
      const groupKey = JSON.stringify([task.libraryId, task.collectionId || task.documentTitle, task.title]);
      counts.set(groupKey, (counts.get(groupKey) || 0) + 1);
    }
    return counts;
  }, [tasks]);
  const normalizedMatchSearch = matchSearch.trim().toLowerCase();
  const writable = libraries.filter((l) => l.provider === "dida365" && (!scope || scope.includes(l.id)));
  const destination = writable.some((l) => l.id === target) ? target : writable.length === 1 ? writable[0].id : "";
  const projectOptions = useMemo(() => {
    const byId = new Map<string, string>();
    for (const task of tasks) {
      if (destination && task.libraryId !== destination) continue;
      if (task.collectionId && !byId.has(task.collectionId)) {
        byId.set(task.collectionId, task.collectionName || task.documentTitle || task.collectionId);
      }
    }
    return [...byId.entries()].sort((a, b) => a[1].localeCompare(b[1], "zh-CN"));
  }, [tasks, destination]);

  const syncSummaryParts = useMemo(() => {
    const parts: string[] = [];
    for (const lib of selectedDocLibraries) {
      parts.push(`${lib.name} 同步至 ${formatSyncTime(lib.lastSync, day)}`);
    }
    if (sourcePrefs.includeJournals) {
      parts.push("工作日志已启用");
    }
    return parts;
  }, [selectedDocLibraries, sourcePrefs.includeJournals, day]);

  async function decide(key: string, d: Decision) {
    await write("clues", { ...read<DecisionMap>("clues", {}), [key]: d });
    setTick((v) => v + 1);
  }
  async function run(key: string, fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(key);
    setMessageKey(key);
    setMobileReceipt(null);
    setMsg("");
    try {
      await fn();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      lock.current = false;
      setBusy("");
    }
  }
  async function persistHarvestBatch(
    batch: HarvestInputUnit[],
    byUnit: Record<string, HarvestClueItem[]>,
    ruleVersion: string,
    modelLabel?: string,
    memoryAudit?: HarvestMemoryAudit,
  ) {
    if (ruleVersion !== HARVEST_RULE_VERSION) {
      throw new Error("捕手规则正在更新，请在桌面端更新完成后重扫。");
    }
    const latest = read<HarvestUnitCache>("clues.harvest.v2", harvestCacheRef.current);
    const units = { ...latest.units };
    const now = Date.now();
    for (const unit of batch) {
      units[unit.unitId] = {
        unitId: unit.unitId,
        contentHash: unit.contentHash,
        ruleVersion,
        title: unit.title,
        path: unit.path,
        sectionHeading: unit.sectionHeading,
        sourceKind: unit.sourceKind,
        provider: unit.provider,
        modelLabel: modelLabel || effectiveModelLabel,
        scannedAt: now,
        memoryAudit,
        items: byUnit[unit.unitId] || [],
      };
    }
    const next = pruneHarvestCache({ units }, activeUnitIdsRef.current);
    await write("clues.harvest.v2", next);
    harvestCacheRef.current = next;
    if (liveRef.current) setHarvestCache(next);
  }

  async function runIncrementalHarvest(runId: number, background: boolean) {
    if (bgRunRef.current !== runId || !liveRef.current) return;
    bgActiveRef.current = true;
    const initialTotal = pendingUnitsRef.current.length;
    let doneCount = 0;
    setAiStatus("scanning");
    setAiReason("");
    setAiProgress({ done: 0, total: initialTotal });
    try {
      while (bgRunRef.current === runId && liveRef.current) {
        const currentUnits = harvestCacheRef.current.units;
        const remaining = pendingUnitsRef.current.filter((unit) => {
          const cached = currentUnits[unit.unitId];
          return (
            !cached ||
            cached.contentHash !== unit.contentHash ||
            cached.ruleVersion !== HARVEST_RULE_VERSION
          );
        });
        if (!remaining.length) {
          if (bgRunRef.current === runId && liveRef.current) {
            setAiStatus("ready");
          }
          break;
        }
        const batch = packUnitBatch(remaining);
        const batchProjectId = batch[0]?.memoryProjectId ?? "";
        const scopedHints = memoryEntriesRef.current.filter(
          (entry) => !entry.projectId || entry.projectId === batchProjectId,
        );
        const context = await findHarvestCandidates(batch, workingMemoryRef.current, scopedHints);
        if (bgRunRef.current !== runId || !liveRef.current) break;
        const result = await harvestUnits(batch, context, {
          background,
          memoryProjectId: batchProjectId,
        });
        if (bgRunRef.current !== runId || !liveRef.current) break;
        if (result.deferred) {
          setAiStatus("deferred");
          setAiReason("后台扫描已为前台操作让位，空闲后自动继续");
          break;
        }
        await persistHarvestBatch(batch, result.byUnit, result.ruleVersion, result.modelLabel, result.memoryAudit);
        doneCount += batch.length;
        if (bgRunRef.current === runId && liveRef.current) {
          setAiProgress({
            done: doneCount,
            total: Math.max(initialTotal, doneCount + remaining.length - batch.length),
          });
        }
      }
    } catch (error) {
      if (bgRunRef.current === runId && liveRef.current) {
        if (isModelUnavailableError(error)) {
          degradedRef.current = true;
          setAiStatus("degraded");
          setAiReason("当前离线或未配置模型，已降级为显式复选框（- [ ] / TODO）预筛");
        } else {
          degradedRef.current = true;
          setAiStatus("degraded");
          setAiReason(error instanceof Error ? error.message : "读取失败，可手动重扫。");
        }
      }
    } finally {
      if (bgRunRef.current === runId) {
        bgActiveRef.current = false;
      }
    }
  }

  useEffect(() => {
    if (!docsSettled || !memoryProjectsReady) return;
    if (!pendingKey) {
      if (!bgActiveRef.current && aiUnits.length > 0 && (aiStatus === "idle" || aiStatus === "deferred")) {
        setAiStatus("ready");
      }
      return;
    }
    if (degradedRef.current || bgActiveRef.current) return;
    if (hasForegroundJob) {
      setAiStatus("deferred");
      setAiReason("后台扫描已为前台操作让位，空闲后自动继续");
      return;
    }
    const runId = ++bgRunRef.current;
    const timer = window.setTimeout(() => {
      void runIncrementalHarvest(runId, true);
    }, HARVEST_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      if (!bgActiveRef.current && bgRunRef.current === runId) {
        bgRunRef.current += 1;
      }
    };
  }, [docsSettled, memoryProjectsReady, effectiveDocScopeKey, pendingKey, hasForegroundJob]);

  useEffect(() => {
    return () => {
      bgRunRef.current += 1;
      bgActiveRef.current = false;
    };
  }, [effectiveDocScopeKey]);

  async function manualScan(targetUnits?: HarvestInputUnit[]) {
    bgRunRef.current += 1;
    bgActiveRef.current = false;
    degradedRef.current = false;
    const queue = targetUnits && targetUnits.length ? targetUnits : pendingUnitsRef.current;
    if (!queue.length) {
      if (aiUnits.length) {
        setAiStatus("ready");
        setMsg(`当前所选范围内 ${aiUnits.length} 段内容均已命中书签缓存（0ms 读取），无新增或改动。`);
        return;
      }
      throw Error("当前勾选的来源范围内没有可增量阅读的日志或文档。");
    }
    let extractedTotal = 0;
    const total = queue.length;
    setAiStatus("scanning");
    setAiReason("");
    setAiProgress({ done: 0, total });
    try {
      let processed = 0;
      let cursor = [...queue];
      while (cursor.length > 0) {
        const batch = packUnitBatch(cursor);
        const batchIds = new Set(batch.map((unit) => unit.unitId));
        cursor = cursor.filter((unit) => !batchIds.has(unit.unitId));
        const batchProjectId = batch[0]?.memoryProjectId ?? "";
        const scopedHints = memoryEntriesRef.current.filter(
          (entry) => !entry.projectId || entry.projectId === batchProjectId,
        );
        const context = await findHarvestCandidates(batch, workingMemoryRef.current, scopedHints);
        if (effectiveDocScopeKey !== lastScopeKey.current || !liveRef.current) return;
        const result = await harvestUnits(batch, context, {
          background: false,
          memoryProjectId: batchProjectId,
        });
        if (effectiveDocScopeKey !== lastScopeKey.current || !liveRef.current) return;
        await persistHarvestBatch(batch, result.byUnit, result.ruleVersion, result.modelLabel, result.memoryAudit);
        extractedTotal += Object.values(result.byUnit).reduce((sum, list) => sum + list.length, 0);
        processed += batch.length;
        setAiProgress({ done: processed, total });
      }
      setAiStatus("ready");
      setMsg(
        `已完成 ${total} 段新增/改动内容的增量阅读，共提取 ${extractedTotal} 条待核对线索（只读不自动写入滴答）。`,
      );
    } catch (error) {
      if (isModelUnavailableError(error)) {
        degradedRef.current = true;
        setAiStatus("degraded");
        setAiReason("当前离线或未配置模型，已降级为显式复选框（- [ ] / TODO）预筛");
        setMsg("当前离线或未配置模型，已保持显式复选框预筛。");
        return;
      }
      throw error;
    }
  }

  async function attach(t: UnifiedTask, c: Clue, today: string | false, w?: Wait, linking = false) {
    const evidence = c.material.title + "\n" + c.material.text;
    await onUpdate(t, (m) => ({
      ...m,
      day: today || m.day,
      links: [...m.links.filter((x) => x.id !== c.material.id || x.text !== c.material.text), c.material],
      note: m.note?.includes(evidence) ? m.note : [m.note, evidence].filter(Boolean).join("\n\n"),
      waits: w ? [...m.waits.filter((x) => x.id !== w.id), w] : m.waits,
    }));
    await decide(c.key, {
      state: linking ? "linking" : "linked",
      taskKey: identity(t),
      clue: linking ? c : undefined,
      ...(linking ? { noteText: evidence } : {}),
    });
    if (runtimeCapabilities.mobile) setMobileReceipt({task: t, linked: linking});
    else onSelect(t);
  }
  async function prepareClueNoteAction(t: UnifiedTask, text: string, pending?: Decision) {
    let noteId = pending?.noteId;
    if (pending && !pending.noteText && !noteId) {
      // Earlier versions only saved the clue. Recover its receipt from the appended text.
      const receipts = await native<TaskNoteAction[]>("listNotes", { taskIds: [t.id] });
      const candidates = receipts.filter((row) => {
        const prefix = row.before + (row.before ? "\n\n---\n" : "") + "Hub 建议\n";
        if (row.taskId !== t.id || row.sourceId !== t.sourceId || !row.after.startsWith(prefix)) return false;
        const appended = row.after.slice(prefix.length);
        return appended === text.trim() || appended.startsWith(text.trim() + "\n（已收到「");
      });
      if (candidates.length > 1) throw Error("找到多条对应回执，请在来源操作记录中核对。");
      noteId = candidates[0]?.id;
    }
    return noteId
      ? await native<TaskNoteAction>("inspectNote", { id: noteId })
      : await native<TaskNoteAction>("prepareNote", {
          taskId: t.id,
          contentRevision: t.contentRevision,
          workId: "workbench-clue-" + t.sourceId,
          text,
        });
  }

  async function openAppendPreview(draft: Omit<PendingAppendPreview, "prepared" | "prepareError">) {
    setPanelKey("");
    setPicker("");
    try {
      const prepared = await prepareClueNoteAction(draft.task, draft.noteText, draft.pending);
      if (draft.mode === "recovery" && prepared.state === "confirmed") {
        await decide(draft.clue.key, { state: "linked", taskKey: identity(draft.task) });
        setPendingAppend(null);
        setSplitReceipt({ local: { status: "ok", text: "已保存本地关联" }, remote: { status: "ok", text: "已核对滴答，备注已追加" }, task: draft.task });
        return;
      }
      if (draft.mode === "recovery" && draft.pending && !draft.pending.noteId) {
        await decide(draft.clue.key, {
          state: "linking",
          taskKey: identity(draft.task),
          clue: draft.clue,
          noteText: draft.noteText,
          noteId: prepared.id,
        });
      }
      setPendingAppend({ ...draft, prepared });
      setMsg("已生成滴答远端追加预览，请确认后再写入远端任务，或取消/仅保留本地关联。");
    } catch (e) {
      setPendingAppend({ ...draft, prepareError: String(e) });
      setMsg("滴答远端追加预览准备失败，可改为仅保留本地关联或取消。");
    }
  }

  async function applyLocalResolveWait(t: UnifiedTask, targetWait: Wait, c: Clue, nextStepText: string, linking: boolean, noteText: string, noteId?: string) {
    const evidence = c.material.title + "\n" + c.material.text;
    const cleanStep = nextStepText.trim();
    await onUpdate(t, (m) => ({
      ...m,
      waits: m.waits.map((w) => (w.id === targetWait.id ? { ...w, resolved: day } : w)),
      steps:
        cleanStep && !m.steps.some((step) => step.text.trim() === cleanStep)
          ? [...m.steps, { id: crypto.randomUUID(), text: cleanStep, done: false }]
          : m.steps,
      links: [...m.links.filter((x) => x.id !== c.material.id || x.text !== c.material.text), c.material],
      note: m.note?.includes(evidence) ? m.note : [m.note, evidence].filter(Boolean).join("\n\n"),
    }));
    await decide(
      c.key,
      linking
        ? { state: "linking", taskKey: identity(t), clue: c, noteText, ...(noteId ? { noteId } : {}) }
        : { state: "linked", taskKey: identity(t) },
    );
    if (runtimeCapabilities.mobile) setMobileReceipt({ task: t, linked: true });
    else onSelect(t);
  }

  async function confirmAppendPreview() {
    const preview = pendingAppend;
    if (!preview) return;
    const cleanStep = preview.nextStepText?.trim() || "";
    const localSummary =
      preview.mode === "resolveWait" && preview.targetWait
        ? cleanStep
          ? `已将「${preview.targetWait.what}」标为已收到，并添加下一步「${cleanStep}」与来源备料`
          : `已将「${preview.targetWait.what}」标为已收到并关联来源备料`
        : `已关联至「${preview.task.title}」并保留来源与本地备注`;

    if (preview.mode === "link") {
      await attach(preview.task, preview.clue, false, undefined, true);
    } else if (preview.mode === "resolveWait" && preview.targetWait) {
      await applyLocalResolveWait(
        preview.task,
        preview.targetWait,
        preview.clue,
        cleanStep,
        true,
        preview.noteText,
        preview.prepared?.id,
      );
    } else if (runtimeCapabilities.mobile) {
      setMobileReceipt({ task: preview.task, linked: true });
    }

    try {
      const prepared = preview.prepared ?? (await prepareClueNoteAction(preview.task, preview.noteText, preview.pending));
      await decide(preview.clue.key, {
        state: "linking",
        taskKey: identity(preview.task),
        clue: preview.clue,
        noteText: preview.noteText,
        noteId: prepared.id,
      });
      const result = ["prepared", "retryable"].includes(prepared.state)
        ? await native<TaskNoteAction>("submitNote", { id: prepared.id })
        : ["unknown", "writing"].includes(prepared.state)
          ? await native<TaskNoteAction>("inspectNote", { id: prepared.id })
          : prepared;
      if (result.state === "confirmed") {
        await decide(preview.clue.key, { state: "linked", taskKey: identity(preview.task) });
      }
      const remoteText = sourceNoteStatus(result);
      setPendingAppend(null);
      setSplitReceipt({
        local: { status: "ok", text: localSummary },
        remote: {
          status: result.state === "confirmed" ? "ok" : result.state === "cancelled" ? "cancelled" : "pending",
          text: remoteText,
        },
        task: preview.task,
      });
      const summary = `${localSummary}。${remoteText}`;
      setMsg(summary);
      setToast({ text: summary });
    } catch (e) {
      const remoteErr = "滴答备注待处理：" + String(e);
      setPendingAppend(null);
      setSplitReceipt({
        local: { status: "ok", text: localSummary },
        remote: { status: "error", text: remoteErr },
        task: preview.task,
      });
      const summary = `${localSummary}。${remoteErr}`;
      setMsg(summary);
      setToast({ text: summary, error: true });
    }
  }

  async function confirmPreviewCancelled(preview: PendingAppendPreview) {
    if (!preview.prepared) {
      if (preview.mode === "recovery") throw Error("尚未取得回执，请先核对上次写入结果。");
      return;
    }
    const receipt = preview.prepared;
    if (receipt.state === "cancelled") return;
    if (!["prepared", "retryable"].includes(receipt.state)) throw Error("当前回执无法取消，请先核对远端状态。");
    const result = await native<TaskNoteAction>("cancelNote", { id: receipt.id });
    if (result.state !== "cancelled") throw Error("滴答追加预览未确认取消，请核对来源操作记录。");
  }

  async function keepLocalOnlyFromPreview() {
    const preview = pendingAppend;
    if (!preview) return;
    const cleanStep = preview.nextStepText?.trim() || "";
    await confirmPreviewCancelled(preview);
    if (preview.mode === "link") {
      await attach(preview.task, preview.clue, false, undefined, false);
    } else if (preview.mode === "resolveWait" && preview.targetWait) {
      await applyLocalResolveWait(
        preview.task,
        preview.targetWait,
        preview.clue,
        cleanStep,
        false,
        preview.noteText,
      );
    } else {
      await decide(preview.clue.key, { state: "linked", taskKey: identity(preview.task) });
      onSelect(preview.task);
    }
    const localSummary =
      preview.mode === "resolveWait" && preview.targetWait
        ? cleanStep
          ? `已将「${preview.targetWait.what}」标为已收到，并添加本地下一步「${cleanStep}」`
          : `已将「${preview.targetWait.what}」标为已收到并完成本地关联`
        : `已关联至「${preview.task.title}」并保留来源与本地备注`;
    setPendingAppend(null);
    setSplitReceipt({
      local: { status: "ok", text: localSummary },
      remote: { status: "cancelled", text: "已取消滴答远端追加，原任务内容未改动" },
      task: preview.task,
    });
    const summary = `${localSummary}；滴答远端未改动。`;
    setMsg(summary);
    setToast({ text: summary });
  }

  async function cancelAppendPreview() {
    const preview = pendingAppend;
    if (!preview) return;
    await confirmPreviewCancelled(preview);
    setPendingAppend(null);
    setSplitReceipt({
      local: {
        status: "unchanged",
        text: preview.mode === "recovery" ? "保持待核对状态，本地关联未变更" : "已取消关联，本地备注与等待状态未改动",
      },
      remote: { status: "cancelled", text: "已取消滴答远端追加预览，远端任务未改动" },
      task: preview.task,
    });
    const summary = "已取消远端追加预览，本地与滴答均未改动。";
    setMsg(summary);
    setToast({ text: summary });
  }

  async function link(t: UnifiedTask, c: Clue, pending?: Decision) {
    const noteText = pending?.noteText ?? (c.material.title + "\n" + c.material.text);
    await openAppendPreview({
      mode: pending ? "recovery" : "link",
      task: t,
      clue: c,
      noteText,
      pending,
    });
  }

  async function resolveWaitAndAdvance(t: UnifiedTask, targetWait: Wait, c: Clue, nextStepText?: string) {
    const cleanStep = nextStepText?.trim() || "";
    const noteText = cleanStep
      ? `${c.material.title}\n${c.material.text}\n（已收到「${targetWait.what}」，下一步：${cleanStep}）`
      : `${c.material.title}\n${c.material.text}\n（已收到「${targetWait.what}」）`;
    await openAppendPreview({
      mode: "resolveWait",
      task: t,
      clue: c,
      noteText,
      targetWait,
      nextStepText: cleanStep,
    });
  }
  function clueTitle(c: Clue) {
    return edits[c.key] ?? harvestByKey.get(c.key)?.title ?? c.title;
  }
  async function create(c: Clue, kind: AdoptionMode, options?: AdoptionOptions) {
    const old = read<DecisionMap>("clues", {})[c.key];
    const lib = old?.libraryId || destination;
    const title = old?.title || clueTitle(c).trim();
    if (!lib || !title) throw Error("请选择滴答资料库并填写行动标题。");
    if (!old?.requestId && kind === "today" && planFull) throw Error("今日计划已满，请先移出一项。");
    const requestId = old?.requestId || crypto.randomUUID();
    const intent = {
      clue: c,
      requestId,
      sourceId: old?.sourceId,
      libraryId: lib,
      title,
      projectId: old?.requestId ? old.projectId : options?.projectId,
      priority: old?.requestId ? (old.priority ?? 0) : (options?.priority ?? 0),
      day: old?.requestId ? old.day : kind === "today" ? day : undefined,
      wait: old?.requestId
        ? old.wait
        : kind === "wait"
          ? { id: requestId, who: who.trim(), what: what.trim(), review, blocking }
          : undefined,
    };
    await decide(c.key, { ...intent, state: "creating" });
    const receipt = await native<Receipt>("createTask", {
      requestId,
      libraryId: lib,
      title,
      projectId: intent.projectId,
      priority: intent.priority,
    });
    if (receipt.state !== "confirmed" || !receipt.task) {
      if (receipt.state === "failed") {
        const remaining = read<DecisionMap>("clues", {});
        delete remaining[c.key];
        await write("clues", remaining);
        setTick((v) => v + 1);
      } else await decide(c.key, { ...intent, state: "unknown", sourceId: receipt.sourceId || old?.sourceId });
      throw Error(receipt.error || "滴答写入尚未确认。核对原回执，或关联已出现的任务。");
    }
    if (intent.projectId) {
      void write("harvester.lastProject", intent.projectId);
    }
    setPanelKey("");
    await Promise.all([attach(receipt.task, c, intent.day || false, intent.wait), onRefresh()]);
    const targetName =
      (intent.projectId && projectOptions.find(([id]) => id === intent.projectId)?.[1]) ||
      receipt.task.collectionName ||
      "收件箱";
    const text =
      receipt.error ||
      (intent.wait
        ? `已写入滴答「${targetName}」并设为等待（等 ${intent.wait.who}）。`
        : intent.day
          ? `已写入滴答「${targetName}」并排入今日计划。`
          : `已写入滴答「${targetName}」，来源已保留。`);
    setMsg(text);
    setToast({ text });
  }
  function openAdoption(c: Clue, mode: AdoptionMode, toggle = false) {
    if (toggle && panelKey === c.key && panelMode === mode) {
      setPanelKey("");
      return;
    }
    if (panelKey !== c.key) {
      const harvest = harvestByKey.get(c.key);
      const edited = edits[c.key];
      const parsed =
        edited === undefined && harvest?.waitDraft?.who
          ? harvest.waitDraft
          : parseWaitFromText(edited ?? (c.material.text || harvest?.title || c.title), day);
      const remembered = read<string>("harvester.lastProject", "");
      const validRemembered = remembered && projectOptions.some(([id]) => id === remembered) ? remembered : "";
      setAdoptToday(false);
      setAdoptProject(validRemembered);
      setAdoptPriority(0);
      setWho(parsed.who);
      setWhat(parsed.what);
      setReview(parsed.review);
      setBlocking(parsed.blocking);
    }
    setPanelKey(c.key);
    setPanelMode(mode);
  }

  const enabledSourceCount = selectedDocLibraries.length + (sourcePrefs.includeJournals ? 1 : 0);

  useEffect(()=>{
    if (!runtimeCapabilities.mobile || !opened) return;
    if (!window.history.state?.hubMobileHarvest) window.history.pushState({...window.history.state,hubMobileHarvest:true},"");
    const pop=(event:PopStateEvent)=>{
      if(!event.state?.hubMobileHarvest){event.stopImmediatePropagation();setOpen(false);setMobileClue("");setMobileReceipt(null);setShowScanOptions(false);}
      else if(mobileClue && !event.state?.hubHarvestClue){event.stopImmediatePropagation();setMobileClue("");setMobileReceipt(null);}
    };
    window.addEventListener("popstate",pop,true);
    return ()=>window.removeEventListener("popstate",pop,true);
  },[opened,mobileClue]);
  const mobileInbox = runtimeCapabilities.mobile && opened;
  const header = mobileInbox ? document.querySelector(".mobile-hub-header") : null;
  const receipts = mobileInbox && !mobileClue ? Object.entries(decisions).flatMap(([key, decision]) => {
    if (decision.state !== "linked" || !decision.taskKey) return [];
    const task = tasks.find(t => identity(t) === decision.taskKey);
    return task ? [{key,task}] : [];
  }) : [];
  const [preferLocalDecision, setPreferLocalDecision] = useState(false);
  useEffect(() => { setPreferLocalDecision(false); }, [mobileClue]);
  const localReceipt = savedLocal.find(r => r.entry.key === mobileClue)
    ?? (mobileClue ? savedLocal.find(r => localHarvestKey(r.entry.key) === localHarvestKey(mobileClue)) : undefined);
  const localDecision = mobileInbox && !!mobileClue && !!onOpenLocalTask && (!writable.length || !!localReceipt || preferLocalDecision);
  const visibleClues = mobileInbox ? clues.filter(c => c.key === mobileClue) : clues.slice(0,limit);
  const activeMobileClue = visibleClues[0];
  const activeMobileReason = activeMobileClue
    ? harvestByKey.get(activeMobileClue.key)?.reason ||
      "识别到可执行行动句，可新建任务或补充到已有任务"
    : undefined;
  return (
    <section className={"aw-harvester" + (mobileInbox ? " bw-harvest-open" : "")}
      data-scan-options={showScanOptions}>
      {header && createPortal(<div className="bw-task-subhead">
        <button type="button" aria-label={mobileClue ? "返回候选列表" : "返回任务"} onClick={() => window.history.back()}>‹ 返回</button>
        <strong>{mobileClue ? (localReceipt || mobileReceipt ? "采纳回执" : "判断候选") : "行动捕手"}</strong>
      </div>,header)}
      <button className="aw-capture-toggle" aria-expanded={opened} onClick={() => opened && runtimeCapabilities.mobile && window.history.state?.hubMobileHarvest ? window.history.back() : setOpen(!opened)}>
        <strong>
          <Sparkles size={14} aria-hidden="true" />
          <span>
            行动捕手 · {pendingClues.length} {runtimeCapabilities.mobile && !opened ? "待判断" : "条新线索"}
            {(!runtimeCapabilities.mobile || opened) && matchCount > 0 && <> · {matchCount} 条可关联</>}
            {(!runtimeCapabilities.mobile || opened) && scannedRecords.length > 0 && <> · 已读 {scannedRecords.length} 段</>}
            {(!runtimeCapabilities.mobile || opened) && pendingUnits.length > 0 && docsSettled && <> · 待读 {pendingUnits.length} 段</>}
          </span>
        </strong>
        <small>{opened ? "收起 ▴" : "展开处理 ▾"}</small>
      </button>
      {mobileInbox && !mobileClue && <div className="bw-harvest-index">
        <h3>待判断 <small>{pendingClues.length}</small></h3>
        {pendingClues.length === 0 && <p>{(receipts.length || savedLocal.length) ? "候选已全部处理" : "暂无待判断的候选"}</p>}
        {pendingClues.slice(0,limit).map(c => <button key={c.key} type="button" className="bw-clue-row" onClick={() => {
          window.history.pushState({...window.history.state,hubHarvestClue:c.key},"");
          setMobileClue(c.key);setMobileReceipt(null);
        }}><strong>{c.title}</strong><span>{c.material.text}</span><small>{c.material.title} ›</small></button>)}
        {pendingClues.length>limit && <button onClick={()=>setLimit(limit+CLUES_PER_PAGE)}>查看更多候选</button>}
        {savedLocal.length>0 && <><h3>本机采纳回执 <small>{savedLocal.length}</small></h3>{savedLocal.map(({entry,task})=><button type="button" key={entry.key} className="bw-clue-row" onClick={()=>{
          window.history.pushState({...window.history.state,hubHarvestClue:entry.key},"");setMobileClue(entry.key);
        }}><strong>{task.title}</strong><small>{entry.mode==="new"?"新建":"补充"} · {entry.list}</small></button>)}</>}
        {receipts.length > 0 && <><h3>采纳回执 <small>{receipts.length}</small></h3>{receipts.map(({key,task}) =>
          <button type="button" className="bw-clue-row" key={key} onClick={() => onSelect(task)}><strong>{task.title}</strong><small>{task.collectionName || "收件箱"} · 打开任务 ›</small></button>)}</>}
        <button type="button" className="bw-harvest-options" aria-expanded={showScanOptions} onClick={() => setShowScanOptions(!showScanOptions)}>扫描与来源设置</button>
      </div>}
      {opened && mobileReceipt && !busy && <section className="bw-harvest-receipt" aria-label="处理回执" aria-live="polite">
        <strong>{mobileReceipt.linked ? "补充任务回执" : "新建任务回执"}</strong>
        <p>{mobileReceipt.task.title} · {mobileReceipt.task.collectionName || "收件箱"}</p>
        {msg && <p>{msg}</p>}
        <button type="button" onClick={() => onSelect(mobileReceipt.task)}>打开对应任务</button>
      </section>}
      {readError && <p role="alert">笔记线索读取失败 · {readError}</p>}
      {mobileInbox && !!mobileClue && !!onOpenLocalTask && writable.length > 0 && !localReceipt && (
        <div className="bw-tabs bw-harvest-mode-switch" role="group" aria-label="移动端处理方式">
          <button type="button" aria-pressed={preferLocalDecision} onClick={() => setPreferLocalDecision(true)}>本机判断与回执</button>
          <button type="button" aria-pressed={!preferLocalDecision} onClick={() => setPreferLocalDecision(false)}>写入滴答清单</button>
        </div>
      )}
      {localDecision && <MobileHarvestDecision drafts={harvestDrafts.current} key={mobileClue} clue={activeMobileClue} reason={activeMobileReason} receipt={localReceipt} onSaved={()=>setTick(n=>n+1)} onOpen={onOpenLocalTask!}/>}
      {opened && !localDecision && (
        <>
          <div
            className={
              "aw-harvester-hint" +
              (aiStatus === "degraded"
                ? " is-degraded"
                : aiStatus === "deferred"
                  ? " is-deferred"
                  : aiStatus === "ready"
                    ? " is-ready"
                    : aiStatus === "idle"
                      ? " is-idle"
                      : "")
            }
            role="status"
          >
            <div className="aw-harvester-hint-lines">
              {syncSummaryParts.length > 0 && (
                <span className="aw-harvester-sync-line">来源同步：{syncSummaryParts.join(" · ")}</span>
              )}
              <span className="aw-harvester-hint-text">
                {aiStatus === "scanning"
                  ? `捕手增量阅读中：已完成 ${aiProgress.done}/${aiProgress.total} 段，剩余 ${pendingUnits.length} 段待读（只读不自动写入滴答）…`
                  : aiStatus === "deferred"
                    ? `${aiReason || "后台扫描已为前台操作让位，空闲后自动继续"}（捕手还有 ${pendingUnits.length} 段没读）`
                    : aiStatus === "degraded"
                      ? `${aiReason || "当前离线或未配置模型，已降级为显式复选框预筛"}（待读 ${pendingUnits.length} 段）`
                      : aiStatus === "ready"
                        ? `捕手已读完：已按内容哈希缓存 ${scannedRecords.length} 段${totalDocCount > 0 ? `（${totalDocCount} 篇文档）` : ""}，只读不自动写入滴答`
                        : pendingUnits.length > 0
                          ? `捕手待读 ${pendingUnits.length} 段（仅只读精选，不自动写入滴答）`
                          : "文档级增量提取就绪（仅只读精选，不自动写入滴答）"}
              </span>
            </div>
            <div className="aw-harvester-hint-actions">
              {(aiStatus === "degraded" || (aiStatus === "deferred" && !hasForegroundJob)) &&
                pendingUnits.length > 0 && (
                  <button type="button" disabled={!!busy} onClick={() => void run("model", () => manualScan())}>
                    <RotateCcw size={12} aria-hidden="true" />{" "}
                    {aiStatus === "deferred" ? "继续扫描" : "重试 AI 扫描"}
                  </button>
                )}
              <button
                type="button"
                className="aw-harvester-sources-btn"
                aria-expanded={sourcesOpen}
                title="选择行动捕手读取的知识库、工作日志和时间范围（默认飞书工作库 + 工作日志）"
                onClick={() => setSourcesOpen((v) => !v)}
              >
                <SlidersHorizontal size={12} aria-hidden="true" />
                <span>
                  读取范围
                  {sourceLibraries.length > 0 ? ` (${enabledSourceCount})` : ""}
                </span>
              </button>
              <button
                type="button"
                className="aw-harvester-memory-btn"
                title="查看本次扫描实际提供的长期记忆、全部已保存记忆与当前任务进展"
                onClick={() => setMemoryOpen(true)}
              >
                <Brain size={12} aria-hidden="true" />
                <span>记忆与进展</span>
              </button>
              <button
                type="button"
                className="aw-harvester-model-btn"
                title={`当前行动捕手生效模型：${effectiveModelLabel}（点击打开模型与速度设置）`}
                aria-label={`当前模型：${effectiveModelLabel}，点击打开模型设置`}
                onClick={() => openCodexSuiteSettings()}
              >
                <Settings2 size={12} aria-hidden="true" />
                <span>{effectiveModelLabel}</span>
              </button>
            </div>
          </div>

          {sourcesOpen && (
            <div
              className="aw-harvester-sources"
              aria-label="行动捕手读取范围设置"
              data-hub-keyboard-scope="action-harvester-sources"
              data-keyboard-open="true"
            >
              <div className="aw-harvester-sources-head">
                <strong>选择要读取的知识库与日志</strong>
                <small>默认选中飞书工作知识库与工作日志；关闭过的库下次打开仍保持关闭。</small>
              </div>
              <div className="aw-harvester-source-list">
                <label className="aw-harvester-source-item">
                  <input
                    type="checkbox"
                    checked={sourcePrefs.includeJournals}
                    onChange={() =>
                      void saveSourcePrefs({ ...sourcePrefs, includeJournals: !sourcePrefs.includeJournals })
                    }
                  />
                  <span className="aw-harvester-source-name">
                    <strong>工作日志</strong>
                    <small>默认开启 · 速记与现场日志</small>
                  </span>
                </label>
                {sourceLibraries.map((lib) => {
                  const checked = isLibraryEnabled(lib);
                  return (
                    <label className="aw-harvester-source-item" key={lib.id}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => void toggleLibrarySource(lib)}
                      />
                      <span className="aw-harvester-source-name">
                        <strong>
                          {lib.name} <em>{providerShortLabel(lib.provider)}</em>
                        </strong>
                        <small>
                          {lib.documentCount} 篇 · 同步至 {formatSyncTime(lib.lastSync, day)}
                        </small>
                      </span>
                    </label>
                  );
                })}
                {sourceLibraries.length === 0 && (
                  <p className="aw-harvester-source-empty">当前尚未接入飞书、Craft 或 Obsidian 知识库。</p>
                )}
              </div>
              <div className="aw-harvester-lookback" role="group" aria-label="补读时间范围">
                <span>补读范围：</span>
                {LOOKBACK_OPTIONS.map((opt) => (
                  <button
                    key={opt.days}
                    type="button"
                    aria-pressed={sourcePrefs.lookbackDays === opt.days}
                    onClick={() => void saveSourcePrefs({ ...sourcePrefs, lookbackDays: opt.days })}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {writable.length > 1 && (
            <div className="aw-clue-footer">
              <select
                aria-label="新任务的滴答资料库"
                value={destination}
                onChange={(e) => {
                  setTarget(e.target.value);
                  setAdoptProject("");
                }}
              >
                <option value="">选择滴答资料库</option>
                {writable.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {toast && (
            <div className={`aw-harvester-toast${toast.error ? " is-error" : ""}`} role="status">
              <span>{toast.text}</span>
              <button type="button" aria-label="关闭提示" onClick={() => setToast(null)}>
                ×
              </button>
            </div>
          )}
          {splitReceipt && (
            <section className="aw-harvester-split-receipt" aria-label="行动捕手分开回执" role="status">
              <div className="aw-harvester-split-head">
                <strong>处理回执（本地 / 滴答远端已分开）</strong>
                <button type="button" aria-label="关闭分开回执" onClick={() => setSplitReceipt(null)}>
                  ×
                </button>
              </div>
              <div className={`aw-harvester-receipt-row is-${splitReceipt.local.status}`}>
                <span>本地回执</span>
                <p>{splitReceipt.local.text}</p>
              </div>
              <div className={`aw-harvester-receipt-row is-${splitReceipt.remote.status}`}>
                <span>滴答远端回执</span>
                <p>{splitReceipt.remote.text}</p>
              </div>
            </section>
          )}
          <div className="aw-clue-list">
            {visibleClues.map((c) => {
              const isCardBusy = busy === c.key;
              const actionStatus = messageKey === c.key && !isCardBusy && msg && (
                <p className={`aw-clue-status${toast?.error ? " is-error" : ""}`} role="status">
                  {msg}
                </p>
              );
              const matches = possibleMatches.get(c.key) || [];
              const harvest = harvestByKey.get(c.key);
              const autoSelectedId = (() => {
                if (choices[c.key] !== undefined) return choices[c.key];
                const relatedId = harvest?.relatedTaskId;
                if (relatedId) {
                  const related = matches.find((t) => identity(t) === relatedId);
                  if (related) {
                    const relatedMeta = meta
                      ? meta(related)
                      : read<ActionMeta>("task." + identity(related), emptyMeta());
                    const hasExactWait = Boolean(
                      harvest?.resolveWaitId &&
                        relatedMeta.waits.some((w) => !w.resolved && w.id === harvest.resolveWaitId),
                    );
                    const hasSameTitleSibling = matches.some(
                      (t) => identity(t) !== relatedId && t.title.trim() === related.title.trim(),
                    );
                    if (hasExactWait || !hasSameTitleSibling) return relatedId;
                  }
                }
                // When AI already evaluated this clue and left relatedTaskId empty,
                // keep it as a standalone new candidate instead of pre-selecting a keyword hit.
                if (harvest) return "";
                if (matches.length === 1) return identity(matches[0]);
                return "";
              })();
              const selected = tasks.find((t) => identity(t) === autoSelectedId);
              const selectedMeta = selected
                ? meta
                  ? meta(selected)
                  : read<ActionMeta>("task." + identity(selected), emptyMeta())
                : undefined;
              const saved = decisions[c.key];
              const pending = saved?.requestId;
              const choosing = picker === c.key;
              const collection = selected?.collectionName || selected?.documentTitle;
              const unresolvedWaits = selectedMeta ? selectedMeta.waits.filter((w) => !w.resolved) : [];
              const matchedWait =
                selected && harvest?.relatedTaskId === identity(selected) && harvest.resolveWaitId
                  ? unresolvedWaits.find((w) => w.id === harvest.resolveWaitId)
                  : undefined;
              const aiRecommendsNew = Boolean(harvest && !harvest.relatedTaskId);
              const preferWait = harvest?.verdict === "wait" && !selected && (!matches.length || aiRecommendsNew);
              const togglePicker = () => {
                setPicker(choosing ? "" : c.key);
                setMatchSearch("");
              };
              const activeAppendPreview = pendingAppend?.clue.key === c.key ? pendingAppend : null;
              const appendPreviewBox = activeAppendPreview && (
                <section className="aw-harvester-append-preview" aria-label="滴答远端追加预览">
                  <div className="aw-harvester-append-head">
                    <strong>远端追加预览（确认后才写入滴答任务）</strong>
                    <small>
                      目标任务：{activeAppendPreview.task.title} ·{" "}
                      {activeAppendPreview.task.collectionName || activeAppendPreview.task.documentTitle || "收件箱"} ·{" "}
                      {activeAppendPreview.task.libraryName}
                    </small>
                  </div>
                  {activeAppendPreview.prepared ? (
                    <div className="aw-harvester-append-diff">
                      <div>
                        <span>追加前</span>
                        <pre>{activeAppendPreview.prepared.before || "（原任务当前无备注）"}</pre>
                      </div>
                      <div>
                        <span>追加后预览</span>
                        <pre>{activeAppendPreview.prepared.after}</pre>
                      </div>
                    </div>
                  ) : (
                    <div className="aw-harvester-append-error" role="alert">
                      <strong>滴答远端预览准备失败</strong>
                      <p>{activeAppendPreview.prepareError || "无法读取远端任务版本，暂不可写入远端。"}</p>
                      <small>待保留本地内容：{activeAppendPreview.noteText}</small>
                    </div>
                  )}
                  <div className="aw-harvester-append-actions">
                    <button
                      type="button"
                      className="aw-primary"
                      disabled={
                        !!busy ||
                        !activeAppendPreview.prepared ||
                        !["prepared", "retryable", "unknown", "writing"].includes(activeAppendPreview.prepared.state)
                      }
                      onClick={() => void run(c.key, () => confirmAppendPreview())}
                    >
                      {isCardBusy ? <Loader2 size={13} className="aw-spin" aria-hidden="true" /> : null}
                      {isCardBusy ? "正在写入滴答…" : "确认追加到滴答"}
                    </button>
                    <button
                      type="button"
                      className="aw-clue-pill"
                      disabled={!!busy}
                      onClick={() => void run(c.key, () => keepLocalOnlyFromPreview())}
                    >
                      仅保留本地关联
                    </button>
                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={() => void run(c.key, () => cancelAppendPreview())}
                    >
                      取消
                    </button>
                  </div>
                </section>
              );
              if (!isCardBusy && saved?.state === "linking") {
                const linked = tasks.find((t) => identity(t) === saved.taskKey);
                return (
                  <article key={c.key} className="aw-clue-recovery">
                    <strong>{c.title}</strong>
                    <p>已关联本地备料，滴答备注待核对。</p>
                    <div className="aw-clue-bar">
                      <div className="aw-clue-primary-group">
                        {linked && (
                          <button
                            className="aw-primary"
                            disabled={!!busy}
                            onClick={() => void run(c.key, () => link(linked, c, saved))}
                          >
                            继续核对并追加到原任务
                          </button>
                        )}
                        <button
                          className="aw-clue-pill"
                          disabled={!!busy}
                          onClick={() =>
                            void run(c.key, async () => {
                              if (!activeAppendPreview) {
                                if (!linked) throw Error("未找到关联的滴答任务，请重新选择。");
                                await link(linked, c, saved);
                                return;
                              }
                              await confirmPreviewCancelled(activeAppendPreview);
                              setPendingAppend(null);
                              await decide(c.key, { state: "linked", taskKey: saved.taskKey });
                              setSplitReceipt({
                                local: { status: "ok", text: "已保留本地关联与备料" },
                                remote: { status: "cancelled", text: "已跳过滴答远端追加，远端任务未改动" },
                                task: linked,
                              });
                            })
                          }
                        >
                          仅保留本地关联
                        </button>
                      </div>
                    </div>
                    {appendPreviewBox}
                    {actionStatus}
                  </article>
                );
              }
              if (!isCardBusy && pending) {
                const syncedMatches = tasks.filter(
                  (task) =>
                    task.libraryId === saved.libraryId &&
                    (saved.sourceId
                      ? task.sourceId === saved.sourceId
                      : task.title === saved.title && (!saved.projectId || task.collectionId === saved.projectId)),
                );
                return (
                  <article key={c.key} className="aw-clue-recovery">
                    <strong>{saved.title}</strong>
                    <p>滴答采纳待确认。核对时会沿用原请求，不会重复建任务。</p>
                    <div className="aw-clue-bar">
                      <div className="aw-clue-primary-group">
                        <button
                          className="aw-primary"
                          disabled={!!busy}
                          onClick={() => void run(c.key, () => create(c, "backlog"))}
                        >
                          核对采纳回执
                        </button>
                        {syncedMatches.map((task) => (
                          <button
                            key={identity(task)}
                            className="aw-clue-pill"
                            disabled={!!busy}
                            onClick={() => void run(c.key, () => attach(task, c, saved.day || false, saved.wait))}
                          >
                            采用已同步的任务 · {task.collectionName || task.documentTitle} · {task.sourceId}
                          </button>
                        ))}
                      </div>
                    </div>
                    {actionStatus}
                  </article>
                );
              }
              const adoptProjectName =
                (adoptProject && projectOptions.find(([id]) => id === adoptProject)?.[1]) || "收件箱";
              return (
                <article key={c.key}>
                  <textarea
                    className="aw-clue-title"
                    aria-label="候选行动标题"
                    rows={1}
                    maxLength={500}
                    value={clueTitle(c)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.preventDefault();
                    }}
                    onChange={(e) => {
                      const value = e.target.value.replace(/\r?\n/g, " ");
                      setEdits((v) => ({ ...v, [c.key]: value }));
                    }}
                  />
                  <div className="aw-clue-meta">
                    <Materials items={[c.material]} journals={journals} onOpen={onOpen} appearance="clue" />
                    {matchedWait && (
                      <span className="aw-clue-badge is-resolve">
                        <CheckCircle2 size={11} aria-hidden="true" />
                        等待回传进展
                      </span>
                    )}
                    {!matchedWait && harvest?.verdict === "wait" && (
                      <button
                        type="button"
                        className="aw-clue-badge is-wait"
                        onClick={() => openAdoption(c, "wait", true)}
                      >
                        <Hourglass size={11} aria-hidden="true" />
                        <span>
                          建议设为等待
                          {harvest.waitDraft?.who ? ` · 等 ${harvest.waitDraft.who}` : ""}
                        </span>
                      </button>
                    )}
                    {!matchedWait && harvest?.verdict === "action" && harvest.confidence === "high" && (
                      <span className="aw-clue-badge is-high">AI 提取</span>
                    )}
                    {(harvest?.verdict === "uncertain" || harvest?.confidence === "low") && (
                      <span className="aw-clue-badge is-low">待确认</span>
                    )}
                    {collection && (
                      <span>
                        归属：<b>{collection}</b>
                      </span>
                    )}
                  </div>
                  {harvest?.reason && <p className="aw-clue-reason">依据：{harvest.reason}</p>}
                  <blockquote className="aw-clue-quote">{c.material.text}</blockquote>
                  {selected && matchedWait && (
                    <div className="aw-wait-resolve-banner" role="note">
                      <CheckCircle2 size={14} aria-hidden="true" />
                      <span>
                        建议将原任务等待项<strong>「等 {matchedWait.who} · {matchedWait.what}」</strong>标为已收到
                        {harvest?.nextStepText ? (
                          <>
                            ，并加入下一步<strong>「{harvest.nextStepText}」</strong>
                          </>
                        ) : null}
                      </span>
                    </div>
                  )}
                  {selected ? (
                    <button type="button" className="aw-match" aria-expanded={choosing} onClick={togglePicker}>
                      <Link2 size={14} aria-hidden="true" />
                      <span title={selected.title}>
                        匹配已有任务：<strong>{selected.title}</strong>
                      </span>
                      <span className="aw-match-switch">{choosing ? "收起 ▴" : "切换 ▾"}</span>
                    </button>
                  ) : matches.length > 0 ? (
                    <button type="button" className="aw-match" aria-expanded={choosing} onClick={togglePicker}>
                      <Link2 size={14} aria-hidden="true" />
                      <span>
                        {aiRecommendsNew
                          ? `发现 ${matches.length} 项名称相近任务（建议新建，如需关联可手动选择）`
                          : `发现 ${matches.length} 项相似任务，请选择要关联的任务。`}
                      </span>
                      <span className="aw-match-switch">{choosing ? "收起 ▴" : "选择 ▾"}</span>
                    </button>
                  ) : null}
                  {choosing && (
                    <div
                      className="aw-clue-picker"
                      data-hub-keyboard-scope="action-harvester-picker"
                      data-keyboard-open="true"
                    >
                      <input
                        aria-label="筛选可关联任务"
                        placeholder="按标题查找可关联的任务"
                        value={matchSearch}
                        onChange={(e) => setMatchSearch(e.target.value)}
                      />
                      <select
                        aria-label="关联已有任务"
                        value={selected ? identity(selected) : ""}
                        onChange={(e) => {
                          const value = e.target.value;
                          setChoices((v) => ({ ...v, [c.key]: value }));
                          setPicker("");
                        }}
                      >
                        <option value="">选择已有任务</option>
                        {[
                          ...matches,
                          ...tasks
                            .filter(
                              (t) =>
                                t.status === "open" &&
                                !matches.includes(t) &&
                                (!normalizedMatchSearch ||
                                  (t.title + " " + (t.collectionName || t.documentTitle || ""))
                                    .toLowerCase()
                                    .includes(normalizedMatchSearch)),
                            )
                            .slice(0, 40),
                        ].map((t) => (
                          <option key={identity(t)} value={identity(t)}>
                            {t.title} · {t.collectionName || t.documentTitle} · {t.libraryName}
                            {(duplicateTaskGroups.get(
                              JSON.stringify([t.libraryId, t.collectionId || t.documentTitle, t.title]),
                            ) || 0) > 1
                              ? " · " + t.sourceId.slice(-6)
                              : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div className="aw-clue-actions aw-clue-bar">
                    <div className="aw-clue-actions-left aw-clue-primary-group">
                      {selected && matchedWait ? (
                        <button
                          className="aw-primary"
                          disabled={!!busy}
                          onClick={() =>
                            void run(c.key, () =>
                              resolveWaitAndAdvance(selected, matchedWait, c, harvest?.nextStepText),
                            )
                          }
                        >
                          {isCardBusy ? (
                            <Loader2 size={13} className="aw-spin" aria-hidden="true" />
                          ) : (
                            <CheckCircle2 size={13} aria-hidden="true" />
                          )}{" "}
                          {isCardBusy
                            ? "正在同步滴答…"
                            : harvest?.nextStepText
                              ? "标为已收到并加下一步"
                              : "标为已收到并关联进展"}
                        </button>
                      ) : selected ? (
                        <button
                          className="aw-primary"
                          disabled={!!busy}
                          onClick={() => void run(c.key, () => link(selected, c))}
                        >
                          {isCardBusy ? (
                            <Loader2 size={13} className="aw-spin" aria-hidden="true" />
                          ) : (
                            <Link2 size={13} aria-hidden="true" />
                          )}{" "}
                          {isCardBusy ? "正在同步滴答…" : "关联并补充至已有任务"}
                        </button>
                      ) : null}
                      {selected ? (
                        <button
                          className="aw-clue-pill"
                          aria-expanded={panelKey === c.key}
                          disabled={!!busy || !destination}
                          onClick={() => openAdoption(c, "backlog", true)}
                        >
                          仍新建待办
                        </button>
                      ) : (
                        <>
                          <button
                            className={!preferWait ? "aw-primary" : "aw-clue-pill"}
                            aria-expanded={panelKey === c.key && panelMode !== "wait"}
                            disabled={!!busy || !destination}
                            onClick={() => openAdoption(c, "backlog", true)}
                          >
                            {!matches.length || aiRecommendsNew ? "＋ 采纳到待办" : "仍新建待办"}
                          </button>
                          <button
                            className={preferWait ? "aw-primary" : "aw-clue-pill is-wait"}
                            aria-expanded={panelKey === c.key && panelMode === "wait"}
                            disabled={!!busy || !destination}
                            onClick={() => openAdoption(c, "wait", true)}
                          >
                            <Hourglass size={13} aria-hidden="true" /> 设为等待
                          </button>
                        </>
                      )}
                    </div>
                    <div className="aw-clue-secondary-group">
                      {!matches.length && !selected && (
                        <button
                          className="aw-clue-dismiss"
                          type="button"
                          aria-label="关联已有任务"
                          title="关联已有任务"
                          aria-expanded={choosing}
                          onClick={togglePicker}
                        >
                          <Link2 size={13} aria-hidden="true" />
                        </button>
                      )}
                      <button
                        className="aw-clue-ghost"
                        disabled={!!busy}
                        onClick={() => void run(c.key, () => decide(c.key, { state: "ignored" }))}
                      >
                        忽略
                      </button>
                    </div>
                  </div>
                  {panelKey === c.key && (
                    <form
                      className="aw-form aw-clue-drawer"
                      data-hub-keyboard-scope="action-harvester-drawer"
                      data-keyboard-open="true"
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          e.preventDefault();
                          e.stopPropagation();
                          setPanelKey("");
                        }
                      }}
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (panelMode === "wait" && (!who.trim() || !what.trim())) return;
                        const effectiveMode: AdoptionMode =
                          panelMode === "wait" ? "wait" : adoptToday && !planFull ? "today" : "backlog";
                        void run(c.key, () =>
                          create(c, effectiveMode, { projectId: adoptProject || undefined, priority: adoptPriority }),
                        );
                      }}
                    >
                      {selected && (
                        <div className="aw-clue-drawer-tabs" role="group" aria-label="采纳去向">
                          <button
                            type="button"
                            aria-pressed={panelMode !== "wait"}
                            onClick={() => openAdoption(c, "backlog")}
                          >
                            新建待办
                          </button>
                          <button
                            type="button"
                            aria-pressed={panelMode === "wait"}
                            onClick={() => openAdoption(c, "wait")}
                          >
                            设为等待
                          </button>
                        </div>
                      )}
                      <div className="aw-clue-drawer-top-row">
                        <label>
                          目标清单
                          <select
                            aria-label="目标清单"
                            value={adoptProject}
                            onChange={(e) => setAdoptProject(e.target.value)}
                          >
                            <option value="">收件箱（默认）</option>
                            {projectOptions.map(([id, name]) => (
                              <option key={id} value={id}>
                                {name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          优先级
                          <select
                            aria-label="优先级"
                            value={String(adoptPriority)}
                            onChange={(e) => setAdoptPriority(e.target.value === "5" ? 5 : 0)}
                          >
                            <option value="0">普通</option>
                            <option value="5">高优（!高）</option>
                          </select>
                        </label>
                      </div>
                      {panelMode === "wait" && (
                        <div className="aw-clue-drawer-grid">
                          <label>
                            等谁
                            <input required value={who} onChange={(e) => setWho(e.target.value)} />
                          </label>
                          <label>
                            等什么交付
                            <input required value={what} onChange={(e) => setWhat(e.target.value)} />
                          </label>
                          <label>
                            回看日
                            <input type="date" value={review} onChange={(e) => setReview(e.target.value)} />
                          </label>
                          <div className="aw-clue-quick-dates">
                            <span>快捷回看</span>
                            <div className="aw-tools">
                              <button type="button" className="aw-snooze" onClick={() => setReview(shiftDay(day, 1))}>
                                明天
                              </button>
                              <button type="button" className="aw-snooze" onClick={() => setReview(shiftDay(day, 3))}>
                                +3天
                              </button>
                              <button type="button" className="aw-snooze" onClick={() => setReview(nextMonday(day))}>
                                下周一
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                      <div className="aw-clue-drawer-foot">
                        {panelMode === "wait" ? (
                          <label>
                            <input
                              type="checkbox"
                              checked={blocking}
                              onChange={(e) => setBlocking(e.target.checked)}
                            />
                            阻塞下一步
                          </label>
                        ) : (
                          <label title={planFull ? "今日计划已满 5 项" : `写入滴答「${adoptProjectName}」并加入今日计划`}>
                            <input
                              type="checkbox"
                              aria-label="同时排入今日计划"
                              disabled={planFull}
                              checked={!planFull && adoptToday}
                              onChange={(e) => setAdoptToday(e.target.checked)}
                            />
                            同时排入今日计划{planFull ? "（今日已满）" : ""}
                          </label>
                        )}
                        <div className="aw-tools">
                          <button type="button" disabled={!!busy} onClick={() => setPanelKey("")}>
                            取消
                          </button>
                          <button
                            className="aw-primary"
                            title={`写入滴答 · ${adoptProjectName}`}
                            disabled={!!busy || !destination}
                          >
                            {isCardBusy && <Loader2 size={13} className="aw-spin" aria-hidden="true" />}
                            {isCardBusy
                              ? "正在写入滴答…"
                              : panelMode === "wait"
                                ? "确认采纳并保存等待"
                                : adoptToday && !planFull
                                  ? "确认采纳并排入今天"
                                  : "确认采纳到待办"}
                          </button>
                        </div>
                      </div>
                    </form>
                  )}
                  {appendPreviewBox}
                  {actionStatus}
                </article>
              );
            })}
            {!clues.length && scannedRecords.length > 0 && (
              <p className="aw-harvester-empty">
                当前所选范围已阅读 {scannedRecords.length} 段日志/笔记，暂无需要您处理的待办或等待项。
              </p>
            )}
          </div>
          {scannedRecords.length > 0 && (
            <div className="aw-harvester-filtered">
              <button
                type="button"
                className="aw-filtered-toggle"
                aria-expanded={scannedOpen}
                onClick={() => setScannedOpen((v) => !v)}
              >
                {scannedOpen ? (
                  <ChevronDown size={13} aria-hidden="true" />
                ) : (
                  <ChevronRight size={13} aria-hidden="true" />
                )}
                <span>已增量阅读 {scannedRecords.length} 段日志与文档 · 查看/重扫</span>
              </button>
              {scannedOpen && (
                <div className="aw-filtered-list">
                  {scannedRecords.map(({ unit, record }) => (
                    <div className="aw-filtered-item" key={unit.unitId}>
                      <div className="aw-filtered-main">
                        <div className="aw-clue-meta">
                          <strong>{unit.title}</strong>
                          <span className="aw-filtered-reason">
                            {record.items.length ? `提取 ${record.items.length} 条` : "无个人待办"}
                            {record.modelLabel ? ` · ${record.modelLabel}` : ""}
                          </span>
                        </div>
                        {unit.path && <p className="aw-filtered-quote">{unit.path}</p>}
                      </div>
                      <button
                        type="button"
                        className="aw-rescue-btn"
                        disabled={!!busy}
                        onClick={() => void run(unit.unitId, () => manualScan([unit]))}
                      >
                        <RefreshCw size={11} aria-hidden="true" /> 重扫此篇
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="aw-clue-footer">
            {limit < clues.length && (
              <button onClick={() => setLimit(limit + CLUES_PER_PAGE)}>查看更多线索</button>
            )}
            <button disabled={!!busy || !aiUnits.length} onClick={() => void run("model", () => manualScan())}>
              增量扫描新改动
            </button>
          </div>
        </>
      )}
      {(msg || busy) && (!opened || !clues.slice(0, limit).some((clue) => clue.key === messageKey)) && (
        <p role="status">{busy ? "正在处理…" : msg}</p>
      )}
      <ActionMemoryDialog
        open={memoryOpen}
        onClose={() => setMemoryOpen(false)}
        taskContext={workingMemory}
        recentAudits={recentAudits}
      />
    </section>
  );
}
