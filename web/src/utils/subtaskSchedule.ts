import type { Subtask, Task } from "../types/timeviewer";

const pad2 = (n: number) => String(n).padStart(2, "0");

export interface SubtaskCompletionMeta {
  short: string;
  full: string;
  sameDay: boolean;
}

export function formatSubtaskCompletionMeta(
  subtask: Subtask,
  viewedDate?: string,
): SubtaskCompletionMeta | null {
  if (!subtask.completedAt) return null;
  const d = new Date(subtask.completedAt);
  if (Number.isNaN(d.getTime())) return null;
  const year = d.getFullYear();
  const month = pad2(d.getMonth() + 1);
  const day = pad2(d.getDate());
  const date = `${year}-${month}-${day}`;
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const full = `完成于 ${date} ${time}`;
  if (viewedDate && viewedDate === date) {
    return { short: time, full, sameDay: true };
  }
  const refYear = viewedDate ? Number(viewedDate.slice(0, 4)) : new Date().getFullYear();
  const short = year === refYear ? `${month}/${day} ${time}` : `${year}/${month}/${day} ${time}`;
  return { short, full, sameDay: false };
}

export function subtaskCompletionLabel(subtask: Subtask, viewedDate?: string): string | null {
  if (!subtask.completedAt) return null;
  const d = new Date(subtask.completedAt);
  if (Number.isNaN(d.getTime())) return null;
  const date = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (viewedDate && viewedDate === date) return `✓ ${time}`;
  return `✓ ${date} ${time}`;
}

export function findConflictingSubtaskSchedules(orig: Task, draft: Task): Subtask[] {
  const kept = new Set(draft.subtasks.filter((s) => s.text.trim()).map((s) => s.id));
  const nextStart = draft.dateStart;
  const nextEnd = draft.dateEnd >= nextStart ? draft.dateEnd : nextStart;
  return orig.subtasks.filter((sub) => {
    const s = sub.schedule;
    if (!s) return false;
    return !kept.has(sub.id) || draft.mode !== "flex" || s.date < nextStart || s.date > nextEnd;
  });
}
