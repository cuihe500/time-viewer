import type { Priority, RecurringOccurrence, Tag, Task } from "../types/timeviewer.ts";
import { resolveTaskDotCss, UNTAGGED_COLOR_CSS } from "../types/timeviewer.ts";
import { formatTaskNotePreview } from "./markdownNote.ts";
import { getTopLevelTags, matchesTagFilter, resolveRootTagId } from "./tags.ts";

function parseDateParts(dateStr: string): { year: number; month: number; day: number } {
  const [y, m, d] = dateStr.split("-").map(Number);
  return { year: y, month: m, day: d };
}

function shiftDate(dateStr: string, days: number): string {
  const { year, month, day } = parseDateParts(dateStr);
  const dt = new Date(Date.UTC(year, month - 1, day + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function weekdayNumMon1(dateStr: string): number {
  const { year, month, day } = parseDateParts(dateStr);
  const w = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return w === 0 ? 7 : w;
}

export type BoardMode = "review" | "upcoming";
export type ReviewRange = "week" | "last30" | "month" | "quarter" | "year";
export type UpcomingHorizon = 7 | 14 | 30 | 90;
export type ReviewViz = "curve" | "calendar" | "slots";
export type CurveMode = "compare" | "rate" | "stack";
export type GroupBy = "day" | "week";
export type ListDensity = "compact" | "tight" | "dense";
export type ItemKind = "timeline" | "flex" | "recurring";
export type StatusFilter = "all" | "done" | "undone" | "overdue";
export type PrioFilter = "all" | "P1" | "P2" | "none";
export type TypeFilter = "all" | ItemKind;

export type BoardFocus =
  | { kind: "date"; value: string; label: string }
  | { kind: "bucket"; from: string; to: string; label: string }
  | { kind: "slot"; wd: number; hour: number; label: string };

export interface PeriodBounds {
  from: string;
  to: string;
  effectiveTo: string;
  prevFrom: string;
  prevTo: string;
  label: string;
}

export interface BoardItem {
  id: string;
  entityId: string;
  ruleId?: string;
  title: string;
  note: string;
  type: ItemKind;
  tagId: string;
  priority: Priority;
  date: string; // effective date inside period for bucketing/grouping
  dateStart: string;
  dateEnd: string;
  startMin: number | null;
  duration: number;
  done: boolean;
  subtasksTotal: number;
  subtasksDone: number;
  taskRef?: Task;
  occRef?: RecurringOccurrence;
}

export interface BoardSubtaskBlock {
  id: string;
  parentTask: Task;
  subtaskId: string;
  parentTitle: string;
  title: string;
  tagId: string;
  priority: Priority;
  date: string;
  startMin: number | null;
  duration: number;
  done: boolean;
  activityKind: "scheduled" | "completed";
  completedTime?: string | null;
}

export interface BoardFilterState {
  boardMode: BoardMode;
  tag: string; // "all" | "" | tag.id
  prio: PrioFilter;
  type: TypeFilter;
  status: StatusFilter;
  search?: string;
  focus?: BoardFocus | null;
}

export interface ReviewKpis {
  total: number;
  done: number;
  rate: number;
  rateDelta: number | null;
  subtasksTotal: number;
  subtasksDone: number;
  p1Total: number;
  p1Done: number;
  p1Rate: number;
  p1Delta: number | null;
  recTotal: number;
  recDone: number;
  recRate: number;
  recStreak: number;
  undone: number;
  overdue: number;
  poolBacklog: number;
}

export interface UpcomingKpis {
  pendingTotal: number;
  subtaskBlocksCount: number;
  p1Count: number;
  p1Ratio: number;
  peakDate: string;
  peakCount: number;
  peakDirectCount: number;
  peakSpanningCount: number;
  peakScheduledMinutes: number;
  peakHasConflict: boolean;
  peakLoadRatio: number;
  busyDays: number;
  conflictDays: number;
  recCount: number;
  poolBacklog: number;
}

export interface DailyUpcomingLoad {
  date: string;
  count: number;
  directCount: number;
  spanningCount: number;
  subCount: number;
  p1Count: number;
  scheduledMinutes: number;
  hasConflict: boolean;
  loadRatio: number;
  busy: boolean;
  busyReason: string | null;
}

export interface UpcomingRangeLoad {
  from: string;
  to: string;
  spanDays: number;
  count: number;
  directCount: number;
  spanningCount: number;
  subCount: number;
  p1Count: number;
  scheduledMinutes: number;
  hasConflict: boolean;
  busyDays: number;
  loadRatio: number;
  busy: boolean;
  busyReason: string | null;
}

export interface CurveBucket {
  key: string;
  from: string;
  to: string;
  label: string;
  fullLabel: string;
  kind: "date" | "bucket";
  planned: number;
  completed: number;
  rate: number;
  byTag: Record<string, number>;
}

export interface SlotCell {
  wd: number;
  hour: number;
  count: number;
  done: number;
  subCount: number;
}

export interface UpcomingLoadCard {
  key: string;
  kind: "date" | "bucket";
  from: string;
  to: string;
  spanDays: number;
  titleLeft: string;
  titleRight: string;
  count: number;
  directCount: number;
  spanningCount: number;
  subCount: number;
  p1Count: number;
  scheduledMinutes: number;
  hasConflict: boolean;
  busyDays: number;
  loadRatio: number;
  busy: boolean;
  busyReason: string | null;
  label: string;
}

export interface TagBreakdownRow {
  id: string;
  name: string;
  css: string;
  untagged: boolean;
  count: number;
  pct: number;
}

export const WEEKDAY_CN = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"] as const;
export const BUSY_DAY_MINUTES_THRESHOLD = 360;
export const BUSY_DAY_DIRECT_COUNT_THRESHOLD = 8;
export const BUSY_WEEK_MINUTES_THRESHOLD = 1800;
export const BUSY_WEEK_DIRECT_COUNT_THRESHOLD = 30;
export const BUSY_WEEK_BUSY_DAYS_THRESHOLD = 2;

export function fmtLoadDurationShort(minutes: number): string {
  if (minutes <= 0) return "0h";
  if (minutes < 60) return `${minutes}m`;
  if (minutes % 60 === 0) return `${minutes / 60}h`;
  return `${Number((minutes / 60).toFixed(1))}h`;
}

export function fmtLoadDurationLong(minutes: number): string {
  if (minutes <= 0) return "无定时排期";
  if (minutes < 60) return `${minutes} 分钟`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} 小时` : `${h} 小时 ${m} 分钟`;
}

export function weekStartMon(dateStr: string): string {
  return shiftDate(dateStr, -(weekdayNumMon1(dateStr) - 1));
}

function fmtUtcDate(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function daysBetween(from: string, to: string): number {
  const a = parseDateParts(from);
  const b = parseDateParts(to);
  const tA = Date.UTC(a.year, a.month - 1, a.day);
  const tB = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((tB - tA) / 86400000);
}

export function fmtShortDateCn(dateStr: string): string {
  const { month, day } = parseDateParts(dateStr);
  return `${month}月${day}日`;
}

export function getReviewBounds(todayDate: string, range: ReviewRange, offset: number): PeriodBounds {
  const clampToToday = (d: string) => (d > todayDate ? todayDate : d);
  if (range === "week") {
    const from = shiftDate(weekStartMon(todayDate), offset * 7);
    const to = shiftDate(from, 6);
    const effectiveTo = clampToToday(to);
    const prevFrom = shiftDate(from, -7);
    const prevTo = offset === 0 ? shiftDate(prevFrom, Math.min(6, Math.max(0, daysBetween(from, todayDate)))) : shiftDate(from, -1);
    return {
      from,
      to,
      effectiveTo,
      prevFrom,
      prevTo,
      label: `${from.slice(5).replace("-", "/")} – ${to.slice(5).replace("-", "/")}`,
    };
  }
  if (range === "last30") {
    const to = shiftDate(todayDate, offset * 30);
    const from = shiftDate(to, -29);
    const prevTo = shiftDate(from, -1);
    const prevFrom = shiftDate(prevTo, -29);
    return {
      from,
      to,
      effectiveTo: clampToToday(to),
      prevFrom,
      prevTo,
      label: `${from.slice(5).replace("-", "/")} – ${to.slice(5).replace("-", "/")}`,
    };
  }
  if (range === "month") {
    const p = parseDateParts(todayDate);
    const first = new Date(Date.UTC(p.year, p.month - 1 + offset, 1));
    const last = new Date(Date.UTC(p.year, p.month + offset, 0));
    const prevFirst = new Date(Date.UTC(p.year, p.month - 2 + offset, 1));
    const prevLast = new Date(Date.UTC(p.year, p.month - 1 + offset, 0));
    const from = fmtUtcDate(first);
    const to = fmtUtcDate(last);
    const prevFrom = fmtUtcDate(prevFirst);
    const elapsed = offset === 0 ? Math.max(0, daysBetween(from, todayDate)) : null;
    const prevTo =
      elapsed !== null
        ? fmtUtcDate(new Date(Math.min(prevLast.getTime(), prevFirst.getTime() + elapsed * 86400000)))
        : fmtUtcDate(prevLast);
    return {
      from,
      to,
      effectiveTo: clampToToday(to),
      prevFrom,
      prevTo,
      label: `${first.getUTCFullYear()} 年 ${first.getUTCMonth() + 1} 月`,
    };
  }
  if (range === "quarter") {
    const to = shiftDate(todayDate, offset * 90);
    const from = shiftDate(to, -89);
    const prevTo = shiftDate(from, -1);
    const prevFrom = shiftDate(prevTo, -89);
    return {
      from,
      to,
      effectiveTo: clampToToday(to),
      prevFrom,
      prevTo,
      label: `${from.slice(2).replace(/-/g, "/")} – ${to.slice(2).replace(/-/g, "/")}`,
    };
  }
  const year = parseDateParts(todayDate).year + offset;
  const from = `${year}-01-01`;
  const to = `${year}-12-31`;
  const prevFrom = `${year - 1}-01-01`;
  const prevTo =
    offset === 0
      ? shiftDate(prevFrom, Math.min(364, Math.max(0, daysBetween(from, todayDate))))
      : `${year - 1}-12-31`;
  return {
    from,
    to,
    effectiveTo: clampToToday(to),
    prevFrom,
    prevTo,
    label: `${year} 全年`,
  };
}

export function getUpcomingBounds(todayDate: string, horizon: UpcomingHorizon, offset: number): PeriodBounds {
  const from = shiftDate(todayDate, offset * horizon);
  const to = shiftDate(from, horizon - 1);
  return {
    from,
    to,
    effectiveTo: to,
    prevFrom: from,
    prevTo: to,
    label: `${from.slice(5).replace("-", "/")} – ${to.slice(5).replace("-", "/")}`,
  };
}

export function isBoardItemOverdue(item: Pick<BoardItem, "done" | "type" | "date" | "dateEnd">, todayDate: string): boolean {
  if (item.done) return false;
  const deadline = item.type === "flex" ? item.dateEnd : item.date;
  return deadline < todayDate;
}

export function nextPendingCardStatusFilter(current: StatusFilter, overdueCount: number): StatusFilter {
  if (current === "overdue" || current === "undone") {
    return "all";
  }
  return overdueCount > 0 ? "overdue" : "undone";
}

export function itemCoversDate(item: Pick<BoardItem, "type" | "date" | "dateStart" | "dateEnd">, dateStr: string): boolean {
  if (item.type === "flex") {
    return item.dateStart <= dateStr && item.dateEnd >= dateStr;
  }
  return item.date === dateStr;
}

export function itemOverlapsRange(
  item: Pick<BoardItem, "type" | "date" | "dateStart" | "dateEnd">,
  from: string,
  to: string,
): boolean {
  if (item.type === "flex") {
    return item.dateStart <= to && item.dateEnd >= from;
  }
  return item.date >= from && item.date <= to;
}

export function expandItemDatesInRange(
  item: Pick<BoardItem, "type" | "date" | "dateStart" | "dateEnd">,
  from: string,
  to: string,
): string[] {
  if (item.type !== "flex") {
    return item.date >= from && item.date <= to ? [item.date] : [];
  }
  const start = item.dateStart < from ? from : item.dateStart;
  const end = item.dateEnd > to ? to : item.dateEnd;
  if (start > end) return [];
  const dates: string[] = [];
  let cur = start;
  let guard = 0;
  while (cur <= end && guard++ < 405) {
    dates.push(cur);
    cur = shiftDate(cur, 1);
  }
  return dates;
}

function isoToShanghaiDateTime(iso: string | null | undefined): { date: string; time: string } | null {
  if (!iso) return null;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(dt);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const y = get("year");
  const m = get("month");
  const d = get("day");
  const h = get("hour");
  const min = get("minute");
  if (!y || !m || !d) return null;
  return { date: `${y}-${m}-${d}`, time: h && min ? `${h}:${min}` : "" };
}

export function collectBoardItems(
  tasks: Task[],
  occurrences: RecurringOccurrence[],
  from: string,
  to: string,
): BoardItem[] {
  const items: BoardItem[] = [];

  for (const task of tasks) {
    if (task.deletedAt || task.cancelledAt || task.mode === "pool") continue;
    if (task.mode === "timeline") {
      if (task.date < from || task.date > to) continue;
      items.push({
        id: `task:${task.id}`,
        entityId: task.id,
        title: task.title,
        note: task.note,
        type: "timeline",
        tagId: task.tagId,
        priority: task.priority,
        date: task.date,
        dateStart: task.date,
        dateEnd: task.date,
        startMin: task.startMin,
        duration: task.duration,
        done: task.done,
        subtasksTotal: task.subtasks.length,
        subtasksDone: task.subtasks.filter((s) => s.done).length,
        taskRef: task,
      });
    } else if (task.mode === "flex") {
      const end = task.dateEnd >= task.dateStart ? task.dateEnd : task.dateStart;
      if (end < from || task.dateStart > to) continue;
      const effectiveDate = task.dateStart < from ? from : task.dateStart;
      items.push({
        id: `task:${task.id}`,
        entityId: task.id,
        title: task.title,
        note: task.note,
        type: "flex",
        tagId: task.tagId,
        priority: task.priority,
        date: effectiveDate,
        dateStart: task.dateStart,
        dateEnd: end,
        startMin: null,
        duration: 0,
        done: task.done,
        subtasksTotal: task.subtasks.length,
        subtasksDone: task.subtasks.filter((s) => s.done).length,
        taskRef: task,
      });
    }
  }

  for (const occ of occurrences) {
    if (occ.skipped) continue;
    if (occ.occurrenceDate < from || occ.occurrenceDate > to) continue;
    const occSubs = occ.subtasks ?? [];
    items.push({
      id: `occ:${occ.id}`,
      entityId: occ.id,
      ruleId: occ.ruleId,
      title: occ.title,
      note: occ.note,
      type: "recurring",
      tagId: occ.tagId,
      priority: occ.priority,
      date: occ.occurrenceDate,
      dateStart: occ.occurrenceDate,
      dateEnd: occ.occurrenceDate,
      startMin: occ.mode === "timeline" ? (occ.startMin ?? 9 * 60 + 30) : null,
      duration: occ.mode === "timeline" ? occ.duration : 0,
      done: occ.done,
      subtasksTotal: occSubs.length,
      subtasksDone: occSubs.filter((s) => s.done).length,
      occRef: occ,
    });
  }

  return items;
}

export function collectScheduledSubtasks(
  tasks: Task[],
  from: string,
  to: string,
  filter: Pick<BoardFilterState, "tag" | "prio" | "type">,
  tags: Tag[] = [],
): BoardSubtaskBlock[] {
  const blocks: BoardSubtaskBlock[] = [];
  for (const task of tasks) {
    if (task.deletedAt || task.cancelledAt || task.mode === "pool") continue;
    if (filter.type !== "all" && task.mode !== filter.type) continue;
    if (!matchesTagFilter(tags, task.tagId, filter.tag)) continue;
    if (filter.prio !== "all") {
      if (filter.prio === "none" && task.priority !== "") continue;
      if (filter.prio !== "none" && task.priority !== filter.prio) continue;
    }
    for (const st of task.subtasks) {
      if (!st.schedule) continue;
      if (st.schedule.date < from || st.schedule.date > to) continue;
      blocks.push({
        id: `subblock:${task.id}:${st.id}`,
        parentTask: task,
        subtaskId: st.id,
        parentTitle: task.title,
        title: st.text,
        tagId: task.tagId,
        priority: task.priority,
        date: st.schedule.date,
        startMin: st.schedule.startMin,
        duration: st.schedule.duration,
        done: st.done,
        activityKind: "scheduled",
        completedTime: isoToShanghaiDateTime(st.completedAt)?.time ?? null,
      });
    }
  }
  return blocks;
}

export function collectReviewSubtasks(
  tasks: Task[],
  from: string,
  to: string,
  filter: Pick<BoardFilterState, "tag" | "prio" | "type" | "status">,
  tags: Tag[] = [],
): BoardSubtaskBlock[] {
  if (filter.type === "recurring") return [];
  const blocks: BoardSubtaskBlock[] = [];
  for (const task of tasks) {
    if (task.deletedAt || task.cancelledAt || task.mode === "pool") continue;
    if (filter.type !== "all" && task.mode !== filter.type) continue;
    if (!matchesTagFilter(tags, task.tagId, filter.tag)) continue;
    if (filter.prio !== "all") {
      if (filter.prio === "none" && task.priority !== "") continue;
      if (filter.prio !== "none" && task.priority !== filter.prio) continue;
    }
    for (const st of task.subtasks) {
      if (filter.status === "done" && !st.done) continue;
      if ((filter.status === "undone" || filter.status === "overdue") && st.done) continue;
      const doneParts = st.done ? isoToShanghaiDateTime(st.completedAt) : null;
      if (doneParts && doneParts.date >= from && doneParts.date <= to) {
        blocks.push({
          id: `subrev:${task.id}:${st.id}`,
          parentTask: task,
          subtaskId: st.id,
          parentTitle: task.title,
          title: st.text,
          tagId: task.tagId,
          priority: task.priority,
          date: doneParts.date,
          startMin: st.schedule?.date === doneParts.date ? st.schedule.startMin : null,
          duration: st.schedule?.date === doneParts.date ? st.schedule.duration : 0,
          done: true,
          activityKind: "completed",
          completedTime: doneParts.time || null,
        });
      } else if (st.schedule && st.schedule.date >= from && st.schedule.date <= to) {
        blocks.push({
          id: `subrev:${task.id}:${st.id}`,
          parentTask: task,
          subtaskId: st.id,
          parentTitle: task.title,
          title: st.text,
          tagId: task.tagId,
          priority: task.priority,
          date: st.schedule.date,
          startMin: st.schedule.startMin,
          duration: st.schedule.duration,
          done: st.done,
          activityKind: "scheduled",
          completedTime: doneParts?.time ?? null,
        });
      }
    }
  }
  return blocks;
}

export function filterBoardItems(
  items: BoardItem[],
  filter: BoardFilterState,
  todayDate: string,
  applyListFilters = false,
  tags: Tag[] = [],
): BoardItem[] {
  const q = applyListFilters ? (filter.search ?? "").trim().toLowerCase() : "";
  return items.filter((item) => {
    if (!matchesTagFilter(tags, item.tagId, filter.tag)) return false;
    if (filter.prio !== "all") {
      if (filter.prio === "none" && item.priority !== "") return false;
      if (filter.prio !== "none" && item.priority !== filter.prio) return false;
    }
    if (filter.type !== "all" && item.type !== filter.type) return false;
    if (filter.boardMode === "review" && filter.status !== "all") {
      if (filter.status === "done" && !item.done) return false;
      if (filter.status === "undone" && item.done) return false;
      if (filter.status === "overdue" && !isBoardItemOverdue(item, todayDate)) return false;
    }
    if (applyListFilters && filter.focus) {
      if (filter.focus.kind === "date" && !itemCoversDate(item, filter.focus.value)) return false;
      if (filter.focus.kind === "bucket" && !itemOverlapsRange(item, filter.focus.from, filter.focus.to)) return false;
      if (filter.focus.kind === "slot") {
        if (item.startMin === null || weekdayNumMon1(item.date) !== filter.focus.wd) return false;
        const startH = Math.floor(item.startMin / 60);
        const endH = Math.floor((item.startMin + Math.max(1, item.duration) - 1) / 60);
        if (filter.focus.hour < startH || filter.focus.hour > endH) return false;
      }
    }
    if (
      q &&
      !(
        item.title.toLowerCase().includes(q) ||
        item.note.toLowerCase().includes(q) ||
        formatTaskNotePreview(item.note).toLowerCase().includes(q)
      )
    ) {
      return false;
    }
    return true;
  });
}

export function computeReviewKpis(
  items: BoardItem[],
  prevItems: BoardItem[],
  recentOccurrences: RecurringOccurrence[],
  poolBacklog: number,
  todayDate: string,
): ReviewKpis {
  const total = items.length;
  const done = items.filter((i) => i.done).length;
  const rate = total ? Math.round((done / total) * 100) : 0;
  const prevRate = prevItems.length
    ? Math.round((prevItems.filter((i) => i.done).length / prevItems.length) * 100)
    : null;

  const subtasksTotal = items.reduce((s, i) => s + i.subtasksTotal, 0);
  const subtasksDone = items.reduce((s, i) => s + i.subtasksDone, 0);

  const p1Items = items.filter((i) => i.priority === "P1");
  const p1Done = p1Items.filter((i) => i.done).length;
  const p1Rate = p1Items.length ? Math.round((p1Done / p1Items.length) * 100) : 0;
  const prevP1 = prevItems.filter((i) => i.priority === "P1");
  const prevP1Rate = prevP1.length ? Math.round((prevP1.filter((i) => i.done).length / prevP1.length) * 100) : null;

  const recItems = items.filter((i) => i.type === "recurring" && i.date <= todayDate);
  const recDone = recItems.filter((i) => i.done).length;
  const recRate = recItems.length ? Math.round((recDone / recItems.length) * 100) : 0;

  // Compute recurring streak ending at/before todayDate across recentOccurrences
  const recByDate = new Map<string, RecurringOccurrence[]>();
  for (const occ of recentOccurrences) {
    if (occ.skipped || occ.occurrenceDate > todayDate) continue;
    const list = recByDate.get(occ.occurrenceDate);
    if (list) list.push(occ);
    else recByDate.set(occ.occurrenceDate, [occ]);
  }
  let recStreak = 0;
  let checkDate = todayDate;
  for (let i = 0; i < 90; i++) {
    const dayRecs = recByDate.get(checkDate);
    if (!dayRecs || dayRecs.length === 0) {
      checkDate = shiftDate(checkDate, -1);
      continue;
    }
    if (dayRecs.some((o) => o.done)) {
      recStreak += 1;
      checkDate = shiftDate(checkDate, -1);
    } else {
      break;
    }
  }

  return {
    total,
    done,
    rate,
    rateDelta: prevRate === null ? null : rate - prevRate,
    subtasksTotal,
    subtasksDone,
    p1Total: p1Items.length,
    p1Done,
    p1Rate,
    p1Delta: prevP1Rate === null ? null : p1Rate - prevP1Rate,
    recTotal: recItems.length,
    recDone,
    recRate,
    recStreak,
    undone: items.filter((i) => !i.done).length,
    overdue: items.filter((i) => isBoardItemOverdue(i, todayDate)).length,
    poolBacklog,
  };
}

function detectTimeConflict(intervals: { startMin: number; duration: number }[]): boolean {
  const sorted = intervals
    .filter((iv) => iv.duration > 0)
    .map((iv) => ({ start: iv.startMin, end: iv.startMin + iv.duration }))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  let maxEnd = -1;
  for (const iv of sorted) {
    if (iv.start < maxEnd) return true;
    if (iv.end > maxEnd) maxEnd = iv.end;
  }
  return false;
}

export function buildDailyUpcomingLoadMap(
  items: BoardItem[],
  subBlocks: BoardSubtaskBlock[],
  from: string,
  to: string,
): Map<string, DailyUpcomingLoad> {
  const pending = items.filter((i) => !i.done);
  const pendingSubs = subBlocks.filter((s) => !s.done && !s.parentTask.done);

  const subsByDate = new Map<string, BoardSubtaskBlock[]>();
  const parentIdsWithSubByDate = new Map<string, Set<string>>();
  for (const sub of pendingSubs) {
    if (sub.date < from || sub.date > to) continue;
    const list = subsByDate.get(sub.date);
    if (list) list.push(sub);
    else subsByDate.set(sub.date, [sub]);
    let pSet = parentIdsWithSubByDate.get(sub.date);
    if (!pSet) {
      pSet = new Set<string>();
      parentIdsWithSubByDate.set(sub.date, pSet);
    }
    pSet.add(sub.parentTask.id);
  }

  const mainByDate = new Map<string, BoardItem[]>();
  const result = new Map<string, DailyUpcomingLoad>();
  let cur = from;
  let guard = 0;
  while (cur <= to && guard++ < 400) {
    mainByDate.set(cur, []);
    cur = shiftDate(cur, 1);
  }
  for (const it of pending) {
    for (const d of expandItemDatesInRange(it, from, to)) {
      const list = mainByDate.get(d);
      if (list) list.push(it);
    }
  }

  for (const [date, coveringMain] of mainByDate.entries()) {
    const daySubs = subsByDate.get(date) ?? [];
    const parentSubSet = parentIdsWithSubByDate.get(date);
    const intervals: { startMin: number; duration: number }[] = [];
    let spanningCount = 0;
    let directMainCount = 0;
    let p1Count = 0;

    for (const it of coveringMain) {
      if (it.priority === "P1") p1Count += 1;
      if (it.startMin !== null && it.duration > 0) {
        intervals.push({ startMin: it.startMin, duration: it.duration });
      }
      if (it.type === "flex" && it.dateEnd > it.dateStart) {
        spanningCount += 1;
      } else if (it.type === "flex" && parentSubSet?.has(it.entityId)) {
        // Single-day flex task already broken into scheduled subtasks on this day: count its subtasks instead of double counting
      } else {
        directMainCount += 1;
      }
    }

    for (const sub of daySubs) {
      if (sub.startMin !== null && sub.duration > 0) {
        intervals.push({ startMin: sub.startMin, duration: sub.duration });
      }
    }

    const scheduledMinutes = intervals.reduce((sum, iv) => sum + iv.duration, 0);
    const hasConflict = detectTimeConflict(intervals);
    const directCount = directMainCount + daySubs.length;
    const busyByMinutes = scheduledMinutes >= BUSY_DAY_MINUTES_THRESHOLD;
    const busyByCount = directCount >= BUSY_DAY_DIRECT_COUNT_THRESHOLD;
    const busy = hasConflict || busyByMinutes || busyByCount;
    const loadRatio = Math.max(
      scheduledMinutes / BUSY_DAY_MINUTES_THRESHOLD,
      directCount / BUSY_DAY_DIRECT_COUNT_THRESHOLD,
      hasConflict ? 1 : 0,
    );

    let busyReason: string | null = null;
    if (busy) {
      if (hasConflict) {
        busyReason = "时段冲突";
      } else if (busyByMinutes && busyByCount) {
        busyReason = `已排 ${fmtLoadDurationShort(scheduledMinutes)} · ${directCount} 项`;
      } else if (busyByMinutes) {
        busyReason = `已排 ${fmtLoadDurationShort(scheduledMinutes)}`;
      } else {
        busyReason = `落地 ${directCount} 项`;
      }
    }

    result.set(date, {
      date,
      count: coveringMain.length,
      directCount,
      spanningCount,
      subCount: daySubs.length,
      p1Count,
      scheduledMinutes,
      hasConflict,
      loadRatio,
      busy,
      busyReason,
    });
  }

  return result;
}

export function summarizeUpcomingRangeLoad(
  dailyMap: Map<string, DailyUpcomingLoad>,
  items: BoardItem[],
  from: string,
  to: string,
): UpcomingRangeLoad {
  const spanDays = Math.max(1, daysBetween(from, to) + 1);
  let scheduledMinutes = 0;
  let directCount = 0;
  let subCount = 0;
  let busyDays = 0;
  let hasConflict = false;

  let cur = from;
  let guard = 0;
  while (cur <= to && guard++ < 400) {
    const day = dailyMap.get(cur);
    if (day) {
      scheduledMinutes += day.scheduledMinutes;
      directCount += day.directCount;
      subCount += day.subCount;
      if (day.busy) busyDays += 1;
      if (day.hasConflict) hasConflict = true;
    }
    cur = shiftDate(cur, 1);
  }

  const pending = items.filter((i) => !i.done);
  const covering = pending.filter((i) => itemOverlapsRange(i, from, to));
  const count = covering.length;
  const p1Count = covering.filter((i) => i.priority === "P1").length;
  const spanningCount = covering.filter((i) => i.type === "flex" && i.dateEnd > i.dateStart).length;

  const weekMinutesThreshold = Math.max(
    BUSY_DAY_MINUTES_THRESHOLD,
    Math.round((BUSY_WEEK_MINUTES_THRESHOLD * spanDays) / 7),
  );
  const weekCountThreshold = Math.max(
    BUSY_DAY_DIRECT_COUNT_THRESHOLD,
    Math.round((BUSY_WEEK_DIRECT_COUNT_THRESHOLD * spanDays) / 7),
  );
  const weekBusyDaysThreshold = spanDays <= 2 ? 1 : BUSY_WEEK_BUSY_DAYS_THRESHOLD;

  const busyByMinutes = scheduledMinutes >= weekMinutesThreshold;
  const busyByCount = directCount >= weekCountThreshold;
  const busyByDays = busyDays >= weekBusyDaysThreshold;
  const busy = hasConflict || busyByMinutes || busyByCount || busyByDays;
  const loadRatio = Math.max(
    scheduledMinutes / weekMinutesThreshold,
    directCount / weekCountThreshold,
    busyDays / weekBusyDaysThreshold,
    hasConflict ? 1 : 0,
  );

  let busyReason: string | null = null;
  if (busy) {
    if (hasConflict) {
      busyReason = "含时段冲突";
    } else if (busyByMinutes) {
      busyReason = `已排 ${fmtLoadDurationShort(scheduledMinutes)}`;
    } else if (busyByDays) {
      busyReason = `含 ${busyDays} 天高负荷`;
    } else {
      busyReason = `落地 ${directCount} 项`;
    }
  }

  return {
    from,
    to,
    spanDays,
    count,
    directCount,
    spanningCount,
    subCount,
    p1Count,
    scheduledMinutes,
    hasConflict,
    busyDays,
    loadRatio,
    busy,
    busyReason,
  };
}

function isHeavierDay(a: DailyUpcomingLoad, b: DailyUpcomingLoad): boolean {
  if (a.loadRatio !== b.loadRatio) return a.loadRatio > b.loadRatio;
  if (a.hasConflict !== b.hasConflict) return a.hasConflict;
  if (a.scheduledMinutes !== b.scheduledMinutes) return a.scheduledMinutes > b.scheduledMinutes;
  if (a.directCount !== b.directCount) return a.directCount > b.directCount;
  return a.count > b.count;
}

export function computeUpcomingKpis(
  items: BoardItem[],
  subBlocks: BoardSubtaskBlock[],
  bounds: PeriodBounds,
  poolBacklog: number,
): UpcomingKpis {
  const pending = items.filter((i) => !i.done);
  const pendingSubBlocks = subBlocks.filter((s) => !s.done && !s.parentTask.done);
  const p1Count = pending.filter((i) => i.priority === "P1").length;
  const recCount = pending.filter((i) => i.type === "recurring").length;

  const dailyMap = buildDailyUpcomingLoadMap(items, subBlocks, bounds.from, bounds.to);
  let peak: DailyUpcomingLoad | null = null;
  let busyDays = 0;
  let conflictDays = 0;
  for (const day of dailyMap.values()) {
    if (!peak || isHeavierDay(day, peak)) {
      peak = day;
    }
    if (day.busy) busyDays += 1;
    if (day.hasConflict) conflictDays += 1;
  }

  return {
    pendingTotal: pending.length,
    subtaskBlocksCount: pendingSubBlocks.length,
    p1Count,
    p1Ratio: pending.length ? Math.round((p1Count / pending.length) * 100) : 0,
    peakDate: peak?.date ?? bounds.from,
    peakCount: peak?.count ?? 0,
    peakDirectCount: peak?.directCount ?? 0,
    peakSpanningCount: peak?.spanningCount ?? 0,
    peakScheduledMinutes: peak?.scheduledMinutes ?? 0,
    peakHasConflict: peak?.hasConflict ?? false,
    peakLoadRatio: peak?.loadRatio ?? 0,
    busyDays,
    conflictDays,
    recCount,
    poolBacklog,
  };
}

export function buildCurveBuckets(
  items: BoardItem[],
  range: ReviewRange,
  bounds: PeriodBounds,
  tags: Tag[],
): CurveBucket[] {
  const buckets: CurveBucket[] = [];
  const topTags = getTopLevelTags(tags);
  const tagIds = [...topTags.map((t) => t.id), ""];

  if (range === "year") {
    const year = parseDateParts(bounds.from).year;
    for (let m = 1; m <= 12; m++) {
      const mm = String(m).padStart(2, "0");
      const from = `${year}-${mm}-01`;
      const to = fmtUtcDate(new Date(Date.UTC(year, m, 0)));
      buckets.push({
        key: `${year}-${mm}`,
        from,
        to,
        label: `${m}月`,
        fullLabel: `${year}年${m}月`,
        kind: "bucket",
        planned: 0,
        completed: 0,
        rate: 0,
        byTag: {},
      });
    }
  } else if (range === "quarter") {
    let cur = weekStartMon(bounds.from);
    let guard = 0;
    while (cur <= bounds.to && guard++ < 30) {
      const wEnd = shiftDate(cur, 6);
      const from = cur < bounds.from ? bounds.from : cur;
      const to = wEnd > bounds.to ? bounds.to : wEnd;
      buckets.push({
        key: from,
        from,
        to,
        label: from.slice(5).replace("-", "/"),
        fullLabel: `${from.slice(5)} 至 ${to.slice(5)}`,
        kind: "bucket",
        planned: 0,
        completed: 0,
        rate: 0,
        byTag: {},
      });
      cur = shiftDate(cur, 7);
    }
  } else {
    let cur = bounds.from;
    let guard = 0;
    while (cur <= bounds.to && guard++ < 40) {
      const wd = WEEKDAY_CN[weekdayNumMon1(cur) - 1];
      buckets.push({
        key: cur,
        from: cur,
        to: cur,
        label: range === "week" ? `${wd} ${cur.slice(8)}` : cur.slice(8),
        fullLabel: `${fmtShortDateCn(cur)} ${wd}`,
        kind: "date",
        planned: 0,
        completed: 0,
        rate: 0,
        byTag: {},
      });
      cur = shiftDate(cur, 1);
    }
  }

  for (const b of buckets) {
    if (b.from > bounds.effectiveTo) {
      b.planned = 0;
      b.completed = 0;
      b.rate = 0;
      for (const id of tagIds) b.byTag[id] = 0;
      continue;
    }
    const clippedTo = b.to > bounds.effectiveTo ? bounds.effectiveTo : b.to;
    const sub = items.filter((i) => itemOverlapsRange(i, b.from, clippedTo));
    b.planned = sub.length;
    b.completed = sub.filter((i) => i.done).length;
    b.rate = b.planned ? Math.round((b.completed / b.planned) * 100) : 0;
    for (const id of tagIds) b.byTag[id] = 0;
    for (const it of sub) {
      const key = resolveRootTagId(tags, it.tagId);
      b.byTag[key] = (b.byTag[key] ?? 0) + 1;
    }
  }
  return buckets;
}

export function heatLevel(val: number, maxVal: number): 0 | 1 | 2 | 3 | 4 {
  if (val <= 0 || maxVal <= 0) return 0;
  const ratio = val / maxVal;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.78) return 3;
  return 4;
}

export function buildSlotMatrix(
  items: BoardItem[],
  subBlocks: BoardSubtaskBlock[],
): {
  hours: number[];
  cells: Map<string, SlotCell>;
  maxCount: number;
  timedMainCount: number;
  timedSubCount: number;
  timedCount: number;
  excludedAllDayCount: number;
} {
  const timedMain = items.filter((i) => i.startMin !== null);
  const excludedAllDayCount = items.length - timedMain.length;
  const timedSubs = subBlocks.filter((s) => s.startMin !== null);
  const timed: { date: string; startMin: number; duration: number; done: boolean; isSub: boolean }[] = [
    ...timedMain.map((i) => ({ date: i.date, startMin: i.startMin!, duration: i.duration, done: i.done, isSub: false })),
    ...timedSubs.map((s) => ({
      date: s.date,
      startMin: s.startMin!,
      duration: s.duration,
      done: s.done,
      isSub: true,
    })),
  ];

  // Default 08h..22h, automatically expanding if any timed task/subtask falls earlier or later
  let minHour = 8;
  let maxHour = 22;
  for (const entry of timed) {
    const startH = Math.max(0, Math.min(23, Math.floor(entry.startMin / 60)));
    const endH = Math.max(0, Math.min(23, Math.floor((entry.startMin + Math.max(1, entry.duration) - 1) / 60)));
    if (startH < minHour) minHour = startH;
    if (endH > maxHour) maxHour = endH;
  }

  const hours = Array.from({ length: maxHour - minHour + 1 }, (_, i) => i + minHour);
  const cells = new Map<string, SlotCell>();
  for (let wd = 1; wd <= 7; wd++) {
    for (const h of hours) {
      cells.set(`${wd}-${h}`, { wd, hour: h, count: 0, done: 0, subCount: 0 });
    }
  }
  let maxCount = 1;

  for (const entry of timed) {
    const wd = weekdayNumMon1(entry.date);
    const startH = Math.max(minHour, Math.floor(entry.startMin / 60));
    const endH = Math.min(maxHour, Math.floor((entry.startMin + Math.max(1, entry.duration) - 1) / 60));
    for (let h = startH; h <= endH; h++) {
      const cell = cells.get(`${wd}-${h}`);
      if (!cell) continue;
      cell.count += 1;
      if (entry.done) cell.done += 1;
      if (entry.isSub) cell.subCount += 1;
      if (cell.count > maxCount) maxCount = cell.count;
    }
  }

  return {
    hours,
    cells,
    maxCount,
    timedMainCount: timedMain.length,
    timedSubCount: timedSubs.length,
    timedCount: timed.length,
    excludedAllDayCount,
  };
}

export function buildUpcomingLoadCards(
  items: BoardItem[],
  subBlocks: BoardSubtaskBlock[],
  horizon: UpcomingHorizon,
  bounds: PeriodBounds,
  todayDate: string,
): { cards: UpcomingLoadCard[]; dayLoadMap: Map<string, DailyUpcomingLoad>; isDaily: boolean } {
  const dayLoadMap = buildDailyUpcomingLoadMap(items, subBlocks, bounds.from, bounds.to);
  const isDaily = horizon <= 14;
  const cards: UpcomingLoadCard[] = [];

  if (isDaily) {
    let cur = bounds.from;
    let guard = 0;
    while (cur <= bounds.to && guard++ < 20) {
      const day = dayLoadMap.get(cur) ?? {
        date: cur,
        count: 0,
        directCount: 0,
        spanningCount: 0,
        subCount: 0,
        p1Count: 0,
        scheduledMinutes: 0,
        hasConflict: false,
        loadRatio: 0,
        busy: false,
        busyReason: null,
      };
      const wd = WEEKDAY_CN[weekdayNumMon1(cur) - 1];
      cards.push({
        key: cur,
        kind: "date",
        from: cur,
        to: cur,
        spanDays: 1,
        titleLeft: cur === todayDate ? "今天" : wd,
        titleRight: cur.slice(5).replace("-", "/"),
        count: day.count,
        directCount: day.directCount,
        spanningCount: day.spanningCount,
        subCount: day.subCount,
        p1Count: day.p1Count,
        scheduledMinutes: day.scheduledMinutes,
        hasConflict: day.hasConflict,
        busyDays: day.busy ? 1 : 0,
        loadRatio: day.loadRatio,
        busy: day.busy,
        busyReason: day.busyReason,
        label: `${fmtShortDateCn(cur)} ${wd}`,
      });
      cur = shiftDate(cur, 1);
    }
  } else {
    let cur = weekStartMon(bounds.from);
    let idx = 1;
    let guard = 0;
    while (cur <= bounds.to && guard++ < 20) {
      const wEnd = shiftDate(cur, 6);
      const from = cur < bounds.from ? bounds.from : cur;
      const to = wEnd > bounds.to ? bounds.to : wEnd;
      const summary = summarizeUpcomingRangeLoad(dayLoadMap, items, from, to);
      cards.push({
        key: from,
        kind: "bucket",
        from,
        to,
        spanDays: summary.spanDays,
        titleLeft: `第 ${idx} 周`,
        titleRight: from.slice(5).replace("-", "/"),
        count: summary.count,
        directCount: summary.directCount,
        spanningCount: summary.spanningCount,
        subCount: summary.subCount,
        p1Count: summary.p1Count,
        scheduledMinutes: summary.scheduledMinutes,
        hasConflict: summary.hasConflict,
        busyDays: summary.busyDays,
        loadRatio: summary.loadRatio,
        busy: summary.busy,
        busyReason: summary.busyReason,
        label: `${fmtShortDateCn(from)} – ${fmtShortDateCn(to)}`,
      });
      idx += 1;
      cur = shiftDate(cur, 7);
    }
  }

  return { cards, dayLoadMap, isDaily };
}

export function resolveListDensity(rowCount: number): ListDensity {
  if (rowCount <= 8) return "compact";
  if (rowCount <= 18) return "tight";
  return "dense";
}

function fmtMinHHMM(min: number): string {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(min)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export interface InsightsExportOptions {
  mode: BoardMode;
  from: string;
  to: string;
  focusLabel?: string | null;
  filterSummary?: string[];
  mainItems: BoardItem[];
  subBlocks: BoardSubtaskBlock[];
  tagNameById?: Map<string, string>;
}

export function buildInsightsExportFilename(mode: BoardMode, from: string, to: string): string {
  const prefix = mode === "upcoming" ? "time-viewer-upcoming" : "time-viewer-review";
  return from === to ? `${prefix}-${from}.md` : `${prefix}-${from}_${to}.md`;
}

function fmtCompactDate(dateStr: string, includeYear: boolean): string {
  return includeYear ? dateStr : dateStr.slice(5);
}

function spansMultipleYears(dates: string[]): boolean {
  let firstYear: string | null = null;
  for (const d of dates) {
    if (!d || d.length < 4) continue;
    const y = d.slice(0, 4);
    if (firstYear === null) firstYear = y;
    else if (firstYear !== y) return true;
  }
  return false;
}

export function buildInsightsExportText(opts: InsightsExportOptions): string {
  const { mode, from, to, focusLabel, filterSummary, mainItems, subBlocks } = opts;
  const isReview = mode === "review";
  const modeLabel = isReview ? "工作复盘" : "未来安排";
  const rangeText = from === to ? from : `${from} 至 ${to}`;
  const includeYear = spansMultipleYears([
    from,
    to,
    ...mainItems.flatMap((i) => [i.date, i.dateStart, i.dateEnd]),
    ...subBlocks.map((s) => s.date),
  ]);
  const lines: string[] = [];

  lines.push(`# ${modeLabel} · ${rangeText}${focusLabel ? ` · ${focusLabel}` : ""}`);
  lines.push("");

  const summaryParts: string[] = [];
  if (isReview) {
    const doneN = mainItems.filter((i) => i.done).length;
    summaryParts.push(`共 ${mainItems.length} 项任务（已完成 ${doneN} / 未完成 ${mainItems.length - doneN}）`);
  } else {
    summaryParts.push(`共 ${mainItems.length} 项排期`);
    if (subBlocks.length > 0) summaryParts.push(`含 ${subBlocks.length} 个排期子任务`);
  }
  if (filterSummary && filterSummary.length > 0) {
    summaryParts.push(`筛选：${filterSummary.join(" / ")}`);
  }
  lines.push(`> ${summaryParts.join("｜")}`);

  const multiDayItems: BoardItem[] = [];
  const singleDayItems: BoardItem[] = [];
  const renderedParentIds = new Set<string>();
  for (const item of mainItems) {
    if (item.taskRef) renderedParentIds.add(item.taskRef.id);
    if (item.type === "flex" && item.dateEnd > item.dateStart) {
      multiDayItems.push(item);
    } else {
      singleDayItems.push(item);
    }
  }

  const fmtSubtaskTimeNote = (st: {
    done: boolean;
    completedAt?: string | null;
    schedule?: { date: string; startMin: number; duration: number } | null;
  }): string => {
    if (st.schedule) {
      const d = fmtCompactDate(st.schedule.date, includeYear);
      const t = `${fmtMinHHMM(st.schedule.startMin)}–${fmtMinHHMM(st.schedule.startMin + st.schedule.duration)}`;
      return `（${d} ${t}）`;
    }
    if (st.done && st.completedAt) {
      const doneParts = isoToShanghaiDateTime(st.completedAt);
      if (doneParts) return `（${fmtCompactDate(doneParts.date, includeYear)}）`;
    }
    return "";
  };

  if (multiDayItems.length > 0) {
    lines.push("");
    lines.push("## 跨日任务");
    lines.push("");
    const sortedMulti = [...multiDayItems].sort(
      (a, b) => a.dateStart.localeCompare(b.dateStart) || a.title.localeCompare(b.title),
    );
    for (const it of sortedMulti) {
      const check = isReview ? (it.done ? "[x] " : "[ ] ") : "";
      const span = `${fmtCompactDate(it.dateStart, includeYear)} ~ ${fmtCompactDate(it.dateEnd, includeYear)}`;
      lines.push(`- ${check}\`${span}\` ${it.title}`);
      if (it.taskRef && it.taskRef.subtasks.length > 0) {
        for (const st of it.taskRef.subtasks) {
          lines.push(`  - ${st.done ? "[x]" : "[ ]"} ${st.text}${fmtSubtaskTimeNote(st)}`);
        }
      }
    }
  }

  type DayExportEntry =
    | { kind: "main"; sortMin: number; item: BoardItem }
    | { kind: "sub"; sortMin: number; block: BoardSubtaskBlock };

  const byDate = new Map<string, DayExportEntry[]>();
  const addDay = (date: string, entry: DayExportEntry) => {
    const list = byDate.get(date);
    if (list) list.push(entry);
    else byDate.set(date, [entry]);
  };

  for (const it of singleDayItems) {
    addDay(it.date, { kind: "main", sortMin: it.startMin ?? 9999, item: it });
  }

  for (const blk of subBlocks) {
    // Subtasks whose parent is already rendered in mainItems are already nested under their parent
    if (renderedParentIds.has(blk.parentTask.id)) continue;
    addDay(blk.date, { kind: "sub", sortMin: blk.startMin ?? 9999, block: blk });
  }

  const sortedDates = Array.from(byDate.keys()).sort((a, b) => a.localeCompare(b));
  for (const date of sortedDates) {
    const wd = WEEKDAY_CN[weekdayNumMon1(date) - 1];
    lines.push("");
    lines.push(`## ${date} ${wd}`);
    lines.push("");
    const entries = byDate.get(date)!;
    entries.sort((a, b) => a.sortMin - b.sortMin);
    for (const entry of entries) {
      if (entry.kind === "main") {
        const it = entry.item;
        const check = isReview ? (it.done ? "[x] " : "[ ] ") : "";
        const timeStr =
          it.startMin !== null && it.duration > 0
            ? `\`${fmtMinHHMM(it.startMin)}–${fmtMinHHMM(it.startMin + it.duration)}\` `
            : "";
        lines.push(`- ${check}${timeStr}${it.title}`);
        const subItems = it.taskRef?.subtasks ?? it.occRef?.subtasks ?? [];
        if (subItems.length > 0) {
          for (const st of subItems) {
            lines.push(`  - ${st.done ? "[x]" : "[ ]"} ${st.text}${fmtSubtaskTimeNote(st)}`);
          }
        }
      } else {
        const blk = entry.block;
        const check = isReview ? (blk.done ? "[x] " : "[ ] ") : "";
        const timeStr =
          blk.startMin !== null && blk.duration > 0
            ? `\`${fmtMinHHMM(blk.startMin)}–${fmtMinHHMM(blk.startMin + blk.duration)}\` `
            : "";
        lines.push(`- ${check}${timeStr}${blk.title}（${blk.parentTitle}）`);
      }
    }
  }

  return lines.join("\n");
}

export function buildInsightsTitlesText(
  opts: Pick<InsightsExportOptions, "mainItems" | "subBlocks">,
): { text: string; count: number } {
  const { mainItems, subBlocks } = opts;
  const includeYear = spansMultipleYears([
    ...mainItems.flatMap((i) => [i.date, i.dateStart, i.dateEnd]),
    ...subBlocks.map((s) => s.date),
  ]);
  const lines: string[] = [];
  const seen = new Set<string>();
  const pushLine = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    lines.push(trimmed);
  };

  const multiDayItems: BoardItem[] = [];
  const singleDayItems: BoardItem[] = [];
  for (const item of mainItems) {
    if (item.type === "flex" && item.dateEnd > item.dateStart) {
      multiDayItems.push(item);
    } else {
      singleDayItems.push(item);
    }
  }

  const sortedMulti = [...multiDayItems].sort(
    (a, b) => a.dateStart.localeCompare(b.dateStart) || a.title.localeCompare(b.title),
  );
  for (const it of sortedMulti) {
    const title = it.title.trim();
    if (!title) continue;
    const span = `${fmtCompactDate(it.dateStart, includeYear)}~${fmtCompactDate(it.dateEnd, includeYear)}`;
    pushLine(`${span} ${title}`);
  }

  const byDate = new Map<string, { sortMin: number; line: string }[]>();
  const singleDayParentIds = new Set<string>();
  const addDay = (date: string, entry: { sortMin: number; line: string }) => {
    const list = byDate.get(date);
    if (list) list.push(entry);
    else byDate.set(date, [entry]);
  };

  for (const it of singleDayItems) {
    const title = it.title.trim();
    if (!title) continue;
    if (it.taskRef) singleDayParentIds.add(`${it.taskRef.id}@${it.date}`);
    const dateLabel = fmtCompactDate(it.date, includeYear);
    const timePart =
      it.startMin !== null && it.duration > 0
        ? ` ${fmtMinHHMM(it.startMin)}-${fmtMinHHMM(it.startMin + it.duration)}`
        : "";
    addDay(it.date, { sortMin: it.startMin ?? 9999, line: `${dateLabel}${timePart} ${title}` });
  }

  for (const blk of subBlocks) {
    const title = blk.title.trim();
    if (!title) continue;
    if (singleDayParentIds.has(`${blk.parentTask.id}@${blk.date}`)) continue;
    const dateLabel = fmtCompactDate(blk.date, includeYear);
    const timePart =
      blk.startMin !== null && blk.duration > 0
        ? ` ${fmtMinHHMM(blk.startMin)}-${fmtMinHHMM(blk.startMin + blk.duration)}`
        : "";
    addDay(blk.date, { sortMin: blk.startMin ?? 9999, line: `${dateLabel}${timePart} ${title}` });
  }

  const sortedDates = Array.from(byDate.keys()).sort((a, b) => a.localeCompare(b));
  for (const date of sortedDates) {
    const entries = byDate.get(date)!;
    entries.sort((a, b) => a.sortMin - b.sortMin);
    for (const entry of entries) {
      pushLine(entry.line);
    }
  }

  return { text: lines.join("\n"), count: lines.length };
}

export function buildTagBreakdown(items: BoardItem[], tags: Tag[]): TagBreakdownRow[] {
  const topTags = getTopLevelTags(tags);
  const counts = new Map<string, number>();
  for (const tg of topTags) counts.set(tg.id, 0);
  counts.set("", 0);
  for (const it of items) {
    const key = resolveRootTagId(tags, it.tagId);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const sum = items.length || 1;
  const rows: TagBreakdownRow[] = topTags.map((tg) => {
    const count = counts.get(tg.id) ?? 0;
    return {
      id: tg.id,
      name: tg.name,
      css: resolveTaskDotCss(tg),
      untagged: false,
      count,
      pct: Math.round((count / sum) * 100),
    };
  });
  const untaggedCount = counts.get("") ?? 0;
  rows.push({
    id: "",
    name: "无标签",
    css: UNTAGGED_COLOR_CSS,
    untagged: true,
    count: untaggedCount,
    pct: Math.round((untaggedCount / sum) * 100),
  });
  return rows;
}
