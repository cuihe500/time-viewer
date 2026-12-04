import type { Item } from "@/api/items";
import { addLocalDays, diffLocalDays } from "@/lib/ganttUtils";
import { startOfLocalDay } from "@/lib/itemUtils";

export type CalendarMode = "month" | "week" | "day";

export interface CalendarDayCell {
  date: Date;
  dateKey: string;
  isCurrentMonth: boolean;
  isToday: boolean;
  isWeekend: boolean;
}

export interface TimedEventBlock {
  item: Item;
  startMin: number;
  endMin: number;
  column: number;
  totalColumns: number;
}

export function formatLocalDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function parseLocalDateKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y || 2026, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

/** Returns Monday of the week containing anchor (ISO week starting Monday). */
export function startOfLocalWeek(anchor: Date): Date {
  const day = startOfLocalDay(anchor);
  const dow = day.getDay(); // 0=Sun..6=Sat
  const offset = dow === 0 ? -6 : 1 - dow;
  return addLocalDays(day, offset);
}

export function buildMonthGrid(anchor: Date, today: Date = new Date()): CalendarDayCell[] {
  const todayKey = formatLocalDateKey(today);
  const firstOfMonth = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const lastOfMonth = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
  const gridStart = startOfLocalWeek(firstOfMonth);

  const daysNeeded = diffLocalDays(gridStart, lastOfMonth) + 1;
  const totalCells = daysNeeded <= 35 ? 35 : 42;

  const cells: CalendarDayCell[] = [];
  for (let i = 0; i < totalCells; i++) {
    const d = addLocalDays(gridStart, i);
    const key = formatLocalDateKey(d);
    const dow = d.getDay();
    cells.push({
      date: d,
      dateKey: key,
      isCurrentMonth: d.getMonth() === anchor.getMonth(),
      isToday: key === todayKey,
      isWeekend: dow === 0 || dow === 6,
    });
  }
  return cells;
}

export function buildWeekDays(anchor: Date, today: Date = new Date()): CalendarDayCell[] {
  const todayKey = formatLocalDateKey(today);
  const start = startOfLocalWeek(anchor);
  return Array.from({ length: 7 }, (_, i) => {
    const d = addLocalDays(start, i);
    const key = formatLocalDateKey(d);
    const dow = d.getDay();
    return {
      date: d,
      dateKey: key,
      isCurrentMonth: d.getMonth() === anchor.getMonth(),
      isToday: key === todayKey,
      isWeekend: dow === 0 || dow === 6,
    };
  });
}

export function shiftCalendarAnchor(anchor: Date, mode: CalendarMode, delta: number): Date {
  const d = startOfLocalDay(anchor);
  if (mode === "day") return addLocalDays(d, delta);
  if (mode === "week") return addLocalDays(d, delta * 7);
  return new Date(d.getFullYear(), d.getMonth() + delta, 1);
}

export function formatCalendarTitle(anchor: Date, mode: CalendarMode): string {
  if (mode === "month") {
    return `${anchor.getFullYear()}年${anchor.getMonth() + 1}月`;
  }
  if (mode === "day") {
    const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
    return `${anchor.getFullYear()}年${anchor.getMonth() + 1}月${anchor.getDate()}日 · ${weekdays[anchor.getDay()]}`;
  }
  const week = buildWeekDays(anchor);
  const first = week[0]!.date;
  const last = week[6]!.date;
  if (first.getMonth() === last.getMonth()) {
    return `${first.getFullYear()}年${first.getMonth() + 1}月${first.getDate()}日 – ${last.getDate()}日`;
  }
  return `${first.getMonth() + 1}月${first.getDate()}日 – ${last.getMonth() + 1}月${last.getDate()}日`;
}

/** Checks whether a scheduled item overlaps local calendar day. */
export function itemTouchesDay(item: Item, day: Date): boolean {
  if (item.parent_id) return false;
  const s = item.start_at ? startOfLocalDay(new Date(item.start_at)) : null;
  const e = item.due_at ? startOfLocalDay(new Date(item.due_at)) : null;
  if (!s && !e) return false;
  const startDay = s ?? e!;
  const endDay = e ?? s!;
  const target = startOfLocalDay(day).getTime();
  return target >= startDay.getTime() && target <= Math.max(startDay.getTime(), endDay.getTime());
}

/**
 * Splits items on a specific day into all-day items and non-overlapping positioned hourly blocks.
 */
export function partitionDayItems(
  items: Item[],
  day: Date,
): { allDayItems: Item[]; timedBlocks: TimedEventBlock[] } {
  const touching = items.filter((it) => itemTouchesDay(it, day));
  const allDayItems: Item[] = [];
  const rawTimed: Array<{ item: Item; startMin: number; endMin: number }> = [];

  for (const it of touching) {
    const startRaw = it.start_at ? new Date(it.start_at) : null;
    const dueRaw = it.due_at ? new Date(it.due_at) : null;
    const isMultiDay =
      startRaw && dueRaw && formatLocalDateKey(startRaw) !== formatLocalDateKey(dueRaw);

    if (it.time_precision !== "exact" || isMultiDay || it.type === "milestone") {
      allDayItems.push(it);
      continue;
    }

    const s = startRaw ?? dueRaw!;
    const e = dueRaw ?? startRaw!;
    const startMin = s.getHours() * 60 + s.getMinutes();
    let endMin = e.getHours() * 60 + e.getMinutes();
    if (endMin <= startMin) {
      endMin = Math.min(24 * 60, startMin + 45);
    }
    rawTimed.push({ item: it, startMin, endMin });
  }

  rawTimed.sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
  const timedBlocks = layoutOverlappingBlocks(rawTimed);
  return { allDayItems, timedBlocks };
}

/**
 * Assigns side-by-side column indices for overlapping timed events within connected collision clusters.
 */
export function layoutOverlappingBlocks(
  raw: Array<{ item: Item; startMin: number; endMin: number }>,
): TimedEventBlock[] {
  if (raw.length === 0) return [];
  const result: TimedEventBlock[] = [];
  let cluster: Array<{ item: Item; startMin: number; endMin: number; col: number }> = [];
  let clusterEnd = -1;

  const flushCluster = () => {
    if (cluster.length === 0) return;
    const totalColumns = Math.max(...cluster.map((c) => c.col)) + 1;
    for (const c of cluster) {
      result.push({
        item: c.item,
        startMin: c.startMin,
        endMin: c.endMin,
        column: c.col,
        totalColumns,
      });
    }
    cluster = [];
    clusterEnd = -1;
  };

  let colEnds: number[] = [];
  for (const entry of raw) {
    if (cluster.length > 0 && entry.startMin >= clusterEnd) {
      flushCluster();
      colEnds = [];
    }
    let assignedCol = colEnds.findIndex((end) => end <= entry.startMin);
    if (assignedCol === -1) {
      assignedCol = colEnds.length;
      colEnds.push(entry.endMin);
    } else {
      colEnds[assignedCol] = entry.endMin;
    }
    cluster.push({ ...entry, col: assignedCol });
    clusterEnd = Math.max(clusterEnd, entry.endMin);
  }
  flushCluster();
  return result;
}

export function buildDayCellSchedule(day: Date): {
  start_at: string;
  due_at: string;
  time_precision: "date_only";
} {
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9, 0, 0, 0);
  const due = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 18, 0, 0, 0);
  return { start_at: start.toISOString(), due_at: due.toISOString(), time_precision: "date_only" };
}

export function buildHourSlotSchedule(day: Date, hour: number): {
  start_at: string;
  due_at: string;
  time_precision: "exact";
} {
  const clampedHour = Math.max(0, Math.min(23, hour));
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), clampedHour, 0, 0, 0);
  const endHour = clampedHour < 23 ? clampedHour + 1 : 23;
  const endMin = clampedHour < 23 ? 0 : 59;
  const due = new Date(day.getFullYear(), day.getMonth(), day.getDate(), endHour, endMin, 0, 0);
  return { start_at: start.toISOString(), due_at: due.toISOString(), time_precision: "exact" };
}
