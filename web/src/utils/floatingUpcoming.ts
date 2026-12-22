import type { Priority, Task } from "../types/timeviewer";

export interface UpcomingTaskItem {
  task: Task;
  targetDate: string;
}

const WEEKDAY_TINY = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function parseYmd(dateStr: string): { year: number; month: number; day: number } {
  const [y, m, d] = dateStr.split("-").map(Number);
  return { year: y || 2026, month: m || 1, day: d || 1 };
}

function diffYmdDays(startStr: string, endStr: string): number {
  const s = parseYmd(startStr);
  const e = parseYmd(endStr);
  return Math.round((Date.UTC(e.year, e.month - 1, e.day) - Date.UTC(s.year, s.month - 1, s.day)) / 86_400_000);
}

function fmtTimeMin(min: number): string {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(min)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function priorityRank(p: Priority): number {
  if (p === "P1") return 0;
  if (p === "P2") return 1;
  return 2;
}

/**
 * Select all unfinished tasks explicitly scheduled after `todayDate` (YYYY-MM-DD).
 * - `timeline`: `date > todayDate`
 * - `flex`: `dateStart > todayDate` (tasks already active today remain in today's view)
 */
export function selectUpcomingTasks(tasks: Task[], todayDate: string): UpcomingTaskItem[] {
  const items: UpcomingTaskItem[] = [];
  for (const task of tasks) {
    if (task.done) continue;
    if (task.mode === "timeline" && task.date > todayDate) {
      items.push({ task, targetDate: task.date });
    } else if (task.mode === "flex" && task.dateStart > todayDate) {
      items.push({ task, targetDate: task.dateStart });
    }
  }

  items.sort((a, b) => {
    if (a.targetDate !== b.targetDate) return a.targetDate.localeCompare(b.targetDate);
    if (a.task.mode !== b.task.mode) return a.task.mode === "timeline" ? -1 : 1;
    if (a.task.mode === "timeline" && b.task.mode === "timeline" && a.task.startMin !== b.task.startMin) {
      return a.task.startMin - b.task.startMin;
    }
    const pr = priorityRank(a.task.priority) - priorityRank(b.task.priority);
    if (pr !== 0) return pr;
    return a.task.title.localeCompare(b.task.title, "zh-CN");
  });

  return items;
}

export function formatUpcomingWhen(task: Task, todayDate: string): string {
  const targetDate = task.mode === "timeline" ? task.date : task.dateStart;
  const today = parseYmd(todayDate);
  const start = parseYmd(targetDate);
  const delta = diffYmdDays(todayDate, targetDate);

  const dateLabel =
    delta === 1
      ? "明天"
      : delta === 2
        ? "后天"
        : start.year === today.year
          ? `${start.month}/${start.day}`
          : `${start.year}/${start.month}/${start.day}`;

  if (task.mode === "timeline") {
    return `${dateLabel} ${fmtTimeMin(task.startMin)}`;
  }

  if (task.dateEnd > task.dateStart) {
    const end = parseYmd(task.dateEnd);
    const endLabel =
      end.year === start.year ? `${end.month}/${end.day}` : `${end.year}/${end.month}/${end.day}`;
    return `${dateLabel}–${endLabel}`;
  }

  return `${dateLabel} 全天`;
}

export function formatUpcomingSchedule(task: Task, todayDate: string): string {
  const targetDate = task.mode === "timeline" ? task.date : task.dateStart;
  const today = parseYmd(todayDate);
  const start = parseYmd(targetDate);
  const wd = WEEKDAY_TINY[new Date(Date.UTC(start.year, start.month - 1, start.day)).getUTCDay()];
  const prefix = start.year === today.year ? `${start.month}月${start.day}日` : `${start.year}年${start.month}月${start.day}日`;

  if (task.mode === "timeline") {
    return `${prefix} ${wd} ${fmtTimeMin(task.startMin)}–${fmtTimeMin(task.startMin + task.duration)}`;
  }
  if (task.dateEnd > task.dateStart) {
    const end = parseYmd(task.dateEnd);
    const endPrefix = end.year === start.year ? `${end.month}月${end.day}日` : `${end.year}年${end.month}月${end.day}日`;
    return `${prefix}–${endPrefix} 全天`;
  }
  return `${prefix} ${wd} 全天`;
}

export function formatUpcomingTooltip(task: Task, todayDate: string): string {
  return `${formatUpcomingSchedule(task, todayDate)} · ${task.title}`;
}
