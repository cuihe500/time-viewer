import type { RecurringOccurrenceSubtask, Subtask, Task } from "../types/timeviewer";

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

export function applyParentDoneToSubtasks(
  subtasks: Subtask[],
  nextDone: boolean,
  nowIso?: string,
): Subtask[] {
  if (nextDone) {
    return subtasks.map((sub) =>
      sub.done
        ? sub
        : {
            ...sub,
            done: true,
            completedAt: nowIso ?? sub.completedAt ?? null,
            autoCompletedByParent: true,
          },
    );
  }
  return subtasks.map((sub) =>
    sub.autoCompletedByParent
      ? {
          ...sub,
          done: false,
          completedAt: null,
          autoCompletedByParent: false,
        }
      : sub,
  );
}

export function applyParentDoneToRecurringSubtasks(
  subtasks: RecurringOccurrenceSubtask[],
  nextDone: boolean,
  nowIso?: string,
): RecurringOccurrenceSubtask[] {
  if (nextDone) {
    return subtasks.map((sub) =>
      sub.done
        ? sub
        : {
            ...sub,
            done: true,
            completedAt: nowIso ?? sub.completedAt ?? null,
            autoCompletedByParent: true,
          },
    );
  }
  return subtasks.map((sub) =>
    sub.autoCompletedByParent
      ? {
          ...sub,
          done: false,
          completedAt: null,
          autoCompletedByParent: false,
        }
      : sub,
  );
}

export function computeChangedSubtaskDoneIds(original: Task | undefined, draft: Task): string[] {
  if (!original) return [];
  const baselineSubtasks =
    original.done !== draft.done
      ? applyParentDoneToSubtasks(original.subtasks, draft.done)
      : original.subtasks;
  const baseline = new Map(baselineSubtasks.map((subtask) => [subtask.id, subtask]));
  return draft.subtasks
    .filter((subtask) => {
      const expected = baseline.get(subtask.id);
      if (!expected) return false;
      return (
        expected.done !== subtask.done ||
        Boolean(expected.autoCompletedByParent) !== Boolean(subtask.autoCompletedByParent)
      );
    })
    .map((subtask) => subtask.id);
}

export const HISTORICAL_SUBTASK_COLLAPSE_THRESHOLD = 3;
export const HISTORICAL_SUBTASK_MIN_TOTAL = 6;

export function subtaskCompletionDate(completedAt?: string | null): string | null {
  if (!completedAt) return null;
  const d = new Date(completedAt);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * Returns true if a subtask is a historical completed record relative to `referenceDate` (today):
 * - currently marked done,
 * - not freshly checked in an unsaved draft (when `persistedDoneIds` is supplied),
 * - and either completed strictly before `referenceDate` or a legacy done item without `completedAt`.
 */
export function isHistoricalCompletedSubtask(
  subtask: Pick<Subtask, "id" | "done" | "completedAt">,
  referenceDate: string,
  persistedDoneIds?: ReadonlySet<string>,
): boolean {
  if (!subtask.done) return false;
  if (persistedDoneIds && !persistedDoneIds.has(subtask.id)) return false;
  const doneDate = subtaskCompletionDate(subtask.completedAt);
  if (!doneDate) return true;
  return doneDate < referenceDate;
}

export interface PartitionedSubtasks<T extends Pick<Subtask, "id" | "done" | "completedAt">> {
  shouldGroupHistorical: boolean;
  active: T[];
  historical: T[];
}

export function partitionHistoricalSubtasks<T extends Pick<Subtask, "id" | "done" | "completedAt">>(
  subtasks: T[],
  referenceDate: string,
  options: {
    persistedDoneIds?: ReadonlySet<string>;
    threshold?: number;
    minTotal?: number;
    allowFoldAll?: boolean;
  } = {},
): PartitionedSubtasks<T> {
  const threshold = options.threshold ?? HISTORICAL_SUBTASK_COLLAPSE_THRESHOLD;
  const minTotal = options.minTotal ?? HISTORICAL_SUBTASK_MIN_TOTAL;
  const allowFoldAll = options.allowFoldAll ?? false;
  const active: T[] = [];
  const historical: T[] = [];
  for (const sub of subtasks) {
    if (isHistoricalCompletedSubtask(sub, referenceDate, options.persistedDoneIds)) {
      historical.push(sub);
    } else {
      active.push(sub);
    }
  }
  if (
    historical.length < threshold ||
    subtasks.length < minTotal ||
    (!allowFoldAll && active.length === 0)
  ) {
    return { shouldGroupHistorical: false, active: subtasks, historical: [] };
  }
  return { shouldGroupHistorical: true, active, historical };
}

/**
 * Merges a reordered active subset back into the full subtasks list while keeping
 * collapsed historical items intact in their original slots.
 */
export function mergeReorderedSubtaskSubset<T extends { id: string }>(
  allSubtasks: T[],
  reorderedSubset: T[],
): T[] {
  const subsetIds = new Set(reorderedSubset.map((s) => s.id));
  let cursor = 0;
  return allSubtasks.map((item) => (subsetIds.has(item.id) ? reorderedSubset[cursor++] ?? item : item));
}
