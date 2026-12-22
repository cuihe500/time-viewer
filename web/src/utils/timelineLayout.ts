export const MIN_TIMELINE_BLOCK_HEIGHT = 26;

export interface TimelineItemSpan {
  id: string;
  startMin: number;
  duration: number;
}

export interface OverlapPlacement {
  col: number;
  totalCols: number;
}

/**
 * Connected-component overlap column layout:
 * Uses each block's visual span (`Math.max(MIN_TIMELINE_BLOCK_HEIGHT, duration)` at 1px/min)
 * so short back-to-back blocks (e.g. 11:45–12:00 before 12:00–13:00) split into side-by-side
 * columns instead of painting over the following block's header.
 */
export function layoutOverlappingItems(items: TimelineItemSpan[]): Map<string, OverlapPlacement> {
  const sorted = [...items].sort(
    (a, b) => a.startMin - b.startMin || b.duration - a.duration || a.id.localeCompare(b.id),
  );
  const placed = new Map<string, OverlapPlacement>();
  let cluster: TimelineItemSpan[] = [];
  let clusterEnd = -1;

  function visualEnd(item: TimelineItemSpan): number {
    return item.startMin + Math.max(MIN_TIMELINE_BLOCK_HEIGHT, item.duration);
  }

  function flush() {
    if (!cluster.length) return;
    const colEnds: number[] = [];
    for (const item of cluster) {
      let col = colEnds.findIndex((end) => end <= item.startMin);
      if (col === -1) {
        col = colEnds.length;
        colEnds.push(0);
      }
      colEnds[col] = visualEnd(item);
      placed.set(item.id, { col, totalCols: 0 });
    }
    const totalCols = colEnds.length;
    for (const item of cluster) {
      const entry = placed.get(item.id);
      if (entry) entry.totalCols = totalCols;
    }
    cluster = [];
  }

  for (const item of sorted) {
    const itemEnd = visualEnd(item);
    if (cluster.length > 0 && item.startMin >= clusterEnd) {
      flush();
    }
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, itemEnd);
  }
  flush();
  return placed;
}

export function snapMinutes(mins: number, step: number): number {
  return Math.round(mins / step) * step;
}

export interface TimelineDragComputeInput {
  kind: "move" | "resize-top" | "resize-bottom";
  startY: number;
  startScrollTop: number;
  origStart: number;
  origDur: number;
  moved: boolean;
}

export interface TimelineDragComputeResult {
  curStart: number;
  curDur: number;
  moved: boolean;
}

/**
 * Computes live startMin and duration during a timeline move/resize gesture,
 * incorporating any scroll container offset accrued since mousedown so the
 * block edge stays locked to the cursor during edge auto-scroll or wheel scroll.
 */
export function computeTimelineDragGeometry(
  input: TimelineDragComputeInput,
  clientY: number,
  currentScrollTop: number,
  step: number,
  totalMins = 24 * 60,
): TimelineDragComputeResult {
  const dy = (clientY - input.startY) + (currentScrollTop - input.startScrollTop);
  if (!input.moved && Math.abs(dy) <= 3) {
    return { curStart: input.origStart, curDur: input.origDur, moved: false };
  }
  const end = input.origStart + input.origDur;
  let curStart = input.origStart;
  let curDur = input.origDur;
  if (dy !== 0) {
    const snappedStart = snapMinutes(input.origStart + dy, step);
    if (input.kind === "resize-bottom") {
      const snappedEnd = snapMinutes(end + dy, step);
      curDur = Math.max(15, Math.min(totalMins, snappedEnd) - input.origStart);
    } else if (input.kind === "resize-top") {
      curStart = Math.max(0, Math.min(end - 15, snappedStart));
      curDur = end - curStart;
    } else {
      curStart = Math.max(0, Math.min(totalMins - input.origDur, snappedStart));
    }
  }
  return { curStart, curDur, moved: true };
}

/**
 * Returns per-frame vertical scroll delta (px) when pointer nears or crosses
 * the top/bottom edge of the timeline scroll viewport during drag/resize/select.
 */
export function computeEdgeAutoScrollDelta(
  clientY: number,
  viewportTop: number,
  viewportBottom: number,
  zonePx = 56,
): number {
  if (viewportBottom <= viewportTop || zonePx <= 0) return 0;
  if (clientY > viewportBottom - zonePx) {
    const depth = Math.min(zonePx * 2, clientY - (viewportBottom - zonePx));
    return Math.round(3 + (depth / zonePx) * 7);
  }
  if (clientY < viewportTop + zonePx) {
    const depth = Math.min(zonePx * 2, (viewportTop + zonePx) - clientY);
    return -Math.round(3 + (depth / zonePx) * 7);
  }
  return 0;
}

/**
 * Finds the best available timeslot on a day for quick-weave (`织入`) or calendar drop.
 * Prefers slots starting from `preferredStartMin` (e.g. next quarter-hour if today, or 09:30),
 * scanning 08:00–22:00 in `snapStep` increments before falling back to `preferredStartMin`.
 */
export function findAvailableSlot(
  occupied: { startMin: number; duration: number }[],
  duration: number,
  options: { preferredStartMin?: number; snapStep?: number; minStart?: number; maxEnd?: number } = {},
): number {
  const step = options.snapStep ?? 15;
  const minStart = options.minStart ?? 8 * 60;
  const maxEnd = options.maxEnd ?? 22 * 60;
  const dur = Math.max(15, duration);
  const preferred = Math.max(
    minStart,
    Math.min(maxEnd - dur, snapMinutes(options.preferredStartMin ?? 9 * 60 + 30, step)),
  );

  const isFree = (candidate: number) =>
    !occupied.some(
      (o) => candidate < o.startMin + Math.max(15, o.duration) && candidate + dur > o.startMin,
    );

  // Scan forward from preferred start through maxEnd, then wrap from minStart to preferred
  for (let t = preferred; t + dur <= maxEnd; t += step) {
    if (isFree(t)) return t;
  }
  for (let t = minStart; t < preferred && t + dur <= maxEnd; t += step) {
    if (isFree(t)) return t;
  }
  // If entire daytime is packed, check 00:00..24:00
  for (let t = maxEnd; t + dur <= 24 * 60; t += step) {
    if (isFree(t)) return t;
  }
  return preferred;
}
