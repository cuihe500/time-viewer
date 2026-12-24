import { MIN_TIMELINE_BLOCK_HEIGHT, type TimelineItemSpan } from "./timelineLayout.ts";

export type WeekBlockDensity = "full" | "split" | "primary" | "compact";

export interface WeekVisiblePlacement {
  id: string;
  leftPct: number;
  widthPct: number;
  density: WeekBlockDensity;
  col: number;
  totalCols: number;
}

export interface WeekOverflowGroup {
  id: string;
  startMin: number;
  endMin: number;
  leftPct: number;
  widthPct: number;
  /** IDs collapsed inside this stacked card (never shown directly on grid). */
  hiddenIds: string[];
  /** All item IDs in the day that visually overlap this overflow time range (for popover display). */
  clusterIds: string[];
}

export interface WeekDayColumnLayout {
  visible: Map<string, WeekVisiblePlacement>;
  overflowGroups: WeekOverflowGroup[];
}

export interface WeekDayLayoutOptions {
  /**
   * IDs that must remain directly visible on the grid (e.g. actively dragged block,
   * drop/select/inline ghost, or located/selected item) and never collapse into "+N".
   */
  pinnedVisibleIds?: ReadonlySet<string>;
}

function visualEnd(item: TimelineItemSpan): number {
  return item.startMin + Math.max(MIN_TIMELINE_BLOCK_HEIGHT, item.duration);
}

function visuallyOverlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

/**
 * Computes readable overlap layout for a single narrow Week View day column:
 * - 1 concurrent item: 100% width ("full")
 * - 2 concurrent items: 50% / 50% side-by-side ("split")
 * - 3+ concurrent items:
 *   - Lane 0 (prioritizing pinned/selected/dragged items, then earliest/longest) keeps 60% width ("primary")
 *   - Items in lanes >= 1 are grouped into connected time windows:
 *     - A single non-competing item in lane >= 1 renders directly at left 60% / width 40% ("compact")
 *     - 2+ overlapping items in lane >= 1 collapse into a crisp "+N" stacked overflow card at left 60% / width 40%
 *       whose popover lists all overlapping items in that time window.
 */
export function layoutWeekDayColumn(
  items: TimelineItemSpan[],
  options: WeekDayLayoutOptions = {},
): WeekDayColumnLayout {
  const visible = new Map<string, WeekVisiblePlacement>();
  const overflowGroups: WeekOverflowGroup[] = [];
  if (items.length === 0) return { visible, overflowGroups };

  const pinned = options.pinnedVisibleIds;
  const isPinned = (id: string) => Boolean(pinned && pinned.has(id));

  // Step 1: Partition into connected overlap clusters (by visual span)
  const byTime = [...items].sort(
    (a, b) => a.startMin - b.startMin || b.duration - a.duration || a.id.localeCompare(b.id),
  );

  const clusters: TimelineItemSpan[][] = [];
  let curCluster: TimelineItemSpan[] = [];
  let curClusterEnd = -1;

  for (const item of byTime) {
    const end = visualEnd(item);
    if (curCluster.length > 0 && item.startMin >= curClusterEnd) {
      clusters.push(curCluster);
      curCluster = [];
      curClusterEnd = -1;
    }
    curCluster.push(item);
    curClusterEnd = Math.max(curClusterEnd, end);
  }
  if (curCluster.length > 0) clusters.push(curCluster);

  // Step 2: Lay out each cluster independently
  for (const cluster of clusters) {
    // Assign greedy lanes; pinned items get first pick for lane 0 so dragged/selected/ghost blocks stay visible.
    const laneOrder = [...cluster].sort(
      (a, b) =>
        (isPinned(b.id) ? 1 : 0) - (isPinned(a.id) ? 1 : 0) ||
        a.startMin - b.startMin ||
        b.duration - a.duration ||
        a.id.localeCompare(b.id),
    );

    const laneEnds: number[] = [];
    const laneMap = new Map<string, number>();

    // Greedy interval coloring that supports out-of-order pinned items cleanly:
    // keep per-lane occupied intervals so pinned items placed first don't break non-overlapping slots.
    const laneIntervals: Array<Array<{ start: number; end: number }>> = [];
    for (const item of laneOrder) {
      const s = item.startMin;
      const e = visualEnd(item);
      let assigned = -1;
      for (let i = 0; i < laneIntervals.length; i++) {
        const conflict = laneIntervals[i].some((iv) => visuallyOverlaps(iv.start, iv.end, s, e));
        if (!conflict) {
          assigned = i;
          break;
        }
      }
      if (assigned === -1) {
        assigned = laneIntervals.length;
        laneIntervals.push([]);
        laneEnds.push(0);
      }
      laneIntervals[assigned].push({ start: s, end: e });
      laneEnds[assigned] = Math.max(laneEnds[assigned], e);
      laneMap.set(item.id, assigned);
    }

    const totalCols = laneIntervals.length;

    if (totalCols === 1) {
      for (const item of cluster) {
        visible.set(item.id, {
          id: item.id,
          leftPct: 0,
          widthPct: 100,
          density: "full",
          col: 0,
          totalCols: 1,
        });
      }
      continue;
    }

    if (totalCols === 2) {
      for (const item of cluster) {
        const col = laneMap.get(item.id) ?? 0;
        visible.set(item.id, {
          id: item.id,
          leftPct: col * 50,
          widthPct: 50,
          density: "split",
          col,
          totalCols: 2,
        });
      }
      continue;
    }

    // totalCols >= 3:
    // Lane 0 items (plus any pinned item even if it fell into lane 1 due to overlapping another pinned item)
    // remain directly visible. Non-pinned items in lanes >= 1 are grouped by overlapping time windows.
    const primaryItems: TimelineItemSpan[] = [];
    const overflowCandidates: TimelineItemSpan[] = [];

    for (const item of cluster) {
      const col = laneMap.get(item.id) ?? 0;
      if (col === 0) {
        primaryItems.push(item);
      } else if (isPinned(item.id)) {
        // Keep pinned item directly visible on right track (40%)
        visible.set(item.id, {
          id: item.id,
          leftPct: 60,
          widthPct: 40,
          density: "compact",
          col: 1,
          totalCols,
        });
      } else {
        overflowCandidates.push(item);
      }
    }

    // Group overflowCandidates into connected visual-overlap sub-groups
    const sortedOverflow = [...overflowCandidates].sort(
      (a, b) => a.startMin - b.startMin || b.duration - a.duration || a.id.localeCompare(b.id),
    );
    const subGroups: TimelineItemSpan[][] = [];
    let curSub: TimelineItemSpan[] = [];
    let curSubEnd = -1;

    for (const item of sortedOverflow) {
      const end = visualEnd(item);
      if (curSub.length > 0 && item.startMin >= curSubEnd) {
        subGroups.push(curSub);
        curSub = [];
        curSubEnd = -1;
      }
      curSub.push(item);
      curSubEnd = Math.max(curSubEnd, end);
    }
    if (curSub.length > 0) subGroups.push(curSub);

    // Check which primary items actually share time with any right-track item/group
    const rightOccupiedIntervals: Array<{ start: number; end: number }> = [];
    for (const item of cluster) {
      if (visible.has(item.id)) {
        rightOccupiedIntervals.push({ start: item.startMin, end: visualEnd(item) });
      }
    }

    for (const group of subGroups) {
      const groupStart = Math.min(...group.map((it) => it.startMin));
      const groupEnd = Math.max(...group.map((it) => it.startMin + Math.max(15, it.duration)));
      const groupVisualEnd = Math.max(...group.map((it) => visualEnd(it)));

      // Check if a pinned item already occupies the right track during this sub-group
      const conflictsWithRightPinned = rightOccupiedIntervals.some((iv) =>
        visuallyOverlaps(iv.start, iv.end, groupStart, groupVisualEnd),
      );

      if (group.length === 1 && !conflictsWithRightPinned) {
        // Only 1 item in lane >= 1 here: render it directly instead of a silly "+1" badge!
        const sole = group[0];
        visible.set(sole.id, {
          id: sole.id,
          leftPct: 60,
          widthPct: 40,
          density: "compact",
          col: 1,
          totalCols: 2,
        });
        rightOccupiedIntervals.push({ start: sole.startMin, end: visualEnd(sole) });
      } else {
        const hiddenIds = group.map((it) => it.id);
        const clusterIds = cluster
          .filter((it) => visuallyOverlaps(it.startMin, visualEnd(it), groupStart, groupVisualEnd))
          .sort((a, b) => a.startMin - b.startMin || b.duration - a.duration || a.id.localeCompare(b.id))
          .map((it) => it.id);

        overflowGroups.push({
          id: `ovf:${groupStart}:${hiddenIds[0]}`,
          startMin: groupStart,
          endMin: groupEnd,
          leftPct: 60,
          widthPct: 40,
          hiddenIds,
          clusterIds,
        });
        rightOccupiedIntervals.push({ start: groupStart, end: groupVisualEnd });
      }
    }

    // Place primary (lane 0) items: 60% width if anything occupies the right track during its span, else 100%
    for (const item of primaryItems) {
      const hasRightNeighbor = rightOccupiedIntervals.some((iv) =>
        visuallyOverlaps(iv.start, iv.end, item.startMin, visualEnd(item)),
      );
      visible.set(item.id, {
        id: item.id,
        leftPct: 0,
        widthPct: hasRightNeighbor ? 60 : 100,
        density: hasRightNeighbor ? "primary" : "full",
        col: 0,
        totalCols: hasRightNeighbor ? totalCols : 1,
      });
    }
  }

  return { visible, overflowGroups };
}
