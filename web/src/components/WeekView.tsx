import {
  FormEvent,
  type MutableRefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  EVENT_COLOR_CSS,
  resolveTaskColor,
  resolveTimedDuration,
} from "../types/timeviewer";
import { buildHierarchicalTagSelectOptions, getTagFullPath, getTopLevelTags } from "../utils/tags";
import type {
  AppSettings,
  Priority,
  RecurringOccurrence,
  Subtask,
  SubtaskSchedule,
  Tag,
  Task,
} from "../types/timeviewer";
import {
  buildWeekDates,
  fmtDuration,
  fmtMinutes,
  formatDateShortCn,
  formatWeekHeadingCn,
  getCellLunarBadge,
  getCellWorkState,
  isoWeekNumber,
  parseDateParts,
  shiftDate,
  weekdayIndexSun0,
} from "../utils/dateUtils";
import { extractTagFromText } from "../utils/quickCapture";
import { formatTaskNotePreview } from "../utils/markdownNote";
import {
  computeEdgeAutoScrollDelta,
  computeTimelineDragGeometry,
  MIN_TIMELINE_BLOCK_HEIGHT,
  snapMinutes,
} from "../utils/timelineLayout";
import { layoutWeekDayColumn, type WeekOverflowGroup } from "../utils/weekOverlapLayout";
import { layoutWeekAllDayBars } from "../utils/weekAllDayLayout";
import { useSaveAttempt } from "../utils/useSaveAttempt";
import { AllDaySubtaskPopover, type AllDaySubPopoverAnchor } from "./AllDaySubtaskPopover";
import type { PendingOccReschedule } from "./DayTimeline";
import { FluentSelect } from "./FluentSelect";
import { scheduledChildrenOn } from "./ScheduledSubtaskBlock";
import { taskTip, tip } from "./TooltipHost";

const TOTAL_MINS = 24 * 60;
const WEEKDAYS_FULL = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"] as const;
const WEEKDAYS_SUN0 = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;

interface WeekViewProps {
  selectedDate: string;
  todayDate: string;
  nowMinutes: number;
  initialScrollTop?: number | null;
  restoreScroll?: { token: number; scrollTop: number } | null;
  scrollTopGetterRef?: MutableRefObject<(() => number) | null>;
  settings: AppSettings;
  tags: Tag[];
  tasks: Task[];
  subtaskParents: Task[];
  occurrences: RecurringOccurrence[];
  selectedTaskId: string | null;
  justWovenTaskId?: string | null;
  pointerDropGhost?: { date: string; top: number; height: number; title: string } | null;
  allDayDropDate?: string | null;
  pendingOccReschedule?: PendingOccReschedule | null;
  draggingSubtaskKey?: string | null;
  onSelectDate: (date: string) => void;
  onEnterDayView: (date: string) => void;
  onOpenInspector: (taskId: string) => void;
  onInspectRecurringRule?: (ruleId: string) => void;
  onToggleTaskDone: (task: Task) => void;
  onToggleSubtaskDone: (task: Task, subtaskId: string) => void;
  onReorderSubtasks: (task: Task, subtasks: Task["subtasks"]) => Promise<void>;
  onToggleOccurrenceDone: (occ: RecurringOccurrence) => void;
  onToggleOccurrenceSubtaskDone?: (occ: RecurringOccurrence, subtaskId: string) => void;
  onScheduleSubtask: (
    task: Task,
    subtask: Subtask,
    schedule: SubtaskSchedule | null,
    successMessage?: string,
  ) => Promise<void>;
  onQuickScheduleSubtask?: (task: Task, subtask: Subtask) => void;
  onLocateSubtaskSchedule?: (task: Task, subtask: Subtask) => void;
  onSubtaskPointerDown?: (
    task: Task,
    subtask: Subtask,
    clientX: number,
    clientY: number,
    pointerId: number,
  ) => void;
  shouldSuppressSubtaskClick?: () => boolean;
  onMoveOrResizeTask: (task: Task, nextStartMin: number, nextDuration: number, nextDate?: string) => void;
  onRequestRescheduleOccurrence: (
    occ: RecurringOccurrence,
    origStartMin: number,
    origDuration: number,
    nextStartMin: number,
    nextDuration: number,
  ) => void;
  onInlineCreateTask: (
    title: string,
    tagId: string,
    priority: Priority,
    date: string,
    startMin: number,
    duration: number,
  ) => Promise<boolean>;
  onLocateTodayToast: (msg: string, isError?: boolean) => void;
}

interface WeekDragInteraction {
  kind: "move" | "resize-top" | "resize-bottom";
  entityKind: "task" | "occ" | "subtask";
  entityId: string;
  title: string;
  startX: number;
  startY: number;
  startScrollTop: number;
  origDate: string;
  origStart: number;
  origDur: number;
  curDate: string;
  curStart: number;
  curDur: number;
  clientX: number;
  clientY: number;
  invalidReason: string | null;
  moved: boolean;
}

interface WeekOverlapPopoverState {
  groupId: string;
  date: string;
  startMin: number;
  endMin: number;
  itemIds: string[];
  rect: { left: number; right: number; top: number; bottom: number; width: number; height: number };
}

interface WeekSelectInteraction {
  date: string;
  anchorMin: number;
  anchorStep: number;
  startY: number;
  curStart: number;
  curEnd: number;
  clientX: number;
  clientY: number;
  moved: boolean;
}

const MiniCheckIcon = () => (
  <svg width="8" height="8" viewBox="0 0 12 12" fill="none" aria-hidden="true">
    <path d="M2.2 6.2L4.8 8.8L9.8 3.4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const RecurringIcon = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" style={{ flexShrink: 0, opacity: 0.78 }} aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" d="M17 2l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3" />
  </svg>
);

const RemoveIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
    <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
  </svg>
);

const ChevronDownMini = () => (
  <svg width="9" height="9" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" style={{ flexShrink: 0, opacity: 0.75 }} aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" d="M4.25 6.25L8 10l3.75-3.75" />
  </svg>
);

export function WeekView({
  selectedDate,
  todayDate,
  nowMinutes,
  initialScrollTop = null,
  restoreScroll = null,
  scrollTopGetterRef,
  settings,
  tags,
  tasks,
  subtaskParents,
  occurrences,
  selectedTaskId,
  justWovenTaskId,
  pointerDropGhost = null,
  allDayDropDate = null,
  pendingOccReschedule = null,
  draggingSubtaskKey = null,
  onSelectDate,
  onEnterDayView,
  onOpenInspector,
  onInspectRecurringRule,
  onToggleTaskDone,
  onToggleSubtaskDone,
  onReorderSubtasks,
  onToggleOccurrenceDone,
  onToggleOccurrenceSubtaskDone,
  onScheduleSubtask,
  onQuickScheduleSubtask,
  onLocateSubtaskSchedule,
  onSubtaskPointerDown,
  shouldSuppressSubtaskClick,
  onMoveOrResizeTask,
  onRequestRescheduleOccurrence,
  onInlineCreateTask,
  onLocateTodayToast,
}: WeekViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickyTopRef = useRef<HTMLDivElement>(null);
  const inlineInputRef = useRef<HTMLInputElement>(null);
  const overlapPopRef = useRef<HTMLDivElement>(null);
  const didInitialScrollRef = useRef(false);
  const lastAppliedRestoreTokenRef = useRef<number | null>(null);

  const [allDayExpanded, setAllDayExpanded] = useState(false);
  const [subPopover, setSubPopover] = useState<AllDaySubPopoverAnchor | null>(null);
  const [overlapPopover, setOverlapPopover] = useState<WeekOverlapPopoverState | null>(null);
  const [overlapPopCoords, setOverlapPopCoords] = useState<{ left: number; top: number } | null>(null);
  const [dragState, setDragState] = useState<WeekDragInteraction | null>(null);
  const [selectState, setSelectState] = useState<WeekSelectInteraction | null>(null);
  const dragStateRef = useRef<WeekDragInteraction | null>(null);
  dragStateRef.current = dragState;
  const selectStateRef = useRef<WeekSelectInteraction | null>(null);
  selectStateRef.current = selectState;
  const pointerSnapRef = useRef({ clientX: 0, clientY: 0, altKey: false });

  const [inlineRange, setInlineRange] = useState<{
    date: string;
    startMin: number;
    duration: number;
    anchorX: number;
    anchorY: number;
  } | null>(null);
  const [inlineTitle, setInlineTitle] = useState("");
  const [inlineTagId, setInlineTagId] = useState("");
  const [inlinePriority, setInlinePriority] = useState<Priority>("");
  const { pending, saving, save } = useSaveAttempt();

  const weekDates = useMemo(() => buildWeekDates(selectedDate), [selectedDate]);
  const weekStart = weekDates[0];
  const weekEnd = weekDates[6];
  const weekNumber = useMemo(() => isoWeekNumber(weekStart), [weekStart]);
  const containsToday = weekDates.includes(todayDate);

  const tagMap = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);
  const getTag = (tagId: string) => tagMap.get(tagId) ?? null;
  const getColorClass = (tagId: string) => resolveTaskColor(getTag(tagId));

  const inlineTagOptions = useMemo(
    () =>
      buildHierarchicalTagSelectOptions(tags, {
        includeUntagged: true,
        untaggedLabel: "无标签（默认）",
        untaggedFirst: true,
      }),
    [tags],
  );
  const inlinePriorityOptions = useMemo(
    () => [
      { value: "" as Priority, label: "普通", dotColor: "var(--w-prio-dot-normal)" },
      { value: "P1" as Priority, label: "P1 紧急", dotColor: "var(--w-prio-dot-p1)" },
      { value: "P2" as Priority, label: "P2 重要", dotColor: "var(--w-prio-dot-p2)" },
    ],
    [],
  );

  // Flex tasks & all-day occurrences overlapping this week
  const weekFlexTasks = useMemo(
    () =>
      tasks.filter(
        (t) =>
          t.mode === "flex" &&
          !t.deletedAt &&
          (t.dateEnd || t.dateStart) >= weekStart &&
          t.dateStart <= weekEnd,
      ),
    [tasks, weekStart, weekEnd],
  );
  const weekFlexOccs = useMemo(
    () =>
      occurrences.filter(
        (o) => o.mode === "flex" && !o.skipped && o.occurrenceDate >= weekStart && o.occurrenceDate <= weekEnd,
      ),
    [occurrences, weekStart, weekEnd],
  );

  const allDayLayout = useMemo(
    () => layoutWeekAllDayBars(weekFlexTasks, weekFlexOccs, weekStart, weekEnd, allDayExpanded ? null : 3),
    [weekFlexTasks, weekFlexOccs, weekStart, weekEnd, allDayExpanded],
  );
  const totalWeekAllDayCount = weekFlexTasks.length + weekFlexOccs.length;

  // Per-day timed items (regular tasks + recurring occurrences + scheduled subtasks)
  const dayDataMap = useMemo(() => {
    const map = new Map<
      string,
      {
        tasks: Task[];
        occs: RecurringOccurrence[];
        children: ReturnType<typeof scheduledChildrenOn>;
        allDayCount: number;
      }
    >();
    for (const d of weekDates) {
      const dayTasks = tasks.filter((t) => t.mode === "timeline" && t.date === d);
      const dayOccs = occurrences.filter((o) => o.mode === "timeline" && !o.skipped && o.occurrenceDate === d);
      const dayChildren = scheduledChildrenOn(subtaskParents, d);
      const dayFlexCnt =
        weekFlexTasks.filter((t) => d >= t.dateStart && d <= (t.dateEnd || t.dateStart)).length +
        weekFlexOccs.filter((o) => o.occurrenceDate === d).length;
      map.set(d, { tasks: dayTasks, occs: dayOccs, children: dayChildren, allDayCount: dayFlexCnt });
    }
    return map;
  }, [weekDates, tasks, occurrences, subtaskParents, weekFlexTasks, weekFlexOccs]);

  // Week progress summary
  const { weekTotalCount, weekDoneCount } = useMemo(() => {
    let total = weekFlexTasks.length + weekFlexOccs.length;
    let done = weekFlexTasks.filter((t) => t.done).length + weekFlexOccs.filter((o) => o.done).length;
    for (const d of weekDates) {
      const data = dayDataMap.get(d);
      if (!data) continue;
      total += data.tasks.length + data.occs.length + data.children.length;
      done +=
        data.tasks.filter((t) => t.done).length +
        data.occs.filter((o) => o.done).length +
        data.children.filter((c) => c.subtask.done).length;
    }
    return { weekTotalCount: total, weekDoneCount: done };
  }, [weekDates, dayDataMap, weekFlexTasks, weekFlexOccs]);
  const weekProgressRatio = weekTotalCount > 0 ? weekDoneCount / weekTotalCount : 0;

  // Scroll snapshot getter & restoration
  useEffect(() => {
    if (!scrollTopGetterRef) return;
    scrollTopGetterRef.current = () => scrollRef.current?.scrollTop ?? 0;
    return () => {
      scrollTopGetterRef.current = null;
    };
  }, [scrollTopGetterRef]);

  useLayoutEffect(() => {
    if (restoreScroll) {
      lastAppliedRestoreTokenRef.current = restoreScroll.token;
    }
    if (initialScrollTop !== null && initialScrollTop !== undefined && scrollRef.current) {
      scrollRef.current.scrollTop = initialScrollTop;
      didInitialScrollRef.current = true;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    if (!restoreScroll || !scrollRef.current) return;
    if (restoreScroll.token === lastAppliedRestoreTokenRef.current) return;
    lastAppliedRestoreTokenRef.current = restoreScroll.token;
    didInitialScrollRef.current = true;
    scrollRef.current.scrollTop = restoreScroll.scrollTop;
  }, [restoreScroll]);

  useEffect(() => {
    if (didInitialScrollRef.current || !scrollRef.current) return;
    didInitialScrollRef.current = true;
    const defaultTop =
      containsToday && nowMinutes >= 8 * 60 && nowMinutes <= 22 * 60
        ? Math.max(0, nowMinutes - 140)
        : 8 * 60 - 20;
    scrollRef.current.scrollTop = defaultTop;
  }, [containsToday, nowMinutes]);

  // Smoothly scroll to newly located/created item in this week
  useEffect(() => {
    if (!justWovenTaskId || !scrollRef.current) return;
    for (const d of weekDates) {
      const data = dayDataMap.get(d);
      if (!data) continue;
      const tHit = data.tasks.find((t) => t.id === justWovenTaskId);
      const cHit = !tHit ? data.children.find((c) => c.id === justWovenTaskId) : undefined;
      const oHit = !tHit && !cHit ? data.occs.find((o) => o.id === justWovenTaskId) : undefined;
      const start = tHit?.startMin ?? cHit?.schedule.startMin ?? oHit?.startMin ?? null;
      if (start !== null) {
        const scrollEl = scrollRef.current;
        const viewH = scrollEl.clientHeight;
        const desiredTop = Math.max(0, start - Math.max(120, viewH / 3));
        const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
        scrollEl.scrollTo({ top: desiredTop, behavior: reduced ? "auto" : "smooth" });
        return;
      }
    }
  }, [justWovenTaskId, weekDates, dayDataMap]);

  // Close popovers when changing week or starting drag/select
  useEffect(() => {
    setSubPopover(null);
    setOverlapPopover(null);
    setInlineRange(null);
  }, [weekStart]);

  useEffect(() => {
    if (dragState?.moved || selectState?.moved) {
      setSubPopover(null);
      setOverlapPopover(null);
    }
  }, [dragState?.moved, selectState?.moved]);

  // Dismiss overlap cluster popover on outside click or Escape
  useEffect(() => {
    if (!overlapPopover) return;
    function onPointerDown(e: PointerEvent) {
      const target = e.target as HTMLElement | null;
      if (target?.closest(".dw-wk-cluster-popover, .dw-wk-overflow-card")) return;
      setOverlapPopover(null);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOverlapPopover(null);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [overlapPopover]);

  useLayoutEffect(() => {
    if (!overlapPopover || !overlapPopRef.current) {
      setOverlapPopCoords(null);
      return;
    }
    const el = overlapPopRef.current;
    const pw = el.offsetWidth;
    const ph = el.offsetHeight;
    const r = overlapPopover.rect;
    let left = Math.round(r.right + 8);
    if (left + pw > window.innerWidth - 12) {
      left = Math.round(Math.max(12, r.left - pw - 8));
    }
    const top = Math.round(Math.max(12, Math.min(window.innerHeight - ph - 12, r.top)));
    setOverlapPopCoords({ left, top });
  }, [overlapPopover]);

  useEffect(() => {
    if (inlineRange) {
      window.setTimeout(() => inlineInputRef.current?.focus(), 20);
    }
  }, [inlineRange]);

  // Dismiss empty inline create on outside click
  useEffect(() => {
    if (!inlineRange) return;
    function onPointerDown(e: PointerEvent) {
      if (pending.current || inlineTitle.trim()) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest(".dw-inline-create, .dw-fselect-menu")) return;
      if (target?.closest(".dw-week-col") && !target?.closest(".dw-wk-event, .dw-wk-overflow-card")) return;
      setInlineRange(null);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [inlineRange, inlineTitle, pending]);

  const handleOpenSubPopover = useCallback(
    (id: string, anchorEl: HTMLElement, kind: "task" | "occ") => {
      setSubPopover((prev) => {
        if (prev?.kind === kind && prev.id === id) return null;
        const r = anchorEl.getBoundingClientRect();
        return {
          kind,
          id,
          rect: { left: r.left, top: r.top, bottom: r.bottom, width: r.width, height: r.height },
        };
      });
    },
    [],
  );

  const activeSubTask = useMemo(
    () => (subPopover?.kind === "task" ? tasks.find((t) => t.id === subPopover.id) ?? null : null),
    [subPopover, tasks],
  );
  const activeSubOcc = useMemo(
    () => (subPopover?.kind === "occ" ? occurrences.find((o) => o.id === subPopover.id) ?? null : null),
    [subPopover, occurrences],
  );

  // Start drag/resize interaction on a week event block
  const startDrag = useCallback(
    (
      kind: WeekDragInteraction["kind"],
      entityKind: WeekDragInteraction["entityKind"],
      entityId: string,
      title: string,
      origDate: string,
      origStart: number,
      origDur: number,
      clientX: number,
      clientY: number,
      altKey = false,
    ) => {
      const next: WeekDragInteraction = {
        kind,
        entityKind,
        entityId,
        title,
        startX: clientX,
        startY: clientY,
        startScrollTop: scrollRef.current?.scrollTop ?? 0,
        origDate,
        origStart,
        origDur,
        curDate: origDate,
        curStart: origStart,
        curDur: origDur,
        clientX,
        clientY,
        invalidReason: null,
        moved: false,
      };
      pointerSnapRef.current = { clientX, clientY, altKey };
      dragStateRef.current = next;
      setDragState(next);
    },
    [],
  );

  const depsRef = useRef({
    snapStep: settings.snapStep,
    tags,
    tasks,
    occurrences,
    subtaskParents,
    onOpenInspector,
    onInspectRecurringRule,
    onMoveOrResizeTask,
    onRequestRescheduleOccurrence,
    onScheduleSubtask,
    onLocateTodayToast,
  });
  depsRef.current = {
    snapStep: settings.snapStep,
    tags,
    tasks,
    occurrences,
    subtaskParents,
    onOpenInspector,
    onInspectRecurringRule,
    onMoveOrResizeTask,
    onRequestRescheduleOccurrence,
    onScheduleSubtask,
    onLocateTodayToast,
  };

  const isGestureActive = dragState !== null || selectState !== null;

  useEffect(() => {
    if (!isGestureActive) return;

    function detectHoveredWeekDate(clientX: number, fallbackDate: string): string {
      const cols = document.querySelectorAll<HTMLElement>("[data-week-col]");
      for (const col of cols) {
        const r = col.getBoundingClientRect();
        if (clientX >= r.left && clientX <= r.right) {
          return col.getAttribute("data-week-col") ?? fallbackDate;
        }
      }
      return fallbackDate;
    }

    function computeNextDrag(st: WeekDragInteraction, clientX: number, clientY: number, altKey: boolean): WeekDragInteraction {
      const scrollTop = scrollRef.current?.scrollTop ?? st.startScrollTop;
      const step = altKey ? 5 : depsRef.current.snapStep;

      let nextDate = st.origDate;
      let invalidReason: string | null = null;
      let horizontalMoved = false;

      if (st.kind === "move" && st.entityKind !== "occ") {
        const hovered = detectHoveredWeekDate(clientX, st.origDate);
        nextDate = hovered;
        if (hovered !== st.origDate || Math.abs(clientX - st.startX) > 4) {
          horizontalMoved = true;
        }
        if (st.entityKind === "subtask") {
          const parent = depsRef.current.subtaskParents.find((p) =>
            p.subtasks.some((s) => `${p.id}:${s.id}` === st.entityId),
          );
          if (parent && (nextDate < parent.dateStart || nextDate > (parent.dateEnd || parent.dateStart))) {
            invalidReason = `子任务仅可安排在母任务日期范围内（${formatDateShortCn(parent.dateStart)}${
              (parent.dateEnd || parent.dateStart) !== parent.dateStart
                ? `–${formatDateShortCn(parent.dateEnd || parent.dateStart)}`
                : ""
            }）`;
          }
        }
      }

      const geo = computeTimelineDragGeometry(
        horizontalMoved && !st.moved ? { ...st, moved: true } : st,
        clientY,
        scrollTop,
        step,
        TOTAL_MINS,
      );
      const moved = geo.moved || horizontalMoved;

      if (
        moved === st.moved &&
        geo.curStart === st.curStart &&
        geo.curDur === st.curDur &&
        nextDate === st.curDate &&
        invalidReason === st.invalidReason &&
        Math.abs(clientX - st.clientX) < 1 &&
        Math.abs(clientY - st.clientY) < 1
      ) {
        return st;
      }

      return {
        ...st,
        curDate: nextDate,
        curStart: geo.curStart,
        curDur: geo.curDur,
        clientX,
        clientY,
        invalidReason,
        moved,
      };
    }

    function computeNextSelect(st: WeekSelectInteraction, clientX: number, clientY: number, altKey: boolean): WeekSelectInteraction {
      const dy = clientY - st.startY;
      if (!st.moved && Math.abs(dy) <= 6) return st;
      const colEl = document.querySelector<HTMLElement>(`[data-week-col="${st.date}"]`);
      if (!colEl) return st;
      const rect = colEl.getBoundingClientRect();
      const step = altKey ? 5 : depsRef.current.snapStep;
      const relY = Math.max(0, Math.min(TOTAL_MINS, clientY - rect.top));
      const baseEnd = Math.min(TOTAL_MINS, st.anchorMin + st.anchorStep);
      let s: number;
      let en: number;
      if (relY >= st.anchorMin) {
        s = st.anchorMin;
        const ceilEnd = Math.ceil(relY / step) * step;
        en = Math.min(TOTAL_MINS, Math.max(s + Math.max(15, step), ceilEnd));
      } else {
        const floorStart = Math.floor(relY / step) * step;
        s = Math.max(0, Math.min(st.anchorMin, floorStart));
        en = Math.min(TOTAL_MINS, Math.max(s + 15, baseEnd));
      }
      if (
        st.moved &&
        st.curStart === s &&
        st.curEnd === en &&
        Math.abs(clientX - st.clientX) < 1 &&
        Math.abs(clientY - st.clientY) < 1
      ) {
        return st;
      }
      return { ...st, curStart: s, curEnd: en, clientX, clientY, moved: true };
    }

    function syncFromCurrentPointer() {
      const { clientX, clientY, altKey } = pointerSnapRef.current;
      const curSelect = selectStateRef.current;
      if (curSelect) {
        const next = computeNextSelect(curSelect, clientX, clientY, altKey);
        if (next !== curSelect) {
          selectStateRef.current = next;
          setSelectState(next);
        }
        return;
      }
      const curDrag = dragStateRef.current;
      if (curDrag) {
        const next = computeNextDrag(curDrag, clientX, clientY, altKey);
        if (next !== curDrag) {
          dragStateRef.current = next;
          setDragState(next);
        }
      }
    }

    function canDragScrollInDirection(
      st: WeekDragInteraction,
      delta: number,
      clientY: number,
      topEdge: number,
      bottomEdge: number,
      scrollTop: number,
    ): boolean {
      if (delta > 0) {
        if (st.kind === "resize-bottom" && st.curStart + st.curDur >= TOTAL_MINS) return false;
        if (st.kind === "move" && st.curStart + st.origDur >= TOTAL_MINS) return false;
        if (st.kind === "resize-top" && st.curStart >= st.origStart + st.origDur - 15) return false;
        return clientY >= st.startY - 2 || scrollTop > st.startScrollTop || clientY >= bottomEdge - 16;
      }
      if (delta < 0) {
        if (st.kind === "resize-top" && st.curStart <= 0) return false;
        if (st.kind === "move" && st.curStart <= 0) return false;
        if (st.kind === "resize-bottom" && st.curDur <= 15) return false;
        return clientY <= st.startY + 2 || scrollTop < st.startScrollTop || clientY <= topEdge + 16;
      }
      return false;
    }

    let rafId = 0;
    function stepAutoScroll() {
      rafId = window.requestAnimationFrame(stepAutoScroll);
      const scrollEl = scrollRef.current;
      if (!scrollEl) return;
      const curDrag = dragStateRef.current;
      const curSelect = selectStateRef.current;
      const activeMoved = Boolean(curDrag?.moved || curSelect?.moved);
      if (!activeMoved) return;

      const ptr = pointerSnapRef.current;
      const rect = scrollEl.getBoundingClientRect();
      const topEdge = stickyTopRef.current?.getBoundingClientRect().bottom ?? rect.top;
      const delta = computeEdgeAutoScrollDelta(ptr.clientY, topEdge, rect.bottom, 52);
      if (delta === 0) return;

      if (curDrag && !canDragScrollInDirection(curDrag, delta, ptr.clientY, topEdge, rect.bottom, scrollEl.scrollTop)) {
        return;
      }

      const maxScrollTop = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
      const nextScrollTop = Math.max(0, Math.min(maxScrollTop, scrollEl.scrollTop + delta));
      if (nextScrollTop !== scrollEl.scrollTop) {
        scrollEl.scrollTop = nextScrollTop;
        syncFromCurrentPointer();
      }
    }
    rafId = window.requestAnimationFrame(stepAutoScroll);

    function onMouseMove(e: MouseEvent) {
      pointerSnapRef.current = { clientX: e.clientX, clientY: e.clientY, altKey: e.altKey };
      syncFromCurrentPointer();
    }

    function onContainerScroll() {
      syncFromCurrentPointer();
    }

    function onMouseUp(e: MouseEvent) {
      pointerSnapRef.current = { clientX: e.clientX, clientY: e.clientY, altKey: e.altKey };
      if (dragStateRef.current) {
        const fin = computeNextDrag(dragStateRef.current, e.clientX, e.clientY, e.altKey);
        dragStateRef.current = null;
        setDragState(null);
        const deps = depsRef.current;

        if (!fin.moved) {
          if (fin.entityKind === "task") {
            deps.onOpenInspector(fin.entityId);
          } else if (fin.entityKind === "occ") {
            const occ = deps.occurrences.find((o) => o.id === fin.entityId);
            if (occ) deps.onInspectRecurringRule?.(occ.ruleId);
          } else if (fin.entityKind === "subtask") {
            const parentId = fin.entityId.split(":")[0];
            if (parentId) deps.onOpenInspector(parentId);
          }
          return;
        }

        if (fin.invalidReason) {
          deps.onLocateTodayToast(fin.invalidReason, true);
          return;
        }

        const changed =
          fin.curDate !== fin.origDate || fin.curStart !== fin.origStart || fin.curDur !== fin.origDur;
        if (!changed) return;

        if (fin.entityKind === "task") {
          const task = deps.tasks.find((t) => t.id === fin.entityId);
          if (task) {
            deps.onMoveOrResizeTask(
              task,
              fin.curStart,
              fin.curDur,
              fin.curDate !== fin.origDate ? fin.curDate : undefined,
            );
          }
        } else if (fin.entityKind === "occ") {
          const occ = deps.occurrences.find((o) => o.id === fin.entityId);
          if (occ) {
            deps.onRequestRescheduleOccurrence(occ, fin.origStart, fin.origDur, fin.curStart, fin.curDur);
          }
        } else if (fin.entityKind === "subtask") {
          const sep = fin.entityId.indexOf(":");
          const taskId = fin.entityId.slice(0, sep);
          const subId = fin.entityId.slice(sep + 1);
          const parent = deps.subtaskParents.find((p) => p.id === taskId);
          const sub = parent?.subtasks.find((s) => s.id === subId);
          if (parent && sub && !sub.done) {
            void deps
              .onScheduleSubtask(parent, sub, {
                date: fin.curDate,
                startMin: fin.curStart,
                duration: fin.curDur,
              })
              .catch((err) =>
                deps.onLocateTodayToast(
                  `子任务安排未保存：${err instanceof Error ? err.message : String(err)}`,
                  true,
                ),
              );
          }
        }
      } else if (selectStateRef.current) {
        const fin = computeNextSelect(selectStateRef.current, e.clientX, e.clientY, e.altKey);
        selectStateRef.current = null;
        setSelectState(null);
        if (fin.moved) {
          const dur = Math.max(15, fin.curEnd - fin.curStart);
          const colEl = document.querySelector<HTMLElement>(`[data-week-col="${fin.date}"]`);
          const colRect = colEl?.getBoundingClientRect();
          const anchorX = colRect ? colRect.left + colRect.width / 2 : e.clientX;
          const anchorY = colRect ? colRect.top + fin.curEnd : e.clientY;
          setInlineRange({
            date: fin.date,
            startMin: fin.curStart,
            duration: dur,
            anchorX,
            anchorY,
          });
          setInlineTitle("");
          setInlineTagId(getTopLevelTags(depsRef.current.tags)[0]?.id ?? depsRef.current.tags[0]?.id ?? "");
          setInlinePriority("");
        }
      }
    }

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        dragStateRef.current = null;
        selectStateRef.current = null;
        setDragState(null);
        setSelectState(null);
      }
    }

    const scrollEl = scrollRef.current;
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    window.addEventListener("keydown", onKeyDown, true);
    scrollEl?.addEventListener("scroll", onContainerScroll, { passive: true });
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      window.removeEventListener("keydown", onKeyDown, true);
      scrollEl?.removeEventListener("scroll", onContainerScroll);
    };
  }, [isGestureActive]);

  function handleColumnMouseDown(date: string, e: React.MouseEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    if (pending.current || (inlineRange && inlineTitle.trim())) return;
    if ((e.target as HTMLElement).closest(".dw-wk-event, .dw-wk-overflow-card, .dw-inline-create, button, input")) return;
    setInlineRange(null);
    if (!settings.enableDragCreate) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relY = Math.max(0, Math.min(TOTAL_MINS, e.clientY - rect.top));
    const step = e.altKey ? 5 : settings.snapStep;
    const anchorMin = Math.max(0, Math.min(TOTAL_MINS - 15, Math.floor(relY / step) * step));
    const anchorStep = Math.max(15, step);
    const next: WeekSelectInteraction = {
      date,
      anchorMin,
      anchorStep,
      startY: e.clientY,
      curStart: anchorMin,
      curEnd: Math.min(TOTAL_MINS, anchorMin + anchorStep),
      clientX: e.clientX,
      clientY: e.clientY,
      moved: false,
    };
    pointerSnapRef.current = { clientX: e.clientX, clientY: e.clientY, altKey: e.altKey };
    selectStateRef.current = next;
    setSelectState(next);
  }

  function handleColumnDoubleClick(date: string, e: React.MouseEvent<HTMLDivElement>) {
    if (pending.current || (inlineRange && inlineTitle.trim())) return;
    if ((e.target as HTMLElement).closest(".dw-wk-event, .dw-wk-overflow-card, .dw-inline-create, button, input")) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const dur = resolveTimedDuration(settings.defaultDuration);
    const startMin = Math.max(
      0,
      Math.min(TOTAL_MINS - dur, snapMinutes(e.clientY - rect.top, settings.snapStep)),
    );
    setInlineRange({
      date,
      startMin,
      duration: dur,
      anchorX: rect.left + rect.width / 2,
      anchorY: rect.top + startMin + dur,
    });
    setInlineTitle("");
    setInlineTagId(getTopLevelTags(tags)[0]?.id ?? tags[0]?.id ?? "");
    setInlinePriority("");
  }

  async function handleInlineSubmit(e: FormEvent) {
    e.preventDefault();
    if (!inlineRange) return;
    const raw = inlineTitle.trim();
    if (!raw) {
      onLocateTodayToast("请先输入日程标题", true);
      return;
    }
    const { tagId, cleaned } = extractTagFromText(raw, tags);
    const titleWithoutPrio = cleaned
      .replace(/#P[123](?=\s|$)/gi, " ")
      .replace(/\s{2,}/g, " ")
      .trim();
    const resolvedTag = tagId || (tags.some((tg) => tg.id === inlineTagId) ? inlineTagId : "");
    const resolvedPrio: Priority = /#P1(?=\s|$)/i.test(raw)
      ? "P1"
      : /#P2(?=\s|$)/i.test(raw)
        ? "P2"
        : inlinePriority;
    const ok = await save(() =>
      onInlineCreateTask(
        titleWithoutPrio || raw,
        resolvedTag,
        resolvedPrio,
        inlineRange.date,
        inlineRange.startMin,
        inlineRange.duration,
      ),
    );
    if (!ok) return;
    setInlineRange(null);
    setInlineTitle("");
    setInlinePriority("");
  }

  function adjustInlineDuration(delta: number) {
    setInlineRange((prev) => {
      if (!prev) return null;
      const nextDur = Math.max(15, Math.min(TOTAL_MINS - prev.startMin, prev.duration + delta));
      return { ...prev, duration: nextDur };
    });
  }

  function locateCurrentWeek() {
    onSelectDate(todayDate);
    if (scrollRef.current) {
      scrollRef.current.scrollTo({ top: Math.max(0, nowMinutes - 140), behavior: "smooth" });
    }
    onLocateTodayToast(`已回到本周 · 今日 ${fmtMinutes(nowMinutes)}`);
  }

  const showOverflowRow = !allDayExpanded && allDayLayout.hasOverflow;
  const displayAllDayRows = Math.max(1, allDayLayout.visibleLanes + (showOverflowRow ? 1 : 0));

  const inlineParsedPreview = useMemo(() => {
    if (!inlineRange) return { tagId: "", prio: "" as Priority };
    const { tagId } = extractTagFromText(inlineTitle, tags);
    const prio: Priority = /#P1(?=\s|$)/i.test(inlineTitle)
      ? "P1"
      : /#P2(?=\s|$)/i.test(inlineTitle)
        ? "P2"
        : inlinePriority;
    return {
      tagId: tagId || (tags.some((tg) => tg.id === inlineTagId) ? inlineTagId : ""),
      prio,
    };
  }, [inlineRange, inlineTitle, tags, inlineTagId, inlinePriority]);

  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
      {/* Week Header */}
      <div className="dw-canvas-header dw-week-header">
        <div className="dw-canvas-header-left">
          <div className="dw-canvas-heading">
            <h2 className="dw-canvas-title tabular-nums">{formatWeekHeadingCn(weekDates)}</h2>
            <span className="dw-week-badge tabular-nums">第 {weekNumber} 周</span>
          </div>

          <div
            className="dw-progress-box"
            {...tip(
              weekTotalCount > 0
                ? `本周已完成 ${weekDoneCount} / ${weekTotalCount} 项安排`
                : "本周暂无安排",
              { side: "bottom" },
            )}
          >
            <span>本周进度</span>
            <div className="dw-progress-track">
              <div className="dw-progress-fill" style={{ transform: `scaleX(${weekProgressRatio})` }} />
            </div>
            <span className="dw-progress-val tabular-nums">
              {weekTotalCount > 0 ? `${weekDoneCount}/${weekTotalCount}` : "暂无安排"}
            </span>
          </div>
        </div>

        <div className="dw-step-group">
          {(!containsToday || selectedDate !== todayDate) && (
            <button
              type="button"
              className="dw-btn-ghost"
              onClick={locateCurrentWeek}
              {...tip("回到本周今日", { side: "bottom" })}
            >
              回到本周
            </button>
          )}
          <button
            type="button"
            className="dw-step-icon-btn"
            onClick={() => onSelectDate(shiftDate(selectedDate, -7))}
            aria-label="上一周"
            {...tip("上一周", { side: "bottom" })}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 18l-6-6 6-6" />
            </svg>
          </button>
          <button
            type="button"
            className="dw-step-icon-btn"
            onClick={() => onSelectDate(shiftDate(selectedDate, 7))}
            aria-label="下一周"
            {...tip("下一周", { side: "bottom" })}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 18l6-6-6-6" />
            </svg>
          </button>
        </div>
      </div>

      {/* Unified Scroll Container: Sticky 7-Day Header + Sticky All-Day Band + 24h 7-Col Grid */}
      <div
        ref={scrollRef}
        className={`dw-week-scroll win-scroll${
          dragState?.moved
            ? dragState.kind === "move"
              ? " is-dragging-move"
              : " is-dragging-resize"
            : ""
        }`}
        onScroll={() => {
          if (subPopover) setSubPopover(null);
          if (overlapPopover) setOverlapPopover(null);
        }}
      >
        <div className="dw-week-inner">
          <div ref={stickyTopRef} className="dw-week-sticky-top">
            {/* Row 1: 7-Day Column Headers */}
            <div className="dw-week-header-row">
              <div className="dw-week-gutter-head" aria-hidden="true">
                <span>GMT+8</span>
              </div>
              <div className="dw-week-days-head">
                {weekDates.map((date, idx) => {
                  const p = parseDateParts(date);
                  const isToday = date === todayDate;
                  const isSel = date === selectedDate;
                  const isWeekend = idx >= 5;
                  const workState = getCellWorkState(date);
                  const lunar = settings.showLunar ? getCellLunarBadge(date) : null;
                  const dayData = dayDataMap.get(date);
                  const dayTotal = dayData
                    ? dayData.tasks.length + dayData.occs.length + dayData.children.length + dayData.allDayCount
                    : 0;
                  return (
                    <div
                      key={date}
                      role="button"
                      tabIndex={0}
                      data-week-day-head={date}
                      onClick={() => onSelectDate(date)}
                      onDoubleClick={() => onEnterDayView(date)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          onEnterDayView(date);
                        } else if (e.key === " ") {
                          e.preventDefault();
                          onSelectDate(date);
                        }
                      }}
                      className={`dw-week-day-head${isToday ? " is-today" : ""}${isSel ? " is-selected" : ""}${isWeekend ? " is-weekend" : ""}`}
                      {...tip(`双击进入 ${formatDateShortCn(date)} 日视图`, { side: "bottom" })}
                    >
                      <div className="dw-week-day-head-top">
                        <span className="dw-week-day-dow">{WEEKDAYS_FULL[idx]}</span>
                        <div className="dw-week-day-head-meta">
                          {workState === "rest" && <span className="dw-holiday-chip is-rest">休</span>}
                          {workState === "work" && <span className="dw-holiday-chip is-work">班</span>}
                          {lunar && (
                            <span className={`dw-week-day-lunar${lunar.highlight ? " is-highlight" : ""}`}>
                              {lunar.text}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="dw-week-day-head-bottom">
                        <span className="dw-week-day-num tabular-nums">{p.day}</span>
                        {dayTotal > 0 && <span className="dw-week-day-count tabular-nums">{dayTotal}项</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Row 2: Pinned Week All-Day Strip */}
            <div className="dw-week-allday-row">
              <div className="dw-week-allday-gutter">
                <span className="dw-allday-gutter-label">全天</span>
                {totalWeekAllDayCount > 0 && (
                  <span className="dw-allday-gutter-count tabular-nums">{totalWeekAllDayCount}</span>
                )}
                {allDayLayout.totalLanes > 3 && (
                  <button
                    type="button"
                    className={`dw-week-allday-expand-btn${allDayExpanded ? " is-open" : ""}`}
                    aria-expanded={allDayExpanded}
                    aria-label={allDayExpanded ? "收起全天行" : "展开全部全天任务"}
                    onClick={() => setAllDayExpanded((v) => !v)}
                    {...tip(allDayExpanded ? "收起全天行" : "展开全部全天任务", { side: "right" })}
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
                    </svg>
                  </button>
                )}
              </div>

              <div className="dw-week-allday-stage win-scroll">
                {/* Layer 1: 7 Drop Background Columns */}
                <div className="dw-week-allday-bg-cols">
                  {weekDates.map((date, idx) => (
                    <div
                      key={date}
                      data-allday-drop={date}
                      onClick={() => onSelectDate(date)}
                      className={`dw-week-allday-bg-col${idx >= 5 ? " is-weekend" : ""}${date === todayDate ? " is-today" : ""}${
                        allDayDropDate === date ? " is-drop-over" : ""
                      }`}
                    />
                  ))}
                </div>

                {/* Layer 2: Multi-Day Spanning Bars + Single-Day All-Day Pills */}
                <div
                  className="dw-week-allday-bars"
                  style={{ gridTemplateRows: `repeat(${displayAllDayRows}, 22px)` }}
                >
                  {allDayLayout.visibleSegments.map((seg) => {
                    if (seg.entry.kind === "task") {
                      const t = seg.entry.task;
                      const tg = getTag(t.tagId);
                      const subDone = t.subtasks.filter((s) => s.done).length;
                      const allSubDone = t.subtasks.length > 0 && subDone === t.subtasks.length;
                      const isPopOpen = subPopover?.kind === "task" && subPopover.id === t.id;
                      return (
                        <div
                          key={t.id}
                          role="button"
                          tabIndex={0}
                          style={{
                            gridColumn: `${seg.startCol} / span ${seg.spanCols}`,
                            gridRow: seg.lane + 1,
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenInspector(t.id);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onOpenInspector(t.id);
                            }
                          }}
                          className={`dw-week-allday-bar ev-${getColorClass(t.tagId)}${t.done ? " is-done" : ""}${
                            selectedTaskId === t.id ? " is-selected" : ""
                          }${justWovenTaskId === t.id ? " is-overdue-carried is-just-woven" : ""}${
                            seg.continuesLeft ? " is-cont-left" : ""
                          }${seg.continuesRight ? " is-cont-right" : ""}`}
                          data-locate-task-id={t.id}
                          {...taskTip(
                            {
                              title: t.title,
                              period: seg.totalDays > 1 ? `跨 ${seg.totalDays} 天（${formatDateShortCn(t.dateStart)}–${formatDateShortCn(t.dateEnd || t.dateStart)}）` : "全天",
                              priority: t.priority,
                              tagName: getTagFullPath(tags, tg) || undefined,
                              subtasks: t.subtasks.length > 0 ? `${subDone}/${t.subtasks.length}` : undefined,
                              note: t.note,
                              done: t.done,
                            },
                            "bottom",
                          )}
                        >
                          <button
                            type="button"
                            className={`dw-mini-check${t.done ? " is-checked" : ""}`}
                            aria-label={t.done ? `取消完成：${t.title}` : `完成：${t.title}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleTaskDone(t);
                            }}
                          >
                            {t.done && <MiniCheckIcon />}
                          </button>
                          {t.priority === "P1" && <span className="dw-wk-prio-dot is-p1" aria-hidden="true" />}
                          {t.priority === "P2" && <span className="dw-wk-prio-dot is-p2" aria-hidden="true" />}
                          <span className="dw-week-allday-bar-title">
                            <span>
                              {seg.continuesLeft ? "续 · " : ""}
                              {t.title}
                            </span>
                          </span>
                          {t.subtasks.length > 0 && (
                            <button
                              type="button"
                              className={`dw-allday-sub-btn dw-sub-popover-trigger is-compact${allSubDone ? " is-complete" : ""}${isPopOpen ? " is-open" : ""}`}
                              aria-expanded={isPopOpen}
                              aria-label={`${t.title} 子任务（${subDone}/${t.subtasks.length}）`}
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenSubPopover(t.id, e.currentTarget, "task");
                              }}
                              {...tip("查看子任务（支持排序与拖入时间轴）", { side: "top" })}
                            >
                              <span className="tabular-nums">{subDone}/{t.subtasks.length}</span>
                              <ChevronDownMini />
                            </button>
                          )}
                          {seg.totalDays > 1 && (
                            <span className="dw-week-allday-days font-mono tabular-nums">
                              {seg.continuesRight ? "续下周 →" : `${seg.totalDays}天`}
                            </span>
                          )}
                        </div>
                      );
                    }

                    const occ = seg.entry.occ;
                    const tg = getTag(occ.tagId);
                    const occSubs = occ.subtasks ?? [];
                    const subDone = occSubs.filter((s) => s.done).length;
                    const allSubDone = occSubs.length > 0 && subDone === occSubs.length;
                    const isPopOpen = subPopover?.kind === "occ" && subPopover.id === occ.id;
                    return (
                      <div
                        key={occ.id}
                        role="button"
                        tabIndex={0}
                        style={{
                          gridColumn: `${seg.startCol} / span ${seg.spanCols}`,
                          gridRow: seg.lane + 1,
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onInspectRecurringRule?.(occ.ruleId);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onInspectRecurringRule?.(occ.ruleId);
                          }
                        }}
                        className={`dw-week-allday-bar ev-${getColorClass(occ.tagId)}${occ.done ? " is-done" : ""}`}
                        {...taskTip(
                          {
                            title: occ.title,
                            period: "全天 · 重复",
                            priority: occ.priority,
                            tagName: getTagFullPath(tags, tg) || undefined,
                            subtasks: occSubs.length > 0 ? `${subDone}/${occSubs.length}` : undefined,
                            note: occ.note,
                            done: occ.done,
                          },
                          "bottom",
                        )}
                      >
                        <button
                          type="button"
                          className={`dw-mini-check${occ.done ? " is-checked" : ""}`}
                          aria-label={occ.done ? `取消完成：${occ.title}` : `完成：${occ.title}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleOccurrenceDone(occ);
                          }}
                        >
                          {occ.done && <MiniCheckIcon />}
                        </button>
                        {occ.priority === "P1" && <span className="dw-wk-prio-dot is-p1" aria-hidden="true" />}
                        {occ.priority === "P2" && <span className="dw-wk-prio-dot is-p2" aria-hidden="true" />}
                        <span className="dw-week-allday-bar-title">
                          <RecurringIcon />
                          <span>{occ.title}</span>
                        </span>
                        {occSubs.length > 0 && (
                          <button
                            type="button"
                            className={`dw-allday-sub-btn dw-sub-popover-trigger is-compact${allSubDone ? " is-complete" : ""}${isPopOpen ? " is-open" : ""}`}
                            aria-expanded={isPopOpen}
                            aria-label={`${occ.title} 子任务（${subDone}/${occSubs.length}）`}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenSubPopover(occ.id, e.currentTarget, "occ");
                            }}
                          >
                            <span className="tabular-nums">{subDone}/{occSubs.length}</span>
                            <ChevronDownMini />
                          </button>
                        )}
                      </div>
                    );
                  })}

                  {showOverflowRow &&
                    allDayLayout.hiddenCountByCol.map((cnt, idx) =>
                      cnt > 0 ? (
                        <button
                          key={`more-${idx}`}
                          type="button"
                          className="dw-week-allday-more-btn"
                          style={{ gridColumn: idx + 1, gridRow: allDayLayout.visibleLanes + 1 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setAllDayExpanded(true);
                          }}
                        >
                          +{cnt} 更多
                        </button>
                      ) : null,
                    )}
                </div>

                {totalWeekAllDayCount === 0 && (
                  <div className="dw-week-allday-empty-tip">
                    本周暂无全天或多日任务 · 可将左侧待安排拖放至对应日期列
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 24h 7-Column Timeline Body */}
          <div className="dw-week-body">
            <div className="dw-week-hour-gutter" aria-hidden="true">
              {containsToday && (
                <div className="dw-week-now-pill tabular-nums" style={{ top: `${nowMinutes}px` }}>
                  {fmtMinutes(nowMinutes)}
                </div>
              )}
              {Array.from({ length: 25 }, (_, h) => {
                const y = h * 60;
                const hiddenByNow = containsToday && Math.abs(y - nowMinutes) < 20;
                return (
                  <div
                    key={h}
                    className={`dw-week-hour-label tabular-nums${hiddenByNow ? " is-hidden-by-now" : ""}`}
                    style={{ top: `${y}px` }}
                  >
                    {String(h).padStart(2, "0")}:00
                  </div>
                );
              })}
            </div>

            <div className={`dw-week-columns${dragState?.moved || selectState?.moved ? " is-gesturing" : ""}`}>
              {weekDates.map((date, colIdx) => {
                const isToday = date === todayDate;
                const isWeekend = colIdx >= 5;
                const dayData = dayDataMap.get(date)!;

                const isCrossDragTarget =
                  Boolean(dragState?.moved && dragState.curDate === date && dragState.origDate !== date);

                // Resolve cross-day dragged entity (if moved into this column)
                const incomingTask =
                  isCrossDragTarget && dragState?.entityKind === "task"
                    ? tasks.find((t) => t.id === dragState.entityId) ?? null
                    : null;
                const incomingChild =
                  isCrossDragTarget && dragState?.entityKind === "subtask"
                    ? (() => {
                        const sep = dragState.entityId.indexOf(":");
                        const parentId = dragState.entityId.slice(0, sep);
                        const subId = dragState.entityId.slice(sep + 1);
                        const parent = subtaskParents.find((p) => p.id === parentId);
                        const sub = parent?.subtasks.find((s) => s.id === subId);
                        if (!parent || !sub || !sub.schedule) return null;
                        return {
                          id: `${parent.id}:${sub.id}`,
                          task: parent,
                          subtask: sub,
                          schedule: sub.schedule,
                        };
                      })()
                    : null;

                // Active tasks & subtasks rendered in this column (excluding items dragged away to another day,
                // and including items dragged into this day from another column!)
                const colTasks = [
                  ...dayData.tasks.filter(
                    (t) =>
                      !(
                        dragState?.moved &&
                        dragState.entityKind === "task" &&
                        dragState.entityId === t.id &&
                        dragState.curDate !== date
                      ),
                  ),
                  ...(incomingTask ? [incomingTask] : []),
                ];

                const colChildren = [
                  ...dayData.children.filter((c) => {
                    const entityId = `${c.task.id}:${c.subtask.id}`;
                    return !(
                      dragState?.moved &&
                      dragState.entityKind === "subtask" &&
                      dragState.entityId === entityId &&
                      dragState.curDate !== date
                    );
                  }),
                  ...(incomingChild ? [incomingChild] : []),
                ];

                // Active ghost in this column (select-create, inline-create preview, or external pool/subtask drop)
                const activeColGhost = (() => {
                  if (selectState?.moved && selectState.date === date) {
                    const dur = Math.max(15, selectState.curEnd - selectState.curStart);
                    return {
                      kind: "select" as const,
                      top: selectState.curStart,
                      height: dur,
                      label: "松手新建安排",
                      timeRange: `${fmtMinutes(selectState.curStart)}–${fmtMinutes(selectState.curEnd)}`,
                      durLabel: fmtDuration(dur),
                      colorClass: "",
                      priority: "" as Priority,
                    };
                  }
                  if (inlineRange && inlineRange.date === date) {
                    const cleanedText = extractTagFromText(inlineTitle, tags).cleaned
                      .replace(/#P[123](?=\s|$)/gi, " ")
                      .replace(/\s{2,}/g, " ")
                      .trim();
                    return {
                      kind: "inline" as const,
                      top: inlineRange.startMin,
                      height: inlineRange.duration,
                      label: cleanedText || inlineTitle.trim() || "新建安排",
                      timeRange: `${fmtMinutes(inlineRange.startMin)}–${fmtMinutes(inlineRange.startMin + inlineRange.duration)}`,
                      durLabel: fmtDuration(inlineRange.duration),
                      colorClass: inlineParsedPreview.tagId ? `ev-${getColorClass(inlineParsedPreview.tagId)}` : "",
                      priority: inlineParsedPreview.prio,
                    };
                  }
                  if (pointerDropGhost && pointerDropGhost.date === date) {
                    return {
                      kind: "drop" as const,
                      top: pointerDropGhost.top,
                      height: pointerDropGhost.height,
                      label: pointerDropGhost.title,
                      timeRange: `${fmtMinutes(pointerDropGhost.top)}–${fmtMinutes(pointerDropGhost.top + pointerDropGhost.height)}`,
                      durLabel: fmtDuration(pointerDropGhost.height),
                      colorClass: "",
                      priority: "" as Priority,
                    };
                  }
                  return null;
                })();

                // Pinned visible items (never collapsed into "+N" while dragged, ghosted, selected, or located)
                const pinnedVisibleIds = new Set<string>();
                if (dragState?.moved && dragState.curDate === date) {
                  if (dragState.entityKind === "task") pinnedVisibleIds.add(`task:${dragState.entityId}`);
                  else if (dragState.entityKind === "occ") pinnedVisibleIds.add(`occ:${dragState.entityId}`);
                  else if (dragState.entityKind === "subtask") pinnedVisibleIds.add(`sub:${dragState.entityId}`);
                }
                if (activeColGhost) pinnedVisibleIds.add("__ghost__");
                if (selectedTaskId && colTasks.some((t) => t.id === selectedTaskId)) {
                  pinnedVisibleIds.add(`task:${selectedTaskId}`);
                }
                if (justWovenTaskId) {
                  if (colTasks.some((t) => t.id === justWovenTaskId)) pinnedVisibleIds.add(`task:${justWovenTaskId}`);
                  if (dayData.occs.some((o) => o.id === justWovenTaskId)) pinnedVisibleIds.add(`occ:${justWovenTaskId}`);
                  const matchChild = colChildren.find((c) => c.id === justWovenTaskId);
                  if (matchChild) pinnedVisibleIds.add(`sub:${matchChild.task.id}:${matchChild.subtask.id}`);
                }

                // Build overlap spans for this column
                const colSpans = [
                  ...colTasks.map((t) => {
                    const isDrg =
                      dragState?.moved &&
                      dragState.entityKind === "task" &&
                      dragState.entityId === t.id &&
                      dragState.curDate === date;
                    return {
                      id: `task:${t.id}`,
                      startMin: isDrg ? dragState.curStart : t.startMin,
                      duration: isDrg ? dragState.curDur : t.duration,
                    };
                  }),
                  ...dayData.occs.map((o) => {
                    const isDrg = dragState?.moved && dragState.entityKind === "occ" && dragState.entityId === o.id;
                    const isPend = pendingOccReschedule?.occ.id === o.id;
                    const s = isDrg
                      ? dragState.curStart
                      : isPend
                        ? pendingOccReschedule.nextStartMin
                        : (o.startMin ?? 9 * 60 + 30);
                    const dur = isDrg
                      ? dragState.curDur
                      : isPend
                        ? pendingOccReschedule.nextDuration
                        : o.duration;
                    return { id: `occ:${o.id}`, startMin: s, duration: dur };
                  }),
                  ...colChildren.map((c) => {
                    const entityId = `${c.task.id}:${c.subtask.id}`;
                    const isDrg =
                      dragState?.moved &&
                      dragState.entityKind === "subtask" &&
                      dragState.entityId === entityId &&
                      dragState.curDate === date;
                    return {
                      id: `sub:${entityId}`,
                      startMin: isDrg ? dragState.curStart : c.schedule.startMin,
                      duration: isDrg ? dragState.curDur : c.schedule.duration,
                    };
                  }),
                  ...(activeColGhost
                    ? [{ id: "__ghost__", startMin: activeColGhost.top, duration: activeColGhost.height }]
                    : []),
                ];

                const colLayout = layoutWeekDayColumn(colSpans, { pinnedVisibleIds });
                const scrollElForHud = scrollRef.current;

                // Subtle origin placeholder shown where the dragged item started
                const showOriginGhost = Boolean(
                  dragState?.moved &&
                    dragState.origDate === date &&
                    (dragState.curDate !== dragState.origDate ||
                      dragState.curStart !== dragState.origStart ||
                      dragState.curDur !== dragState.origDur),
                );

                const placementStyle = (pos: { leftPct: number; widthPct: number; density: string }) => {
                  const inset = pos.density === "full" ? 3 : 1.5;
                  return {
                    left: `calc(${pos.leftPct}% + ${inset}px)`,
                    width: `calc(${pos.widthPct}% - ${inset * 2}px)`,
                  };
                };

                const renderDragHud = (
                  startMin: number,
                  duration: number,
                  isCrossDay: boolean,
                  invalidReason: string | null,
                ) => {
                  const hudAbove =
                    startMin + duration > 22 * 60 ||
                    Boolean(
                      scrollElForHud &&
                        startMin + duration > scrollElForHud.scrollTop + scrollElForHud.clientHeight - 40,
                    );
                  const alignCls = colIdx === 0 ? " is-align-left" : "";
                  const timeStr = `${fmtMinutes(startMin)}–${fmtMinutes(startMin + duration)}`;
                  const label = invalidReason
                    ? invalidReason
                    : isCrossDay
                      ? `${WEEKDAYS_SUN0[weekdayIndexSun0(date)]} ${formatDateShortCn(date)} · ${timeStr} · ${fmtDuration(duration)}`
                      : `${timeStr} · ${fmtDuration(duration)}`;
                  return (
                    <div
                      className={`dw-resize-tip dw-wk-resize-tip tabular-nums${hudAbove ? " is-above" : ""}${alignCls}${
                        invalidReason ? " is-invalid" : ""
                      }`}
                    >
                      {label}
                    </div>
                  );
                };

                // Helper to resolve metadata for an overflow group's hidden items (color pips + tooltip)
                const describeSpanId = (spanId: string) => {
                  if (spanId.startsWith("task:")) {
                    const tid = spanId.slice(5);
                    const t = colTasks.find((x) => x.id === tid);
                    if (!t) return null;
                    return {
                      title: t.title,
                      colorHex: EVENT_COLOR_CSS[getColorClass(t.tagId)],
                      time: `${fmtMinutes(t.startMin)}–${fmtMinutes(t.startMin + t.duration)}`,
                      done: t.done,
                    };
                  }
                  if (spanId.startsWith("occ:")) {
                    const oid = spanId.slice(4);
                    const o = dayData.occs.find((x) => x.id === oid);
                    if (!o) return null;
                    const s = o.startMin ?? 9 * 60 + 30;
                    return {
                      title: o.title,
                      colorHex: EVENT_COLOR_CSS[getColorClass(o.tagId)],
                      time: `${fmtMinutes(s)}–${fmtMinutes(s + o.duration)}`,
                      done: o.done,
                    };
                  }
                  if (spanId.startsWith("sub:")) {
                    const eid = spanId.slice(4);
                    const c = colChildren.find((x) => `${x.task.id}:${x.subtask.id}` === eid);
                    if (!c) return null;
                    return {
                      title: c.subtask.text,
                      colorHex: EVENT_COLOR_CSS[getColorClass(c.task.tagId)],
                      time: `${fmtMinutes(c.schedule.startMin)}–${fmtMinutes(c.schedule.startMin + c.schedule.duration)}`,
                      done: c.subtask.done,
                    };
                  }
                  return null;
                };

                const ghostPos = activeColGhost ? (colLayout.visible.get("__ghost__") ?? null) : null;

                return (
                  <div
                    key={date}
                    data-week-col={date}
                    onMouseDown={(e) => handleColumnMouseDown(date, e)}
                    onDoubleClick={(e) => handleColumnDoubleClick(date, e)}
                    className={`dw-week-col${isWeekend ? " is-weekend" : ""}${isToday ? " is-today" : ""}${
                      isCrossDragTarget ? " is-drag-target" : ""
                    }${selectState?.moved && selectState.date === date ? " is-selecting" : ""}`}
                  >
                    {/* Hour & half-hour grid lines */}
                    {Array.from({ length: 24 }, (_, h) => (
                      <div key={h}>
                        <div className="dw-grid-line-hour" style={{ top: `${h * 60}px` }} />
                        <div className="dw-grid-line-half" style={{ top: `${h * 60 + 30}px` }} />
                      </div>
                    ))}
                    <div className="dw-grid-line-hour" style={{ top: "1440px" }} />

                    {/* Current time indicator */}
                    {containsToday && (
                      <div className="dw-week-now-hairline" style={{ top: `${nowMinutes}px` }} aria-hidden="true" />
                    )}
                    {isToday && (
                      <div className="dw-week-now-today-bar" style={{ top: `${nowMinutes}px` }} aria-hidden="true" />
                    )}

                    {/* Subtle origin placeholder while dragging a block away from its original slot */}
                    {showOriginGhost && dragState && (
                      <div
                        className="dw-wk-origin-ghost"
                        style={{
                          top: `${dragState.origStart}px`,
                          height: `${Math.max(MIN_TIMELINE_BLOCK_HEIGHT, dragState.origDur)}px`,
                        }}
                        aria-hidden="true"
                      />
                    )}

                    {/* Layout-aware Dashed Ghost (Select-Create / Inline Preview / Pool & Subtask External Drop) */}
                    {activeColGhost && ghostPos && (
                      <div
                        className={`dw-wk-ghost${activeColGhost.colorClass ? ` ${activeColGhost.colorClass}` : ""}${
                          activeColGhost.kind === "select" ? " is-selecting" : ""
                        }${activeColGhost.kind === "inline" ? " is-inline" : ""}${
                          activeColGhost.height < 42 ? " is-compact" : ""
                        }`}
                        style={{
                          top: `${activeColGhost.top}px`,
                          height: `${Math.max(MIN_TIMELINE_BLOCK_HEIGHT, activeColGhost.height)}px`,
                          ...placementStyle(ghostPos),
                        }}
                      >
                        <div className="dw-wk-ghost-head">
                          <span className="dw-wk-ghost-title">{activeColGhost.label}</span>
                          {activeColGhost.priority === "P1" && <span className="dw-wk-prio-dot is-p1" aria-hidden="true" />}
                          {activeColGhost.priority === "P2" && <span className="dw-wk-prio-dot is-p2" aria-hidden="true" />}
                        </div>
                        {activeColGhost.height >= 40 && (
                          <span className="dw-wk-ghost-time tabular-nums">
                            {activeColGhost.timeRange} · {activeColGhost.durLabel}
                          </span>
                        )}
                        {activeColGhost.kind === "select" &&
                          renderDragHud(activeColGhost.top, activeColGhost.height, false, null)}
                      </div>
                    )}

                    {/* Regular Tasks */}
                    {colTasks.map((ev) => {
                      const pos = colLayout.visible.get(`task:${ev.id}`);
                      if (!pos) return null;
                      const isDragging = Boolean(
                        dragState?.moved &&
                          dragState.entityKind === "task" &&
                          dragState.entityId === ev.id &&
                          dragState.curDate === date,
                      );
                      const isCrossDayDragging = Boolean(isDragging && dragState && dragState.curDate !== dragState.origDate);
                      const startMin = isDragging && dragState ? dragState.curStart : ev.startMin;
                      const duration = isDragging && dragState ? dragState.curDur : ev.duration;
                      const height = Math.max(MIN_TIMELINE_BLOCK_HEIGHT, duration);
                      const isShort = height <= 36;
                      const isTall = height >= 64;
                      const showMeta = height >= 44;
                      const noteText = formatTaskNotePreview(ev.note);
                      const showNote = height >= 82 && noteText.length > 0 && pos.density === "full";
                      const subDone = ev.subtasks.filter((s) => s.done).length;
                      const tg = getTag(ev.tagId);
                      const startStr = fmtMinutes(startMin);
                      const endStr = fmtMinutes(startMin + duration);
                      const timeRangeStr = `${startStr}–${endStr}`;

                      return (
                        <div
                          key={ev.id}
                          data-locate-task-id={ev.id}
                          onMouseDown={(e) => {
                            if (e.button !== 0) return;
                            if ((e.target as HTMLElement).closest("button, input, .dw-resize-top, .dw-resize-bottom")) {
                              return;
                            }
                            e.stopPropagation();
                            startDrag("move", "task", ev.id, ev.title, date, ev.startMin, ev.duration, e.clientX, e.clientY, e.altKey);
                          }}
                          style={{
                            top: `${startMin}px`,
                            height: `${height}px`,
                            ...placementStyle(pos),
                          }}
                          className={`dw-wk-event ev-${getColorClass(ev.tagId)} is-density-${pos.density}${
                            ev.done ? " is-done" : ""
                          }${isShort ? " is-short" : ""}${isTall ? " is-tall" : ""}${
                            isDragging ? " is-dragging" : ""
                          }${selectedTaskId === ev.id ? " is-selected" : ""}${
                            justWovenTaskId === ev.id ? " is-just-woven" : ""
                          }`}
                          {...(!isDragging
                            ? taskTip(
                                {
                                  title: ev.title,
                                  schedule: `${formatDateShortCn(date)} ${timeRangeStr}（${fmtDuration(duration)}）`,
                                  priority: ev.priority,
                                  tagName: getTagFullPath(tags, tg) || undefined,
                                  subtasks: ev.subtasks.length > 0 ? `${subDone}/${ev.subtasks.length}` : undefined,
                                  note: ev.note,
                                  done: ev.done,
                                },
                                "top",
                              )
                            : {})}
                        >
                          <div
                            className="dw-resize-top"
                            onMouseDown={(e) => {
                              if (e.button !== 0) return;
                              e.stopPropagation();
                              startDrag("resize-top", "task", ev.id, ev.title, date, ev.startMin, ev.duration, e.clientX, e.clientY, e.altKey);
                            }}
                          />
                          <div className="dw-wk-event-inner">
                            <div className="dw-wk-event-head">
                              <button
                                type="button"
                                className={`dw-wk-check${ev.done ? " is-checked" : ""}`}
                                aria-label={ev.done ? `取消完成：${ev.title}` : `完成：${ev.title}`}
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleTaskDone(ev);
                                }}
                              >
                                {ev.done && <MiniCheckIcon />}
                              </button>
                              <span className="dw-wk-title">{ev.title}</span>
                              {ev.priority === "P1" && <span className="dw-wk-prio-dot is-p1" aria-hidden="true" />}
                              {ev.priority === "P2" && <span className="dw-wk-prio-dot is-p2" aria-hidden="true" />}
                            </div>
                            {showMeta && (
                              <div className="dw-wk-meta">
                                <span className="dw-wk-time tabular-nums">
                                  {startStr}
                                  <span className="dw-wk-time-end">–{endStr}</span>
                                </span>
                                {ev.subtasks.length > 0 && (
                                  <span className="dw-wk-sub-chip tabular-nums">{subDone}/{ev.subtasks.length}</span>
                                )}
                              </div>
                            )}
                            {showNote && <div className="dw-wk-note">{noteText}</div>}
                          </div>
                          {isDragging && renderDragHud(startMin, duration, isCrossDayDragging, null)}
                          <div
                            className="dw-resize-bottom"
                            onMouseDown={(e) => {
                              if (e.button !== 0) return;
                              e.stopPropagation();
                              startDrag("resize-bottom", "task", ev.id, ev.title, date, ev.startMin, ev.duration, e.clientX, e.clientY, e.altKey);
                            }}
                          />
                        </div>
                      );
                    })}

                    {/* Scheduled Flex Subtasks */}
                    {colChildren.map((child) => {
                      const entityId = `${child.task.id}:${child.subtask.id}`;
                      const pos = colLayout.visible.get(`sub:${entityId}`);
                      if (!pos) return null;
                      const isDragging = Boolean(
                        dragState?.moved &&
                          dragState.entityKind === "subtask" &&
                          dragState.entityId === entityId &&
                          dragState.curDate === date,
                      );
                      const isCrossDayDragging = Boolean(isDragging && dragState && dragState.curDate !== dragState.origDate);
                      const invalidReason = isDragging ? (dragState?.invalidReason ?? null) : null;
                      const startMin = isDragging && dragState ? dragState.curStart : child.schedule.startMin;
                      const duration = isDragging && dragState ? dragState.curDur : child.schedule.duration;
                      const height = Math.max(MIN_TIMELINE_BLOCK_HEIGHT, duration);
                      const isShort = height <= 36;
                      const isTall = height >= 64;
                      const showMeta = height >= 44;
                      const tg = getTag(child.task.tagId);
                      const startStr = fmtMinutes(startMin);
                      const endStr = fmtMinutes(startMin + duration);
                      const timeRangeStr = `${startStr}–${endStr}`;

                      return (
                        <div
                          key={child.id}
                          data-locate-task-id={child.id}
                          onMouseDown={(e) => {
                            if (e.button !== 0 || child.subtask.done) return;
                            if ((e.target as HTMLElement).closest("button, input, .dw-resize-top, .dw-resize-bottom")) {
                              return;
                            }
                            e.stopPropagation();
                            startDrag(
                              "move",
                              "subtask",
                              entityId,
                              child.subtask.text,
                              date,
                              child.schedule.startMin,
                              child.schedule.duration,
                              e.clientX,
                              e.clientY,
                              e.altKey,
                            );
                          }}
                          onClick={(e) => {
                            if (child.subtask.done) {
                              e.stopPropagation();
                              onOpenInspector(child.task.id);
                            }
                          }}
                          style={{
                            top: `${startMin}px`,
                            height: `${height}px`,
                            ...placementStyle(pos),
                          }}
                          className={`dw-wk-event is-subtask ev-${getColorClass(child.task.tagId)} is-density-${pos.density}${
                            child.subtask.done ? " is-done" : ""
                          }${isShort ? " is-short" : ""}${isTall ? " is-tall" : ""}${
                            isDragging ? " is-dragging" : ""
                          }${invalidReason ? " is-invalid" : ""}${justWovenTaskId === child.id ? " is-just-woven" : ""}`}
                          {...(!isDragging
                            ? taskTip(
                                {
                                  title: child.subtask.text,
                                  schedule: `${formatDateShortCn(date)} ${timeRangeStr}（${fmtDuration(duration)}）`,
                                  tagName: getTagFullPath(tags, tg) || undefined,
                                  note: `所属全天任务：${child.task.title}`,
                                  done: child.subtask.done,
                                },
                                "top",
                              )
                            : {})}
                        >
                          {!child.subtask.done && (
                            <div
                              className="dw-resize-top"
                              onMouseDown={(e) => {
                                if (e.button !== 0) return;
                                e.stopPropagation();
                                startDrag(
                                  "resize-top",
                                  "subtask",
                                  entityId,
                                  child.subtask.text,
                                  date,
                                  child.schedule.startMin,
                                  child.schedule.duration,
                                  e.clientX,
                                  e.clientY,
                                  e.altKey,
                                );
                              }}
                            />
                          )}
                          <div className="dw-wk-event-inner">
                            <div className="dw-wk-event-head">
                              <button
                                type="button"
                                className={`dw-wk-check${child.subtask.done ? " is-checked" : ""}`}
                                aria-label={child.subtask.done ? `取消完成：${child.subtask.text}` : `完成：${child.subtask.text}`}
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleSubtaskDone(child.task, child.subtask.id);
                                }}
                              >
                                {child.subtask.done && <MiniCheckIcon />}
                              </button>
                              <span className="dw-wk-title">{child.subtask.text}</span>
                            </div>
                            {showMeta && (
                              <div className="dw-wk-meta">
                                <span className="dw-wk-time tabular-nums">
                                  {startStr}
                                  <span className="dw-wk-time-end">–{endStr}</span>
                                </span>
                                <span className="dw-wk-sub-chip">子任务</span>
                              </div>
                            )}
                          </div>
                          {isDragging && renderDragHud(startMin, duration, isCrossDayDragging, invalidReason)}
                          {!child.subtask.done && (
                            <div
                              className="dw-resize-bottom"
                              onMouseDown={(e) => {
                                if (e.button !== 0) return;
                                e.stopPropagation();
                                startDrag(
                                  "resize-bottom",
                                  "subtask",
                                  entityId,
                                  child.subtask.text,
                                  date,
                                  child.schedule.startMin,
                                  child.schedule.duration,
                                  e.clientX,
                                  e.clientY,
                                  e.altKey,
                                );
                              }}
                            />
                          )}
                        </div>
                      );
                    })}

                    {/* Recurring Timeline Occurrences */}
                    {dayData.occs.map((occ) => {
                      const pos = colLayout.visible.get(`occ:${occ.id}`);
                      if (!pos) return null;
                      const origStart = occ.startMin ?? 9 * 60 + 30;
                      const origDur = occ.duration;
                      const isDragging = Boolean(
                        dragState?.moved && dragState.entityKind === "occ" && dragState.entityId === occ.id,
                      );
                      const isPending = pendingOccReschedule?.occ.id === occ.id;
                      const startMin = isDragging && dragState
                        ? dragState.curStart
                        : isPending
                          ? pendingOccReschedule.nextStartMin
                          : origStart;
                      const duration = isDragging && dragState
                        ? dragState.curDur
                        : isPending
                          ? pendingOccReschedule.nextDuration
                          : origDur;
                      const height = Math.max(MIN_TIMELINE_BLOCK_HEIGHT, duration);
                      const isShort = height <= 36;
                      const isTall = height >= 64;
                      const showMeta = height >= 44;
                      const occSubs = occ.subtasks ?? [];
                      const subDone = occSubs.filter((s) => s.done).length;
                      const tg = getTag(occ.tagId);
                      const startStr = fmtMinutes(startMin);
                      const endStr = fmtMinutes(startMin + duration);
                      const timeRangeStr = `${startStr}–${endStr}`;

                      return (
                        <div
                          key={occ.id}
                          data-locate-task-id={occ.id}
                          onMouseDown={(e) => {
                            if (e.button !== 0) return;
                            if ((e.target as HTMLElement).closest("button, input, .dw-resize-top, .dw-resize-bottom")) {
                              return;
                            }
                            e.stopPropagation();
                            startDrag("move", "occ", occ.id, occ.title, date, origStart, origDur, e.clientX, e.clientY, e.altKey);
                          }}
                          style={{
                            top: `${startMin}px`,
                            height: `${height}px`,
                            ...placementStyle(pos),
                          }}
                          className={`dw-wk-event ev-${getColorClass(occ.tagId)} is-density-${pos.density}${
                            occ.done ? " is-done" : ""
                          }${isShort ? " is-short" : ""}${isTall ? " is-tall" : ""}${
                            isDragging ? " is-dragging" : ""
                          }${isPending ? " is-pending-reschedule" : ""}${
                            justWovenTaskId === occ.id ? " is-just-woven" : ""
                          }`}
                          {...(!isDragging
                            ? taskTip(
                                {
                                  title: occ.title,
                                  schedule: `${formatDateShortCn(date)} ${timeRangeStr}（${fmtDuration(duration)} · 重复）`,
                                  priority: occ.priority,
                                  tagName: getTagFullPath(tags, tg) || undefined,
                                  subtasks: occSubs.length > 0 ? `${subDone}/${occSubs.length}` : undefined,
                                  note: occ.note,
                                  done: occ.done,
                                },
                                "top",
                              )
                            : {})}
                        >
                          <div
                            className="dw-resize-top"
                            onMouseDown={(e) => {
                              if (e.button !== 0) return;
                              e.stopPropagation();
                              startDrag("resize-top", "occ", occ.id, occ.title, date, origStart, origDur, e.clientX, e.clientY, e.altKey);
                            }}
                          />
                          <div className="dw-wk-event-inner">
                            <div className="dw-wk-event-head">
                              <button
                                type="button"
                                className={`dw-wk-check${occ.done ? " is-checked" : ""}`}
                                aria-label={occ.done ? `取消完成：${occ.title}` : `完成：${occ.title}`}
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleOccurrenceDone(occ);
                                }}
                              >
                                {occ.done && <MiniCheckIcon />}
                              </button>
                              <span className="dw-wk-rec-ico">
                                <RecurringIcon />
                              </span>
                              <span className="dw-wk-title">{occ.title}</span>
                              {occ.priority === "P1" && <span className="dw-wk-prio-dot is-p1" aria-hidden="true" />}
                              {occ.priority === "P2" && <span className="dw-wk-prio-dot is-p2" aria-hidden="true" />}
                            </div>
                            {showMeta && (
                              <div className="dw-wk-meta">
                                <span className="dw-wk-time tabular-nums">
                                  {startStr}
                                  <span className="dw-wk-time-end">–{endStr}</span>
                                </span>
                                {occSubs.length > 0 && (
                                  <span className="dw-wk-sub-chip tabular-nums">{subDone}/{occSubs.length}</span>
                                )}
                              </div>
                            )}
                          </div>
                          {isDragging && renderDragHud(startMin, duration, false, null)}
                          <div
                            className="dw-resize-bottom"
                            onMouseDown={(e) => {
                              if (e.button !== 0) return;
                              e.stopPropagation();
                              startDrag("resize-bottom", "occ", occ.id, occ.title, date, origStart, origDur, e.clientX, e.clientY, e.altKey);
                            }}
                          />
                        </div>
                      );
                    })}

                    {/* Stacked Overflow Cards (+N) for 3+ concurrent blocks in the same time slot */}
                    {colLayout.overflowGroups.map((group: WeekOverflowGroup) => {
                      const height = Math.max(MIN_TIMELINE_BLOCK_HEIGHT, group.endMin - group.startMin);
                      const hiddenDetails = group.hiddenIds
                        .map(describeSpanId)
                        .filter((d): d is NonNullable<typeof d> => d !== null);
                      const isOpen = overlapPopover?.groupId === group.id && overlapPopover.date === date;
                      const previewLines = hiddenDetails
                        .slice(0, 4)
                        .map((d) => `${d.time} ${d.title}`)
                        .join("\n");
                      const moreNote =
                        hiddenDetails.length > 4 ? `\n…及其他 ${hiddenDetails.length - 4} 项` : "";
                      return (
                        <button
                          key={group.id}
                          type="button"
                          className={`dw-wk-overflow-card${isOpen ? " is-open" : ""}${height <= 36 ? " is-short" : ""}`}
                          style={{
                            top: `${group.startMin}px`,
                            height: `${height}px`,
                            left: `calc(${group.leftPct}% + 1.5px)`,
                            width: `calc(${group.widthPct}% - 3px)`,
                          }}
                          aria-expanded={isOpen}
                          aria-label={`查看该时段重叠的 ${group.clusterIds.length} 项任务（另有 ${group.hiddenIds.length} 项）`}
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            const r = e.currentTarget.getBoundingClientRect();
                            setOverlapPopover((prev) =>
                              prev?.groupId === group.id && prev.date === date
                                ? null
                                : {
                                    groupId: group.id,
                                    date,
                                    startMin: group.startMin,
                                    endMin: group.endMin,
                                    itemIds: group.clusterIds,
                                    rect: {
                                      left: r.left,
                                      right: r.right,
                                      top: r.top,
                                      bottom: r.bottom,
                                      width: r.width,
                                      height: r.height,
                                    },
                                  },
                            );
                          }}
                          {...tip(`另有 ${group.hiddenIds.length} 项重叠任务（共 ${group.clusterIds.length} 项）`, {
                            sub: `${previewLines}${moreNote}`,
                            side: "top",
                          })}
                        >
                          <span className="dw-wk-overflow-badge tabular-nums">+{group.hiddenIds.length}</span>
                          {hiddenDetails.length > 0 && (
                            <span className="dw-wk-overflow-dots" aria-hidden="true">
                              {hiddenDetails.slice(0, 4).map((d, idx) => (
                                <span
                                  key={idx}
                                  className={`dw-wk-overflow-dot${d.done ? " is-done" : ""}`}
                                  style={{ background: d.colorHex }}
                                />
                              ))}
                            </span>
                          )}
                          {height >= 54 && (
                            <span className="dw-wk-overflow-sub tabular-nums">共{group.clusterIds.length}项</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Overlap Cluster Popover (Portal) */}
      {overlapPopover && (() => {
        const dayData = dayDataMap.get(overlapPopover.date);
        if (!dayData) return null;
        const resolvedRows = overlapPopover.itemIds
          .map((spanId) => {
            if (spanId.startsWith("task:")) {
              const t = dayData.tasks.find((x) => x.id === spanId.slice(5));
              if (!t) return null;
              return {
                kind: "task" as const,
                key: spanId,
                startMin: t.startMin,
                duration: t.duration,
                title: t.title,
                done: t.done,
                colorClass: getColorClass(t.tagId),
                priority: t.priority,
                subtasksLabel:
                  t.subtasks.length > 0
                    ? `${t.subtasks.filter((s) => s.done).length}/${t.subtasks.length}`
                    : null,
                onToggle: () => onToggleTaskDone(t),
                onOpen: () => {
                  setOverlapPopover(null);
                  onOpenInspector(t.id);
                },
              };
            }
            if (spanId.startsWith("occ:")) {
              const o = dayData.occs.find((x) => x.id === spanId.slice(4));
              if (!o) return null;
              const startMin = o.startMin ?? 9 * 60 + 30;
              const occSubs = o.subtasks ?? [];
              return {
                kind: "occ" as const,
                key: spanId,
                startMin,
                duration: o.duration,
                title: o.title,
                done: o.done,
                colorClass: getColorClass(o.tagId),
                priority: o.priority,
                subtasksLabel:
                  occSubs.length > 0
                    ? `${occSubs.filter((s) => s.done).length}/${occSubs.length}`
                    : null,
                onToggle: () => onToggleOccurrenceDone(o),
                onOpen: () => {
                  setOverlapPopover(null);
                  onInspectRecurringRule?.(o.ruleId);
                },
              };
            }
            if (spanId.startsWith("sub:")) {
              const eid = spanId.slice(4);
              const c = dayData.children.find((x) => `${x.task.id}:${x.subtask.id}` === eid);
              if (!c) return null;
              return {
                kind: "subtask" as const,
                key: spanId,
                startMin: c.schedule.startMin,
                duration: c.schedule.duration,
                title: c.subtask.text,
                parentTitle: c.task.title,
                done: c.subtask.done,
                colorClass: getColorClass(c.task.tagId),
                priority: "" as Priority,
                subtasksLabel: null,
                onToggle: () => onToggleSubtaskDone(c.task, c.subtask.id),
                onOpen: () => {
                  setOverlapPopover(null);
                  onOpenInspector(c.task.id);
                },
              };
            }
            return null;
          })
          .filter((row): row is NonNullable<typeof row> => row !== null)
          .sort((a, b) => a.startMin - b.startMin || b.duration - a.duration);

        if (resolvedRows.length === 0) return null;

        return createPortal(
          <div
            ref={overlapPopRef}
            className="dw-sub-popover dw-wk-cluster-popover"
            role="dialog"
            aria-label={`${formatDateShortCn(overlapPopover.date)} 重叠任务列表`}
            style={
              overlapPopCoords
                ? { left: `${overlapPopCoords.left}px`, top: `${overlapPopCoords.top}px`, visibility: "visible" }
                : { left: 0, top: 0, visibility: "hidden" }
            }
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="dw-sub-pop-head">
              <div className="dw-sub-pop-title-wrap">
                <span className="dw-sub-pop-title tabular-nums">
                  {WEEKDAYS_SUN0[weekdayIndexSun0(overlapPopover.date)]} {formatDateShortCn(overlapPopover.date)} ·{" "}
                  {fmtMinutes(overlapPopover.startMin)}–{fmtMinutes(overlapPopover.endMin)}
                </span>
              </div>
              <div className="dw-sub-pop-actions">
                <span className="dw-sub-pop-count tabular-nums">共 {resolvedRows.length} 项</span>
                <button
                  type="button"
                  className="dw-sub-pop-close"
                  aria-label="关闭"
                  onClick={() => setOverlapPopover(null)}
                >
                  <RemoveIcon />
                </button>
              </div>
            </div>
            <div className="dw-wk-cluster-list win-scroll">
              {resolvedRows.map((row) => (
                <div
                  key={row.key}
                  role="button"
                  tabIndex={0}
                  className={`dw-wk-cluster-item ev-${row.colorClass}${row.kind === "subtask" ? " is-subtask" : ""}${
                    row.done ? " is-done" : ""
                  }`}
                  onClick={row.onOpen}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      row.onOpen();
                    }
                  }}
                >
                  <button
                    type="button"
                    className={`dw-wk-check${row.done ? " is-checked" : ""}`}
                    aria-label={row.done ? `取消完成：${row.title}` : `完成：${row.title}`}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      row.onToggle();
                    }}
                  >
                    {row.done && <MiniCheckIcon />}
                  </button>
                  <div className="dw-wk-cluster-item-body">
                    <div className="dw-wk-cluster-item-top">
                      {row.kind === "occ" && <RecurringIcon />}
                      <span className="dw-wk-cluster-item-title">{row.title}</span>
                      {row.priority === "P1" && <span className="dw-prio-badge is-p1">P1</span>}
                      {row.priority === "P2" && <span className="dw-prio-badge is-p2">P2</span>}
                    </div>
                    <div className="dw-wk-cluster-item-meta tabular-nums">
                      <span className="dw-wk-time">
                        {fmtMinutes(row.startMin)}–{fmtMinutes(row.startMin + row.duration)} · {fmtDuration(row.duration)}
                      </span>
                      {row.kind === "subtask" && <span className="dw-wk-sub-chip">子任务</span>}
                      {row.subtasksLabel && <span className="dw-wk-sub-chip">{row.subtasksLabel}</span>}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>,
          document.body,
        );
      })()}

      {/* Anchored Inline Quick-Create Popover */}
      {inlineRange &&
        createPortal(
          <div
            className="dw-inline-create dw-wk-inline-create"
            style={{
              position: "fixed",
              left: `${Math.round(Math.max(12, Math.min(window.innerWidth - 368, inlineRange.anchorX - 180)))}px`,
              top: `${Math.round(Math.max(64, Math.min(window.innerHeight - 172, inlineRange.anchorY + 10)))}px`,
              width: "min(356px, calc(100vw - 24px))",
            }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="dw-inline-create-top">
              <div className="dw-inline-create-meta">
                <span className="dw-inline-create-date">安排到 {formatDateShortCn(inlineRange.date)}</span>
                <span className="dw-inline-create-pill font-mono tabular-nums">
                  {fmtMinutes(inlineRange.startMin)}–{fmtMinutes(inlineRange.startMin + inlineRange.duration)} ·{" "}
                  {fmtDuration(inlineRange.duration)}
                </span>
                <div className="dw-inline-dur-step" role="group" aria-label="微调时长">
                  <button
                    type="button"
                    className="dw-inline-dur-btn"
                    disabled={saving || inlineRange.duration <= 15}
                    onClick={() => adjustInlineDuration(-15)}
                    aria-label="减少 15 分钟"
                    {...tip("-15 分钟", { side: "top" })}
                  >
                    −
                  </button>
                  <button
                    type="button"
                    className="dw-inline-dur-btn"
                    disabled={saving || inlineRange.startMin + inlineRange.duration >= TOTAL_MINS}
                    onClick={() => adjustInlineDuration(15)}
                    aria-label="增加 15 分钟"
                    {...tip("+15 分钟", { side: "top" })}
                  >
                    +
                  </button>
                </div>
              </div>
              <button
                type="button"
                className="dw-drawer-close"
                disabled={saving}
                onClick={() => setInlineRange(null)}
                aria-label="关闭快速创建"
                {...tip("关闭", { shortcut: "Esc", side: "left" })}
              >
                <RemoveIcon />
              </button>
            </div>
            <form onSubmit={handleInlineSubmit} className="dw-inline-create-form">
              <input
                ref={inlineInputRef}
                type="text"
                readOnly={saving}
                value={inlineTitle}
                onChange={(e) => setInlineTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    if (!pending.current) setInlineRange(null);
                  }
                }}
                placeholder="输入安排标题，回车创建"
                className="dw-input"
                style={{ flex: 1, height: 32, padding: "0 10px" }}
              />
              <button type="submit" className="dw-btn-primary" disabled={saving}>
                {saving ? "保存中…" : "创建"}
              </button>
            </form>
            <div className="dw-inline-attrs">
              <div className="dw-inline-attr-field">
                <FluentSelect
                  compact
                  ariaLabel="任务标签"
                  placeholder="无标签（默认）"
                  value={inlineParsedPreview.tagId}
                  disabled={saving}
                  options={inlineTagOptions}
                  onChange={(nextTag) => {
                    setInlineTagId(nextTag);
                    inlineInputRef.current?.focus();
                  }}
                />
              </div>
              <div className="dw-inline-attr-prio">
                <FluentSelect<Priority>
                  compact
                  ariaLabel="优先级"
                  value={inlineParsedPreview.prio}
                  disabled={saving}
                  options={inlinePriorityOptions}
                  onChange={(nextPrio) => {
                    setInlinePriority(nextPrio);
                    inlineInputRef.current?.focus();
                  }}
                />
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* Top All-Day Subtask Popover (Shared Sortable + Drag-to-Timeline + Locate) */}
      <AllDaySubtaskPopover
        anchor={subPopover}
        task={activeSubTask}
        occ={activeSubOcc}
        tags={tags}
        viewedDate={selectedDate}
        draggingSubtaskKey={draggingSubtaskKey}
        onClose={() => setSubPopover(null)}
        onToggleSubtaskDone={onToggleSubtaskDone}
        onReorderSubtasks={onReorderSubtasks}
        onToggleOccurrenceSubtaskDone={onToggleOccurrenceSubtaskDone}
        onQuickScheduleSubtask={onQuickScheduleSubtask}
        onLocateSubtaskSchedule={onLocateSubtaskSchedule}
        onSubtaskPointerDown={onSubtaskPointerDown}
        shouldSuppressSubtaskClick={shouldSuppressSubtaskClick}
      />
    </div>
  );
}
