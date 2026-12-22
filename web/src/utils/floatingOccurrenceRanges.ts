import type { RecurringOccurrence } from "../types/timeviewer";

export interface OccurrenceDateRange {
  from: string;
  to: string;
}

/**
 * Build bounded recurring-occurrence query ranges for the floating widget.
 * Always keeps the visible 42-day month grid as its own range (41-day span, well
 * under the backend's 93-day limit) and queries any out-of-grid dates (such as
 * today or a selected date from another month) as single-day ranges instead of
 * stretching one wide continuous range across months.
 */
export function buildFloatingOccurrenceRanges(
  gridFrom: string,
  gridTo: string,
  extraDates: readonly string[],
): OccurrenceDateRange[] {
  const ranges: OccurrenceDateRange[] = [];
  if (gridFrom && gridTo && gridFrom <= gridTo) {
    ranges.push({ from: gridFrom, to: gridTo });
  }
  const seenExtra = new Set<string>();
  for (const date of extraDates) {
    if (!date || seenExtra.has(date)) continue;
    seenExtra.add(date);
    const covered = ranges.some((r) => date >= r.from && date <= r.to);
    if (!covered) {
      ranges.push({ from: date, to: date });
    }
  }
  return ranges;
}

/** Merge occurrence batches from multiple ranges, dropping skipped and duplicate records. */
export function mergeFloatingOccurrences(
  batches: readonly (readonly RecurringOccurrence[])[],
): RecurringOccurrence[] {
  const byId = new Map<string, RecurringOccurrence>();
  for (const batch of batches) {
    for (const occ of batch) {
      if (occ.skipped) continue;
      byId.set(occ.id, occ);
    }
  }
  return [...byId.values()].sort(
    (a, b) => a.occurrenceDate.localeCompare(b.occurrenceDate) || a.id.localeCompare(b.id),
  );
}
