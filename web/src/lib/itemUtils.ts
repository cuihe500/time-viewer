import type { BatchItemsPatch, Item, ItemStatus, ItemType, TimePrecision } from "@/api/items";

export interface ItemTypeMeta {
  id: ItemType;
  label: string;
  shortLabel: string;
  bgVar: string;
  fgVar: string;
  dotVar: string;
}

export const ITEM_TYPE_META: Record<ItemType, ItemTypeMeta> = {
  task: {
    id: "task",
    label: "待办任务",
    shortLabel: "待办",
    bgVar: "var(--tv-type-task-bg)",
    fgVar: "var(--tv-type-task-fg)",
    dotVar: "var(--tv-type-task-dot)",
  },
  event: {
    id: "event",
    label: "日程会议",
    shortLabel: "日程",
    bgVar: "var(--tv-type-event-bg)",
    fgVar: "var(--tv-type-event-fg)",
    dotVar: "var(--tv-type-event-dot)",
  },
  followup: {
    id: "followup",
    label: "等待跟进",
    shortLabel: "跟进",
    bgVar: "var(--tv-type-followup-bg)",
    fgVar: "var(--tv-type-followup-fg)",
    dotVar: "var(--tv-type-followup-dot)",
  },
  memo: {
    id: "memo",
    label: "备忘承诺",
    shortLabel: "备忘",
    bgVar: "var(--tv-type-memo-bg)",
    fgVar: "var(--tv-type-memo-fg)",
    dotVar: "var(--tv-type-memo-dot)",
  },
  recurring: {
    id: "recurring",
    label: "周期事项",
    shortLabel: "周期",
    bgVar: "var(--tv-type-recurring-bg)",
    fgVar: "var(--tv-type-recurring-fg)",
    dotVar: "var(--tv-type-recurring-dot)",
  },
  milestone: {
    id: "milestone",
    label: "里程碑",
    shortLabel: "里程碑",
    bgVar: "var(--tv-type-milestone-bg)",
    fgVar: "var(--tv-type-milestone-fg)",
    dotVar: "var(--tv-type-milestone-dot)",
  },
};

export const ITEM_TYPES: readonly ItemType[] = [
  "task",
  "event",
  "followup",
  "memo",
  "recurring",
  "milestone",
];

export const ITEM_STATUS_LABELS: Record<ItemStatus, string> = {
  unscheduled: "待排期",
  todo: "待办",
  in_progress: "进行中",
  waiting: "等待他人",
  done: "已完成",
  cancelled: "已取消",
};

export const ITEM_STATUSES: readonly ItemStatus[] = [
  "unscheduled",
  "todo",
  "in_progress",
  "waiting",
  "done",
  "cancelled",
];

export const TIME_PRECISION_LABELS: Record<TimePrecision, string> = {
  exact: "精确时间",
  date_only: "按天排期",
  fuzzy: "模糊弹性",
  none: "暂未排期",
};

export type ItemPriority = 0 | 1 | 2 | 3;

export const ITEM_PRIORITIES: readonly ItemPriority[] = [0, 1, 2, 3];

export const PRIORITY_META: Record<ItemPriority, { label: string; shortLabel: string; className: string }> = {
  0: { label: "P0 紧急", shortLabel: "P0", className: "bg-rose-500/12 text-rose-700 dark:text-rose-300" },
  1: { label: "P1 高优", shortLabel: "P1", className: "bg-amber-500/15 text-amber-800 dark:text-amber-300" },
  2: { label: "P2 常规", shortLabel: "P2", className: "bg-[var(--tv-surface-subtle)] text-[var(--tv-text-muted)]" },
  3: { label: "P3 低优", shortLabel: "P3", className: "bg-[var(--tv-surface-subtle)] text-[var(--tv-text-subtle)]" },
};

export function getPriorityMeta(priority: number): { label: string; shortLabel: string; className: string } {
  if (priority === 0 || priority === 1 || priority === 2 || priority === 3) {
    return PRIORITY_META[priority];
  }
  return PRIORITY_META[2];
}

export function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

export function endOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
}

export function isSameLocalDay(iso: string | null | undefined, refDate: Date): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  return (
    d.getFullYear() === refDate.getFullYear() &&
    d.getMonth() === refDate.getMonth() &&
    d.getDate() === refDate.getDate()
  );
}

export function isItemClosed(item: Pick<Item, "status">): boolean {
  return item.status === "done" || item.status === "cancelled";
}

export function isItemOverdue(item: Pick<Item, "status" | "due_at" | "time_precision">, now: Date): boolean {
  if (isItemClosed(item) || !item.due_at) {
    return false;
  }
  const due = new Date(item.due_at);
  if (Number.isNaN(due.getTime())) return false;
  if (item.time_precision === "date_only") {
    return due.getTime() < startOfLocalDay(now).getTime();
  }
  return due.getTime() < now.getTime();
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function formatClockTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function formatTimeRange(startIso: string | null, dueIso: string | null): string {
  if (startIso && dueIso) {
    return `${formatClockTime(startIso)} - ${formatClockTime(dueIso)}`;
  }
  if (startIso) {
    return formatClockTime(startIso);
  }
  if (dueIso) {
    return `截止 ${formatClockTime(dueIso)}`;
  }
  return "全天";
}

export function formatItemTimeBadge(
  item: Pick<Item, "status" | "time_precision" | "fuzzy_time_label" | "start_at" | "due_at">,
  now: Date,
): { label: string; tone: "overdue" | "today" | "fuzzy" | "normal" } {
  if (item.time_precision === "fuzzy") {
    return {
      label: item.fuzzy_time_label || "弹性排期",
      tone: "fuzzy",
    };
  }

  const targetIso = item.due_at ?? item.start_at;
  if (!targetIso) {
    return {
      label: item.fuzzy_time_label || "待排期",
      tone: "fuzzy",
    };
  }

  const target = new Date(targetIso);
  if (Number.isNaN(target.getTime())) {
    return { label: "待排期", tone: "fuzzy" };
  }

  const todayStart = startOfLocalDay(now).getTime();
  const targetDayStart = startOfLocalDay(target).getTime();
  const diffDays = Math.round((targetDayStart - todayStart) / 86_400_000);
  const timeSuffix = item.time_precision === "exact" ? ` ${formatClockTime(targetIso)}` : "";

  if (isItemOverdue(item, now)) {
    if (diffDays < 0) {
      return { label: `已逾期 ${Math.abs(diffDays)} 天`, tone: "overdue" };
    }
    return { label: `今日已超时${timeSuffix}`, tone: "overdue" };
  }

  if (diffDays === 0) {
    return { label: `今天${timeSuffix}`, tone: "today" };
  }
  if (diffDays === 1) {
    return { label: `明天${timeSuffix}`, tone: "normal" };
  }
  if (diffDays === 2) {
    return { label: `后天${timeSuffix}`, tone: "normal" };
  }

  const dateLabel = `${target.getMonth() + 1}月${target.getDate()}日`;
  return { label: `${dateLabel}${timeSuffix}`, tone: "normal" };
}

export interface TodayPartitions {
  timeline: Item[];
  focus: Item[];
  followups: Item[];
  sharedRecent: Item[];
  completedToday: Item[];
  unscheduledCount: number;
}

export function partitionTodayItems(items: Item[], now: Date): TodayPartitions {
  const timeline: Item[] = [];
  const focus: Item[] = [];
  const followups: Item[] = [];
  const sharedRecent: Item[] = [];
  const completedToday: Item[] = [];
  let unscheduledCount = 0;

  for (const item of items) {
    if (item.status === "cancelled") {
      continue;
    }

    if (item.status === "done") {
      if (isSameLocalDay(item.completed_at, now) || isSameLocalDay(item.updated_at, now)) {
        completedToday.push(item);
      }
      continue;
    }

    if (item.status === "unscheduled" || item.time_precision === "fuzzy" || (!item.start_at && !item.due_at)) {
      unscheduledCount += 1;
    }

    if (item.project.is_shared) {
      sharedRecent.push(item);
    }

    const startsToday = isSameLocalDay(item.start_at, now);
    const dueToday = isSameLocalDay(item.due_at, now);
    const overdue = isItemOverdue(item, now);

    // 1. Today's schedule / timeline
    if (
      (item.type === "event" && (startsToday || dueToday)) ||
      (item.time_precision === "exact" && startsToday && item.type !== "followup")
    ) {
      timeline.push(item);
    }

    // 2. Waiting / follow-ups
    if (item.type === "followup" || item.status === "waiting") {
      followups.push(item);
      if (item.is_starred) {
        focus.push(item);
      }
      continue;
    }

    // 3. Today focus tasks (overdue, due/starting today, or starred)
    if (overdue || dueToday || startsToday || item.is_starred) {
      if (item.type !== "event" || item.is_starred || overdue) {
        focus.push(item);
      }
    }
  }

  timeline.sort((a, b) => {
    const aTime = new Date(a.start_at ?? a.due_at ?? 0).getTime();
    const bTime = new Date(b.start_at ?? b.due_at ?? 0).getTime();
    return aTime - bTime;
  });

  focus.sort((a, b) => {
    const aOverdue = isItemOverdue(a, now) ? 0 : 1;
    const bOverdue = isItemOverdue(b, now) ? 0 : 1;
    if (aOverdue !== bOverdue) return aOverdue - bOverdue;
    if (a.is_starred !== b.is_starred) return a.is_starred ? -1 : 1;
    if (a.priority !== b.priority) return a.priority - b.priority;
    const aDue = a.due_at ? new Date(a.due_at).getTime() : Number.MAX_SAFE_INTEGER;
    const bDue = b.due_at ? new Date(b.due_at).getTime() : Number.MAX_SAFE_INTEGER;
    return aDue - bDue;
  });

  followups.sort((a, b) => {
    const aOverdue = isItemOverdue(a, now) ? 0 : 1;
    const bOverdue = isItemOverdue(b, now) ? 0 : 1;
    if (aOverdue !== bOverdue) return aOverdue - bOverdue;
    const aDue = a.due_at ? new Date(a.due_at).getTime() : Number.MAX_SAFE_INTEGER;
    const bDue = b.due_at ? new Date(b.due_at).getTime() : Number.MAX_SAFE_INTEGER;
    return aDue - bDue;
  });

  sharedRecent.sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());

  return {
    timeline,
    focus,
    followups,
    sharedRecent: sharedRecent.slice(0, 6),
    completedToday,
    unscheduledCount,
  };
}

export type QuickReschedulePreset = "today" | "tomorrow" | "next_week_fuzzy" | "unschedule";

export function computeQuickReschedule(preset: QuickReschedulePreset, now: Date): BatchItemsPatch {
  switch (preset) {
    case "today": {
      const due = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 18, 0, 0, 0);
      return {
        time_precision: "exact",
        fuzzy_time_label: "",
        start_at: null,
        due_at: due.toISOString(),
        status: "todo",
      };
    }
    case "tomorrow": {
      const due = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 18, 0, 0, 0);
      return {
        time_precision: "exact",
        fuzzy_time_label: "",
        start_at: null,
        due_at: due.toISOString(),
        status: "todo",
      };
    }
    case "next_week_fuzzy":
      return {
        time_precision: "fuzzy",
        fuzzy_time_label: "下周弹性",
        start_at: null,
        due_at: null,
        status: "unscheduled",
      };
    case "unschedule":
      return {
        time_precision: "none",
        fuzzy_time_label: "",
        start_at: null,
        due_at: null,
        status: "unscheduled",
      };
  }
}

export function toLocalDateTimeInputValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function fromLocalDateTimeInputValue(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

export function formatGreeting(now: Date): string {
  const hour = now.getHours();
  if (hour < 6) return "夜深了，辛苦啦";
  if (hour < 11) return "早安";
  if (hour < 14) return "午安";
  if (hour < 18) return "下午好";
  return "晚上好";
}

export function formatChineseTodayHeading(now: Date): string {
  const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  return `${now.getMonth() + 1}月${now.getDate()}日 · ${weekdays[now.getDay()]}`;
}
