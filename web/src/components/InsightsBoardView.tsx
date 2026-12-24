import { type MutableRefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { officialDayOn } from "../official-holiday-calendar";
import { exportTextFile, listRecurringOccurrencesRange } from "../api/client";
import type { RecurringOccurrence, RecurringRule, Tag, Task } from "../types/timeviewer";
import { resolveTaskDotCss, UNTAGGED_COLOR_CSS } from "../types/timeviewer";
import { buildHierarchicalTagSelectOptions, getTagFullPath, resolveRootTagId } from "../utils/tags";
import { calcDaySpan, fmtMinutes, shiftDate, weekdayNumMon1 } from "../utils/dateUtils";
import { copyTextToClipboard } from "../utils/clipboard";
import { CopyIcon } from "./CopyIcon";
import {
  buildCurveBuckets,
  buildInsightsExportFilename,
  buildInsightsExportText,
  buildInsightsTitlesText,
  buildSlotMatrix,
  buildTagBreakdown,
  buildUpcomingLoadCards,
  BUSY_DAY_DIRECT_COUNT_THRESHOLD,
  BUSY_DAY_MINUTES_THRESHOLD,
  BUSY_WEEK_BUSY_DAYS_THRESHOLD,
  BUSY_WEEK_DIRECT_COUNT_THRESHOLD,
  BUSY_WEEK_MINUTES_THRESHOLD,
  collectBoardItems,
  collectReviewSubtasks,
  collectScheduledSubtasks,
  computeReviewKpis,
  computeUpcomingKpis,
  expandItemDatesInRange,
  filterBoardItems,
  fmtLoadDurationLong,
  fmtLoadDurationShort,
  fmtShortDateCn,
  getReviewBounds,
  getUpcomingBounds,
  heatLevel,
  isBoardItemOverdue,
  nextPendingCardStatusFilter,
  resolveListDensity,
  summarizeUpcomingRangeLoad,
  WEEKDAY_CN,
  weekStartMon,
} from "../utils/insightsBoard";
import type {
  BoardFocus,
  BoardItem,
  BoardMode,
  BoardSubtaskBlock,
  CurveMode,
  GroupBy,
  PrioFilter,
  ReviewRange,
  ReviewViz,
  StatusFilter,
  TypeFilter,
  UpcomingHorizon,
} from "../utils/insightsBoard";
import type { InsightsViewSnapshot } from "../utils/workspaceViewState";
import { FluentSelect } from "./FluentSelect";
import { FocusReview } from "./FocusReview";
import { scheduledChildId } from "./ScheduledSubtaskBlock";
import { subtaskCompletionLabel } from "../utils/subtaskSchedule";
import { tip } from "./TooltipHost";

export type { InsightsViewSnapshot };

export interface InsightsNotifyAction {
  label: string;
  onClick: () => void | Promise<void>;
}

interface InsightsBoardViewProps {
  tasks: Task[];
  tags: Tag[];
  recurringRules: RecurringRule[];
  todayDate: string;
  selectedTaskId: string | null;
  holidayKey: string;
  occurrenceVersion: number;
  initialSnapshot?: InsightsViewSnapshot;
  snapshotGetterRef?: MutableRefObject<(() => InsightsViewSnapshot) | null>;
  onOpenInspector: (taskId: string) => void;
  onInspectRecurringRule: (ruleId: string) => void;
  onToggleTaskDone: (task: Task) => void;
  onToggleSubtaskDone: (task: Task, subtaskId: string) => void;
  onToggleRecurringOccurrence: (occ: RecurringOccurrence) => void;
  onLocateInSchedule: (date: string, highlightId?: string) => void;
  onNotify?: (text: string, isError?: boolean, action?: InsightsNotifyAction) => void;
}

interface HoverTipState {
  x: number;
  y: number;
  title: string;
  badge?: string;
  rows: { label: string; value: string }[];
  hint: string;
}

type GroupEntry =
  | { kind: "main"; item: BoardItem; date: string; startMin: number | null; rowKey: string }
  | { kind: "subtask"; block: BoardSubtaskBlock; date: string; startMin: number | null; rowKey: string };

const NO_OCCS: RecurringOccurrence[] = [];

function smoothSvgPath(points: [number, number][]): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0][0]} ${points[0][1]}`;
  let d = `M ${points[0][0]} ${points[0][1]}`;
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    const cx = (x0 + x1) / 2;
    d += ` C ${cx} ${y0}, ${cx} ${y1}, ${x1} ${y1}`;
  }
  return d;
}

export function InsightsBoardView({
  tasks,
  tags,
  recurringRules,
  todayDate,
  selectedTaskId,
  holidayKey,
  occurrenceVersion,
  initialSnapshot,
  snapshotGetterRef,
  onOpenInspector,
  onInspectRecurringRule,
  onToggleTaskDone,
  onToggleSubtaskDone,
  onToggleRecurringOccurrence,
  onLocateInSchedule,
  onNotify,
}: InsightsBoardViewProps) {
  const [boardMode, setBoardMode] = useState<BoardMode>(() => initialSnapshot?.boardMode ?? "review");
  const [focusReview, setFocusReview] = useState(initialSnapshot?.focusReview ?? false);
  const [range, setRange] = useState<ReviewRange>(() => initialSnapshot?.range ?? "last30");
  const [horizon, setHorizon] = useState<UpcomingHorizon>(() => initialSnapshot?.horizon ?? 7);
  const [offset, setOffset] = useState(() => initialSnapshot?.offset ?? 0);

  const [tagFilter, setTagFilter] = useState<string>(() => initialSnapshot?.tagFilter ?? "all");
  const [prioFilter, setPrioFilter] = useState<PrioFilter>(() => initialSnapshot?.prioFilter ?? "all");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>(() => initialSnapshot?.typeFilter ?? "all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(() => initialSnapshot?.statusFilter ?? "all");

  const [viz, setViz] = useState<ReviewViz>(() => initialSnapshot?.viz ?? "curve");
  const [curveMode, setCurveMode] = useState<CurveMode>(() => initialSnapshot?.curveMode ?? "compare");
  const [showHolidays, setShowHolidays] = useState(() => initialSnapshot?.showHolidays ?? true);
  const [showSubtaskBlocks, setShowSubtaskBlocks] = useState(() => initialSnapshot?.showSubtaskBlocks ?? true);
  const [groupBy, setGroupBy] = useState<GroupBy>(() => initialSnapshot?.groupBy ?? "day");
  const [search, setSearch] = useState(() => initialSnapshot?.search ?? "");
  const [focus, setFocus] = useState<BoardFocus | null>(() => initialSnapshot?.focus ?? null);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set(initialSnapshot?.collapsedGroups ?? []));
  const [expandedSubtaskRows, setExpandedSubtaskRows] = useState<Set<string>>(() => new Set(initialSnapshot?.expandedSubtaskRows ?? []));
  const [hoverTip, setHoverTip] = useState<HoverTipState | null>(null);
  const [hoveredCurveKey, setHoveredCurveKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [copyMenuOpen, setCopyMenuOpen] = useState(false);
  const [copyMenuPos, setCopyMenuPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const [exporting, setExporting] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);
  const copyMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const copyMenuRef = useRef<HTMLDivElement>(null);
  const scrollBodyRef = useRef<HTMLDivElement>(null);
  const pendingRestoreScrollRef = useRef<number | null>(
    initialSnapshot && initialSnapshot.scrollTop > 0 ? initialSnapshot.scrollTop : null,
  );
  const latestStateRef = useRef<Omit<InsightsViewSnapshot, "scrollTop">>({
    boardMode,
    range,
    horizon,
    offset,
    tagFilter,
    prioFilter,
    typeFilter,
    statusFilter,
    viz,
    curveMode,
    showHolidays,
    showSubtaskBlocks,
    groupBy,
    search,
    focus,
    collapsedGroups: Array.from(collapsedGroups),
    expandedSubtaskRows: Array.from(expandedSubtaskRows),
  });
  latestStateRef.current = {
    boardMode,
    focusReview,
    range,
    horizon,
    offset,
    tagFilter,
    prioFilter,
    typeFilter,
    statusFilter,
    viz,
    curveMode,
    showHolidays,
    showSubtaskBlocks,
    groupBy,
    search,
    focus,
    collapsedGroups: Array.from(collapsedGroups),
    expandedSubtaskRows: Array.from(expandedSubtaskRows),
  };

  useEffect(() => {
    if (!snapshotGetterRef) return;
    snapshotGetterRef.current = () => ({
      ...latestStateRef.current,
      scrollTop: pendingRestoreScrollRef.current ?? scrollBodyRef.current?.scrollTop ?? 0,
    });
    return () => {
      snapshotGetterRef.current = null;
    };
  }, [snapshotGetterRef]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    };
  }, []);

  useLayoutEffect(() => {
    if (!copyMenuOpen) return;
    function updatePosition() {
      const trigger = copyMenuTriggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const menuEl = copyMenuRef.current;
      const menuWidth = menuEl?.offsetWidth || 168;
      const menuHeight = menuEl?.offsetHeight || 82;
      const pad = 10;
      const spaceBelow = window.innerHeight - rect.bottom - pad;
      const spaceAbove = rect.top - pad;
      const top =
        spaceBelow >= menuHeight || spaceBelow >= spaceAbove
          ? Math.max(pad, Math.min(window.innerHeight - menuHeight - pad, rect.bottom + 6))
          : Math.max(pad, rect.top - menuHeight - 6);
      const left = Math.max(pad, Math.min(rect.left, window.innerWidth - menuWidth - pad));
      setCopyMenuPos({ top: Math.round(top), left: Math.round(left) });
    }
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [copyMenuOpen]);

  useEffect(() => {
    if (!copyMenuOpen) return;
    function handlePointerDown(e: PointerEvent) {
      const target = e.target as Node | null;
      if (!target) return;
      if (copyMenuTriggerRef.current?.contains(target) || copyMenuRef.current?.contains(target)) return;
      setCopyMenuOpen(false);
    }
    function handleKeyDown(e: globalThis.KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        setCopyMenuOpen(false);
        copyMenuTriggerRef.current?.focus();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const items = copyMenuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
        if (!items || items.length === 0) return;
        e.preventDefault();
        const activeIdx = Array.from(items).indexOf(document.activeElement as HTMLButtonElement);
        const nextIdx =
          activeIdx < 0
            ? e.key === "ArrowDown"
              ? 0
              : items.length - 1
            : (activeIdx + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
        items[nextIdx]?.focus();
      } else if (e.key === "Tab") {
        setCopyMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [copyMenuOpen]);

  // Independent occurrence fetching for active board window + previous comparison + streak window
  const [occRetry, setOccRetry] = useState(0);
  const [occData, setOccData] = useState<{
    current: RecurringOccurrence[];
    prev: RecurringOccurrence[];
    recent: RecurringOccurrence[];
    error: boolean;
    loaded: boolean;
  }>({ current: NO_OCCS, prev: NO_OCCS, recent: NO_OCCS, error: false, loaded: false });

  const isUpcoming = boardMode === "upcoming";
  const showFocusReview = !isUpcoming && focusReview;
  const bounds = useMemo(
    () => (isUpcoming ? getUpcomingBounds(todayDate, horizon, offset) : getReviewBounds(todayDate, range, offset)),
    [isUpcoming, todayDate, horizon, range, offset],
  );
  const recentFrom = useMemo(() => shiftDate(todayDate, -89), [todayDate]);

  useEffect(() => {
    let active = true;
    const reqs = isUpcoming
      ? [listRecurringOccurrencesRange(bounds.from, bounds.to)]
      : [
          bounds.from <= bounds.effectiveTo
            ? listRecurringOccurrencesRange(bounds.from, bounds.effectiveTo)
            : Promise.resolve(NO_OCCS),
          listRecurringOccurrencesRange(bounds.prevFrom, bounds.prevTo),
          bounds.from <= recentFrom && bounds.effectiveTo >= todayDate
            ? Promise.resolve(null)
            : listRecurringOccurrencesRange(recentFrom, todayDate),
        ];

    void Promise.all(reqs).then(
      (res) => {
        if (!active) return;
        const current = res[0] ?? NO_OCCS;
        const prev = isUpcoming ? NO_OCCS : (res[1] ?? NO_OCCS);
        const recent = isUpcoming ? NO_OCCS : (res[2] ?? current);
        setOccData({ current, prev, recent, error: false, loaded: true });
      },
      () => {
        if (!active) return;
        setOccData((prev) => ({ ...prev, error: true, loaded: true }));
      },
    );
    return () => {
      active = false;
    };
  }, [isUpcoming, bounds.from, bounds.to, bounds.effectiveTo, bounds.prevFrom, bounds.prevTo, recentFrom, todayDate, recurringRules, holidayKey, occurrenceVersion, occRetry]);

  useLayoutEffect(() => {
    const target = pendingRestoreScrollRef.current;
    const el = scrollBodyRef.current;
    if (target === null || !el) return;
    el.scrollTop = target;
    if (occData.loaded) {
      const rafId = window.requestAnimationFrame(() => {
        if (pendingRestoreScrollRef.current !== null && scrollBodyRef.current) {
          scrollBodyRef.current.scrollTop = pendingRestoreScrollRef.current;
          pendingRestoreScrollRef.current = null;
        }
      });
      return () => window.cancelAnimationFrame(rafId);
    }
  }, [occData.loaded]);

  const tagMap = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);
  const poolBacklogCount = useMemo(
    () => tasks.filter((t) => !t.deletedAt && !t.cancelledAt && t.mode === "pool" && !t.done).length,
    [tasks],
  );

  // Validate tagFilter if a tag was deleted
  const effectiveTagFilter =
    tagFilter === "all" || tagFilter === "" || tagMap.has(tagFilter) ? tagFilter : "all";

  const filterState = useMemo(
    () => ({
      boardMode,
      tag: effectiveTagFilter,
      prio: prioFilter,
      type: typeFilter,
      status: statusFilter,
      search,
      focus,
    }),
    [boardMode, effectiveTagFilter, prioFilter, typeFilter, statusFilter, search, focus],
  );

  const rawCurrentItems = useMemo(
    () => collectBoardItems(tasks, occData.current, bounds.from, bounds.effectiveTo),
    [tasks, occData.current, bounds.from, bounds.effectiveTo],
  );
  const rawPrevItems = useMemo(
    () => (isUpcoming ? [] : collectBoardItems(tasks, occData.prev, bounds.prevFrom, bounds.prevTo)),
    [isUpcoming, tasks, occData.prev, bounds.prevFrom, bounds.prevTo],
  );

  const filteredItems = useMemo(
    () => filterBoardItems(rawCurrentItems, filterState, todayDate, false, tags),
    [rawCurrentItems, filterState, todayDate, tags],
  );
  const filteredPrevItems = useMemo(
    () => (isUpcoming ? [] : filterBoardItems(rawPrevItems, filterState, todayDate, false, tags)),
    [isUpcoming, rawPrevItems, filterState, todayDate, tags],
  );
  const subBlocks = useMemo(
    () =>
      collectScheduledSubtasks(
        tasks,
        bounds.from,
        bounds.effectiveTo,
        {
          tag: effectiveTagFilter,
          prio: prioFilter,
          type: typeFilter,
        },
        tags,
      ),
    [tasks, bounds.from, bounds.effectiveTo, effectiveTagFilter, prioFilter, typeFilter, tags],
  );
  const reviewSubBlocks = useMemo(
    () =>
      isUpcoming
        ? []
        : collectReviewSubtasks(
            tasks,
            bounds.from,
            bounds.effectiveTo,
            {
              tag: effectiveTagFilter,
              prio: prioFilter,
              type: typeFilter,
              status: statusFilter,
            },
            tags,
          ),
    [isUpcoming, tasks, bounds.from, bounds.effectiveTo, effectiveTagFilter, prioFilter, typeFilter, statusFilter, tags],
  );

  const reviewKpis = useMemo(
    () =>
      isUpcoming
        ? null
        : computeReviewKpis(filteredItems, filteredPrevItems, occData.recent, poolBacklogCount, todayDate),
    [isUpcoming, filteredItems, filteredPrevItems, occData.recent, poolBacklogCount, todayDate],
  );
  const upcomingKpis = useMemo(
    () => (isUpcoming ? computeUpcomingKpis(filteredItems, subBlocks, bounds, poolBacklogCount) : null),
    [isUpcoming, filteredItems, subBlocks, bounds, poolBacklogCount],
  );

  const curveBuckets = useMemo(
    () => (isUpcoming ? [] : buildCurveBuckets(filteredItems, range, bounds, tags)),
    [isUpcoming, filteredItems, range, bounds, tags],
  );
  const slotMatrix = useMemo(() => {
    if (isUpcoming || viz !== "slots") return null;
    const statusSubBlocks =
      statusFilter === "done"
        ? subBlocks.filter((s) => s.done)
        : statusFilter === "undone" || statusFilter === "overdue"
          ? subBlocks.filter((s) => !s.done)
          : subBlocks;
    return buildSlotMatrix(filteredItems, statusSubBlocks);
  }, [isUpcoming, viz, filteredItems, subBlocks, statusFilter]);
  const upcomingLoad = useMemo(
    () => (isUpcoming ? buildUpcomingLoadCards(filteredItems, subBlocks, horizon, bounds, todayDate) : null),
    [isUpcoming, filteredItems, subBlocks, horizon, bounds, todayDate],
  );
  const tagBreakdown = useMemo(
    () => buildTagBreakdown(isUpcoming ? filteredItems.filter((i) => !i.done) : filteredItems, tags),
    [isUpcoming, filteredItems, tags],
  );

  // Build linked list entries (multi-day flex tasks appear on every covered day/week, while mainCount stays deduplicated)
  const listData = useMemo(() => {
    const baseMain = isUpcoming ? filteredItems.filter((i) => !i.done) : filteredItems;
    const mainFiltered = filterBoardItems(baseMain, filterState, todayDate, true, tags);

    const activeFrom = focus?.kind === "date" ? focus.value : focus?.kind === "bucket" ? focus.from : bounds.from;
    const rawActiveTo = focus?.kind === "date" ? focus.value : focus?.kind === "bucket" ? focus.to : bounds.effectiveTo;
    const activeTo = rawActiveTo > bounds.effectiveTo ? bounds.effectiveTo : rawActiveTo;

    let extraSubs: BoardSubtaskBlock[] = showSubtaskBlocks
      ? isUpcoming
        ? subBlocks.filter((s) => !s.done)
        : reviewSubBlocks
      : [];
    if (focus && extraSubs.length > 0) {
      if (focus.kind === "date") extraSubs = extraSubs.filter((s) => s.date === focus.value);
      else if (focus.kind === "bucket") extraSubs = extraSubs.filter((s) => s.date >= focus.from && s.date <= focus.to);
      else if (focus.kind === "slot") {
        extraSubs = extraSubs.filter((s) => {
          if (s.startMin === null || weekdayNumMon1(s.date) !== focus.wd) return false;
          const sH = Math.floor(s.startMin / 60);
          const eH = Math.floor((s.startMin + Math.max(1, s.duration) - 1) / 60);
          return focus.hour >= sH && focus.hour <= eH;
        });
      }
    }
    const q = search.trim().toLowerCase();
    if (q && extraSubs.length > 0) {
      extraSubs = extraSubs.filter(
        (s) => s.title.toLowerCase().includes(q) || s.parentTitle.toLowerCase().includes(q),
      );
    }

    const entries: GroupEntry[] = [];
    for (const item of mainFiltered) {
      if (groupBy === "day") {
        const coveredDates = expandItemDatesInRange(item, activeFrom, activeTo);
        for (const d of coveredDates) {
          entries.push({ kind: "main", item, date: d, startMin: item.startMin, rowKey: `${item.id}@${d}` });
        }
      } else {
        const coveredDates = expandItemDatesInRange(item, activeFrom, activeTo);
        const seenWeeks = new Set<string>();
        for (const d of coveredDates) {
          const wk = weekStartMon(d);
          if (seenWeeks.has(wk)) continue;
          seenWeeks.add(wk);
          entries.push({ kind: "main", item, date: d, startMin: item.startMin, rowKey: `${item.id}@${wk}` });
        }
      }
    }
    for (const block of extraSubs) {
      entries.push({ kind: "subtask", block, date: block.date, startMin: block.startMin, rowKey: block.id });
    }

    entries.sort((a, b) => {
      const cmp = isUpcoming ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date);
      if (cmp !== 0) return cmp;
      return (a.startMin ?? 9999) - (b.startMin ?? 9999);
    });

    const groups = new Map<string, GroupEntry[]>();
    for (const entry of entries) {
      const key = groupBy === "week" ? weekStartMon(entry.date) : entry.date;
      const list = groups.get(key);
      if (list) list.push(entry);
      else groups.set(key, [entry]);
    }

    return {
      mainCount: mainFiltered.length,
      subCount: extraSubs.length,
      totalRows: entries.length,
      mainItems: mainFiltered,
      subBlocks: extraSubs,
      activeFrom,
      activeTo,
      groups: Array.from(groups.entries()),
    };
  }, [isUpcoming, filteredItems, filterState, todayDate, bounds.from, bounds.effectiveTo, showSubtaskBlocks, subBlocks, reviewSubBlocks, focus, search, groupBy]);

  const listDensity = resolveListDensity(listData.totalRows);
  const hasExportableItems = listData.mainCount > 0 || listData.subCount > 0;

  useEffect(() => {
    if (!hasExportableItems && copyMenuOpen) setCopyMenuOpen(false);
  }, [hasExportableItems, copyMenuOpen]);

  function markCopied(key: string) {
    setCopiedKey(key);
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1600);
  }

  async function handleCopyTitle(key: string, title: string) {
    const ok = await copyTextToClipboard(title);
    if (ok) {
      markCopied(key);
      onNotify?.("已复制");
    } else {
      onNotify?.("复制失败，请重试", true);
    }
  }

  function buildCurrentExportPayload(): { filename: string; text: string } {
    const filterSummary: string[] = [];
    if (effectiveTagFilter !== "all") {
      filterSummary.push(
        `标签：${effectiveTagFilter === "" ? "无标签" : (getTagFullPath(tags, tagMap.get(effectiveTagFilter)) || effectiveTagFilter)}`,
      );
    }
    if (prioFilter !== "all") {
      filterSummary.push(`优先级：${prioFilter === "none" ? "无优先级" : prioFilter}`);
    }
    if (typeFilter !== "all") {
      const typeMap: Record<Exclude<TypeFilter, "all">, string> = {
        timeline: "时间轴任务",
        flex: "全天 / 多日",
        recurring: "重复事项",
      };
      filterSummary.push(`类型：${typeMap[typeFilter]}`);
    }
    if (!isUpcoming && statusFilter !== "all") {
      const statusMap: Record<Exclude<StatusFilter, "all">, string> = {
        done: "已完成",
        undone: "未完成",
        overdue: "已逾期",
      };
      filterSummary.push(`状态：${statusMap[statusFilter]}`);
    }
    if (search.trim()) {
      filterSummary.push(`搜索：${search.trim()}`);
    }
    const tagNameById = new Map(tags.map((t) => [t.id, t.name]));
    const text = buildInsightsExportText({
      mode: boardMode,
      from: listData.activeFrom,
      to: listData.activeTo,
      focusLabel: focus?.label ?? null,
      filterSummary,
      mainItems: listData.mainItems,
      subBlocks: listData.subBlocks,
      tagNameById,
    });
    const filename = buildInsightsExportFilename(boardMode, listData.activeFrom, listData.activeTo);
    return { filename, text };
  }

  async function handleCopyRange(format: "titles" | "structured") {
    setCopyMenuOpen(false);
    if (!hasExportableItems) return;
    if (format === "titles") {
      const { text, count } = buildInsightsTitlesText({
        mainItems: listData.mainItems,
        subBlocks: listData.subBlocks,
      });
      if (!text) return;
      const ok = await copyTextToClipboard(text);
      if (ok) {
        markCopied("__all__");
        onNotify?.(`已复制 ${count} 条记录`);
      } else {
        onNotify?.("复制失败，请重试", true);
      }
      return;
    }
    const { text } = buildCurrentExportPayload();
    const ok = await copyTextToClipboard(text);
    if (ok) {
      markCopied("__all__");
      onNotify?.("已复制 Markdown");
    } else {
      onNotify?.("复制失败，请重试", true);
    }
  }

  async function handleExportRange() {
    if (!hasExportableItems || exporting) return;
    setExporting(true);
    try {
      const { filename, text } = buildCurrentExportPayload();
      const exportedFile = await exportTextFile(filename, text);
      onNotify?.(`已导出任务清单：${exportedFile}`);
    } catch (error) {
      onNotify?.(`导出失败：${error instanceof Error ? error.message : String(error)}`, true);
    } finally {
      setExporting(false);
    }
  }

  const hasActiveFilters =
    effectiveTagFilter !== "all" ||
    prioFilter !== "all" ||
    typeFilter !== "all" ||
    (!isUpcoming && statusFilter !== "all") ||
    focus !== null ||
    search.trim() !== "";

  function toggleFocus(next: BoardFocus) {
    setFocus((prev) => (prev && JSON.stringify(prev) === JSON.stringify(next) ? null : next));
  }

  function handleSwitchMode(next: BoardMode) {
    setBoardMode(next);
    setOffset(0);
    setFocus(null);
    setHoverTip(null);
    setHoveredCurveKey(null);
    setGroupBy(next === "upcoming" ? (horizon >= 30 ? "week" : "day") : range === "year" || range === "quarter" ? "week" : "day");
  }

  function handleResetFilters() {
    setTagFilter("all");
    setPrioFilter("all");
    setTypeFilter("all");
    setStatusFilter("all");
    setFocus(null);
    setSearch("");
  }

  function renderDeltaBadge(val: number | null, suffix: string) {
    if (val === null) return <span className="dw-insights-kpi-delta is-flat">无上期</span>;
    if (val > 0) return <span className="dw-insights-kpi-delta is-up">+{val}{suffix}</span>;
    if (val < 0) return <span className="dw-insights-kpi-delta is-down">{val}{suffix}</span>;
    return <span className="dw-insights-kpi-delta is-flat">持平</span>;
  }

  function isHolidayDate(dateStr: string): boolean {
    void holidayKey;
    return Boolean(officialDayOn(dateStr).holiday);
  }

  function updateTipPos(e: React.MouseEvent, tip: Omit<HoverTipState, "x" | "y">) {
    setHoverTip({ ...tip, x: e.clientX, y: e.clientY });
  }

  // ---- Calendar Heatmap Data (multi-day flex tasks cover every date up to effectiveTo) ----
  const calendarByDate = useMemo(() => {
    const map = new Map<string, BoardItem[]>();
    for (const it of filteredItems) {
      for (const d of expandItemDatesInRange(it, bounds.from, bounds.effectiveTo)) {
        const list = map.get(d);
        if (list) list.push(it);
        else map.set(d, [it]);
      }
    }
    return map;
  }, [filteredItems, bounds.from, bounds.effectiveTo]);

  const calendarMaxDone = useMemo(() => {
    let max = 1;
    for (const list of calendarByDate.values()) {
      const done = list.filter((i) => i.done).length;
      if (done > max) max = done;
    }
    return max;
  }, [calendarByDate]);

  const calendarDates = useMemo(() => {
    if (isUpcoming || viz !== "calendar") return [];
    const start = range === "week" ? bounds.from : weekStartMon(bounds.from);
    const end = range === "week" ? bounds.to : shiftDate(bounds.to, 7 - weekdayNumMon1(bounds.to));
    const list: string[] = [];
    let cur = start;
    let guard = 0;
    while (cur <= end && guard++ < 420) {
      list.push(cur);
      cur = shiftDate(cur, 1);
    }
    return list;
  }, [isUpcoming, viz, range, bounds.from, bounds.to]);

  return (
    <main className="dw-module" aria-label="多维看板">
      {/* Unified Header — Matches RecurringView Header & Right-Aligned Tab Group */}
      <div className="dw-module-header">
        <div>
          <div className="dw-insights-title-row">
            <h2 className="dw-module-title">多维看板</h2>
            <button
              type="button"
              className="dw-insights-info-btn"
              aria-label="统计口径说明"
              {...tip("统计口径说明", {
                sub: "复盘仅统计截至今天的任务（未来排期请在「未来安排」查看）；跨日任务按覆盖日期展示但不重复计入总条数；子任务展示进度与当日记录，不计入主任务分母；未来安排高负荷按排期时长、落地项数与时段冲突综合判定。",
                side: "bottom",
              })}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <circle cx="12" cy="12" r="9.5" />
                <path strokeLinecap="round" d="M12 11v5" />
                <circle cx="12" cy="7.5" r="1" fill="currentColor" stroke="none" />
              </svg>
            </button>
          </div>
          <p className="dw-module-desc">查看任务完成趋势、番茄专注与未来排期</p>
        </div>
        <div className="dw-recurring-header-actions">
          <div className="dw-tab-group" role="tablist" aria-label="看板视角">
            <button
              type="button"
              role="tab"
              aria-selected={!isUpcoming}
              onClick={() => handleSwitchMode("review")}
              className={`dw-tab-btn${!isUpcoming ? " is-active" : ""}`}
            >
              <span>复盘洞察</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isUpcoming}
              onClick={() => handleSwitchMode("upcoming")}
              className={`dw-tab-btn${isUpcoming ? " is-active" : ""}`}
            >
              <span>未来安排</span>
            </button>
          </div>
        </div>
      </div>

      {/* Unified Toolbar — Row 1: Period Range Tabs, Row 2 (Bottom): Multi-Dimensional Filters + Dynamic Actions & Period Navigator */}
      <div className="dw-module-toolbar">
        <div className="dw-insights-toolbar-stack">
          <div className="dw-insights-toolbar-inner">
            {!isUpcoming ? (
              <div className="dw-tab-group" role="tablist" aria-label="复盘时间范围">
                {(
                  [
                    ["week", "本周"],
                    ["last30", "近 30 天"],
                    ["month", "本月"],
                    ["quarter", "近 90 天"],
                    ["year", "今年"],
                  ] as [ReviewRange, string][]
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={range === k}
                    onClick={() => {
                      setRange(k);
                      setOffset(0);
                      setFocus(null);
                      setGroupBy(k === "year" || k === "quarter" ? "week" : "day");
                    }}
                    className={`dw-tab-btn${range === k ? " is-active" : ""}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="dw-tab-group" role="tablist" aria-label="未来周期">
                {([7, 14, 30, 90] as UpcomingHorizon[]).map((h) => (
                  <button
                    key={h}
                    type="button"
                    role="tab"
                    aria-selected={horizon === h}
                    onClick={() => {
                      setHorizon(h);
                      setOffset(0);
                      setFocus(null);
                      setGroupBy(h >= 30 ? "week" : "day");
                    }}
                    className={`dw-tab-btn${horizon === h ? " is-active" : ""}`}
                  >
                    未来 {h} 天
                  </button>
                ))}
              </div>
            )}
            {!isUpcoming && (
              <div className="dw-tab-group dw-focus-switch" role="group" aria-label="复盘内容">
                {[false, true].map(isFocus => (
                  <button key={String(isFocus)} type="button" aria-pressed={focusReview === isFocus}
                    className={`dw-tab-btn${focusReview === isFocus ? " is-active" : ""}`}
                    onClick={() => {
                      setFocusReview(isFocus);
                      setHoverTip(null);
                      setCopyMenuOpen(false);
                      if (scrollBodyRef.current) scrollBodyRef.current.scrollTop = 0;
                    }}>
                    {isFocus ? "番茄专注" : "任务完成"}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="dw-insights-toolbar-inner dw-insights-toolbar-bottom">
            {showFocusReview ? (
              <span className="dw-focus-note">按番茄完成日统计，心流结束后计入延长时间。休息和中途放弃的专注不计入。</span>
            ) : (
            <div className="dw-insights-filter-row">
              <div className={`dw-insights-filter-wrap${effectiveTagFilter !== "all" ? " is-filtered" : ""}`}>
                <FluentSelect
                  compact
                  ariaLabel="按标签筛选"
                  style={{ width: 136 }}
                  value={effectiveTagFilter}
                  onChange={setTagFilter}
                  options={buildHierarchicalTagSelectOptions(tags, {
                    includeAll: true,
                    allLabel: "全部标签",
                    includeUntagged: true,
                    untaggedLabel: "无标签",
                  })}
                />
              </div>

              <div className={`dw-insights-filter-wrap${prioFilter !== "all" ? " is-filtered" : ""}`}>
                <FluentSelect<PrioFilter>
                  compact
                  ariaLabel="按优先级筛选"
                  style={{ width: 124 }}
                  value={prioFilter}
                  onChange={setPrioFilter}
                  options={[
                    { value: "all", label: "全部优先级" },
                    { value: "P1", label: "仅 P1 紧急", dotColor: "var(--w-prio-dot-p1)" },
                    { value: "P2", label: "仅 P2 重要", dotColor: "var(--w-prio-dot-p2)" },
                    { value: "none", label: "普通", dotColor: UNTAGGED_COLOR_CSS },
                  ]}
                />
              </div>

              <div className={`dw-insights-filter-wrap${typeFilter !== "all" ? " is-filtered" : ""}`}>
                <FluentSelect<TypeFilter>
                  compact
                  ariaLabel="按来源类型筛选"
                  style={{ width: 120 }}
                  value={typeFilter}
                  onChange={setTypeFilter}
                  options={[
                    { value: "all", label: "全部类型" },
                    { value: "timeline", label: "定时任务" },
                    { value: "flex", label: "全天 / 多日" },
                    { value: "recurring", label: "重复事项" },
                  ]}
                />
              </div>

              {!isUpcoming && (
                <div className={`dw-insights-filter-wrap${statusFilter !== "all" ? " is-filtered" : ""}`}>
                  <FluentSelect<StatusFilter>
                    compact
                    ariaLabel="按状态筛选"
                    style={{ width: 116 }}
                    value={statusFilter}
                    onChange={setStatusFilter}
                    options={[
                      { value: "all", label: "全部状态" },
                      { value: "done", label: "已完成", dotColor: "var(--w-success)" },
                      { value: "undone", label: "未完成", dotColor: UNTAGGED_COLOR_CSS },
                      { value: "overdue", label: "逾期未完", dotColor: "var(--w-rose)" },
                    ]}
                  />
                </div>
              )}
            </div>
            )}
            <div className="dw-insights-header-controls">
              {!showFocusReview && hasActiveFilters && (
                <button type="button" className="dw-insights-reset-btn" onClick={handleResetFilters}>
                  重置筛选
                </button>
              )}

              {offset !== 0 && (
                <button
                  type="button"
                  className="dw-insights-today-btn"
                  onClick={() => {
                    setOffset(0);
                    setFocus(null);
                  }}
                >
                  回到当前
                </button>
              )}

              <div className="dw-insights-period-nav">
                <button
                  type="button"
                  className="dw-insights-icon-btn"
                  aria-label="上一周期"
                  disabled={isUpcoming && offset <= 0}
                  onClick={() => {
                    setOffset((v) => v - 1);
                    setFocus(null);
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 18l-6-6 6-6" />
                  </svg>
                </button>
                <span className="dw-insights-period-label tabular-nums">{bounds.label}</span>
                <button
                  type="button"
                  className="dw-insights-icon-btn"
                  aria-label="下一周期"
                  disabled={!isUpcoming && offset >= 0}
                  onClick={() => {
                    setOffset((v) => v + 1);
                    setFocus(null);
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 18l6-6-6-6" />
                  </svg>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Scrollable Content */}
      <div
        ref={scrollBodyRef}
        className="dw-module-body win-scroll"
        onWheel={() => {
          pendingRestoreScrollRef.current = null;
        }}
        onPointerDown={() => {
          pendingRestoreScrollRef.current = null;
        }}
        onTouchStart={() => {
          pendingRestoreScrollRef.current = null;
        }}
      >
        <div className="dw-insights-container">
          {occData.error && (
            <div className="dw-insights-status-banner" role="alert">
              <span>部分重复事项历史加载失败，当前仅统计已加载数据。</span>
              <button
                type="button"
                className="dw-btn-ghost dw-btn-sm"
                onClick={() => setOccRetry((n) => n + 1)}
              >
                重试加载
              </button>
            </div>
          )}

          {showFocusReview ? (
            <FocusReview from={bounds.from} to={bounds.effectiveTo}
              tasks={tasks} occurrences={occData.current} tags={tags} />
          ) : <>
          {/* 1. KPI Summary Strip */}
          {!isUpcoming && reviewKpis && (
            <section className="dw-insights-kpi-grid" aria-label="核心复盘指标">
              <article className="dw-insights-kpi-card">
                <div className="dw-insights-kpi-top">
                  <span className="dw-insights-kpi-label">周期完成率</span>
                  {renderDeltaBadge(reviewKpis.rateDelta, "%")}
                </div>
                <div className="dw-insights-kpi-val-row">
                  <span className="dw-insights-kpi-val tabular-nums">{reviewKpis.rate}%</span>
                  <span className="dw-insights-kpi-sub">
                    主任务 {reviewKpis.done}/{reviewKpis.total}
                    {reviewKpis.subtasksTotal > 0
                      ? ` · 含子任务 ${reviewKpis.subtasksDone}/${reviewKpis.subtasksTotal}`
                      : ""}
                  </span>
                </div>
                <div className="dw-insights-kpi-bar">
                  <div className="dw-insights-kpi-bar-fill" style={{ width: `${reviewKpis.rate}%` }} />
                </div>
              </article>

              <button
                type="button"
                aria-pressed={prioFilter === "P1"}
                className={`dw-insights-kpi-card is-clickable${prioFilter === "P1" ? " is-active" : ""}`}
                onClick={() => setPrioFilter((p) => (p === "P1" ? "all" : "P1"))}
              >
                <div className="dw-insights-kpi-top">
                  <span className="dw-insights-kpi-label">P1 重点达成率</span>
                  {renderDeltaBadge(reviewKpis.p1Delta, "%")}
                </div>
                <div className="dw-insights-kpi-val-row">
                  <span className="dw-insights-kpi-val tabular-nums">{reviewKpis.p1Rate}%</span>
                  <span className="dw-insights-kpi-sub">
                    已完成 {reviewKpis.p1Done} / {reviewKpis.p1Total} 项重点
                  </span>
                </div>
                <div className="dw-insights-kpi-bar">
                  <div className="dw-insights-kpi-bar-fill is-emerald" style={{ width: `${reviewKpis.p1Rate}%` }} />
                </div>
              </button>

              <button
                type="button"
                aria-pressed={typeFilter === "recurring"}
                className={`dw-insights-kpi-card is-clickable${typeFilter === "recurring" ? " is-active" : ""}`}
                onClick={() => setTypeFilter((t) => (t === "recurring" ? "all" : "recurring"))}
              >
                <div className="dw-insights-kpi-top">
                  <span className="dw-insights-kpi-label">重复事项打卡率</span>
                  <span className="dw-insights-kpi-delta is-up">连续 {reviewKpis.recStreak} 天</span>
                </div>
                <div className="dw-insights-kpi-val-row">
                  <span className="dw-insights-kpi-val tabular-nums">{reviewKpis.recRate}%</span>
                  <span className="dw-insights-kpi-sub">
                    已达成 {reviewKpis.recDone} / {reviewKpis.recTotal} 次
                  </span>
                </div>
                <div className="dw-insights-kpi-bar">
                  <div className="dw-insights-kpi-bar-fill is-amber" style={{ width: `${reviewKpis.recRate}%` }} />
                </div>
              </button>

              <button
                type="button"
                aria-pressed={statusFilter === "overdue" || statusFilter === "undone"}
                className={`dw-insights-kpi-card is-clickable${statusFilter === "overdue" || statusFilter === "undone" ? " is-active" : ""}`}
                onClick={() => setStatusFilter((s) => nextPendingCardStatusFilter(s, reviewKpis.overdue))}
              >
                <div className="dw-insights-kpi-top">
                  <span className="dw-insights-kpi-label">待处理 / 逾期</span>
                  <span className={`dw-insights-kpi-delta ${reviewKpis.overdue > 0 ? "is-down" : "is-up"}`}>
                    {reviewKpis.overdue > 0 ? `逾期 ${reviewKpis.overdue}` : "零逾期"}
                  </span>
                </div>
                <div className="dw-insights-kpi-val-row">
                  <span className="dw-insights-kpi-val tabular-nums">{reviewKpis.undone}</span>
                  <span className="dw-insights-kpi-sub">周期未完 · 待安排池 {reviewKpis.poolBacklog} 项</span>
                </div>
                <div className="dw-insights-kpi-bar">
                  <div
                    className="dw-insights-kpi-bar-fill is-rose"
                    style={{
                      width: `${reviewKpis.total ? Math.min(100, Math.round((reviewKpis.overdue / reviewKpis.total) * 100) * 3) : 0}%`,
                    }}
                  />
                </div>
              </button>
            </section>
          )}

          {isUpcoming && upcomingKpis && (
            <section className="dw-insights-kpi-grid" aria-label="未来周期摘要">
              <article className="dw-insights-kpi-card">
                <div className="dw-insights-kpi-top">
                  <span className="dw-insights-kpi-label">周期未来安排</span>
                  <span className="dw-insights-kpi-delta is-flat">{horizon} 天</span>
                </div>
                <div className="dw-insights-kpi-val-row">
                  <span className="dw-insights-kpi-val tabular-nums">{upcomingKpis.pendingTotal}</span>
                  <span className="dw-insights-kpi-sub">
                    项主任务
                    {upcomingKpis.subtaskBlocksCount > 0 ? ` · 另含 ${upcomingKpis.subtaskBlocksCount} 个子任务排期` : ""}
                  </span>
                </div>
                <div className="dw-insights-kpi-bar">
                  <div
                    className="dw-insights-kpi-bar-fill"
                    style={{ width: `${Math.min(100, upcomingKpis.pendingTotal * 4)}%` }}
                  />
                </div>
              </article>

              <button
                type="button"
                aria-pressed={prioFilter === "P1"}
                className={`dw-insights-kpi-card is-clickable${prioFilter === "P1" ? " is-active" : ""}`}
                onClick={() => setPrioFilter((p) => (p === "P1" ? "all" : "P1"))}
              >
                <div className="dw-insights-kpi-top">
                  <span className="dw-insights-kpi-label">重点事项（P1）</span>
                  <span className={`dw-insights-kpi-delta ${upcomingKpis.p1Count > 0 ? "is-down" : "is-up"}`}>
                    {upcomingKpis.p1Count > 0 ? "优先关注" : "暂无紧急"}
                  </span>
                </div>
                <div className="dw-insights-kpi-val-row">
                  <span className="dw-insights-kpi-val tabular-nums">{upcomingKpis.p1Count}</span>
                  <span className="dw-insights-kpi-sub">占本周期安排 {upcomingKpis.p1Ratio}%</span>
                </div>
                <div className="dw-insights-kpi-bar">
                  <div className="dw-insights-kpi-bar-fill is-rose" style={{ width: `${upcomingKpis.p1Ratio}%` }} />
                </div>
              </button>

              <button
                type="button"
                aria-pressed={focus?.kind === "date" && focus.value === upcomingKpis.peakDate}
                className={`dw-insights-kpi-card is-clickable${focus?.kind === "date" && focus.value === upcomingKpis.peakDate ? " is-active" : ""}`}
                onClick={() =>
                  toggleFocus({
                    kind: "date",
                    value: upcomingKpis.peakDate,
                    label: `${fmtShortDateCn(upcomingKpis.peakDate)} ${WEEKDAY_CN[weekdayNumMon1(upcomingKpis.peakDate) - 1]}`,
                  })
                }
              >
                <div className="dw-insights-kpi-top">
                  <span className="dw-insights-kpi-label">负荷峰值日</span>
                  <span
                    className={`dw-insights-kpi-delta ${upcomingKpis.conflictDays > 0 ? "is-down" : upcomingKpis.busyDays > 0 ? "is-amber" : "is-up"}`}
                  >
                    {upcomingKpis.busyDays > 0
                      ? `${upcomingKpis.busyDays} 天高负荷${upcomingKpis.conflictDays > 0 ? ` · ${upcomingKpis.conflictDays} 天冲突` : ""}`
                      : "节奏均衡"}
                  </span>
                </div>
                <div className="dw-insights-kpi-val-row">
                  <span className="dw-insights-kpi-val tabular-nums">
                    {upcomingKpis.peakScheduledMinutes > 0
                      ? fmtLoadDurationShort(upcomingKpis.peakScheduledMinutes)
                      : upcomingKpis.peakDirectCount > 0
                        ? upcomingKpis.peakDirectCount
                        : upcomingKpis.peakCount}
                  </span>
                  <span className="dw-insights-kpi-sub">
                    {upcomingKpis.peakScheduledMinutes > 0
                      ? `${upcomingKpis.peakDirectCount} 项落地 · ${fmtShortDateCn(upcomingKpis.peakDate)} ${WEEKDAY_CN[weekdayNumMon1(upcomingKpis.peakDate) - 1]}${upcomingKpis.peakHasConflict ? " · 含冲突" : ""}`
                      : upcomingKpis.peakDirectCount > 0
                        ? `项落地 · ${fmtShortDateCn(upcomingKpis.peakDate)} ${WEEKDAY_CN[weekdayNumMon1(upcomingKpis.peakDate) - 1]}`
                        : upcomingKpis.peakCount > 0
                          ? `项跨日进行中 · ${fmtShortDateCn(upcomingKpis.peakDate)} ${WEEKDAY_CN[weekdayNumMon1(upcomingKpis.peakDate) - 1]}`
                          : "本周期暂无待办排期"}
                  </span>
                </div>
                <div className="dw-insights-kpi-bar">
                  <div
                    className={`dw-insights-kpi-bar-fill ${upcomingKpis.peakHasConflict ? "is-rose" : "is-amber"}`}
                    style={{
                      width: `${upcomingKpis.peakLoadRatio > 0 ? Math.max(8, Math.min(100, Math.round(upcomingKpis.peakLoadRatio * 100))) : upcomingKpis.peakCount > 0 ? 6 : 0}%`,
                    }}
                  />
                </div>
              </button>

              <article className="dw-insights-kpi-card">
                <div className="dw-insights-kpi-top">
                  <span className="dw-insights-kpi-label">重复事项 / 待安排池</span>
                  <span className="dw-insights-kpi-delta is-flat">待分配 {upcomingKpis.poolBacklog}</span>
                </div>
                <div className="dw-insights-kpi-val-row">
                  <span className="dw-insights-kpi-val tabular-nums">{upcomingKpis.recCount}</span>
                  <span className="dw-insights-kpi-sub">次固定重复 · 可从待安排池补入空档</span>
                </div>
                <div className="dw-insights-kpi-bar">
                  <div
                    className="dw-insights-kpi-bar-fill is-emerald"
                    style={{
                      width: `${upcomingKpis.pendingTotal ? Math.round((upcomingKpis.recCount / upcomingKpis.pendingTotal) * 100) : 0}%`,
                    }}
                  />
                </div>
              </article>
            </section>
          )}

          {/* 2. Middle Visualization / Future Load Card */}
          <section className="dw-insights-viz-card" aria-label={isUpcoming ? "未来排期密度" : "趋势与热力图分析"}>
            <div className="dw-insights-viz-head">
              {!isUpcoming ? (
                <>
                  <div className="dw-insights-viz-left">
                    <div className="dw-tab-group" role="tablist" aria-label="可视化视图">
                      {(
                        [
                          ["curve", "趋势曲线"],
                          ["calendar", "日历热力图"],
                          ["slots", "时段热力图"],
                        ] as [ReviewViz, string][]
                      ).map(([k, label]) => (
                        <button
                          key={k}
                          type="button"
                          role="tab"
                          aria-selected={viz === k}
                          onClick={() => {
                            setViz(k);
                            setHoverTip(null);
                            setHoveredCurveKey(null);
                          }}
                          className={`dw-tab-btn${viz === k ? " is-active" : ""}`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    {viz === "curve" && (
                      <div className="dw-tab-group" role="tablist" aria-label="曲线指标">
                        {(
                          [
                            ["compare", "计划 vs 完成"],
                            ["rate", "完成率"],
                            ["stack", "标签分布"],
                          ] as [CurveMode, string][]
                        ).map(([k, label]) => (
                          <button
                            key={k}
                            type="button"
                            role="tab"
                            aria-selected={curveMode === k}
                            onClick={() => setCurveMode(k)}
                            className={`dw-tab-btn${curveMode === k ? " is-active" : ""}`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    )}

                    {viz === "calendar" && range !== "week" && (
                      <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--w-text-2)", cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          className="dw-checkbox"
                          checked={showHolidays}
                          onChange={(e) => setShowHolidays(e.target.checked)}
                        />
                        <span>标注节假日</span>
                      </label>
                    )}

                    {viz === "slots" && slotMatrix && (
                      <span className="dw-insights-viz-note">
                        已统计 {slotMatrix.timedMainCount} 项含时段任务
                        {slotMatrix.timedSubCount > 0 ? ` + ${slotMatrix.timedSubCount} 个排期子任务` : ""}
                        {slotMatrix.excludedAllDayCount > 0
                          ? ` · 另有 ${slotMatrix.excludedAllDayCount} 项全天/跨日事项无固定时段`
                          : ""}
                      </span>
                    )}
                  </div>

                  <div className="dw-insights-viz-right">
                    {viz === "curve" && curveMode === "compare" && (
                      <div className="dw-insights-legend">
                        <span className="dw-insights-legend-item">
                          <span className="dw-insights-legend-line is-dashed" />
                          计划任务
                        </span>
                        <span className="dw-insights-legend-item">
                          <span className="dw-insights-legend-line" style={{ background: "var(--w-accent-ink)" }} />
                          已完成
                        </span>
                      </div>
                    )}
                    {viz === "curve" && curveMode === "rate" && (
                      <div className="dw-insights-legend">
                        <span className="dw-insights-legend-item">
                          <span className="dw-insights-legend-line" style={{ background: "var(--w-success)" }} />
                          完成率 %
                        </span>
                        <span className="dw-insights-legend-item">
                          <span className="dw-insights-legend-line is-dashed" />
                          80% 目标线
                        </span>
                      </div>
                    )}
                    {viz === "curve" && curveMode === "stack" && (
                      <div className="dw-insights-legend">
                        {tagBreakdown.map((t) => (
                          <span key={t.id || "__untagged"} className="dw-insights-legend-item">
                            <span className="dw-insights-legend-dot" style={{ background: t.css }} />
                            {t.name}
                          </span>
                        ))}
                      </div>
                    )}
                    {(viz === "calendar" || viz === "slots") && (
                      <div className="dw-insights-hm-scale">
                        <span>{viz === "slots" ? "空闲" : "少"}</span>
                        {[0, 1, 2, 3, 4].map((lvl) => (
                          <span key={lvl} className="dw-insights-hm-swatch" style={{ background: `var(--hm-${lvl})` }} />
                        ))}
                        <span>{viz === "slots" ? "高频密集" : "多"}</span>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <div className="dw-insights-viz-left">
                    <strong style={{ fontSize: 13.5, color: "var(--w-text)" }}>未来周期排期密度</strong>
                    <span className="dw-insights-viz-note">
                      点击任意{upcomingLoad?.isDaily ? "日期" : "周"}卡片即可聚焦下方未来列表（按排期时长、落地项数与时段冲突综合评估）
                    </span>
                  </div>
                  <div className="dw-insights-viz-right">
                    <div className="dw-insights-legend">
                      <span className="dw-insights-legend-item">
                        <span className="dw-insights-legend-dot" style={{ background: "var(--w-accent)" }} />
                        常规负荷
                      </span>
                      <span className="dw-insights-legend-item">
                        <span className="dw-insights-legend-dot" style={{ background: "var(--w-amber)" }} />
                        高负荷（
                        {upcomingLoad?.isDaily
                          ? `≥ ${BUSY_DAY_MINUTES_THRESHOLD / 60}h 或 ≥ ${BUSY_DAY_DIRECT_COUNT_THRESHOLD} 项`
                          : `≥ ${BUSY_WEEK_MINUTES_THRESHOLD / 60}h / ≥ ${BUSY_WEEK_DIRECT_COUNT_THRESHOLD} 项 / ≥ ${BUSY_WEEK_BUSY_DAYS_THRESHOLD} 天高负荷`}
                        ）
                      </span>
                      <span className="dw-insights-legend-item">
                        <span className="dw-insights-legend-dot" style={{ background: "var(--w-rose)" }} />
                        时段冲突
                      </span>
                    </div>
                  </div>
                </>
              )}
            </div>

            <div className={`dw-insights-viz-body${isUpcoming ? " is-compact" : ""}`}>
              {/* Review: Curve SVG */}
              {!isUpcoming && viz === "curve" && (() => {
                const W = 1040;
                const H = 224;
                const padL = 42;
                const padR = 16;
                const padT = 14;
                const padB = 28;
                const plotW = W - padL - padR;
                const plotH = H - padT - padB;
                const n = Math.max(1, curveBuckets.length);
                const stepX = plotW / n;
                const rawMax = Math.max(...curveBuckets.map((b) => b.planned), 1);
                const maxVal = curveMode === "rate" ? 100 : Math.max(4, Math.ceil(rawMax / 4) * 4);
                const yOf = (v: number) => padT + plotH - (v / maxVal) * plotH;
                const xCenter = (idx: number) => padL + idx * stepX + stepX / 2;
                const ticks = curveMode === "rate" ? [0, 25, 50, 75, 100] : [0, 0.25, 0.5, 0.75, 1].map((r) => Math.round(maxVal * r));
                const labelStep = curveBuckets.length > 24 ? 3 : curveBuckets.length > 14 ? 2 : 1;

                const observedIdx = curveBuckets.map((b, i) => (b.from <= bounds.effectiveTo ? i : -1)).filter((i) => i >= 0);
                const todayIdx = curveBuckets.findIndex((b) => b.from <= todayDate && b.to >= todayDate);
                const planPts: [number, number][] = observedIdx.map((i) => [xCenter(i), yOf(curveBuckets[i].planned)]);
                const donePts: [number, number][] = observedIdx.map((i) => [xCenter(i), yOf(curveBuckets[i].completed)]);
                const ratePts: [number, number][] = observedIdx.map((i) => [xCenter(i), yOf(curveBuckets[i].rate)]);
                const donePath = smoothSvgPath(donePts);
                const ratePath = smoothSvgPath(ratePts);
                const barW = Math.max(6, Math.min(34, stepX * 0.56));
                const baseDotR = curveBuckets.length > 20 ? 3 : 4;
                const isBucketFocused = (b: (typeof curveBuckets)[number]) =>
                  focus !== null &&
                  ((focus.kind === "date" && b.kind === "date" && focus.value === b.key) ||
                    (focus.kind === "bucket" && b.kind === "bucket" && focus.from === b.from && focus.to === b.to));

                return (
                  <svg
                    className="dw-insights-chart-svg"
                    viewBox={`0 0 ${W} ${H}`}
                    preserveAspectRatio="none"
                    role="img"
                    aria-label="任务趋势图表"
                    onMouseLeave={() => {
                      setHoverTip(null);
                      setHoveredCurveKey(null);
                    }}
                  >
                    <defs>
                      <linearGradient id="dwInsightsAreaGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--w-accent-ink)" stopOpacity="0.22" />
                        <stop offset="100%" stopColor="var(--w-accent-ink)" stopOpacity="0.01" />
                      </linearGradient>
                      <linearGradient id="dwInsightsRateGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--w-success)" stopOpacity="0.22" />
                        <stop offset="100%" stopColor="var(--w-success)" stopOpacity="0.01" />
                      </linearGradient>
                    </defs>

                    {/* Background hover/focus bands (rendered underneath gridlines & series so data is never occluded) */}
                    {curveBuckets.map((b, i) => {
                      if (b.from > bounds.effectiveTo) return null;
                      const isFocused = isBucketFocused(b);
                      const isHovered = hoveredCurveKey === b.key;
                      if (!isFocused && !isHovered) return null;
                      return (
                        <g key={`band-${b.key}`} className="dw-insights-chart-band-group">
                          <rect
                            className={`dw-insights-chart-band${isFocused ? " is-focused" : ""}${isHovered ? " is-hovered" : ""}`}
                            x={padL + i * stepX}
                            y={padT}
                            width={stepX}
                            height={plotH}
                            rx="4"
                          />
                          {isFocused && (
                            <line
                              className="dw-insights-chart-focus-guide"
                              x1={xCenter(i)}
                              y1={padT}
                              x2={xCenter(i)}
                              y2={padT + plotH}
                            />
                          )}
                        </g>
                      );
                    })}

                    {ticks.map((t) => {
                      const y = yOf(t);
                      return (
                        <g key={t}>
                          <line x1={padL} y1={y} x2={W - padR} y2={y} className="dw-insights-grid-line" />
                          <text x={padL - 8} y={y + 3.5} textAnchor="end" className="dw-insights-axis-text">
                            {curveMode === "rate" ? `${t}%` : `${t}项`}
                          </text>
                        </g>
                      );
                    })}

                    {curveMode !== "stack" && todayIdx >= 0 && todayIdx < curveBuckets.length - 1 && (
                      <g>
                        <line
                          x1={xCenter(todayIdx)}
                          y1={padT}
                          x2={xCenter(todayIdx)}
                          y2={padT + plotH}
                          stroke="var(--w-accent-border)"
                          strokeWidth="1.2"
                          strokeDasharray="3 3"
                        />
                        <text x={xCenter(todayIdx) + 4} y={padT + 10} className="dw-insights-axis-text" fill="var(--w-accent-ink)">
                          今天
                        </text>
                      </g>
                    )}

                    {curveMode === "compare" && (
                      <g>
                        {donePts.length > 0 && (
                          <path
                            d={`${donePath} L ${donePts[donePts.length - 1][0]} ${padT + plotH} L ${donePts[0][0]} ${padT + plotH} Z`}
                            fill="url(#dwInsightsAreaGrad)"
                          />
                        )}
                        <path
                          d={smoothSvgPath(planPts)}
                          fill="none"
                          stroke="var(--w-text-3)"
                          strokeWidth="1.6"
                          strokeDasharray="4 4"
                          opacity="0.72"
                        />
                        {donePath && (
                          <path d={donePath} fill="none" stroke="var(--w-accent-ink)" strokeWidth="2.4" strokeLinecap="round" />
                        )}
                        {donePts.map(([x, y], idx) => {
                          const bucket = curveBuckets[observedIdx[idx]];
                          const isFocused = bucket ? isBucketFocused(bucket) : false;
                          const planPt = planPts[idx];
                          return (
                            <g key={idx}>
                              {isFocused && planPt && bucket && bucket.planned !== bucket.completed && (
                                <circle
                                  cx={planPt[0]}
                                  cy={planPt[1]}
                                  r={2.8}
                                  fill="var(--w-card)"
                                  stroke="var(--w-text-2)"
                                  strokeWidth="1.6"
                                />
                              )}
                              {isFocused && (
                                <circle
                                  cx={x}
                                  cy={y}
                                  r={baseDotR + 3.5}
                                  fill="var(--w-accent-ink)"
                                  fillOpacity="0.22"
                                />
                              )}
                              <circle
                                cx={x}
                                cy={y}
                                r={isFocused ? baseDotR + 1 : baseDotR}
                                fill={isFocused ? "var(--w-accent-ink)" : "var(--w-card)"}
                                stroke={isFocused ? "var(--w-card)" : "var(--w-accent-ink)"}
                                strokeWidth="2"
                              />
                            </g>
                          );
                        })}
                      </g>
                    )}

                    {curveMode === "rate" && (
                      <g>
                        <line
                          x1={padL}
                          y1={yOf(80)}
                          x2={W - padR}
                          y2={yOf(80)}
                          stroke="var(--w-success)"
                          strokeWidth="1.2"
                          strokeDasharray="4 4"
                          opacity="0.6"
                        />
                        {ratePts.length > 0 && (
                          <path
                            d={`${ratePath} L ${ratePts[ratePts.length - 1][0]} ${padT + plotH} L ${ratePts[0][0]} ${padT + plotH} Z`}
                            fill="url(#dwInsightsRateGrad)"
                          />
                        )}
                        {ratePath && (
                          <path d={ratePath} fill="none" stroke="var(--w-success)" strokeWidth="2.4" strokeLinecap="round" />
                        )}
                        {ratePts.map(([x, y], idx) => {
                          const bucket = curveBuckets[observedIdx[idx]];
                          const isFocused = bucket ? isBucketFocused(bucket) : false;
                          return (
                            <g key={idx}>
                              {isFocused && (
                                <circle
                                  cx={x}
                                  cy={y}
                                  r={baseDotR + 3.5}
                                  fill="var(--w-success)"
                                  fillOpacity="0.22"
                                />
                              )}
                              <circle
                                cx={x}
                                cy={y}
                                r={isFocused ? baseDotR + 1 : baseDotR}
                                fill={isFocused ? "var(--w-success)" : "var(--w-card)"}
                                stroke={isFocused ? "var(--w-card)" : "var(--w-success)"}
                                strokeWidth="2"
                              />
                            </g>
                          );
                        })}
                      </g>
                    )}

                    {curveMode === "stack" &&
                      curveBuckets.map((b, idx) => {
                        const x = xCenter(idx) - barW / 2;
                        const isFocused = isBucketFocused(b);
                        let acc = 0;
                        return (
                          <g key={b.key}>
                            {tagBreakdown.map((tg) => {
                              const val = b.byTag[tg.id] ?? 0;
                              if (val <= 0) return null;
                              const yBottom = yOf(acc);
                              acc += val;
                              const yTop = yOf(acc);
                              return (
                                <rect
                                  key={tg.id || "__untagged"}
                                  x={x}
                                  y={yTop}
                                  width={barW}
                                  height={Math.max(1.5, yBottom - yTop)}
                                  rx="2.5"
                                  fill={tg.css}
                                  opacity={isFocused ? "1" : "0.90"}
                                />
                              );
                            })}
                          </g>
                        );
                      })}

                    {curveBuckets.map((b, i) =>
                      i % labelStep !== 0 && i !== curveBuckets.length - 1 ? null : (
                        <text
                          key={b.key}
                          x={xCenter(i)}
                          y={H - 8}
                          textAnchor="middle"
                          className={`dw-insights-axis-text${isBucketFocused(b) ? " is-focused" : ""}`}
                        >
                          {b.label}
                        </text>
                      ),
                    )}

                    {curveBuckets.map((b, i) => {
                      const isFutureBucket = b.from > bounds.effectiveTo;
                      if (isFutureBucket) return null;
                      const isFocused = isBucketFocused(b);
                      return (
                        <rect
                          key={b.key}
                          className={`dw-insights-chart-hit${isFocused ? " is-focused" : ""}`}
                          x={padL + i * stepX}
                          y={padT}
                          width={stepX}
                          height={plotH}
                          rx="4"
                          onMouseEnter={(e) => {
                            setHoveredCurveKey(b.key);
                            updateTipPos(e, {
                              title: b.fullLabel,
                              badge: `${b.rate}%`,
                              rows: [
                                { label: "计划主任务", value: `${b.planned} 项` },
                                { label: "实际已完成", value: `${b.completed} 项` },
                              ],
                              hint: "点击下钻查看该时段明细",
                            });
                          }}
                          onMouseMove={(e) =>
                            setHoverTip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                          }
                          onMouseLeave={() => {
                            setHoveredCurveKey((prev) => (prev === b.key ? null : prev));
                            setHoverTip(null);
                          }}
                          onClick={() =>
                            toggleFocus(
                              b.kind === "date"
                                ? { kind: "date", value: b.key, label: b.fullLabel }
                                : { kind: "bucket", from: b.from, to: b.to, label: b.fullLabel },
                            )
                          }
                        />
                      );
                    })}
                  </svg>
                );
              })()}

              {/* Review: Calendar Heatmap */}
              {!isUpcoming && viz === "calendar" && range === "week" && (
                <div className="dw-insights-week-grid">
                  {calendarDates.map((d) => {
                    const isFutureDay = d > bounds.effectiveTo;
                    const list = isFutureDay ? [] : (calendarByDate.get(d) ?? []);
                    const done = list.filter((i) => i.done);
                    const lvl = isFutureDay ? 0 : heatLevel(done.length, calendarMaxDone);
                    const focused = focus?.kind === "date" && focus.value === d;
                    const wd = WEEKDAY_CN[weekdayNumMon1(d) - 1];
                    const dotIds = Array.from(new Set(list.map((i) => i.tagId)));
                    return (
                      <button
                        key={d}
                        type="button"
                        disabled={isFutureDay}
                        className={`dw-insights-week-card lvl-${lvl}${isFutureDay ? " is-future" : ""}${focused ? " is-focused" : ""}`}
                        onClick={() => toggleFocus({ kind: "date", value: d, label: `${fmtShortDateCn(d)} ${wd}` })}
                      >
                        <div>
                          <div style={{ fontSize: 12, fontWeight: 600 }}>
                            {wd}
                            {d === todayDate ? " · 今天" : ""}
                          </div>
                          <div className="tabular-nums" style={{ fontSize: 11, opacity: 0.78 }}>
                            {d.slice(5)}
                          </div>
                        </div>
                        <div>
                          <div className="dw-insights-week-big">{isFutureDay ? "—" : done.length}</div>
                          <div style={{ fontSize: 11, opacity: 0.85 }}>
                            {isFutureDay ? "未到来" : `${done.length} / ${list.length} 完成`}
                          </div>
                          <div className="dw-insights-week-dots">
                            {dotIds.map((tid) => (
                              <span
                                key={tid || "__untagged"}
                                className="dw-insights-week-dot"
                                style={{ background: resolveTaskDotCss(tagMap.get(tid)) }}
                              />
                            ))}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {!isUpcoming && viz === "calendar" && (range === "month" || range === "last30") && (
                <div className="dw-insights-cal-grid">
                  {WEEKDAY_CN.map((w) => (
                    <div key={w} className="dw-insights-cal-weekday">
                      {w}
                    </div>
                  ))}
                  {calendarDates.map((d) => {
                    const outside = d < bounds.from || d > bounds.to;
                    const isFutureDay = !outside && d > bounds.effectiveTo;
                    const disabled = outside || isFutureDay;
                    const list = disabled ? [] : (calendarByDate.get(d) ?? []);
                    const done = list.filter((i) => i.done);
                    const lvl = disabled ? 0 : heatLevel(done.length, calendarMaxDone);
                    const isHol = !outside && showHolidays && isHolidayDate(d);
                    const focused = focus?.kind === "date" && focus.value === d;
                    const wd = WEEKDAY_CN[weekdayNumMon1(d) - 1];
                    const dayNum = Number(d.slice(8)) === 1 ? `${Number(d.slice(5, 7))}/1` : `${Number(d.slice(8))}`;
                    return (
                      <button
                        key={d}
                        type="button"
                        disabled={disabled}
                        className={`dw-insights-cal-cell lvl-${lvl}${outside ? " is-outside" : ""}${isFutureDay ? " is-future" : ""}${isHol ? " is-holiday" : ""}${focused ? " is-focused" : ""}`}
                        onMouseEnter={(e) =>
                          !disabled &&
                          updateTipPos(e, {
                            title: `${fmtShortDateCn(d)} ${wd}${isHol ? " · 法定休" : ""}`,
                            rows: [{ label: "完成 / 总计", value: `${done.length} / ${list.length} 项` }],
                            hint: "点击聚焦当日任务列表",
                          })
                        }
                        onMouseMove={(e) => setHoverTip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))}
                        onMouseLeave={() => setHoverTip(null)}
                        onClick={() => toggleFocus({ kind: "date", value: d, label: `${fmtShortDateCn(d)} ${wd}` })}
                      >
                        <div className="dw-insights-cal-top">
                          <span>
                            {dayNum}
                            {d === todayDate ? " 今" : ""}
                          </span>
                          {isHol && <span className="dw-insights-cal-hol">休</span>}
                        </div>
                        <div className={`dw-insights-cal-stat${!isFutureDay && !list.length ? " is-empty" : ""}`}>
                          {isFutureDay ? "未到来" : list.length ? `${done.length}/${list.length}` : "—"}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {!isUpcoming && viz === "calendar" && (range === "quarter" || range === "year") && (() => {
                const totalCols = Math.ceil(calendarDates.length / 7);
                const isQuarter = range === "quarter";
                const monthMarks: { col: number; label: string }[] = [];
                let lastM = "";
                for (let col = 0; col < totalCols; col++) {
                  const d = calendarDates[col * 7];
                  if (!d) continue;
                  const m = d.slice(0, 7);
                  if (m !== lastM && d >= bounds.from) {
                    monthMarks.push({ col: col + 1, label: `${Number(d.slice(5, 7))}月` });
                    lastM = m;
                  }
                }
                return (
                  <div className="dw-insights-gh-wrap win-scroll">
                    <div className="dw-insights-gh-matrix">
                      <div
                        className="dw-insights-gh-months"
                        style={{
                          gridTemplateColumns: `repeat(${totalCols}, minmax(13px, 1fr))`,
                          gap: isQuarter ? 4 : 3,
                        }}
                      >
                        {monthMarks.map((mk) => (
                          <span key={mk.col} style={{ gridColumn: mk.col }}>
                            {mk.label}
                          </span>
                        ))}
                      </div>
                      <div className="dw-insights-gh-body">
                        <div className={`dw-insights-gh-days${isQuarter ? " is-quarter" : ""}`}>
                          <span>一</span>
                          <span />
                          <span>三</span>
                          <span />
                          <span>五</span>
                          <span />
                          <span>日</span>
                        </div>
                        <div
                          className={`dw-insights-gh-cols${isQuarter ? " is-quarter" : ""}`}
                          style={{ gridTemplateColumns: `repeat(${totalCols}, minmax(13px, 1fr))` }}
                        >
                          {calendarDates.map((d) => {
                            const empty = d < bounds.from || d > bounds.to;
                            const isFutureDay = !empty && d > bounds.effectiveTo;
                            const disabled = empty || isFutureDay;
                            const list = disabled ? [] : (calendarByDate.get(d) ?? []);
                            const done = list.filter((i) => i.done);
                            const lvl = disabled ? 0 : heatLevel(done.length, calendarMaxDone);
                            const isHol = !empty && showHolidays && isHolidayDate(d);
                            const focused = focus?.kind === "date" && focus.value === d;
                            const wd = WEEKDAY_CN[weekdayNumMon1(d) - 1];
                            return (
                              <button
                                key={d}
                                type="button"
                                disabled={disabled}
                                aria-label={empty ? undefined : isFutureDay ? `${d} 未到来` : `${d} 完成 ${done.length}/${list.length} 项`}
                                className={`dw-insights-gh-cell lvl-${lvl}${empty ? " is-empty" : ""}${isFutureDay ? " is-future" : ""}${isHol ? " is-holiday" : ""}${focused ? " is-focused" : ""}`}
                                onMouseEnter={(e) =>
                                  !disabled &&
                                  updateTipPos(e, {
                                    title: `${fmtShortDateCn(d)} ${wd}${isHol ? " · 法定休" : ""}`,
                                    rows: [{ label: "完成 / 总计", value: `${done.length} / ${list.length} 项` }],
                                    hint: "点击聚焦当日任务列表",
                                  })
                                }
                                onMouseMove={(e) =>
                                  setHoverTip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                                }
                                onMouseLeave={() => setHoverTip(null)}
                                onClick={() => toggleFocus({ kind: "date", value: d, label: `${fmtShortDateCn(d)} ${wd}` })}
                              />
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Review: Slot Matrix Heatmap */}
              {!isUpcoming && viz === "slots" && slotMatrix && (
                <div
                  className="dw-insights-slot-grid"
                  style={{ gridTemplateColumns: `36px repeat(${slotMatrix.hours.length}, minmax(0, 1fr))` }}
                >
                  <div />
                  {slotMatrix.hours.map((h) => (
                    <div key={h} className="dw-insights-slot-head">
                      {String(h).padStart(2, "0")}h
                    </div>
                  ))}
                  {WEEKDAY_CN.map((wLabel, idx) => {
                    const wd = idx + 1;
                    return (
                      <div key={wLabel} style={{ display: "contents" }}>
                        <div className="dw-insights-slot-day">{wLabel}</div>
                        {slotMatrix.hours.map((h) => {
                          const cell = slotMatrix.cells.get(`${wd}-${h}`)!;
                          const lvl = heatLevel(cell.count, slotMatrix.maxCount);
                          const focused = focus?.kind === "slot" && focus.wd === wd && focus.hour === h;
                          const label = `${wLabel} ${String(h).padStart(2, "0")}:00–${String(h + 1).padStart(2, "0")}:00`;
                          return (
                            <button
                              key={`${wd}-${h}`}
                              type="button"
                              aria-label={`${label} ${cell.count} 次排期`}
                              className={`dw-insights-slot-cell lvl-${lvl}${focused ? " is-focused" : ""}`}
                              onMouseEnter={(e) =>
                                updateTipPos(e, {
                                  title: label,
                                  rows: [
                                    {
                                      label: "排期块总数",
                                      value: `${cell.count} 次${cell.subCount ? `（含子任务 ${cell.subCount}）` : ""}`,
                                    },
                                    {
                                      label: "时段完成率",
                                      value: `${cell.count ? Math.round((cell.done / cell.count) * 100) : 0}%`,
                                    },
                                  ],
                                  hint: "点击筛选该时段任务明细",
                                })
                              }
                              onMouseMove={(e) =>
                                setHoverTip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                              }
                              onMouseLeave={() => setHoverTip(null)}
                              onClick={() => toggleFocus({ kind: "slot", wd, hour: h, label })}
                            >
                              {cell.count || ""}
                            </button>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Upcoming: Daily / Weekly Load Strip */}
              {isUpcoming && upcomingLoad && (
                <div className={`dw-insights-future-strip${upcomingLoad.isDaily ? "" : " is-weeks"}`}>
                  {upcomingLoad.cards.map((card) => {
                    const isFocused =
                      focus !== null &&
                      ((focus.kind === "date" && card.kind === "date" && focus.value === card.from) ||
                        (focus.kind === "bucket" && card.kind === "bucket" && focus.from === card.from && focus.to === card.to));
                    const isHol = card.kind === "date" && isHolidayDate(card.from);
                    const barPct =
                      card.loadRatio > 0
                        ? Math.max(8, Math.min(100, Math.round(card.loadRatio * 100)))
                        : card.count > 0 || card.subCount > 0
                          ? 6
                          : 0;
                    const footCls = card.hasConflict
                      ? " is-conflict"
                      : card.busy
                        ? " is-busy-reason"
                        : card.p1Count > 0
                          ? " is-p1"
                          : "";
                    const footText = card.hasConflict
                      ? (card.busyReason ?? "时段冲突")
                      : card.busy && card.busyReason
                        ? card.busyReason
                        : card.p1Count > 0
                          ? `${upcomingLoad.isDaily ? "含 P1" : "P1 重点"} · ${card.p1Count} 项`
                          : card.spanningCount > 0 && card.directCount === 0
                            ? "跨日进行中"
                            : card.count === 0 && card.subCount === 0
                              ? "暂无安排"
                              : upcomingLoad.isDaily
                                ? "节奏充裕"
                                : "排期平稳";
                    const tipRows: { label: string; value: string }[] = [
                      { label: "已排时长", value: fmtLoadDurationLong(card.scheduledMinutes) },
                      {
                        label: upcomingLoad.isDaily ? "当日落地" : "周内落地",
                        value: `${card.directCount} 项${card.subCount > 0 ? `（含 ${card.subCount} 子任务）` : ""}`,
                      },
                    ];
                    if (card.spanningCount > 0) {
                      tipRows.push({ label: "跨日进行中", value: `${card.spanningCount} 项` });
                    }
                    if (!upcomingLoad.isDaily && card.busyDays > 0) {
                      tipRows.push({ label: "高负荷天数", value: `${card.busyDays} / ${card.spanDays} 天` });
                    }
                    if (card.p1Count > 0) {
                      tipRows.push({ label: "重点事项 (P1)", value: `${card.p1Count} 项` });
                    }
                    if (card.busy && card.busyReason && !card.hasConflict) {
                      tipRows.push({ label: "高负荷依据", value: card.busyReason });
                    }
                    return (
                      <button
                        key={card.key}
                        type="button"
                        className={`dw-insights-future-card${card.busy ? " is-busy" : ""}${card.hasConflict ? " is-conflict" : ""}${isFocused ? " is-focused" : ""}`}
                        onMouseEnter={(e) =>
                          updateTipPos(e, {
                            title: `${card.label}${isHol ? " · 法定休" : ""}`,
                            badge: card.hasConflict ? "时段冲突" : card.busy ? "高负荷" : undefined,
                            rows: tipRows,
                            hint: "点击聚焦下方未来列表",
                          })
                        }
                        onMouseMove={(e) =>
                          setHoverTip((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null))
                        }
                        onMouseLeave={() => setHoverTip(null)}
                        onClick={() =>
                          toggleFocus(
                            card.kind === "date"
                              ? { kind: "date", value: card.from, label: card.label }
                              : { kind: "bucket", from: card.from, to: card.to, label: card.label },
                          )
                        }
                      >
                        <div className="dw-insights-future-top">
                          <span>{card.titleLeft}</span>
                          <span className="tabular-nums">
                            {card.titleRight}
                            {isHol ? " 休" : ""}
                          </span>
                        </div>
                        <div className="dw-insights-future-num tabular-nums">
                          {card.scheduledMinutes > 0 ? (
                            <>
                              {fmtLoadDurationShort(card.scheduledMinutes)}
                              <span>{card.directCount} 项</span>
                            </>
                          ) : card.directCount > 0 ? (
                            <>
                              {card.directCount}
                              <span>项</span>
                            </>
                          ) : card.spanningCount > 0 ? (
                            <>
                              {card.spanningCount}
                              <span>跨日</span>
                            </>
                          ) : (
                            <>
                              0<span>项</span>
                            </>
                          )}
                        </div>
                        <div className="dw-insights-future-bar">
                          <div className="dw-insights-future-bar-fill" style={{ width: `${barPct}%` }} />
                        </div>
                        <div className={`dw-insights-future-foot${footCls}`}>{footText}</div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Tag Breakdown Strip — Exact Dayweave .dw-choice-pill (8px radius, 28px height) */}
            <div className="dw-insights-tag-footer">
              {(() => {
                const activeRootTag =
                  effectiveTagFilter === "all" || effectiveTagFilter === ""
                    ? effectiveTagFilter
                    : resolveRootTagId(tags, effectiveTagFilter);
                return (
                  <>
                    <div className="dw-insights-tag-bar">
                      {tagBreakdown.map((t) => {
                        if (t.count <= 0) return null;
                        const totalSum = tagBreakdown.reduce((s, r) => s + r.count, 0) || 1;
                        const widthPct = (t.count / totalSum) * 100;
                        const dim = effectiveTagFilter !== "all" && activeRootTag !== t.id;
                        return (
                          <div
                            key={t.id || "__untagged"}
                            className="dw-insights-tag-seg"
                            style={{ width: `${widthPct}%`, background: t.css, opacity: dim ? 0.3 : 1 }}
                            title={`${t.name} ${t.pct}% · ${t.count} 项`}
                            onClick={() => setTagFilter((prev) => (prev === t.id ? "all" : t.id))}
                          />
                        );
                      })}
                    </div>
                    <div className="dw-insights-tag-chips">
                      {tagBreakdown.map((t) => {
                        const isActive = effectiveTagFilter !== "all" && activeRootTag === t.id;
                        const activeCls = isActive ? (t.untagged ? " is-neutral-active" : " is-active") : "";
                        return (
                          <button
                            key={t.id || "__untagged"}
                            type="button"
                            className={`dw-choice-pill${activeCls}`}
                            onClick={() => setTagFilter((prev) => (prev === t.id ? "all" : t.id))}
                          >
                            <span className="dw-section-dot" style={{ background: t.css }} />
                            <span>{t.name}</span>
                            <span className="tabular-nums" style={{ opacity: 0.78 }}>
                              {t.pct}% · {t.count} 项
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </>
                );
              })()}
            </div>
          </section>

          {/* 3. Linked Time-Grouped Task List */}
          <section className="dw-insights-list-card" aria-label={isUpcoming ? "未来安排列表" : "时间明细"}>
            <div className="dw-insights-list-head">
              <div className="dw-insights-list-title-wrap">
                <h3 className="dw-insights-list-title">{isUpcoming ? "未来安排列表" : "时间明细"}</h3>
                <span className="dw-insights-count-badge tabular-nums">
                  {listData.subCount > 0
                    ? `${listData.mainCount} 项主任务 + ${listData.subCount} 子任务记录`
                    : `${listData.mainCount} 项`}
                </span>
                {focus && (
                  <button type="button" className="dw-insights-focus-chip" onClick={() => setFocus(null)}>
                    <span>已聚焦：{focus.label}</span>
                    <span aria-hidden="true">×</span>
                  </button>
                )}
                <div className="dw-insights-list-export-group">
                  <button
                    ref={copyMenuTriggerRef}
                    type="button"
                    className={`dw-insights-export-btn${copiedKey === "__all__" ? " is-copied" : ""}${copyMenuOpen ? " is-open" : ""}`}
                    disabled={!hasExportableItems}
                    aria-haspopup="menu"
                    aria-expanded={copyMenuOpen}
                    onClick={() => setCopyMenuOpen((v) => !v)}
                  >
                    <CopyIcon copied={copiedKey === "__all__"} size={13} />
                    <span>{copiedKey === "__all__" ? "已复制" : "复制"}</span>
                    <svg
                      className="dw-insights-export-chev"
                      width="11"
                      height="11"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.3"
                      aria-hidden="true"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    className="dw-insights-export-btn"
                    disabled={!hasExportableItems || exporting}
                    onClick={() => void handleExportRange()}
                    {...tip("导出 Markdown", { side: "top" })}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v12m0 0l-4-4m4 4l4-4" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" />
                    </svg>
                    <span>{exporting ? "导出中..." : "导出"}</span>
                  </button>
                </div>
              </div>

              <div className="dw-insights-filter-row">
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--w-text-2)", cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    className="dw-checkbox"
                    checked={showSubtaskBlocks}
                    onChange={(e) => setShowSubtaskBlocks(e.target.checked)}
                  />
                  <span>{isUpcoming ? "显示已排期子任务" : "显示子任务记录"}</span>
                </label>

                <div className="dw-tab-group" role="tablist" aria-label="分组方式">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={groupBy === "day"}
                    onClick={() => setGroupBy("day")}
                    className={`dw-tab-btn${groupBy === "day" ? " is-active" : ""}`}
                  >
                    按日分组
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={groupBy === "week"}
                    onClick={() => setGroupBy("week")}
                    className={`dw-tab-btn${groupBy === "week" ? " is-active" : ""}`}
                  >
                    按周分组
                  </button>
                </div>

                <div className="dw-search-wrap">
                  <input
                    type="text"
                    className="dw-input"
                    style={{ width: 200, height: 28, padding: search ? "0 26px 0 10px" : "0 10px", fontSize: 12 }}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="搜索任务标题或备注..."
                  />
                  {search && (
                    <button
                      type="button"
                      className="dw-search-clear"
                      aria-label="清空搜索"
                      onClick={() => setSearch("")}
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
                      </svg>
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="dw-insights-list-groups" data-density={listDensity}>
              {listData.groups.length === 0 ? (
                <div className="dw-insights-empty">
                  当前时间范围或筛选条件下暂无匹配任务，可调整上方筛选条件或点击图表其他日期。
                </div>
              ) : (
                <>
                  {listData.groups.slice(0, 24).map(([key, entries]) => {
                    const collapsed = collapsedGroups.has(key);
                    const mainEntries = entries.filter((e) => e.kind === "main");
                    const subEntries = entries.filter((e) => e.kind === "subtask");
                    const doneN = mainEntries.filter((e) => e.item.done).length;
                    const groupLoad = isUpcoming && upcomingLoad
                      ? groupBy === "day"
                        ? (upcomingLoad.dayLoadMap.get(key) ?? null)
                        : summarizeUpcomingRangeLoad(
                            upcomingLoad.dayLoadMap,
                            filteredItems,
                            key < bounds.from ? bounds.from : key,
                            shiftDate(key, 6) > bounds.to ? bounds.to : shiftDate(key, 6),
                          )
                      : null;
                    const isBusy = Boolean(groupLoad?.busy);
                    const isHol = groupBy === "day" && isHolidayDate(key);
                    const groupTitle =
                      groupBy === "week"
                        ? `${fmtShortDateCn(key)} – ${fmtShortDateCn(shiftDate(key, 6))}（周）`
                        : `${fmtShortDateCn(key)} ${WEEKDAY_CN[weekdayNumMon1(key) - 1]}${key === todayDate ? " · 今天" : ""}${isHol ? " · 法定休" : ""}`;

                    return (
                      <div key={key}>
                        <button
                          type="button"
                          className="dw-insights-group-head"
                          aria-expanded={!collapsed}
                          onClick={() =>
                            setCollapsedGroups((prev) => {
                              const next = new Set(prev);
                              if (next.has(key)) next.delete(key);
                              else next.add(key);
                              return next;
                            })
                          }
                        >
                          <span className="dw-insights-group-left">
                            <svg
                              width="13"
                              height="13"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2.2"
                              style={{ transform: `rotate(${collapsed ? -90 : 0}deg)`, transition: "transform 140ms" }}
                            >
                              <path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
                            </svg>
                            <span>{groupTitle}</span>
                          </span>
                          <span className="dw-insights-group-meta tabular-nums">
                            {isBusy && (
                              <span className={`dw-insights-badge-busy${groupLoad?.hasConflict ? " is-conflict" : ""}`}>
                                {groupLoad?.hasConflict
                                  ? "时段冲突"
                                  : groupLoad && groupLoad.scheduledMinutes === 0 && groupLoad.busyReason
                                    ? `高负荷 · ${groupLoad.busyReason}`
                                    : "高负荷"}
                              </span>
                            )}
                            {isUpcoming
                              ? `${groupLoad && groupLoad.scheduledMinutes > 0 ? `已排 ${fmtLoadDurationShort(groupLoad.scheduledMinutes)} · ` : ""}${mainEntries.length} 项安排${subEntries.length > 0 ? ` + ${subEntries.length} 子任务` : ""}`
                              : `${doneN}/${mainEntries.length} 已完成`}
                          </span>
                        </button>

                        {!collapsed && (
                          <div className="dw-insights-group-items">
                            {entries.map((entry) => {
                              if (entry.kind === "subtask") {
                                const blk = entry.block;
                                const tg = tagMap.get(blk.tagId);
                                const isCompletedAct = blk.activityKind === "completed";
                                const badgeText = isCompletedAct ? "子任务 · 当日完成" : "排期子任务";
                                const subTimeStr =
                                  blk.startMin !== null
                                    ? `${fmtMinutes(blk.startMin)}–${fmtMinutes(blk.startMin + blk.duration)}`
                                    : blk.completedTime
                                      ? `完成于 ${blk.completedTime}`
                                      : null;
                                return (
                                  <div
                                    key={entry.rowKey}
                                    role="button"
                                    tabIndex={0}
                                    className={`dw-task-row dw-insights-subtask-row${selectedTaskId === blk.parentTask.id ? " is-selected" : ""}`}
                                    onClick={() => onOpenInspector(blk.parentTask.id)}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter" || e.key === " ") {
                                        e.preventDefault();
                                        onOpenInspector(blk.parentTask.id);
                                      }
                                    }}
                                  >
                                    <div className="dw-task-row-left">
                                      <input
                                        type="checkbox"
                                        className="dw-checkbox"
                                        checked={blk.done}
                                        onClick={(e) => e.stopPropagation()}
                                        onChange={() => onToggleSubtaskDone(blk.parentTask, blk.subtaskId)}
                                        aria-label={`标记子任务 ${blk.title}`}
                                      />
                                      <div className="dw-insights-row-main">
                                        <div className={`dw-task-row-title${blk.done ? " is-done" : ""}`}>{blk.title}</div>
                                        <div className="dw-task-row-meta">
                                          <span className="dw-pool-tag-inline">
                                            <span className="dw-section-dot" style={{ background: resolveTaskDotCss(tg) }} />
                                            {tg ? tg.name : "无标签"}
                                          </span>
                                          <span className="dw-insights-badge-sub dw-insights-row-type-badge">{badgeText}</span>
                                          {subTimeStr && <span className="font-mono tabular-nums">{subTimeStr}</span>}
                                          <span>所属：{blk.parentTitle}</span>
                                        </div>
                                      </div>
                                    </div>
                                    <div className="dw-insights-row-actions">
                                      <button
                                        type="button"
                                        className={`dw-insights-copy-icon-btn${copiedKey === entry.rowKey ? " is-copied" : ""}`}
                                        aria-label={`复制标题：${blk.title}`}
                                        {...tip(copiedKey === entry.rowKey ? "已复制" : "复制标题", { side: "top" })}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void handleCopyTitle(entry.rowKey, blk.title);
                                        }}
                                      >
                                        <CopyIcon copied={copiedKey === entry.rowKey} size={13} />
                                      </button>
                                      <button
                                        type="button"
                                        className="dw-btn-ghost dw-insights-row-locate-btn"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          onLocateInSchedule(
                                            blk.date,
                                            blk.startMin !== null ? scheduledChildId(blk.parentTask.id, blk.subtaskId) : blk.parentTask.id,
                                          );
                                        }}
                                      >
                                        日程定位
                                      </button>
                                    </div>
                                  </div>
                                );
                              }

                              const it = entry.item;
                              const tg = tagMap.get(it.tagId);
                              const overdue = isBoardItemOverdue(it, todayDate);
                              const typeLabel =
                                it.type === "flex" ? "全天 / 多日" : it.type === "recurring" ? "重复事项" : "已安排";
                              const spanDays = it.type === "flex" ? calcDaySpan(it.dateStart, it.dateEnd) : 1;
                              const dayPos =
                                it.type === "flex" && spanDays > 1 && groupBy === "day"
                                  ? calcDaySpan(it.dateStart, entry.date)
                                  : null;
                              const timeText =
                                it.type === "flex"
                                  ? `${fmtShortDateCn(it.dateStart)}${it.dateEnd > it.dateStart ? ` – ${fmtShortDateCn(it.dateEnd)}` : ""}${dayPos ? ` · 第 ${dayPos}/${spanDays} 天` : ""}`
                                  : it.startMin === null
                                    ? "全天重复"
                                    : `${fmtMinutes(it.startMin)}–${fmtMinutes(it.startMin + it.duration)}`;
                              const subExpanded = expandedSubtaskRows.has(entry.rowKey);

                              return (
                                <div
                                  key={entry.rowKey}
                                  role="button"
                                  tabIndex={0}
                                  className={`dw-task-row${it.taskRef && selectedTaskId === it.taskRef.id ? " is-selected" : ""}`}
                                  onClick={() => {
                                    if (it.taskRef) onOpenInspector(it.taskRef.id);
                                    else if (it.ruleId) onInspectRecurringRule(it.ruleId);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" || e.key === " ") {
                                      e.preventDefault();
                                      if (it.taskRef) onOpenInspector(it.taskRef.id);
                                      else if (it.ruleId) onInspectRecurringRule(it.ruleId);
                                    }
                                  }}
                                >
                                  <div className="dw-task-row-left" style={{ alignItems: subExpanded ? "flex-start" : "center" }}>
                                    <input
                                      type="checkbox"
                                      className="dw-checkbox"
                                      style={subExpanded ? { marginTop: 2 } : undefined}
                                      checked={it.done}
                                      onClick={(e) => e.stopPropagation()}
                                      onChange={() => {
                                        if (it.taskRef) onToggleTaskDone(it.taskRef);
                                        else if (it.occRef) onToggleRecurringOccurrence(it.occRef);
                                      }}
                                      aria-label={`标记完成 ${it.title}`}
                                    />
                                    <div className={`dw-insights-row-main${subExpanded ? " is-expanded" : ""}`}>
                                      <div className={`dw-task-row-title${it.done ? " is-done" : ""}`}>{it.title}</div>
                                      <div className="dw-task-row-meta">
                                        <span className="dw-pool-tag-inline">
                                          <span className="dw-section-dot" style={{ background: resolveTaskDotCss(tg) }} />
                                          {tg ? tg.name : "无标签"}
                                        </span>
                                        <span className={`${it.type === "recurring" ? "dw-insights-badge-rec" : "dw-badge-subtle"} dw-insights-row-type-badge`}>
                                          {typeLabel}
                                        </span>
                                        {overdue && <span className="dw-badge-overdue">逾期</span>}
                                        <span
                                          className="font-mono tabular-nums"
                                          style={overdue ? { color: "var(--w-rose-text)", fontWeight: 500 } : undefined}
                                        >
                                          {timeText}
                                        </span>
                                        {it.taskRef && it.subtasksTotal > 0 && (
                                          <button
                                            type="button"
                                            className={`dw-all-task-subtasks-toggle${it.subtasksDone === it.subtasksTotal ? " is-complete" : ""}`}
                                            aria-expanded={subExpanded}
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setExpandedSubtaskRows((prev) => {
                                                const next = new Set(prev);
                                                if (next.has(entry.rowKey)) next.delete(entry.rowKey);
                                                else next.add(entry.rowKey);
                                                return next;
                                              });
                                            }}
                                          >
                                            <span>
                                              子任务 {it.subtasksDone}/{it.subtasksTotal}
                                            </span>
                                            <svg
                                              className="dw-all-task-subtasks-chev"
                                              width="11"
                                              height="11"
                                              viewBox="0 0 24 24"
                                              fill="none"
                                              stroke="currentColor"
                                              strokeWidth="2.4"
                                              aria-hidden="true"
                                            >
                                              <path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
                                            </svg>
                                          </button>
                                        )}
                                      </div>

                                      {it.taskRef && subExpanded && it.taskRef.subtasks.length > 0 && (
                                        <div
                                          className="dw-insights-inline-subtasks"
                                          onClick={(e) => e.stopPropagation()}
                                        >
                                          {it.taskRef.subtasks.map((st) => {
                                            const doneLabel = subtaskCompletionLabel(st, entry.date);
                                            const schedLabel = st.schedule
                                              ? `${fmtShortDateCn(st.schedule.date)} ${fmtMinutes(st.schedule.startMin)}`
                                              : null;
                                            const subCopyKey = `${entry.rowKey}:st:${st.id}`;
                                            return (
                                              <div key={st.id} className="dw-insights-inline-subtask">
                                                <label style={{ display: "inline-flex", alignItems: "center", gap: 8, minWidth: 0, flex: 1, cursor: "pointer" }}>
                                                  <input
                                                    type="checkbox"
                                                    className="dw-checkbox"
                                                    checked={st.done}
                                                    onChange={() => onToggleSubtaskDone(it.taskRef!, st.id)}
                                                  />
                                                  <span className={st.done ? "is-done" : undefined} style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                                    {st.text}
                                                  </span>
                                                </label>
                                                {(doneLabel || schedLabel) && (
                                                  <span className="dw-insights-inline-subtask-meta font-mono tabular-nums">
                                                    {doneLabel ?? schedLabel}
                                                  </span>
                                                )}
                                                <button
                                                  type="button"
                                                  className={`dw-insights-copy-icon-btn dw-insights-inline-subtask-copy${copiedKey === subCopyKey ? " is-copied" : ""}`}
                                                  aria-label={`复制子任务标题：${st.text}`}
                                                  {...tip(copiedKey === subCopyKey ? "已复制" : "复制标题", { side: "top" })}
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    void handleCopyTitle(subCopyKey, st.text);
                                                  }}
                                                >
                                                  <CopyIcon copied={copiedKey === subCopyKey} size={12} />
                                                </button>
                                              </div>
                                            );
                                          })}
                                        </div>
                                      )}
                                    </div>
                                  </div>

                                  <div className="dw-insights-row-actions">
                                    {it.priority === "P1" && <span className="dw-badge-p1">P1</span>}
                                    {it.priority === "P2" && <span className="dw-badge-p2">P2</span>}
                                    <button
                                      type="button"
                                      className={`dw-insights-copy-icon-btn${copiedKey === entry.rowKey ? " is-copied" : ""}`}
                                      aria-label={`复制标题：${it.title}`}
                                      {...tip(copiedKey === entry.rowKey ? "已复制" : "复制标题", { side: "top" })}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void handleCopyTitle(entry.rowKey, it.title);
                                      }}
                                    >
                                      <CopyIcon copied={copiedKey === entry.rowKey} size={13} />
                                    </button>
                                    <button
                                      type="button"
                                      className="dw-btn-ghost dw-insights-row-locate-btn"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onLocateInSchedule(entry.date, it.taskRef?.id);
                                      }}
                                    >
                                      日程定位
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {listData.groups.length > 24 && (
                    <div style={{ textAlign: "center", fontSize: 12, color: "var(--w-text-3)", padding: "8px 0" }}>
                      已展示前 24 个分组，点击上方图表节点或日期卡片可精准下钻任意日期
                    </div>
                  )}
                </>
              )}
            </div>
          </section>
          </>}
        </div>
      </div>

      {/* Copy Format Popover Menu */}
      {copyMenuOpen &&
        createPortal(
          <div
            ref={copyMenuRef}
            role="menu"
            aria-label="选择复制格式"
            className="dw-insights-copy-menu"
            style={{ top: `${copyMenuPos.top}px`, left: `${copyMenuPos.left}px` }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              role="menuitem"
              className="dw-insights-copy-menu-item"
              onClick={() => void handleCopyRange("titles")}
            >
              <span className="dw-insights-copy-menu-icon" aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" d="M4 7h16M4 12h12M4 17h14" />
                </svg>
              </span>
              <span className="dw-insights-copy-menu-title">时间 + 标题</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="dw-insights-copy-menu-item"
              onClick={() => void handleCopyRange("structured")}
            >
              <span className="dw-insights-copy-menu-icon" aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="4" y="3.5" width="16" height="17" rx="2.5" />
                  <path strokeLinecap="round" d="M8 8.5h8M8 12.5h8M8 16.5h5" />
                </svg>
              </span>
              <span className="dw-insights-copy-menu-title">Markdown 清单</span>
            </button>
          </div>,
          document.body,
        )}

      {/* Portal Hover Tooltip */}
      {hoverTip &&
        createPortal(
          <div
            className="dw-insights-tooltip"
            style={{
              left: `${Math.max(10, Math.min(hoverTip.x + 14, window.innerWidth - 260))}px`,
              top: `${Math.max(10, Math.min(hoverTip.y + 14, window.innerHeight - 190))}px`,
            }}
          >
            <div className="dw-insights-tooltip-title">
              <span>{hoverTip.title}</span>
              {hoverTip.badge && <span className="dw-insights-tooltip-val">{hoverTip.badge}</span>}
            </div>
            {hoverTip.rows.map((r) => (
              <div key={r.label} className="dw-insights-tooltip-row">
                <span>{r.label}</span>
                <span className="dw-insights-tooltip-val">{r.value}</span>
              </div>
            ))}
            <div className="dw-insights-tooltip-hint">{hoverTip.hint}</div>
          </div>,
          document.body,
        )}
    </main>
  );
}
