import type { Subtask } from "../types/timeviewer";

export interface IndexedSubtask extends Subtask {
  stepNum: number;
  origIdx: number;
}

export interface SubtaskWindowResult {
  visible: IndexedSubtask[];
  batchStart: number;
  hiddenTotal: number;
  hiddenUndone: number;
  isAdvancing: boolean;
}

/**
 * Determine how many subtask rows fit inside a DayTimeline event block (1px = 1min)
 * without vertical clipping.
 */
export function getMaxVisibleSubtasks(durationMin: number, hasNote: boolean): number {
  if (durationMin <= 35) return 0;
  if (durationMin < 55) return hasNote ? 1 : 2;
  if (durationMin < 70) return 2;
  if (durationMin < 110) return hasNote ? 2 : 3;
  return hasNote ? 3 : 4;
}

/**
 * Group-paging subtask window (Scheme A-1):
 * - Preserves original 1-based step numbers (`stepNum`) so users always know which step they are on.
 * - Keeps items strictly in-place within the current visible batch; once the visible batch
 *   is 100% done and other undone items remain, the caller can pin `pinnedBatchStart` for a
 *   short grace period before advancing to the next batch containing undone items.
 */
export function selectSubtaskWindow(
  subtasks: Subtask[],
  maxVisible: number,
  pinnedBatchStart?: number,
): SubtaskWindowResult {
  const indexed: IndexedSubtask[] = subtasks.map((s, idx) => ({
    ...s,
    stepNum: idx + 1,
    origIdx: idx,
  }));

  if (indexed.length === 0 || maxVisible <= 0) {
    return {
      visible: [],
      batchStart: 0,
      hiddenTotal: indexed.length,
      hiddenUndone: indexed.filter((s) => !s.done).length,
      isAdvancing: false,
    };
  }

  let batchStart: number;
  let isAdvancing = false;

  if (pinnedBatchStart !== undefined && pinnedBatchStart >= 0 && pinnedBatchStart < indexed.length) {
    batchStart = pinnedBatchStart;
    isAdvancing = true;
  } else {
    const firstUndone = indexed.findIndex((s) => !s.done);
    if (firstUndone === -1) {
      batchStart = Math.max(0, Math.floor((indexed.length - 1) / maxVisible) * maxVisible);
    } else {
      batchStart = Math.floor(firstUndone / maxVisible) * maxVisible;
    }
  }

  const visible = indexed.slice(batchStart, batchStart + maxVisible);
  const visibleIds = new Set(visible.map((s) => s.id));
  const hidden = indexed.filter((s) => !visibleIds.has(s.id));

  return {
    visible,
    batchStart,
    hiddenTotal: hidden.length,
    hiddenUndone: hidden.filter((s) => !s.done).length,
    isAdvancing,
  };
}
