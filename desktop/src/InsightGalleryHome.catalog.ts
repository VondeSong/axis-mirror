import {
  CalendarRange, Clover, Compass, Fan, Layers, Link2, ListChecks,
  PackageOpen, ScanSearch, Scale, Sparkles, Workflow, type LucideIcon,
} from "lucide-react";

export const categories = [
  { id: "featured", name: "精选" },
  { id: "review", name: "回顾" },
  { id: "decision", name: "决策" },
  { id: "awareness", name: "觉察" },
  { id: "inspiration", name: "灵感" },
] as const;

export type GalleryCategory = typeof categories[number]["id"];

export type InsightGalleryLens = {
  id: string;
  name: string;
  prompt: string;
  recommendedSkills?: readonly string[];
};

export type CatalogLens = InsightGalleryLens & {
  category: Exclude<GalleryCategory, "featured">;
  description: string;
  icon: LucideIcon;
  featured?: boolean;
};

export const lenses: readonly CatalogLens[] = [
  {
    id: "default-insight", category: "review", icon: Layers, featured: true,
    name: "最近有什么变化", description: "翻翻最近的记录，看看原先的安排有没有要调整的地方。",
    prompt: "最近的记录里，有什么变化会实际影响我原来的安排？有值得说的就告诉我。",
  },
  {
    id: "weekly-review", category: "review", icon: Fan, featured: true,
    recommendedSkills: ["hub-research", "hub-statistics"],
    name: "回看这几次", description: "把几次相似的经历放在一起，看看哪次顺利，哪次卡住了。",
    prompt: "帮我从近期记录里找几次可比较的经历，看看哪次顺利、哪次卡住了，有没有例外？",
  },
  {
    id: "past-lessons", category: "review", icon: Link2,
    name: "上次的经验", description: "找找上次留下的提醒，这回也许正好用得上。",
    prompt: "看看我最近在做什么。以前处理过相似的事吗？上次留下的哪条经验这回也许用得上？",
  },
  {
    id: "resource-audit", category: "review", icon: PackageOpen,
    name: "资源盘点", description: "看看手边已经有什么，还有什么要借、要补或等回音。",
    prompt: "从记录里挑一件我正在准备的事，看看手边已经有什么，还缺什么或等谁回音。",
  },
  {
    id: "sat-vs-sun", category: "decision", icon: Scale, featured: true,
    recommendedSkills: ["hub-research"],
    name: "比较两个选择", description: "并排看两个选择各自的好处，以及还缺哪条消息才能定。",
    prompt: "我近期的记录里，有哪两个还在考虑的选择？把各自的好处和仍需确认的条件放在一起看看。",
  },
  {
    id: "library-options", category: "decision", icon: Compass,
    name: "还有别的办法吗", description: "原来的计划走不通时，找找还有哪些路可以走。",
    prompt: "看看最近有没有一件事的原计划遇到了阻碍。结合我手头已有的条件，还有哪些办法？",
  },
  {
    id: "preclass-checklist", category: "decision", icon: ListChecks, featured: true,
    name: "动手前的清单", description: "把散落在几处的准备工作收在一起，做完一件就勾掉一件。",
    prompt: "帮我挑一件最近要着手的事，把分散在记录里的准备工作整理成一份清单，标出哪些已经就绪。",
  },
  {
    id: "blind-spots", category: "awareness", icon: ScanSearch, featured: true,
    name: "盲区探索", description: "把计划和手头的记录对一对，找出容易忽略的细节。",
    prompt: "把我接下来的安排和相关记录对一对，有没有我可能忽略、又确实有影响的细节？",
  },
  {
    id: "controllable", category: "awareness", icon: Clover,
    name: "可控之事", description: "哪些事现在就能动手，哪些还得等别人回话？",
    prompt: "关于眼下在办的事，哪些我现在就能做，哪些还取决于外部条件？",
  },
  {
    id: "habit-inertia", category: "awareness", icon: Workflow,
    name: "习惯与惯性", description: "从以往的记录里，看看哪些做法重复出现，当时结果怎样。",
    prompt: "翻翻过去的记录，有哪些事情我习惯照旧做？那些做法分别带来了什么结果？",
  },
  {
    id: "signal-noise", category: "awareness", icon: Link2,
    recommendedSkills: ["hub-research"],
    name: "哪些记录用得上", description: "有的记录已经过时，有的只记了一半。看看这次能参考哪些。",
    prompt: "选一件我近期正在判断的事，帮我辨认哪些资料仍然适用，哪些已经过时或不够完整。",
  },
  {
    id: "draft-rewrite", category: "inspiration", icon: Sparkles, featured: true,
    name: "换个说法", description: "想到读这段话的人，把想说的事换成一句更清楚的话。",
    prompt: "看看我最近正在写的内容，有没有一段话能让读的人更容易明白？给我一个保留原意的写法。",
  },
  {
    id: "smooth-opening", category: "inspiration", icon: Fan,
    name: "借个好做法", description: "挑一次特别顺利的经历，想想下次可以借用哪一步。",
    prompt: "从以前顺利完成的事情里，找一个我眼下可以借用的具体做法。哪些条件相似，哪些变了？",
  },
  {
    id: "weekend-flow", category: "inspiration", icon: CalendarRange,
    name: "一起安排", description: "把两件事放进同一张日程，看看怎么排更合适。",
    prompt: "我的近期安排里，有哪些事可以一起考虑？对照时间和地点，看看怎么排更合适。",
  },
];
