import type { RecurringOccurrence, Task } from "../types/timeviewer";

export type OverdueAction = "carry" | "pool" | "done" | "cancel";
export type TaskScheduleState = Pick<Task, "mode" | "done" | "date" | "startMin" | "dateStart" | "dateEnd">;
export type TaskScheduleChange = { taskId: string; expectedUpdatedAt: string; schedule: TaskScheduleState };
type TimeBlock = Pick<Task, "startMin" | "duration">;

export function overdueDate(task: Task): string {
  return task.mode === "flex" ? task.dateEnd : task.date;
}

export function isMultiDay(task: Task): boolean {
  return task.mode === "flex" && task.dateStart < task.dateEnd;
}

export function overdueTasksOn(tasks: Task[], today: string): Task[] {
  return tasks.filter((task) => !task.deletedAt && !task.cancelledAt && !task.done && task.mode !== "pool" && overdueDate(task) < today)
    .sort((a, b) => overdueDate(b).localeCompare(overdueDate(a)) || a.startMin - b.startMin || a.id.localeCompare(b.id));
}

export function todayOccupancy(tasks: Task[], occurrences: RecurringOccurrence[], today: string): TimeBlock[] {
  return [
    ...tasks.flatMap((task) => {
      if (task.deletedAt || task.cancelledAt) return [];
      if (task.mode === "timeline") return task.date === today ? [task] : [];
      return task.mode === "flex" ? task.subtasks.flatMap((s) => s.schedule?.date === today ? [s.schedule] : []) : [];
    }),
    ...occurrences.filter((occ) => occ.occurrenceDate === today && occ.mode === "timeline" && !occ.skipped)
      .map((occ) => ({ startMin: occ.startMin ?? 9 * 60 + 30, duration: occ.duration })),
  ];
}

export function scheduleState({ mode, done, date, startMin, dateStart, dateEnd }: Task): TaskScheduleState {
  return { mode, done, date, startMin, dateStart, dateEnd };
}

export function blockedBySubtasks(task: Task, action: OverdueAction): boolean {
  return action !== "done" && !(action === "carry" && isMultiDay(task)) && task.subtasks.some((s) => s.schedule);
}

function nextSlot(blocks: TimeBlock[], duration: number, now: number, step: number): number | null {
  for (let start = Math.ceil(now / step) * step; start + duration <= 1440; start += step) {
    if (!blocks.some((b) => start < b.startMin + b.duration && b.startMin < start + duration)) return start;
  }
  return null;
}

export function planOverdue(tasks: Task[], action: OverdueAction, today: string, now: number, step: number, occupied: TimeBlock[] | null):
  { changes: TaskScheduleChange[]; error?: never } | { changes?: never; error: string } {
  const blocks = occupied ? [...occupied] : null;
  const changes: TaskScheduleChange[] = [];
  for (const task of tasks) {
    if (blockedBySubtasks(task, action)) return { error: "请先调整或取消子任务的时间安排" };
    const schedule = scheduleState(task);
    if (action === "done") schedule.done = true;
    else if (action === "pool") {
      schedule.mode = "pool";
      schedule.dateStart = schedule.dateEnd = schedule.date;
    } else if (isMultiDay(task)) schedule.dateEnd = today;
    else {
      if (task.mode === "timeline") {
        if (!blocks) return { error: "请在今日安排加载完成后再排入" };
        const startMin = nextSlot(blocks, task.duration, now, step);
        if (startMin === null) return { error: "今天没有足够的空档" };
        schedule.startMin = startMin;
        blocks.push({ startMin, duration: task.duration });
      }
      schedule.date = schedule.dateStart = schedule.dateEnd = today;
    }
    changes.push({ taskId: task.id, expectedUpdatedAt: task.updatedAt, schedule });
  }
  return { changes };
}
