import type { RecurringOccurrence, Task } from "../types/timeviewer";

function parseIsoParts(dateStr: string): { year: number; month: number; day: number } {
  const [y, m, d] = dateStr.split("-").map(Number);
  return { year: y || 2026, month: m || 1, day: d || 1 };
}

function formatIsoDate(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function diffIsoDays(startStr: string, endStr: string): number {
  const s = parseIsoParts(startStr);
  const e = parseIsoParts(endStr);
  const ms = Date.UTC(e.year, e.month - 1, e.day) - Date.UTC(s.year, s.month - 1, s.day);
  return Math.round(ms / 86_400_000);
}

export function buildWeekDatesPure(selectedDate: string): string[] {
  const { year, month, day } = parseIsoParts(selectedDate);
  const dt = new Date(Date.UTC(year, month - 1, day));
  const dow = dt.getUTCDay() || 7;
  const mon = new Date(Date.UTC(year, month - 1, day - (dow - 1)));
  return Array.from({ length: 7 }, (_, i) => {
    const cur = new Date(Date.UTC(mon.getUTCFullYear(), mon.getUTCMonth(), mon.getUTCDate() + i));
    return formatIsoDate(cur.getUTCFullYear(), cur.getUTCMonth() + 1, cur.getUTCDate());
  });
}

export function isoWeekNumberPure(dateStr: string): number {
  const { year, month, day } = parseIsoParts(dateStr);
  const dt = new Date(Date.UTC(year, month - 1, day));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  return Math.ceil(((dt.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}

export function formatWeekHeadingPure(weekDates: readonly string[]): string {
  if (weekDates.length === 0) return "";
  const s = parseIsoParts(weekDates[0]);
  const e = parseIsoParts(weekDates[weekDates.length - 1]);
  if (s.year !== e.year) {
    return `${s.year}年${s.month}月${s.day}日 – ${e.year}年${e.month}月${e.day}日`;
  }
  if (s.month !== e.month) {
    return `${s.year}年${s.month}月${s.day}日 – ${e.month}月${e.day}日`;
  }
  return `${s.year}年${s.month}月${s.day}日 – ${e.day}日`;
}

export type DayAllDayEntry =
  | { kind: "task"; id: string; task: Task }
  | { kind: "occ"; id: string; occ: RecurringOccurrence };

/**
 * Orders top all-day strip items for Day view:
 * unfinished items first, completed items at the bottom (stable within each group).
 */
export function sortDayAllDayEntries(entries: readonly DayAllDayEntry[]): DayAllDayEntry[] {
  return [...entries].sort((a, b) => {
    const aDone = a.kind === "task" ? a.task.done : a.occ.done;
    const bDone = b.kind === "task" ? b.task.done : b.occ.done;
    return Number(aDone) - Number(bDone);
  });
}

export type WeekAllDayEntry =
  | { kind: "task"; id: string; task: Task; dateStart: string; dateEnd: string }
  | { kind: "occ"; id: string; occ: RecurringOccurrence; dateStart: string; dateEnd: string };

export interface WeekAllDaySegment {
  entry: WeekAllDayEntry;
  startCol: number; // 1..7 (CSS Grid 1-indexed)
  spanCols: number; // 1..7
  lane: number; // 0-indexed horizontal track
  continuesLeft: boolean;
  continuesRight: boolean;
  totalDays: number;
}

export interface WeekAllDayLayout {
  visibleSegments: WeekAllDaySegment[];
  totalLanes: number;
  visibleLanes: number;
  hiddenCountByCol: number[]; // length 7 (Mon..Sun)
  hasOverflow: boolean;
}

/**
 * Packs multi-day flex tasks, single-day flex tasks, and all-day recurring occurrences
 * into non-overlapping horizontal lanes across a 7-day Monday–Sunday week.
 * Unfinished items are placed before completed ones so collapsed lanes stay focused on active work;
 * within each group, multi-day bars are placed first (longest span first) for visual continuity.
 */
export function layoutWeekAllDayBars(
  flexTasks: Task[],
  flexOccurrences: RecurringOccurrence[],
  weekStart: string,
  weekEnd: string,
  maxVisibleLanes: number | null = 3,
): WeekAllDayLayout {
  type RawSeg = Omit<WeekAllDaySegment, "lane">;
  const raw: RawSeg[] = [];

  for (const task of flexTasks) {
    if (task.mode !== "flex" || task.deletedAt) continue;
    const s = task.dateStart;
    const e = task.dateEnd || s;
    if (!s || e < weekStart || s > weekEnd) continue;
    const segStart = s < weekStart ? weekStart : s;
    const segEnd = e > weekEnd ? weekEnd : e;
    const startCol = diffIsoDays(weekStart, segStart) + 1;
    const endCol = diffIsoDays(weekStart, segEnd) + 1;
    const spanCols = Math.max(1, endCol - startCol + 1);
    const totalDays = Math.max(1, diffIsoDays(s, e) + 1);
    raw.push({
      entry: { kind: "task", id: task.id, task, dateStart: s, dateEnd: e },
      startCol,
      spanCols,
      continuesLeft: s < weekStart,
      continuesRight: e > weekEnd,
      totalDays,
    });
  }

  for (const occ of flexOccurrences) {
    if (occ.mode !== "flex" || occ.skipped) continue;
    const d = occ.occurrenceDate;
    if (!d || d < weekStart || d > weekEnd) continue;
    const startCol = diffIsoDays(weekStart, d) + 1;
    raw.push({
      entry: { kind: "occ", id: occ.id, occ, dateStart: d, dateEnd: d },
      startCol,
      spanCols: 1,
      continuesLeft: false,
      continuesRight: false,
      totalDays: 1,
    });
  }

  const isEntryDone = (entry: WeekAllDayEntry) =>
    entry.kind === "task" ? entry.task.done : entry.occ.done;

  raw.sort(
    (a, b) =>
      Number(isEntryDone(a.entry)) - Number(isEntryDone(b.entry)) ||
      (b.spanCols > 1 ? 1 : 0) - (a.spanCols > 1 ? 1 : 0) ||
      a.startCol - b.startCol ||
      b.spanCols - a.spanCols ||
      (a.entry.kind === "task" ? 0 : 1) - (b.entry.kind === "task" ? 0 : 1) ||
      a.entry.dateStart.localeCompare(b.entry.dateStart) ||
      a.entry.id.localeCompare(b.entry.id),
  );

  const laneOccupied: boolean[][] = [];
  const allPlaced: WeekAllDaySegment[] = [];

  for (const seg of raw) {
    const segEndCol = seg.startCol + seg.spanCols - 1;
    let lane = laneOccupied.findIndex((cols) => {
      for (let c = seg.startCol; c <= segEndCol; c++) {
        if (cols[c - 1]) return false;
      }
      return true;
    });
    if (lane === -1) {
      lane = laneOccupied.length;
      laneOccupied.push(Array(7).fill(false));
    }
    for (let c = seg.startCol; c <= segEndCol; c++) {
      laneOccupied[lane][c - 1] = true;
    }
    allPlaced.push({ ...seg, lane });
  }

  const totalLanes = laneOccupied.length;
  const limit = maxVisibleLanes === null ? totalLanes : Math.max(0, maxVisibleLanes);
  const visibleSegments: WeekAllDaySegment[] = [];
  const hiddenCountByCol = [0, 0, 0, 0, 0, 0, 0];

  for (const seg of allPlaced) {
    if (seg.lane < limit) {
      visibleSegments.push(seg);
    } else {
      const segEndCol = seg.startCol + seg.spanCols - 1;
      for (let c = seg.startCol; c <= segEndCol; c++) {
        hiddenCountByCol[c - 1] += 1;
      }
    }
  }

  const visibleLanes = Math.min(limit, totalLanes);
  const hasOverflow = hiddenCountByCol.some((n) => n > 0);
  return { visibleSegments, totalLanes, visibleLanes, hiddenCountByCol, hasOverflow };
}
