import { type CSSProperties, type MutableRefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { resolveTaskColor, resolveTaskDotCss, TAG_COLOR_CSS, UNTAGGED_COLOR_CSS } from "../types/timeviewer";
import type { CalendarView, RecurringOccurrence, Subtask, Tag, Task } from "../types/timeviewer";
import {
  buildMonthGrid,
  buildWeekRowForDate,
  calcDayProgressLabel,
  fmtDuration,
  fmtMinutes,
  formatDateShortCn,
  formatYearMonthCn,
  getDateSubtitle,
  isDateInRange,
  shiftDate,
  shiftMonth,
  WEEKDAY_SHORT_CN,
} from "../utils/dateUtils";
import { filterPoolTasks, SHORT_TASK_MAX_MINUTES } from "../utils/poolFilter";
import type { PoolFilter } from "../utils/poolFilter";
import { buildMiniCalDotMap } from "../utils/miniCalDots";
import { formatUpcomingSchedule, formatUpcomingWhen, selectUpcomingTasks } from "../utils/floatingUpcoming";
import type { WorkbenchLeftPanelSnapshot } from "../utils/workspaceViewState";
import { FluentSelect } from "./FluentSelect";
import { taskTip, tip } from "./TooltipHost";
import { AllTaskSubtasks } from "./AllTaskSubtasks";
import { PostponeDayButton, PostponeTomorrowIcon } from "./PostponeDayButton";
import { FocusIcon, type FocusTarget } from "./FloatingPomodoro";
import { FocusCount } from "./FocusHistory";

interface WorkbenchLeftPanelProps {
  calendarView: CalendarView;
  selectedDate: string;
  todayDate: string;
  showLunar: boolean;
  tags: Tag[];
  tasks: Task[];
  occurrences: RecurringOccurrence[];
  selectedTaskId: string | null;
  justWovenTaskId?: string | null;
  initialSnapshot?: WorkbenchLeftPanelSnapshot;
  restoreSnapshot?: { token: number; snapshot: WorkbenchLeftPanelSnapshot } | null;
  snapshotGetterRef?: MutableRefObject<(() => WorkbenchLeftPanelSnapshot) | null>;
  onSelectDate: (date: string) => void;
  onEnterDayView: () => void;
  onOpenInspector: (taskId: string) => void;
  onJumpToUpcomingTask: (date: string, taskId: string) => void;
  onInspectRecurringRule?: (ruleId: string) => void;
  onToggleTaskDone: (task: Task) => void;
  onToggleOccurrenceDone: (occ: RecurringOccurrence) => void;
  onToggleOccurrenceSubtaskDone?: (occ: RecurringOccurrence, subtaskId: string) => void;
  onToggleSubtaskDone: (task: Task, subtaskId: string) => void;
  onQuickScheduleSubtask: (task: Task, subtask: Subtask) => void;
  onLocateSubtaskSchedule: (task: Task, subtask: Subtask) => void;
  onReorderSubtasks: (task: Task, subtasks: Task["subtasks"]) => Promise<void>;
  onPostponeOccurrence: (occ: RecurringOccurrence) => void;
  onPostponeTask: (task: Task) => void;
  onSkipOccurrence: (occ: RecurringOccurrence) => void;
  onReturnToPool: (task: Task) => void;
  onQuickWeaveTask: (task: Task, targetDate?: string) => void;
  onUpdatePoolDuration: (task: Task, mins: number) => void;
  draggingPoolTaskId: string | null;
  draggingSubtaskKey: string | null;
  pointerDropDate: string | null;
  onPoolPointerDown: (task: Task, clientX: number, clientY: number) => void;
  shouldSuppressPoolClick: () => boolean;
  onSubtaskPointerDown: (
    task: Task,
    subtask: Subtask,
    clientX: number,
    clientY: number,
    pointerId: number,
  ) => void;
  shouldSuppressSubtaskClick: () => boolean;
  onStartFocus?: (target: FocusTarget) => void;
}

const ReturnIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" d="M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-2" />
  </svg>
);

const RemoveIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
    <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
  </svg>
);

const RecurringIcon = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" style={{ flexShrink: 0, color: "var(--w-text-2)" }} aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" d="M17 2l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3" />
  </svg>
);

const ClockIcon = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <path strokeLinecap="round" d="M12 7v5l3 2" />
  </svg>
);
const SubtaskMiniIcon = () => (
  <svg width="11.5" height="11.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
    <rect x="3" y="3" width="18" height="18" rx="3" />
    <path strokeLinecap="round" strokeLinejoin="round" d="M8 12l2.5 2.5L16 9" />
  </svg>
);

function OccurrenceSubtasks({
  occ,
  onToggle,
  onExpand,
  onCollapse,
}: {
  occ: RecurringOccurrence;
  onToggle?: (occ: RecurringOccurrence, subtaskId: string) => void;
  onExpand?: (trigger: HTMLButtonElement) => void;
  onCollapse?: (trigger: HTMLButtonElement) => void;
}) {
  const subs = occ.subtasks ?? [];
  const [expanded, setExpanded] = useState(false);
  const prevExpandedRef = useRef(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const prev = prevExpandedRef.current;
    prevExpandedRef.current = expanded;
    if (!triggerRef.current) return;
    if (expanded && !prev) onExpand?.(triggerRef.current);
    else if (!expanded && prev) onCollapse?.(triggerRef.current);
  }, [expanded, onExpand, onCollapse]);
  if (subs.length === 0) return null;
  const doneCount = subs.filter((s) => s.done).length;
  const allDone = doneCount === subs.length;
  const toggleText = expanded ? "收起子任务" : "查看子任务";
  return (
    <div
      className="dw-all-task-subtasks"
      aria-label={`${occ.title} 子任务`}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`dw-all-task-subtasks-toggle${allDone ? " is-complete" : ""}`}
        aria-expanded={expanded}
        aria-label={`${toggleText}（${doneCount}/${subs.length}）`}
        onClick={(event) => {
          event.stopPropagation();
          setExpanded((v) => !v);
        }}
        {...tip(toggleText, { side: "top" })}
      >
        <span className="dw-all-task-subtasks-pill">
          <SubtaskMiniIcon />
          <span className="tabular-nums">{doneCount}/{subs.length}</span>
          <svg
            className="dw-all-task-subtasks-chev"
            width="10"
            height="10"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            aria-hidden="true"
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M4.25 6.25L8 10l3.75-3.75" />
          </svg>
        </span>
      </button>
      {expanded && (
        <div className="dw-occ-subtask-list">
          {subs.map((sub) => (
            <label key={sub.id} className={`dw-occ-subtask-row${sub.done ? " is-done" : ""}`}>
              <input
                type="checkbox"
                className="dw-checkbox"
                checked={sub.done}
                aria-label={sub.text}
                onChange={() => onToggle?.(occ, sub.id)}
              />
              <span {...tip(sub.text, { side: "top" })}>{sub.text}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}



function formatCompactRange(start: string, end: string): string {
  const s = start.slice(5).replace("-", "/");
  const e = end.slice(5).replace("-", "/");
  return s === e ? s : `${s}–${e}`;
}

function locateExpandedFlexTask(trigger: HTMLButtonElement) {
  const card = trigger.closest<HTMLElement>(".dw-flex-card");
  const list = card?.parentElement;
  if (!card || !list) return;
  const inset = parseFloat(getComputedStyle(list).paddingTop);
  list.scrollTop += card.getBoundingClientRect().top - list.getBoundingClientRect().top - inset;
}

function keepCollapsedCardVisible(trigger: HTMLButtonElement) {
  const card = trigger.closest<HTMLElement>(".dw-flex-card, .dw-woven-flex-item");
  const list = card?.parentElement;
  if (!card || !list) return;
  const inset = parseFloat(getComputedStyle(list).paddingTop);
  const delta = card.getBoundingClientRect().top - list.getBoundingClientRect().top - inset;
  if (delta < 0) {
    list.scrollTop += delta;
  }
}

export function WorkbenchLeftPanel({
  calendarView,
  selectedDate,
  todayDate,
  showLunar,
  tags,
  tasks,
  occurrences,
  selectedTaskId,
  justWovenTaskId,
  initialSnapshot,
  restoreSnapshot = null,
  snapshotGetterRef,
  onSelectDate,
  onEnterDayView,
  onOpenInspector,
  onJumpToUpcomingTask,
  onInspectRecurringRule,
  onToggleTaskDone,
  onToggleOccurrenceDone,
  onToggleOccurrenceSubtaskDone,
  onToggleSubtaskDone,
  onQuickScheduleSubtask,
  onLocateSubtaskSchedule,
  onReorderSubtasks,
  onPostponeOccurrence,
  onPostponeTask,
  onSkipOccurrence,
  onReturnToPool,
  onQuickWeaveTask,
  onUpdatePoolDuration,
  draggingPoolTaskId,
  draggingSubtaskKey,
  pointerDropDate,
  onPoolPointerDown,
  shouldSuppressPoolClick,
  onSubtaskPointerDown,
  shouldSuppressSubtaskClick,
  onStartFocus,
}: WorkbenchLeftPanelProps) {
  const [miniExpanded, setMiniExpanded] = useState(() => initialSnapshot?.miniExpanded ?? false);
  const [flexCollapsed, setFlexCollapsed] = useState(() => initialSnapshot?.flexCollapsed ?? false);
  const [bottomTab, setBottomTab] = useState<"pool" | "upcoming">(() => initialSnapshot?.bottomTab ?? "pool");
  const [poolFilter, setPoolFilter] = useState<PoolFilter>(() => initialSnapshot?.poolFilter ?? "all");
  const [poolTagFilter, setPoolTagFilter] = useState<string>(() => initialSnapshot?.poolTagFilter ?? "all");
  const [durPopoverId, setDurPopoverId] = useState<string | null>(null);
  const wovenListRef = useRef<HTMLDivElement>(null);
  const flexListRef = useRef<HTMLDivElement>(null);
  const poolListRef = useRef<HTMLDivElement>(null);
  const upcomingListRef = useRef<HTMLDivElement>(null);
  const scrollPositionsRef = useRef({
    wovenScrollTop: initialSnapshot?.wovenScrollTop ?? 0,
    flexScrollTop: initialSnapshot?.flexScrollTop ?? 0,
    poolScrollTop: initialSnapshot?.poolScrollTop ?? 0,
    upcomingScrollTop: initialSnapshot?.upcomingScrollTop ?? 0,
  });
  const lastAppliedRestoreTokenRef = useRef<number | null>(restoreSnapshot?.token ?? null);

  useEffect(() => {
    if (!durPopoverId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDurPopoverId(null);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!(e.target as HTMLElement | null)?.closest(".dw-dur-popover, .dw-dur-chip")) {
        setDurPopoverId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [durPopoverId]);

  const tagMap = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);
  const effectivePoolTagFilter =
    poolTagFilter === "all" || poolTagFilter === "" || tagMap.has(poolTagFilter) ? poolTagFilter : "all";

  const latestPanelStateRef = useRef({
    miniExpanded,
    flexCollapsed,
    bottomTab,
    poolFilter,
    poolTagFilter: effectivePoolTagFilter,
  });
  latestPanelStateRef.current = {
    miniExpanded,
    flexCollapsed,
    bottomTab,
    poolFilter,
    poolTagFilter: effectivePoolTagFilter,
  };

  useEffect(() => {
    if (!snapshotGetterRef) return;
    snapshotGetterRef.current = () => ({
      ...latestPanelStateRef.current,
      wovenScrollTop: wovenListRef.current?.scrollTop ?? scrollPositionsRef.current.wovenScrollTop,
      flexScrollTop: flexListRef.current?.scrollTop ?? scrollPositionsRef.current.flexScrollTop,
      poolScrollTop: poolListRef.current?.scrollTop ?? scrollPositionsRef.current.poolScrollTop,
      upcomingScrollTop: upcomingListRef.current?.scrollTop ?? scrollPositionsRef.current.upcomingScrollTop,
    });
    return () => {
      snapshotGetterRef.current = null;
    };
  }, [snapshotGetterRef]);

  useLayoutEffect(() => {
    if (!restoreSnapshot || restoreSnapshot.token === lastAppliedRestoreTokenRef.current) return;
    lastAppliedRestoreTokenRef.current = restoreSnapshot.token;
    const snap = restoreSnapshot.snapshot;
    setMiniExpanded(snap.miniExpanded);
    setFlexCollapsed(snap.flexCollapsed);
    setBottomTab(snap.bottomTab);
    setPoolFilter(snap.poolFilter);
    setPoolTagFilter(snap.poolTagFilter);
    scrollPositionsRef.current = {
      wovenScrollTop: snap.wovenScrollTop,
      flexScrollTop: snap.flexScrollTop,
      poolScrollTop: snap.poolScrollTop,
      upcomingScrollTop: snap.upcomingScrollTop,
    };
    if (wovenListRef.current) wovenListRef.current.scrollTop = snap.wovenScrollTop;
    if (flexListRef.current) flexListRef.current.scrollTop = snap.flexScrollTop;
    if (poolListRef.current) poolListRef.current.scrollTop = snap.poolScrollTop;
    if (upcomingListRef.current) upcomingListRef.current.scrollTop = snap.upcomingScrollTop;
  }, [restoreSnapshot]);

  const isMonth = calendarView === "month";

  useLayoutEffect(() => {
    if (isMonth && wovenListRef.current) {
      wovenListRef.current.scrollTop = scrollPositionsRef.current.wovenScrollTop;
    }
  }, [isMonth, restoreSnapshot?.token]);

  useLayoutEffect(() => {
    if (!isMonth && !flexCollapsed && flexListRef.current) {
      flexListRef.current.scrollTop = scrollPositionsRef.current.flexScrollTop;
    }
  }, [isMonth, flexCollapsed, restoreSnapshot?.token]);

  useLayoutEffect(() => {
    if (bottomTab === "pool" && poolListRef.current) {
      poolListRef.current.scrollTop = scrollPositionsRef.current.poolScrollTop;
    } else if (bottomTab === "upcoming" && upcomingListRef.current) {
      upcomingListRef.current.scrollTop = scrollPositionsRef.current.upcomingScrollTop;
    }
  }, [bottomTab, restoreSnapshot?.token]);

  const getTag = (tagId: string) => tagMap.get(tagId) ?? null;
  const getTaskColor = (tagId: string) => resolveTaskColor(getTag(tagId));
  const getTaskDotHex = (tagId: string) => resolveTaskDotCss(getTag(tagId));

  const tagFilterOptions = useMemo(
    () => [
      { value: "all", label: "全部标签" },
      ...tags.map((tg) => ({
        value: tg.id,
        label: tg.name,
        dotColor: TAG_COLOR_CSS[tg.color] ?? TAG_COLOR_CSS.blue,
      })),
      { value: "", label: "无标签", dotColor: UNTAGGED_COLOR_CSS },
    ],
    [tags],
  );

  const miniCells = useMemo(
    () => (miniExpanded ? buildMonthGrid(selectedDate) : buildWeekRowForDate(selectedDate)),
    [miniExpanded, selectedDate],
  );

  const miniDotMap = useMemo(
    () => buildMiniCalDotMap(miniCells.map((c) => c.date), tasks, occurrences),
    [miniCells, tasks, occurrences],
  );

  // Month mode: Selected Day's Woven List (timeline tasks + timeline recurring occurrences)
  const wovenItems = useMemo(() => {
    const dayTasks = tasks
      .filter((t) => t.mode === "timeline" && t.date === selectedDate)
      .map((t) => ({ kind: "task" as const, id: t.id, startMin: t.startMin, duration: t.duration, done: t.done, task: t }));
    const dayOccs = occurrences
      .filter((o) => o.mode === "timeline" && o.occurrenceDate === selectedDate)
      .map((o) => ({
        kind: "occ" as const,
        id: o.id,
        startMin: o.startMin ?? 9 * 60 + 30,
        duration: o.duration,
        done: o.done,
        occ: o,
      }));
    return [...dayTasks, ...dayOccs].sort((a, b) => a.startMin - b.startMin);
  }, [tasks, occurrences, selectedDate]);

  // Pinned Flex / Multi-Day items for selectedDate
  const flexTasks = useMemo(
    () => tasks.filter((t) => t.mode === "flex" && isDateInRange(selectedDate, t.dateStart, t.dateEnd)),
    [tasks, selectedDate],
  );
  const flexOccurrences = useMemo(
    () => occurrences.filter((o) => o.mode === "flex" && o.occurrenceDate === selectedDate),
    [occurrences, selectedDate],
  );
  const totalFlexCount = flexTasks.length + flexOccurrences.length;

  const totalDayCount = wovenItems.length + totalFlexCount;
  const totalDayDoneCount =
    wovenItems.filter((item) => item.done).length +
    flexTasks.filter((t) => t.done).length +
    flexOccurrences.filter((o) => o.done).length;

  // Scrollable Ready-to-Weave Pool & Read-Only Upcoming Schedule
  const poolItems = useMemo(
    () => filterPoolTasks(tasks, poolFilter, effectivePoolTagFilter),
    [tasks, poolFilter, effectivePoolTagFilter],
  );
  const p1PoolCount = useMemo(
    () => tasks.filter((t) => t.mode === "pool" && !t.done && t.priority === "P1").length,
    [tasks],
  );
  const upcomingItems = useMemo(
    () => selectUpcomingTasks(tasks, todayDate),
    [tasks, todayDate],
  );

  // Auto-reveal & scroll newly created / located all-day or pool tasks into view inside the left panel.
  useEffect(() => {
    if (!justWovenTaskId) return;
    const isFlexTarget = flexTasks.some((t) => t.id === justWovenTaskId);
    const isMonthWovenTarget = isMonth && wovenItems.some((item) => item.id === justWovenTaskId);
    const poolTarget = !isFlexTarget && !isMonthWovenTarget
      ? tasks.find((t) => t.id === justWovenTaskId && t.mode === "pool" && !t.done)
      : undefined;

    if (!isFlexTarget && !isMonthWovenTarget && !poolTarget) return;

    if (isFlexTarget && !isMonth && flexCollapsed) {
      setFlexCollapsed(false);
    }
    if (poolTarget) {
      if (bottomTab !== "pool") setBottomTab("pool");
      if (
        (poolFilter === "P1" && poolTarget.priority !== "P1") ||
        (poolFilter === "short" && poolTarget.duration > SHORT_TASK_MAX_MINUTES)
      ) {
        setPoolFilter("all");
      }
      if (effectivePoolTagFilter !== "all" && poolTarget.tagId !== effectivePoolTagFilter) {
        setPoolTagFilter("all");
      }
    }

    let raf1 = 0;
    let raf2 = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        const container = isFlexTarget
          ? (isMonth ? wovenListRef.current : flexListRef.current)
          : isMonthWovenTarget
            ? wovenListRef.current
            : poolListRef.current;
        if (!container) return;
        const nodes = container.querySelectorAll<HTMLElement>("[data-locate-task-id]");
        let targetEl: HTMLElement | null = null;
        for (const node of nodes) {
          if (node.dataset.locateTaskId === justWovenTaskId) {
            targetEl = node;
            break;
          }
        }
        if (!targetEl) return;
        const cRect = container.getBoundingClientRect();
        const tRect = targetEl.getBoundingClientRect();
        const relativeTop = tRect.top - cRect.top + container.scrollTop;
        const desiredTop = Math.max(0, relativeTop - (container.clientHeight - tRect.height) / 2);
        const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
        container.scrollTo({
          top: desiredTop,
          behavior: reducedMotion ? "auto" : "smooth",
        });
      });
    });

    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [justWovenTaskId, isMonth, flexTasks, wovenItems, tasks, flexCollapsed, bottomTab, poolFilter, effectivePoolTagFilter]);

  function handleStepCalendar(dir: -1 | 1) {
    if (miniExpanded) {
      onSelectDate(shiftMonth(selectedDate, dir));
    } else {
      onSelectDate(shiftDate(selectedDate, dir * 7));
    }
  }

  return (
    <div className="dw-left-panel">
      {/* TOP AREA: Adaptive between Day Mini-Calendar and Month Full-Day Task Preview List */}
      {!isMonth ? (
        <div className="dw-minical-wrap">
          <div className="dw-minical-card">
            <div className="dw-minical-head">
              <button
                type="button"
                className="dw-minical-title-btn"
                onClick={() => setMiniExpanded((v) => !v)}
                {...tip("展开或收起月历", { side: "bottom" })}
              >
                <span>{formatYearMonthCn(selectedDate)}</span>
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  className={`dw-minical-arrow${miniExpanded ? " is-open" : ""}`}
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
                </svg>
              </button>
              <div className="dw-minical-nav">
                {selectedDate !== todayDate && (
                  <button
                    type="button"
                    className="dw-minical-today-btn"
                    onClick={() => onSelectDate(todayDate)}
                    {...tip("回到今天", { side: "bottom" })}
                  >
                    今
                  </button>
                )}
                <button
                  type="button"
                  className="dw-minical-step-btn"
                  onClick={() => handleStepCalendar(-1)}
                  aria-label={miniExpanded ? "上个月" : "上一周"}
                  {...tip(miniExpanded ? "上个月" : "上一周", { side: "bottom" })}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M15 18l-6-6 6-6" />
                  </svg>
                </button>
                <button
                  type="button"
                  className="dw-minical-step-btn"
                  onClick={() => handleStepCalendar(1)}
                  aria-label={miniExpanded ? "下个月" : "下一周"}
                  {...tip(miniExpanded ? "下个月" : "下一周", { side: "bottom" })}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M9 18l6-6-6-6" />
                  </svg>
                </button>
              </div>
            </div>

            <div className="dw-minical-weekdays">
              {WEEKDAY_SHORT_CN.map((w) => (
                <div key={w}>{w}</div>
              ))}
            </div>

            <div className="dw-minical-grid">
              {miniCells.map((cell) => {
                const isSel = cell.date === selectedDate;
                const isToday = cell.date === todayDate;
                const dotKind = miniDotMap.get(cell.date) ?? null;
                return (
                  <div
                    key={cell.date}
                    data-date={cell.date}
                    role="button"
                    tabIndex={0}
                    aria-label={cell.date}
                    onClick={() => onSelectDate(cell.date)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelectDate(cell.date);
                      }
                    }}
                    className={`dw-minical-cell${pointerDropDate === cell.date ? " is-drop-over" : ""}`}
                  >
                    <div
                      className={`dw-minical-pill${
                        isSel
                          ? " is-selected"
                          : isToday
                            ? " is-today"
                            : !cell.inMonth
                              ? " is-outside"
                              : ""
                      }`}
                    >
                      <span className={`dw-minical-num tabular-nums${dotKind ? " has-dot" : ""}`}>
                        {cell.day}
                      </span>
                      {dotKind && (
                        <span className={`dw-minical-dot${dotKind === "flex" ? " is-flex" : ""}`} />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              className="dw-minical-handle"
              onClick={() => setMiniExpanded((v) => !v)}
              aria-label="展开或收起月历"
              {...tip(miniExpanded ? "收起月历" : "展开月历", { side: "bottom" })}
            >
              <span />
            </button>
          </div>
        </div>
      ) : (
        <div className="dw-month-day-panel">
          <div className="dw-month-day-masthead">
            <div style={{ minWidth: 0 }}>
              <div className="dw-month-day-title-row">
                <span className="dw-month-day-date tabular-nums">{formatDateShortCn(selectedDate)}</span>
                <span className="dw-month-day-progress tabular-nums">
                  {totalDayCount > 0 ? `${totalDayDoneCount}/${totalDayCount}` : "0 项"}
                </span>
              </div>
              <div className="dw-month-day-sub">{getDateSubtitle(selectedDate, showLunar)}</div>
            </div>
            <button
              type="button"
              className="dw-enter-day-btn"
              onClick={onEnterDayView}
              {...tip("进入当日 24 小时时间轴", { side: "bottom" })}
            >
              <span>进日视图</span>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 12h14M13 6l6 6-6 6" />
              </svg>
            </button>
          </div>

          <div className="dw-woven-header">
            <div className="dw-section-title-group">
              <span className="dw-section-title">当日安排</span>
              <span className="dw-section-count tabular-nums">{totalDayCount}</span>
            </div>
          </div>

          <div
            ref={wovenListRef}
            className="dw-woven-list win-scroll"
            onScroll={(e) => {
              scrollPositionsRef.current.wovenScrollTop = e.currentTarget.scrollTop;
            }}
          >
            {totalDayCount === 0 ? (
              <div
                style={{
                  padding: "16px 12px",
                  textAlign: "center",
                  fontSize: 12,
                  color: "var(--w-text-3)",
                  borderRadius: 8,
                  border: "1px dashed var(--w-border)",
                  background: "var(--w-surface)",
                }}
              >
                {formatDateShortCn(selectedDate)} 暂无安排
              </div>
            ) : (
              <>
                {/* Multi-day / All-day items first in full-day preview */}
                {flexTasks.map((t) => {
                  const spanBadge = calcDayProgressLabel(t.dateStart, t.dateEnd, selectedDate);
                  const compactSpanProgress = spanBadge ? spanBadge.replace(/^第\s*|\s+/g, "") : null;
                  const tg = getTag(t.tagId);
                  const noteText = t.note.trim();
                  const canPostpone = !t.done && t.dateStart === t.dateEnd;
                  const hasHover = !t.done && (canPostpone || Boolean(onStartFocus));
                  const hasDual = !t.done && canPostpone && Boolean(onStartFocus);
                  return (
                    <div
                      key={t.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => onOpenInspector(t.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onOpenInspector(t.id);
                        }
                      }}
                      className={`dw-woven-item dw-woven-flex-item${hasHover ? " has-hover-action" : ""}${hasDual ? " has-dual-hover-action" : ""} ev-${getTaskColor(t.tagId)}${t.done ? " is-done" : ""}${
                        selectedTaskId === t.id ? " is-selected" : ""
                      }${justWovenTaskId === t.id ? " is-just-woven" : ""}`}
                      data-locate-task-id={t.id}
                    >
                      <div className="dw-woven-flex-top">
                        <input
                          type="checkbox"
                          className="dw-checkbox"
                          checked={t.done}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => onToggleTaskDone(t)}
                        />
                        <div className="dw-woven-head">
                          <div className={`dw-woven-item-title${t.done ? " is-done" : ""}`}>{t.title}</div>
                          {t.priority === "P1" && <span className="dw-prio-badge is-p1">P1</span>}
                          {t.priority === "P2" && <span className="dw-prio-badge is-p2">P2</span>}
                        </div>
                      </div>
                      <div className="dw-woven-flex-meta-wrap">
                        <div className="dw-woven-item-meta tabular-nums">
                          <span className={`dw-woven-meta-time${spanBadge ? " font-mono" : ""}`}>
                            {spanBadge ? formatCompactRange(t.dateStart, t.dateEnd) : "全天"}
                          </span>
                          {tg && (
                            <span className="dw-event-micro-chip">
                              <span
                                className="dw-event-tag-dot"
                                style={{ background: getTaskDotHex(t.tagId) }}
                                aria-hidden="true"
                              />
                              {tg.name}
                            </span>
                          )}
                          {compactSpanProgress && (
                            <span className="dw-event-micro-chip is-mono">{compactSpanProgress}</span>
                          )}
                        </div>
                        {noteText && <div className="dw-woven-item-note">{noteText}</div>}
                      </div>
                      <AllTaskSubtasks
                        task={t}
                        viewedDate={selectedDate}
                        onToggleSubtaskDone={onToggleSubtaskDone}
                        onReorderSubtasks={onReorderSubtasks}
                        onCollapse={keepCollapsedCardVisible}
                      />
                      {(!t.done && (canPostpone || onStartFocus)) && (
                        <div className="dw-hover-action-group dw-woven-hover-action is-dual">
                          {onStartFocus && (
                            <button
                              type="button"
                              className="dw-return-pool-btn is-pomo"
                              aria-label={`开始专注：${t.title}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onStartFocus({ taskId: t.id, title: t.title, meta: "全天" });
                              }}
                              {...tip("开始番茄专注", { side: "top" })}
                            >
                              <FocusIcon name="tomato" />
                            </button>
                          )}
                          {canPostpone && (
                            <PostponeDayButton date={t.dateStart} onPostpone={() => onPostponeTask(t)} />
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
                {flexOccurrences.map((occ) => {
                  const tg = getTag(occ.tagId);
                  return (
                    <div
                      key={occ.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => onInspectRecurringRule?.(occ.ruleId)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onInspectRecurringRule?.(occ.ruleId);
                        }
                      }}
                      className={`dw-woven-item has-hover-action${!occ.done ? " has-dual-hover-action" : ""} ev-${getTaskColor(occ.tagId)}${occ.done ? " is-done" : ""}`}
                    >
                      <div className="dw-woven-item-main">
                        <input
                          type="checkbox"
                          className="dw-checkbox"
                          style={{ marginTop: 2 }}
                          checked={occ.done}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => onToggleOccurrenceDone(occ)}
                        />
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className="dw-woven-head">
                            <div className={`dw-woven-item-title${occ.done ? " is-done" : ""}`}>
                              <RecurringIcon />
                              <span>{occ.title}</span>
                            </div>
                            {occ.priority === "P1" && <span className="dw-prio-badge is-p1">P1</span>}
                            {occ.priority === "P2" && <span className="dw-prio-badge is-p2">P2</span>}
                          </div>
                          <div className="dw-woven-item-meta tabular-nums">
                            <span className="dw-woven-meta-time">全天</span>
                            {tg && (
                              <span className="dw-event-micro-chip">
                                <span
                                  className="dw-event-tag-dot"
                                  style={{ background: getTaskDotHex(occ.tagId) }}
                                  aria-hidden="true"
                                />
                                {tg.name}
                              </span>
                            )}
                            <span className="dw-event-micro-chip">重复</span>
                          </div>
                          {occ.note.trim() && <div className="dw-woven-item-note">{occ.note.trim()}</div>}
                          <OccurrenceSubtasks
                            occ={occ}
                            onToggle={onToggleOccurrenceSubtaskDone}
                            onExpand={locateExpandedFlexTask}
                            onCollapse={keepCollapsedCardVisible}
                          />
                        </div>
                      </div>
                      {!occ.done ? (
                        <div className="dw-hover-action-group dw-woven-hover-action is-dual">
                          {onStartFocus && (
                            <button
                              type="button"
                              className="dw-return-pool-btn is-pomo"
                              aria-label={`开始专注：${occ.title}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onStartFocus({ taskId: occ.id, title: occ.title, meta: "全天" });
                              }}
                              {...tip("开始番茄专注", { side: "top" })}
                            >
                              <FocusIcon name="tomato" />
                            </button>
                          )}
                          <button
                            type="button"
                            className="dw-return-pool-btn"
                            aria-label="推迟到明天"
                            onClick={(e) => {
                              e.stopPropagation();
                              onPostponeOccurrence(occ);
                            }}
                            {...tip(
                              occ.occurrenceDate === todayDate
                                ? `推迟到明天（${formatDateShortCn(shiftDate(occ.occurrenceDate, 1))}）`
                                : `推迟一天（${formatDateShortCn(shiftDate(occ.occurrenceDate, 1))}）`,
                              { side: "top" },
                            )}
                          >
                            <PostponeTomorrowIcon />
                          </button>
                          <button
                            type="button"
                            className="dw-return-pool-btn"
                            aria-label="移除当日重复安排"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSkipOccurrence(occ);
                            }}
                            {...tip("移除当日重复安排", { side: "left" })}
                          >
                            <RemoveIcon />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="dw-return-pool-btn dw-woven-hover-action"
                          aria-label="移除当日重复安排"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSkipOccurrence(occ);
                          }}
                          {...tip("移除当日重复安排", { side: "left" })}
                        >
                          <RemoveIcon />
                        </button>
                      )}
                    </div>
                  );
                })}

                {/* Timed items sorted chronologically */}
                {wovenItems.map((item) => {
                  if (item.kind === "task") {
                    const ev = item.task;
                    const tg = getTag(ev.tagId);
                    const subDone = ev.subtasks.filter((s) => s.done).length;
                    const noteText = ev.note.trim();
                    return (
                      <div
                        key={ev.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => onOpenInspector(ev.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onOpenInspector(ev.id);
                          }
                        }}
                        className={`dw-woven-item${!ev.done ? " has-dual-hover-action" : ""} ev-${getTaskColor(ev.tagId)}${ev.done ? " is-done" : ""}${
                          selectedTaskId === ev.id ? " is-selected" : ""
                        }${justWovenTaskId === ev.id ? " is-just-woven" : ""}`}
                        data-locate-task-id={ev.id}
                      >
                        <div className="dw-woven-item-main">
                          <input
                            type="checkbox"
                            className="dw-checkbox"
                            style={{ marginTop: 2 }}
                            checked={ev.done}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => onToggleTaskDone(ev)}
                          />
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div className="dw-woven-head">
                              <div className={`dw-woven-item-title${ev.done ? " is-done" : ""}`}>{ev.title}</div>
                              {ev.priority === "P1" && <span className="dw-prio-badge is-p1">P1</span>}
                              {ev.priority === "P2" && <span className="dw-prio-badge is-p2">P2</span>}
                            </div>
                            <div className="dw-woven-item-meta tabular-nums">
                              <span className="dw-woven-meta-time font-mono">
                                {fmtMinutes(ev.startMin)}–{fmtMinutes(ev.startMin + ev.duration)}
                              </span>
                              {tg && (
                                <span className="dw-event-micro-chip">
                                  <span
                                    className="dw-event-tag-dot"
                                    style={{ background: getTaskDotHex(ev.tagId) }}
                                    aria-hidden="true"
                                  />
                                  {tg.name}
                                </span>
                              )}
                              {ev.subtasks.length > 0 && (
                                <span
                                  className={`dw-event-micro-chip is-mono${subDone === ev.subtasks.length ? " is-complete" : ""}`}
                                >
                                  <SubtaskMiniIcon />
                                  {subDone}/{ev.subtasks.length}
                                </span>
                              )}
                              <span className="dw-event-micro-chip is-mono">{fmtDuration(ev.duration)}</span>
                            </div>
                            {noteText && <div className="dw-woven-item-note">{noteText}</div>}
                          </div>
                        </div>
                        {!ev.done && (
                          <div className="dw-hover-action-group dw-woven-hover-action is-dual">
                            {onStartFocus && (
                              <button
                                type="button"
                                className="dw-return-pool-btn is-pomo"
                                aria-label={`开始专注：${ev.title}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onStartFocus({
                                    taskId: ev.id,
                                    title: ev.title,
                                    meta: `${fmtMinutes(ev.startMin)}–${fmtMinutes(ev.startMin + ev.duration)}`,
                                  });
                                }}
                                {...tip("开始番茄专注", { side: "top" })}
                              >
                                <FocusIcon name="tomato" />
                              </button>
                            )}
                            <PostponeDayButton date={ev.date} onPostpone={() => onPostponeTask(ev)} />
                            <button
                              type="button"
                              className="dw-return-pool-btn"
                              aria-label="移回待安排"
                              onClick={(e) => {
                                e.stopPropagation();
                                onReturnToPool(ev);
                              }}
                              {...tip("移回待安排", { side: "left" })}
                            >
                              <ReturnIcon />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  }
                  const occ = item.occ;
                  const tg = getTag(occ.tagId);
                  const noteText = occ.note.trim();
                  return (
                    <div
                      key={occ.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => onInspectRecurringRule?.(occ.ruleId)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onInspectRecurringRule?.(occ.ruleId);
                        }
                      }}
                      className={`dw-woven-item has-hover-action${!occ.done ? " has-dual-hover-action" : ""} ev-${getTaskColor(occ.tagId)}${occ.done ? " is-done" : ""}`}
                    >
                      <div className="dw-woven-item-main">
                        <input
                          type="checkbox"
                          className="dw-checkbox"
                          style={{ marginTop: 2 }}
                          checked={occ.done}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => onToggleOccurrenceDone(occ)}
                        />
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div className="dw-woven-head">
                            <div className={`dw-woven-item-title${occ.done ? " is-done" : ""}`}>
                              <RecurringIcon />
                              <span>{occ.title}</span>
                            </div>
                            {occ.priority === "P1" && <span className="dw-prio-badge is-p1">P1</span>}
                            {occ.priority === "P2" && <span className="dw-prio-badge is-p2">P2</span>}
                          </div>
                          <div className="dw-woven-item-meta tabular-nums">
                            <span className="dw-woven-meta-time font-mono">
                              {fmtMinutes(item.startMin)}–{fmtMinutes(item.startMin + occ.duration)}
                            </span>
                            {tg && (
                              <span className="dw-event-micro-chip">
                                <span
                                  className="dw-event-tag-dot"
                                  style={{ background: getTaskDotHex(occ.tagId) }}
                                  aria-hidden="true"
                                />
                                {tg.name}
                              </span>
                            )}
                            <span className="dw-event-micro-chip is-mono">{fmtDuration(occ.duration)}</span>
                            {(occ.subtasks?.length ?? 0) > 0 && (() => {
                              const occSubs = occ.subtasks ?? [];
                              const subDone = occSubs.filter((s) => s.done).length;
                              return (
                                <span
                                  className={`dw-event-micro-chip is-mono${subDone === occSubs.length ? " is-complete" : ""}`}
                                >
                                  <SubtaskMiniIcon />
                                  {subDone}/{occSubs.length}
                                </span>
                              );
                            })()}
                          </div>
                          {noteText && <div className="dw-woven-item-note">{noteText}</div>}
                          <OccurrenceSubtasks
                            occ={occ}
                            onToggle={onToggleOccurrenceSubtaskDone}
                            onExpand={locateExpandedFlexTask}
                            onCollapse={keepCollapsedCardVisible}
                          />
                        </div>
                      </div>
                      {!occ.done ? (
                        <div className="dw-hover-action-group dw-woven-hover-action is-dual">
                          {onStartFocus && (
                            <button
                              type="button"
                              className="dw-return-pool-btn is-pomo"
                              aria-label={`开始专注：${occ.title}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onStartFocus({
                                  taskId: occ.id,
                                  title: occ.title,
                                  meta: `${fmtMinutes(item.startMin)}–${fmtMinutes(item.startMin + occ.duration)}`,
                                });
                              }}
                              {...tip("开始番茄专注", { side: "top" })}
                            >
                              <FocusIcon name="tomato" />
                            </button>
                          )}
                          <button
                            type="button"
                            className="dw-return-pool-btn"
                            aria-label="推迟到明天"
                            onClick={(e) => {
                              e.stopPropagation();
                              onPostponeOccurrence(occ);
                            }}
                            {...tip(
                              occ.occurrenceDate === todayDate
                                ? `推迟到明天（${formatDateShortCn(shiftDate(occ.occurrenceDate, 1))}）`
                                : `推迟一天（${formatDateShortCn(shiftDate(occ.occurrenceDate, 1))}）`,
                              { side: "top" },
                            )}
                          >
                            <PostponeTomorrowIcon />
                          </button>
                          <button
                            type="button"
                            className="dw-return-pool-btn"
                            aria-label="移除当日重复安排"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSkipOccurrence(occ);
                            }}
                            {...tip("移除当日重复安排", { side: "left" })}
                          >
                            <RemoveIcon />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="dw-return-pool-btn dw-woven-hover-action"
                          aria-label="移除当日重复安排"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSkipOccurrence(occ);
                          }}
                          {...tip("移除当日重复安排", { side: "left" })}
                        >
                          <RemoveIcon />
                        </button>
                      )}
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </div>
      )}

      {/* MIDDLE PINNED (Day View): Selected Day's Untimed / Multi-Day */}
      {!isMonth && (
        <div className="dw-flex-section">
          <button
            type="button"
            className="dw-section-toggle"
            aria-expanded={!flexCollapsed}
            onClick={() => {
              if (!flexCollapsed && flexListRef.current) {
                scrollPositionsRef.current.flexScrollTop = flexListRef.current.scrollTop;
              }
              setFlexCollapsed((v) => !v);
            }}
          >
            <div className="dw-section-title-group">
              <span className="dw-section-title">全天 / 多日</span>
              <span className="dw-section-count tabular-nums">{totalFlexCount}</span>
            </div>
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              style={{
                color: "var(--w-text-3)",
                transform: flexCollapsed ? "rotate(-90deg)" : "rotate(0deg)",
                transition: "transform 160ms var(--w-ease)",
              }}
              aria-hidden="true"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
            </svg>
          </button>

          {!flexCollapsed && (
            <div
              ref={flexListRef}
              className="dw-flex-list win-scroll"
              onScroll={(e) => {
                scrollPositionsRef.current.flexScrollTop = e.currentTarget.scrollTop;
              }}
            >
              {totalFlexCount === 0 ? (
                <div style={{ fontSize: 12, color: "var(--w-text-3)", padding: "2px 0" }}>
                  当日暂无全天或多日任务
                </div>
              ) : (
                <>
                  {flexTasks.map((t) => {
                    const spanBadge = calcDayProgressLabel(t.dateStart, t.dateEnd, selectedDate);
                    const rangeLabel = formatCompactRange(t.dateStart, t.dateEnd);
                    const tagName = tagMap.get(t.tagId)?.name;
                    const canPostpone = !t.done && t.dateStart === t.dateEnd;
                    const hasHover = !t.done && (canPostpone || Boolean(onStartFocus));
                    const hasDual = !t.done && canPostpone && Boolean(onStartFocus);
                    const subSummary =
                      t.subtasks.length > 0
                        ? `${t.subtasks.filter((s) => s.done).length}/${t.subtasks.length}`
                        : undefined;
                    return (
                      <div
                        key={t.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => onOpenInspector(t.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onOpenInspector(t.id);
                          }
                        }}
                        className={`dw-flex-card${hasHover ? " has-hover-action" : ""}${hasDual ? " has-dual-hover-action" : ""}${selectedTaskId === t.id ? " is-selected" : ""}${justWovenTaskId === t.id ? " is-overdue-carried is-just-woven" : ""}`}
                        data-locate-task-id={t.id}
                        style={{ "--dw-flex-accent": getTaskDotHex(t.tagId) } as CSSProperties}
                        {...taskTip(
                          {
                            title: t.title,
                            period: spanBadge ? `${spanBadge}（${rangeLabel}）` : "全天",
                            priority: t.priority,
                            tagName,
                            subtasks: subSummary,
                            note: t.note,
                            done: t.done,
                          },
                          "right",
                        )}
                      >
                        <div className="dw-flex-card-head">
                          <div className="dw-flex-card-left">
                            <input
                              type="checkbox"
                              className="dw-checkbox"
                              checked={t.done}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => onToggleTaskDone(t)}
                            />
                            <span className={`dw-flex-card-title${t.done ? " is-done" : ""}`}>{t.title}</span>
                            <FocusCount taskId={t.id} />
                          </div>
                          <div className="dw-flex-card-right">
                            {t.priority === "P1" && <span className="dw-prio-badge is-p1">P1</span>}
                            {t.priority === "P2" && <span className="dw-prio-badge is-p2">P2</span>}
                            <span className="dw-meta-inline tabular-nums">{spanBadge ?? "全天"}</span>
                          </div>
                        </div>
                        <AllTaskSubtasks task={t} viewedDate={selectedDate} onQuickScheduleSubtask={onQuickScheduleSubtask}
                          onLocateSubtaskSchedule={onLocateSubtaskSchedule} draggingSubtaskKey={draggingSubtaskKey}
                          onSubtaskPointerDown={onSubtaskPointerDown} shouldSuppressSubtaskClick={shouldSuppressSubtaskClick}
                          onToggleSubtaskDone={onToggleSubtaskDone} onReorderSubtasks={onReorderSubtasks}
                          onExpand={locateExpandedFlexTask} onCollapse={keepCollapsedCardVisible} />
                        {(!t.done && (canPostpone || onStartFocus)) && (
                          <div className="dw-hover-action-group dw-flex-hover-action is-dual">
                            {onStartFocus && (
                              <button
                                type="button"
                                className="dw-return-pool-btn is-pomo"
                                aria-label={`开始专注：${t.title}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onStartFocus({ taskId: t.id, title: t.title, meta: "全天" });
                                }}
                                {...tip("开始番茄专注", { side: "top" })}
                              >
                                <FocusIcon name="tomato" />
                              </button>
                            )}
                            {canPostpone && (
                              <PostponeDayButton date={t.dateStart} onPostpone={() => onPostponeTask(t)} />
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {flexOccurrences.map((occ) => (
                    <div
                      key={occ.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => onInspectRecurringRule?.(occ.ruleId)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onInspectRecurringRule?.(occ.ruleId);
                        }
                      }}
                      className={`dw-flex-card has-hover-action${!occ.done ? " has-dual-hover-action" : ""}`}
                      style={{ "--dw-flex-accent": getTaskDotHex(occ.tagId) } as CSSProperties}
                    >
                      <div className="dw-flex-card-head">
                        <div className="dw-flex-card-left">
                          <input
                            type="checkbox"
                            className="dw-checkbox"
                            checked={occ.done}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => onToggleOccurrenceDone(occ)}
                          />
                          <RecurringIcon />
                          <span className={`dw-flex-card-title${occ.done ? " is-done" : ""}`}>
                            {occ.title}
                          </span>
                          <FocusCount taskId={occ.id} />
                        </div>
                        <div className="dw-flex-card-right">
                          {occ.priority === "P1" && <span className="dw-prio-badge is-p1">P1</span>}
                          {occ.priority === "P2" && <span className="dw-prio-badge is-p2">P2</span>}
                          <span className="dw-meta-inline">全天</span>
                        </div>
                      </div>
                      <OccurrenceSubtasks
                        occ={occ}
                        onToggle={onToggleOccurrenceSubtaskDone}
                        onExpand={locateExpandedFlexTask}
                        onCollapse={keepCollapsedCardVisible}
                      />
                      {!occ.done ? (
                        <div className="dw-hover-action-group dw-flex-hover-action is-dual">
                          {onStartFocus && (
                            <button
                              type="button"
                              className="dw-return-pool-btn is-pomo"
                              aria-label={`开始专注：${occ.title}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onStartFocus({ taskId: occ.id, title: occ.title, meta: "全天" });
                              }}
                              {...tip("开始番茄专注", { side: "top" })}
                            >
                              <FocusIcon name="tomato" />
                            </button>
                          )}
                          <button
                            type="button"
                            className="dw-return-pool-btn"
                            aria-label="推迟到明天"
                            onClick={(e) => {
                              e.stopPropagation();
                              onPostponeOccurrence(occ);
                            }}
                            {...tip(
                              occ.occurrenceDate === todayDate
                                ? `推迟到明天（${formatDateShortCn(shiftDate(occ.occurrenceDate, 1))}）`
                                : `推迟一天（${formatDateShortCn(shiftDate(occ.occurrenceDate, 1))}）`,
                              { side: "top" },
                            )}
                          >
                            <PostponeTomorrowIcon />
                          </button>
                          <button
                            type="button"
                            className="dw-return-pool-btn"
                            aria-label="移除当日重复安排"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSkipOccurrence(occ);
                            }}
                            {...tip("移除当日重复安排", { side: "left" })}
                          >
                            <RemoveIcon />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="dw-return-pool-btn dw-flex-hover-action"
                          aria-label="移除当日重复安排"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSkipOccurrence(occ);
                          }}
                          {...tip("移除当日重复安排", { side: "left" })}
                        >
                          <RemoveIcon />
                        </button>
                      )}
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* BOTTOM SCROLLABLE: Unscheduled Task Pool ("待安排") & Read-Only Upcoming ("未来安排") */}
      <div className="dw-pool-section">
        <div className="dw-pool-head">
          <div className="dw-pool-tabs" role="tablist" aria-label="待安排与未来安排">
            <button
              type="button"
              role="tab"
              aria-selected={bottomTab === "pool"}
              className={`dw-pool-tab${bottomTab === "pool" ? " is-active" : ""}`}
              onClick={() => {
                if (upcomingListRef.current) {
                  scrollPositionsRef.current.upcomingScrollTop = upcomingListRef.current.scrollTop;
                }
                setBottomTab("pool");
              }}
              {...tip(p1PoolCount > 0 ? `待安排（含 ${p1PoolCount} 项 P1）` : "待安排池", { side: "top" })}
            >
              <span>待安排</span>
              <span className="dw-pool-tab-count tabular-nums">{poolItems.length}</span>
              {p1PoolCount > 0 && <span className="dw-pool-p1-dot" aria-hidden="true" />}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={bottomTab === "upcoming"}
              className={`dw-pool-tab${bottomTab === "upcoming" ? " is-active" : ""}`}
              onClick={() => {
                if (poolListRef.current) {
                  scrollPositionsRef.current.poolScrollTop = poolListRef.current.scrollTop;
                }
                setDurPopoverId(null);
                setBottomTab("upcoming");
              }}
              {...tip("今天之后已安排的事项（仅浏览）", { side: "top" })}
            >
              <span>未来安排</span>
              <span className="dw-pool-tab-count tabular-nums">{upcomingItems.length}</span>
            </button>
          </div>
        </div>

        {bottomTab === "pool" ? (
          <>
            <div className="dw-pool-toolbar">
              <div className="dw-pool-seg" role="group" aria-label="待安排筛选">
                <span
                  className="dw-pool-seg-thumb"
                  style={{
                    transform: `translateX(${poolFilter === "all" ? 0 : poolFilter === "P1" ? 100 : 200}%)`,
                  }}
                  aria-hidden="true"
                />
                {(
                  [
                    ["all", "全部"],
                    ["P1", "P1"],
                    ["short", "短时"],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={poolFilter === k}
                    onClick={() => setPoolFilter(k)}
                    className={`dw-pool-seg-btn${poolFilter === k ? " is-active" : ""}`}
                    {...(k === "short" ? tip(`预计耗时 ≤ ${SHORT_TASK_MAX_MINUTES} 分钟`, { side: "top" }) : {})}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="dw-pool-tag-select">
                <FluentSelect
                  compact
                  ariaLabel="按标签筛选待安排"
                  value={effectivePoolTagFilter}
                  options={tagFilterOptions}
                  onChange={setPoolTagFilter}
                />
              </div>
            </div>

            <div
              ref={poolListRef}
              className="dw-pool-list win-scroll"
              role="tabpanel"
              aria-label="待安排列表"
              onScroll={(e) => {
                scrollPositionsRef.current.poolScrollTop = e.currentTarget.scrollTop;
              }}
            >
              {poolItems.length === 0 ? (
                <div className="dw-pool-empty">当前筛选下暂无待安排任务</div>
              ) : (
                poolItems.map((t) => {
                  const showPop = durPopoverId === t.id;
                  const tg = getTag(t.tagId);
                  const subDone = t.subtasks.filter((s) => s.done).length;
                  const noteText = t.note.trim();
                  return (
                    <div
                      key={t.id}
                      role="button"
                      tabIndex={0}
                      onMouseDown={(e) => {
                        if (e.button !== 0) return;
                        if ((e.target as HTMLElement).closest("button, input, .dw-dur-popover")) return;
                        onPoolPointerDown(t, e.clientX, e.clientY);
                      }}
                      onClick={() => {
                        if (shouldSuppressPoolClick()) return;
                        onOpenInspector(t.id);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onOpenInspector(t.id);
                        }
                      }}
                      className={`dw-pool-card${selectedTaskId === t.id ? " is-selected" : ""}${
                        draggingPoolTaskId === t.id ? " is-dragging" : ""
                      }${justWovenTaskId === t.id ? " is-just-woven" : ""}`}
                      data-locate-task-id={t.id}
                    >
                      <div className="dw-pool-card-top">
                        <div className="dw-pool-card-title">{t.title}</div>
                        <button
                          type="button"
                          className="dw-weave-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            onQuickWeaveTask(t);
                          }}
                          {...tip(`排入 ${formatDateShortCn(selectedDate)} 空闲时段`, { side: "left" })}
                        >
                          排入
                        </button>
                      </div>

                      {noteText && <div className="dw-pool-card-note">{noteText}</div>}

                      <div className="dw-pool-card-meta">
                        {tg && (
                          <span className="dw-pool-tag-inline">
                            <span
                              className="dw-section-dot"
                              style={{ background: TAG_COLOR_CSS[tg.color] ?? TAG_COLOR_CSS.blue }}
                              aria-hidden="true"
                            />
                            {tg.name}
                          </span>
                        )}
                        {t.priority === "P1" && <span className="dw-prio-badge is-p1">P1</span>}
                        {t.priority === "P2" && <span className="dw-prio-badge is-p2">P2</span>}
                        {t.subtasks.length > 0 && (
                          <span className={`dw-event-sub-chip${subDone === t.subtasks.length ? " is-complete" : ""}`}>
                            <SubtaskMiniIcon />
                            {subDone}/{t.subtasks.length}
                          </span>
                        )}
                        <FocusCount taskId={t.id} />
                        <button
                          type="button"
                          className="dw-dur-chip"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDurPopoverId((prev) => (prev === t.id ? null : t.id));
                          }}
                          {...tip("修改预计耗时", { side: "top" })}
                        >
                          <ClockIcon />
                          <span className="tabular-nums">{fmtDuration(t.duration)}</span>
                        </button>
                      </div>

                      {showPop && (
                        <div className="dw-dur-popover" onClick={(e) => e.stopPropagation()}>
                          {[15, 30, 45, 60, 90, 120].map((mins) => (
                            <button
                              key={mins}
                              type="button"
                              onClick={() => {
                                onUpdatePoolDuration(t, mins);
                                setDurPopoverId(null);
                              }}
                              className={`dw-dur-opt${t.duration === mins ? " is-active" : ""}`}
                            >
                              {fmtDuration(mins)}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </>
        ) : (
          <div
            ref={upcomingListRef}
            className="dw-pool-list dw-upcoming-list win-scroll"
            role="tabpanel"
            aria-label="未来安排列表"
            onScroll={(e) => {
              scrollPositionsRef.current.upcomingScrollTop = e.currentTarget.scrollTop;
            }}
          >
            {upcomingItems.length === 0 ? (
              <div className="dw-pool-empty">今天之后暂无已安排事项</div>
            ) : (
              upcomingItems.map(({ task: t, targetDate }) => (
                <button
                  key={t.id}
                  type="button"
                  className="dw-upcoming-row"
                  {...taskTip(
                    {
                      title: t.title,
                      schedule: formatUpcomingSchedule(t, todayDate),
                      priority: t.priority,
                      tagName: tagMap.get(t.tagId)?.name,
                      note: t.note,
                    },
                    "right",
                  )}
                  onClick={() => onJumpToUpcomingTask(targetDate, t.id)}
                >
                  <span
                    className="dw-upcoming-dot"
                    style={{ background: getTaskDotHex(t.tagId) }}
                    aria-hidden="true"
                  />
                  {t.priority === "P1" && <span className="dw-prio-badge is-p1">P1</span>}
                  {t.priority === "P2" && <span className="dw-prio-badge is-p2">P2</span>}
                  <span className="dw-upcoming-title">{t.title}</span>
                  <span className="dw-upcoming-when font-mono tabular-nums">
                    {formatUpcomingWhen(t, todayDate)}
                  </span>
                </button>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
