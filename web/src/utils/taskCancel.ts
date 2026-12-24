import type { ScheduleMode, Task } from "../types/timeviewer";

export function getTaskCancelBlockReason(
  task: Pick<Task, "id" | "done" | "cancelledAt" | "deletedAt" | "subtasks">,
  activeFocusTaskId?: string | null,
): string | null {
  if (task.deletedAt) return "找不到指定任务";
  if (task.cancelledAt) return "该任务已取消";
  if (task.done) return "已完成任务不可取消，请先取消勾选完成";
  if (activeFocusTaskId && activeFocusTaskId === task.id) {
    return "该任务正在番茄专注中，请先结束或解绑当前专注后再取消";
  }
  const hasDoneSubtask = task.subtasks.some((sub) => sub.done);
  const hasScheduledSubtask = task.subtasks.some((sub) => Boolean(sub.schedule));
  if (hasDoneSubtask && hasScheduledSubtask) {
    return "请先取消子任务的完成状态与时间安排";
  }
  if (hasDoneSubtask) {
    return "请先取消子任务的完成状态";
  }
  if (hasScheduledSubtask) {
    return "请先取消子任务的时间安排";
  }
  return null;
}

export function isRestartTaskExpired(
  task: Pick<Task, "mode" | "date" | "dateEnd">,
  todayDate: string,
): boolean {
  return (
    (task.mode === "timeline" && task.date < todayDate) ||
    (task.mode === "flex" && task.dateEnd < todayDate)
  );
}

export function planRestartTask(
  task: Pick<Task, "mode" | "date" | "dateStart" | "dateEnd">,
  todayDate: string,
): { mode: ScheduleMode; date: string; dateStart: string; dateEnd: string } {
  if (isRestartTaskExpired(task, todayDate)) {
    return {
      mode: "pool",
      date: task.date,
      dateStart: task.date,
      dateEnd: task.date,
    };
  }
  return {
    mode: task.mode,
    date: task.date,
    dateStart: task.dateStart,
    dateEnd: task.dateEnd,
  };
}
