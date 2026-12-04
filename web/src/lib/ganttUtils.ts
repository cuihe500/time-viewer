import type { Item } from "@/api/items";
import type { Project } from "@/api/projects";
import { startOfLocalDay } from "@/lib/itemUtils";

export type GanttZoom = "day" | "week" | "month" | "quarter";
export type GanttGroupBy = "project" | "assignee";
export type DragMode = "move" | "resize-left" | "resize-right";

export interface GanttScaleConfig {
  zoom: GanttZoom;
  label: string;
  pxPerDay: number;
  daysBeforeToday: number;
  daysAfterToday: number;
}

export const GANTT_SCALES: Record<GanttZoom, GanttScaleConfig> = {
  day: { zoom: "day", label: "日", pxPerDay: 68, daysBeforeToday: 10, daysAfterToday: 26 },
  week: { zoom: "week", label: "周", pxPerDay: 36, daysBeforeToday: 14, daysAfterToday: 46 },
  month: { zoom: "month", label: "月", pxPerDay: 16, daysBeforeToday: 21, daysAfterToday: 99 },
  quarter: { zoom: "quarter", label: "季度", pxPerDay: 8, daysBeforeToday: 30, daysAfterToday: 180 },
};

export const GANTT_ROW_HEIGHT = 44;
export const GANTT_LANE_HEADER_HEIGHT = 36;

export interface GanttTimelineWindow {
  windowStart: Date;
  windowEnd: Date;
  totalDays: number;
  totalWidth: number;
  pxPerDay: number;
  todayOffsetDays: number;
}

export interface GanttDateSpan {
  startDay: Date;
  endDay: Date;
  durationDays: number;
  isMilestone: boolean;
}

export interface GanttBarGeometry {
  leftPx: number;
  widthPx: number;
  isMilestone: boolean;
  startOffsetDays: number;
  durationDays: number;
}

export interface GanttSwimlane {
  id: string;
  title: string;
  color: string;
  isShared?: boolean;
  avatarLabel?: string;
  rows: GanttRow[];
}

export interface GanttRow {
  item: Item;
  depth: 0 | 1;
  hasChildren: boolean;
  isExpanded: boolean;
  laneId: string;
  rowTopPx: number;
}

export interface MemberWorkloadRow {
  userId: string;
  displayName: string;
  avatarColor: string;
  dailyCounts: number[];
}

export interface MonthGroupHeader {
  key: string;
  label: string;
  startDayIndex: number;
  dayCount: number;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function addLocalDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 0, 0, 0, 0);
}

/**
 * Returns integer calendar day difference (target - origin) using UTC-normalized Y/M/D
 * so DST transitions never cause off-by-one shifts.
 */
export function diffLocalDays(origin: Date, target: Date): number {
  const utcOrigin = Date.UTC(origin.getFullYear(), origin.getMonth(), origin.getDate());
  const utcTarget = Date.UTC(target.getFullYear(), target.getMonth(), target.getDate());
  return Math.round((utcTarget - utcOrigin) / MS_PER_DAY);
}

export function buildTimelineWindow(zoom: GanttZoom, anchorToday: Date = new Date()): GanttTimelineWindow {
  const cfg = GANTT_SCALES[zoom];
  const today = startOfLocalDay(anchorToday);
  const windowStart = addLocalDays(today, -cfg.daysBeforeToday);
  const totalDays = cfg.daysBeforeToday + cfg.daysAfterToday + 1;
  const windowEnd = addLocalDays(windowStart, totalDays - 1);
  return {
    windowStart,
    windowEnd,
    totalDays,
    totalWidth: totalDays * cfg.pxPerDay,
    pxPerDay: cfg.pxPerDay,
    todayOffsetDays: cfg.daysBeforeToday,
  };
}

export function dateToX(date: Date, windowStart: Date, pxPerDay: number): number {
  return diffLocalDays(windowStart, date) * pxPerDay;
}

export function xToDate(x: number, windowStart: Date, pxPerDay: number): Date {
  const dayIndex = Math.floor(x / pxPerDay);
  return addLocalDays(windowStart, dayIndex);
}

export function buildMonthHeaders(windowStart: Date, totalDays: number): MonthGroupHeader[] {
  const groups: MonthGroupHeader[] = [];
  for (let i = 0; i < totalDays; i++) {
    const d = addLocalDays(windowStart, i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const last = groups[groups.length - 1];
    if (last && last.key === key) {
      last.dayCount += 1;
    } else {
      groups.push({
        key,
        label: `${d.getFullYear()}年${d.getMonth() + 1}月`,
        startDayIndex: i,
        dayCount: 1,
      });
    }
  }
  return groups;
}

/**
 * Determines whether an item belongs in the Unscheduled Pool panel rather than the Gantt grid.
 */
export function isUnscheduledPoolItem(item: Item): boolean {
  if (item.parent_id) return false;
  if (item.status === "done" || item.status === "cancelled") return false;
  if (item.status === "unscheduled") return true;
  if (!item.start_at && !item.due_at) return true;
  return false;
}

/**
 * Resolves an item's local-day schedule span for timeline rendering. Returns null if unscheduled.
 */
export function getItemSpan(item: Item): GanttDateSpan | null {
  if (item.status === "unscheduled" && !item.start_at && !item.due_at) {
    return null;
  }
  const startRaw = item.start_at ? new Date(item.start_at) : null;
  const dueRaw = item.due_at ? new Date(item.due_at) : null;
  if (!startRaw && !dueRaw) return null;

  const isMilestone = item.type === "milestone";
  if (isMilestone) {
    const anchor = startOfLocalDay(dueRaw ?? startRaw!);
    return {
      startDay: anchor,
      endDay: anchor,
      durationDays: 1,
      isMilestone: true,
    };
  }

  const startDay = startOfLocalDay(startRaw ?? dueRaw!);
  const endDay = startOfLocalDay(dueRaw ?? startRaw!);
  const safeEnd = endDay < startDay ? startDay : endDay;
  const durationDays = Math.max(1, diffLocalDays(startDay, safeEnd) + 1);
  return {
    startDay,
    endDay: safeEnd,
    durationDays,
    isMilestone: false,
  };
}

export function computeBarGeometry(
  span: GanttDateSpan,
  windowStart: Date,
  pxPerDay: number,
  deltaDays = 0,
  dragMode: DragMode = "move",
): GanttBarGeometry {
  let startOffset = diffLocalDays(windowStart, span.startDay);
  let duration = span.durationDays;

  if (deltaDays !== 0) {
    if (span.isMilestone || dragMode === "move") {
      startOffset += deltaDays;
    } else if (dragMode === "resize-right") {
      duration = Math.max(1, duration + deltaDays);
    } else if (dragMode === "resize-left") {
      const clampedDelta = Math.min(deltaDays, duration - 1);
      startOffset += clampedDelta;
      duration = Math.max(1, duration - clampedDelta);
    }
  }

  const leftPx = startOffset * pxPerDay;
  const widthPx = span.isMilestone ? Math.max(24, pxPerDay) : Math.max(pxPerDay, duration * pxPerDay);
  return {
    leftPx,
    widthPx,
    isMilestone: span.isMilestone,
    startOffsetDays: startOffset,
    durationDays: duration,
  };
}

/**
 * Computes new ISO start_at & due_at timestamps after dragging or resizing a Gantt bar by deltaDays.
 */
export function computeDragRescheduleDates(
  item: Item,
  deltaDays: number,
  mode: DragMode,
): { start_at: string | null; due_at: string | null } {
  const span = getItemSpan(item);
  if (!span) {
    return { start_at: item.start_at, due_at: item.due_at };
  }

  const shiftTimestamp = (iso: string | null, days: number, fallbackDay: Date, hour: number): Date => {
    if (iso) {
      const d = new Date(iso);
      return new Date(
        d.getFullYear(),
        d.getMonth(),
        d.getDate() + days,
        d.getHours(),
        d.getMinutes(),
        d.getSeconds(),
        0,
      );
    }
    const base = addLocalDays(fallbackDay, days);
    base.setHours(hour, 0, 0, 0);
    return base;
  };

  if (span.isMilestone) {
    const newDue = shiftTimestamp(item.due_at ?? item.start_at, deltaDays, span.endDay, 18);
    return {
      start_at: item.start_at ? shiftTimestamp(item.start_at, deltaDays, span.startDay, 9).toISOString() : null,
      due_at: newDue.toISOString(),
    };
  }

  let newStart: Date;
  let newDue: Date;
  if (mode === "move") {
    newStart = shiftTimestamp(item.start_at, deltaDays, span.startDay, 9);
    newDue = shiftTimestamp(item.due_at, deltaDays, span.endDay, 18);
  } else if (mode === "resize-right") {
    newStart = shiftTimestamp(item.start_at, 0, span.startDay, 9);
    const clampedDelta = Math.max(deltaDays, -(span.durationDays - 1));
    newDue = shiftTimestamp(item.due_at, clampedDelta, span.endDay, 18);
  } else {
    const clampedDelta = Math.min(deltaDays, span.durationDays - 1);
    newStart = shiftTimestamp(item.start_at, clampedDelta, span.startDay, 9);
    newDue = shiftTimestamp(item.due_at, 0, span.endDay, 18);
  }

  if (newDue < newStart) {
    newDue = new Date(newStart.getTime());
    newDue.setHours(18, 0, 0, 0);
    if (newDue < newStart) {
      newDue = new Date(newStart.getTime() + 60 * 60 * 1000);
    }
  }

  return {
    start_at: newStart.toISOString(),
    due_at: newDue.toISOString(),
  };
}

/**
 * Generates clean local-day schedule timestamps when dropping an unscheduled pool item onto targetDay.
 */
export function buildDropSchedule(targetDay: Date, durationDays = 1): {
  start_at: string;
  due_at: string;
  time_precision: "date_only";
} {
  const start = new Date(targetDay.getFullYear(), targetDay.getMonth(), targetDay.getDate(), 9, 0, 0, 0);
  const endDay = addLocalDays(targetDay, Math.max(0, durationDays - 1));
  const due = new Date(endDay.getFullYear(), endDay.getMonth(), endDay.getDate(), 18, 0, 0, 0);
  return {
    start_at: start.toISOString(),
    due_at: due.toISOString(),
    time_precision: "date_only",
  };
}

/**
 * Builds swimlanes (grouped by project or assignee) and computes absolute Y positions for every row
 * so SVG dependency lines align pixel-accurately with Gantt bars.
 */
export function buildSwimlanes(
  allItems: Item[],
  projects: Project[],
  groupBy: GanttGroupBy,
  expandedParentIds: Set<string>,
): { swimlanes: GanttSwimlane[]; rowByItemId: Map<string, GanttRow>; totalHeightPx: number } {
  const childrenByParent = new Map<string, Item[]>();
  const scheduledParents: Item[] = [];

  for (const item of allItems) {
    if (item.parent_id) {
      const list = childrenByParent.get(item.parent_id) ?? [];
      list.push(item);
      childrenByParent.set(item.parent_id, list);
    } else if (getItemSpan(item) !== null) {
      scheduledParents.push(item);
    }
  }

  const sortByStart = (a: Item, b: Item) => {
    const sa = getItemSpan(a)?.startDay.getTime() ?? Number.MAX_SAFE_INTEGER;
    const sb = getItemSpan(b)?.startDay.getTime() ?? Number.MAX_SAFE_INTEGER;
    if (sa !== sb) return sa - sb;
    return a.title.localeCompare(b.title, "zh-Hans-CN");
  };
  scheduledParents.sort(sortByStart);
  for (const list of childrenByParent.values()) {
    list.sort(sortByStart);
  }

  const projectOrder = new Map<string, number>();
  projects.forEach((p, idx) => projectOrder.set(p.id, idx));

  const laneBuckets = new Map<string, { title: string; color: string; isShared?: boolean; avatarLabel?: string; items: Item[] }>();

  for (const item of scheduledParents) {
    let key: string;
    if (groupBy === "project") {
      key = item.project_id;
      if (!laneBuckets.has(key)) {
        laneBuckets.set(key, {
          title: item.project.name,
          color: item.project.color,
          isShared: item.project.is_shared,
          items: [],
        });
      }
    } else {
      key = item.assignee?.user_id ?? "__unassigned__";
      if (!laneBuckets.has(key)) {
        laneBuckets.set(key, {
          title: item.assignee ? item.assignee.display_name : "未指派",
          color: item.assignee ? item.assignee.avatar_color : "#9c938a",
          avatarLabel: item.assignee ? item.assignee.display_name.slice(0, 1).toUpperCase() : "?",
          items: [],
        });
      }
    }
    laneBuckets.get(key)!.items.push(item);
  }

  const sortedEntries = Array.from(laneBuckets.entries()).sort(([keyA, valA], [keyB, valB]) => {
    if (groupBy === "project") {
      const oa = projectOrder.get(keyA) ?? 999;
      const ob = projectOrder.get(keyB) ?? 999;
      if (oa !== ob) return oa - ob;
    } else {
      if (keyA === "__unassigned__") return 1;
      if (keyB === "__unassigned__") return -1;
    }
    return valA.title.localeCompare(valB.title, "zh-Hans-CN");
  });

  const swimlanes: GanttSwimlane[] = [];
  const rowByItemId = new Map<string, GanttRow>();
  let cursorY = 0;

  for (const [laneId, bucket] of sortedEntries) {
    cursorY += GANTT_LANE_HEADER_HEIGHT;
    const rows: GanttRow[] = [];

    for (const parent of bucket.items) {
      const children = (childrenByParent.get(parent.id) ?? []).filter((c) => getItemSpan(c) !== null);
      const hasChildren = children.length > 0;
      const isExpanded = hasChildren && expandedParentIds.has(parent.id);

      const parentRow: GanttRow = {
        item: parent,
        depth: 0,
        hasChildren,
        isExpanded,
        laneId,
        rowTopPx: cursorY,
      };
      rows.push(parentRow);
      rowByItemId.set(parent.id, parentRow);
      cursorY += GANTT_ROW_HEIGHT;

      if (isExpanded) {
        for (const child of children) {
          const childRow: GanttRow = {
            item: child,
            depth: 1,
            hasChildren: false,
            isExpanded: false,
            laneId,
            rowTopPx: cursorY,
          };
          rows.push(childRow);
          rowByItemId.set(child.id, childRow);
          cursorY += GANTT_ROW_HEIGHT;
        }
      }
    }

    swimlanes.push({
      id: laneId,
      title: bucket.title,
      color: bucket.color,
      isShared: bucket.isShared,
      avatarLabel: bucket.avatarLabel,
      rows,
    });
  }

  return { swimlanes, rowByItemId, totalHeightPx: cursorY };
}

/**
 * Generates an SVG cubic Bezier dependency arrow path between predecessor bar end and successor bar start.
 */
export function computeDependencyBezierPath(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
): string {
  const dx = toX - fromX;
  if (dx >= 18) {
    const bend = Math.min(48, Math.max(18, dx * 0.45));
    return `M ${fromX} ${fromY} C ${fromX + bend} ${fromY}, ${toX - bend} ${toY}, ${toX} ${toY}`;
  }
  // Backward / tight wrap S-curve so overlapping dates remain visually readable
  const midY = (fromY + toY) / 2 + (Math.abs(toY - fromY) < 4 ? 18 : 0);
  const outX = fromX + 18;
  const inX = toX - 18;
  return `M ${fromX} ${fromY} L ${outX} ${fromY} C ${outX + 10} ${fromY}, ${outX + 10} ${midY}, ${outX} ${midY} L ${inX} ${midY} C ${inX - 10} ${midY}, ${inX - 10} ${toY}, ${inX} ${toY} L ${toX} ${toY}`;
}

/**
 * Aggregates per-member daily active scheduled item counts for the Member Workload Heatmap strip.
 */
export function computeMemberWorkload(
  items: Item[],
  windowStart: Date,
  totalDays: number,
): MemberWorkloadRow[] {
  const byUser = new Map<string, MemberWorkloadRow>();

  for (const item of items) {
    if (item.parent_id || item.status === "done" || item.status === "cancelled") {
      continue;
    }
    const span = getItemSpan(item);
    if (!span) continue;

    const owner = item.assignee ?? item.creator;
    let row = byUser.get(owner.user_id);
    if (!row) {
      row = {
        userId: owner.user_id,
        displayName: owner.display_name,
        avatarColor: owner.avatar_color,
        dailyCounts: new Array<number>(totalDays).fill(0),
      };
      byUser.set(owner.user_id, row);
    }

    const startIdx = Math.max(0, diffLocalDays(windowStart, span.startDay));
    const endIdx = Math.min(totalDays - 1, diffLocalDays(windowStart, span.endDay));
    for (let d = startIdx; d <= endIdx; d++) {
      row.dailyCounts[d] = (row.dailyCounts[d] ?? 0) + 1;
    }
  }

  return Array.from(byUser.values()).sort((a, b) => a.displayName.localeCompare(b.displayName, "zh-Hans-CN"));
}
