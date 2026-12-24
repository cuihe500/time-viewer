import type { PomodoroSession, PomodoroTargetStat, RecurringOccurrence, Tag, Task } from "../types/timeviewer.ts";
import { resolveRootTagId } from "./tags.ts";

export function indexFocusStats(rows: PomodoroTargetStat[]) {
  const parents = new Map<string, PomodoroTargetStat>();
  const children = new Map<string, Map<string, PomodoroTargetStat>>();
  for (const row of rows) {
    const parent = parents.get(row.taskId);
    if (!parent) parents.set(row.taskId, { ...row, subtaskId: null });
    else {
      parent.count += row.count;
      parent.seconds += row.seconds;
      parent.todayCount += row.todayCount;
      parent.todaySeconds += row.todaySeconds;
    }
    if (row.subtaskId) {
      const siblings = children.get(row.taskId) ?? new Map<string, PomodoroTargetStat>();
      siblings.set(row.subtaskId, row);
      children.set(row.taskId, siblings);
    }
  }
  return (id: string, child?: string) => child ? children.get(id)?.get(child) : parents.get(id);
}

export function focusDuration(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const rest = seconds % 60;
  return [
    hours && `${hours} 小时`,
    minutes && `${minutes} 分钟`,
    rest && `${rest} 秒`,
  ].filter(Boolean).join(" ") || "0 分钟";
}

// Same UTC+8 clock as the timer. The stored date is the countdown completion day,
// which may differ from both the start day and the end of an extended flow.
export function focusTime(iso: string) {
  const local = new Date(Date.parse(iso) + 8 * 3600000);
  const parts = local.toISOString();
  return { date: parts.slice(0, 10), time: parts.slice(11, 16), slot: ((local.getUTCDay() + 6) % 7) * 24 + local.getUTCHours() };
}

export interface FocusGroup {
  key: string | null;
  title: string;
  sessions: PomodoroSession[];
  seconds: number;
}

export function buildFocusReview(
  sessions: PomodoroSession[], from: string, to: string,
  tasks: Task[], occurrences: RecurringOccurrence[], tags: Tag[],
) {
  const targets = new Map<string, Task | RecurringOccurrence>();
  for (const task of tasks) targets.set(task.id, task);
  for (const occ of occurrences) targets.set(occ.id, occ);
  const names = new Map(tags.map(tag => [tag.id, tag.name]));
  const byTask = new Map<string | null, FocusGroup>();
  const byTag = new Map<string | null, FocusGroup>();
  const dayMs = 86400000;
  const start = Date.parse(from);
  const days = Array.from({ length: (Date.parse(to) - start) / dayMs + 1 }, (_, i) => ({
    date: new Date(start + i * dayMs).toISOString().slice(0, 10), seconds: 0, count: 0,
  }));
  const slots = Array<number>(7 * 24).fill(0);
  let seconds = 0;

  function add(groups: Map<string | null, FocusGroup>, key: string | null, title: string, row: PomodoroSession) {
    const group = groups.get(key) ?? { key, title, sessions: [], seconds: 0 };
    group.sessions.push(row);
    group.seconds += row.actualSeconds;
    groups.set(key, group);
  }
  for (const row of sessions) {
    const day = days[(Date.parse(row.date) - start) / dayMs];
    if (!day) continue;
    seconds += row.actualSeconds;
    day.seconds += row.actualSeconds;
    day.count++;
    slots[focusTime(row.startedAt).slot]++;
    const target = row.taskId ? targets.get(row.taskId) : undefined;
    const title = target && "occurrenceDate" in target
      ? `${target.title}（${target.occurrenceDate}）`
      : target?.title || row.taskTitleSnapshot || "历史任务";
    add(byTask, row.taskId, row.taskId ? title : "自由专注", row);
    // Tag identity is not stored in old session snapshots; secondary tags aggregate under their parent tag.
    const tag = target ? target.tagId || "" : null;
    if (!row.taskId) add(byTag, null, "自由专注", row);
    else if (tag === null || (tag && !names.has(tag))) add(byTag, "history", "标签未知", row);
    else {
      const rootTag = tag ? resolveRootTagId(tags, tag) : "";
      add(byTag, `tag:${rootTag}`, names.get(rootTag) || "无标签", row);
    }
  }
  const ranked = (groups: Map<string | null, FocusGroup>) =>
    Array.from(groups.values()).sort((a, b) => b.seconds - a.seconds);
  return { seconds, days, slots, tasks: ranked(byTask), tags: ranked(byTag) };
}
