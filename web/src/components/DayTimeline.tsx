import { FormEvent, type MutableRefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { EVENT_COLOR_CSS, resolveTaskColor, resolveTaskDotCss, resolveTimedDuration } from "../types/timeviewer";
import type { AppSettings, Priority, RecurringOccurrence, Subtask, SubtaskSchedule, Tag, Task } from "../types/timeviewer";
import { buildHierarchicalTagSelectOptions, getTagFullPath, getTopLevelTags } from "../utils/tags";
import { subtaskCompletionLabel } from "../utils/subtaskSchedule";
import { ScheduledSubtaskBlock, scheduledChildrenOn } from "./ScheduledSubtaskBlock";
import { FocusCount } from "./FocusHistory";
import {
  calcDayProgressLabel,
  fmtDuration,
  fmtMinutes,
  formatDateLongCn,
  formatDateShortCn,
  getCellWorkState,
  getDateSubtitle,
  isDateInRange,
  shiftDate,
} from "../utils/dateUtils";
import { extractTagFromText } from "../utils/quickCapture";
import {
  computeEdgeAutoScrollDelta,
  computeTimelineDragGeometry,
  layoutOverlappingItems,
  MIN_TIMELINE_BLOCK_HEIGHT,
  snapMinutes,
} from "../utils/timelineLayout";
import { getMaxVisibleSubtasks, selectSubtaskWindow } from "../utils/timelineSubtasks";
import type { IndexedSubtask, SubtaskWindowResult } from "../utils/timelineSubtasks";
import { sortDayAllDayEntries } from "../utils/weekAllDayLayout";
import { useSaveAttempt } from "../utils/useSaveAttempt";
import { copyTextToClipboard } from "../utils/clipboard";
import { formatTaskNotePreview } from "../utils/markdownNote";
import { CopyIcon } from "./CopyIcon";
import { FluentSelect } from "./FluentSelect";
import { noteTip, taskTip, tip } from "./TooltipHost";
import { SortableSubtasks } from "./SortableSubtasks";
import { PostponeDayButton, PostponeTomorrowIcon } from "./PostponeDayButton";
import { FocusIcon, type FocusTarget } from "./FloatingPomodoro";
import { OverdueRollover, type OverdueRolloverProps } from "./OverdueRollover";
import { AllDaySubtaskPopover, type AllDaySubPopoverAnchor } from "./AllDaySubtaskPopover";

const TOTAL_MINS = 24 * 60; // 1440px (1px = 1 minute)

export interface PendingOccReschedule {
  occ: RecurringOccurrence;
  origStartMin: number;
  origDuration: number;
  nextStartMin: number;
  nextDuration: number;
}

interface DayTimelineProps {
  selectedDate: string;
  todayDate: string;
  nowMinutes: number;
  monthEntry?: { waiting: boolean; finish: () => void };
  initialScrollTop?: number | null;
  restoreScroll?: { token: number; scrollTop: number } | null;
  scrollTopGetterRef?: MutableRefObject<(() => number) | null>;
  settings: AppSettings;
  tags: Tag[];
  tasks: Task[];
  subtaskParents: Task[];
  onScheduleSubtask: (task: Task, subtask: Subtask, schedule: SubtaskSchedule | null, successMessage?: string) => Promise<void>;
  occurrences: RecurringOccurrence[];
  selectedTaskId: string | null;
  justWovenTaskId?: string | null;
  overdueTasks: OverdueRolloverProps["tasks"];
  overdueOccupancy: OverdueRolloverProps["occupied"];
  overdueBusy: boolean;
  activeFocusTaskId?: string | null;
  onOverdueAction: OverdueRolloverProps["onAction"];
  pointerDropGhost?: { top: number; height: number; title: string } | null;
  pendingOccReschedule?: PendingOccReschedule | null;
  onSelectDate: (date: string) => void;
  onOpenInspector: (taskId: string) => void;
  onInspectRecurringRule?: (ruleId: string) => void;
  onToggleTaskDone: (task: Task) => void;
  onToggleSubtaskDone: (task: Task, subtaskId: string) => void;
  onReorderSubtasks: (task: Task, subtasks: Task["subtasks"]) => Promise<void>;
  onToggleOccurrenceDone: (occ: RecurringOccurrence) => void;
  onToggleOccurrenceSubtaskDone?: (occ: RecurringOccurrence, subtaskId: string) => void;
  onPostponeOccurrence: (occ: RecurringOccurrence) => void;
  onPostponeTask: (task: Task) => void;
  onSkipOccurrence: (occ: RecurringOccurrence) => void;
  onReturnToPool: (task: Task) => void;
  onMoveOrResizeTask: (task: Task, nextStartMin: number, nextDuration: number) => void;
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
  onStartFocus?: (target: FocusTarget) => void;
  onQuickScheduleSubtask?: (task: Task, subtask: Subtask) => void;
  onLocateSubtaskSchedule?: (task: Task, subtask: Subtask) => void;
  draggingSubtaskKey?: string | null;
  onSubtaskPointerDown?: (
    task: Task,
    subtask: Subtask,
    clientX: number,
    clientY: number,
    pointerId: number,
  ) => void;
  shouldSuppressSubtaskClick?: () => boolean;
  allDayDropActive?: boolean;
}

interface DragInteraction {
  kind: "move" | "resize-top" | "resize-bottom";
  entityKind: "task" | "occ" | "subtask";
  entityId: string;
  startY: number;
  startScrollTop: number;
  origStart: number;
  origDur: number;
  curStart: number;
  curDur: number;
  moved: boolean;
}

interface SelectCreateInteraction {
  date: string;
  startY: number;
  anchorX: number;
  anchorMin: number;
  anchorStep: number;
  curStart: number;
  curEnd: number;
  moved: boolean;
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
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" style={{ flexShrink: 0, color: "var(--w-text-2)" }} aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" d="M17 2l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3" />
  </svg>
);

const SubtaskIcon = () => (
  <svg width="11.5" height="11.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <rect x="3" y="3" width="18" height="18" rx="3.5" />
    <path strokeLinecap="round" strokeLinejoin="round" d="M8 12l2.5 2.5L16 9" />
  </svg>
);

const NoteIcon = () => (
  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ flexShrink: 0 }} aria-hidden="true">
    <path strokeLinecap="round" d="M4 7h16M4 12h16M4 17h11" />
  </svg>
);

const MiniCheckIcon = () => (
  <svg width="8" height="8" viewBox="0 0 12 12" fill="none" aria-hidden="true">
    <path d="M2.2 6.2L4.8 8.8L9.8 3.4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const ChevronDownIcon = () => (
  <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" style={{ flexShrink: 0, opacity: 0.72 }} aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" d="M4.25 6.25L8 10l3.75-3.75" />
  </svg>
);

function getDurClass(height: number): string {
  if (height <= 35) return "is-dur-30";
  if (height < 55) return "is-dur-45";
  if (height < 70) return "is-dur-60";
  if (height < 85) return "is-dur-75";
  if (height < 110) return "is-dur-90";
  return "is-dur-120";
}

export function DayTimeline({
  selectedDate,
  todayDate,
  nowMinutes,
  monthEntry,
  initialScrollTop = null,
  restoreScroll = null,
  scrollTopGetterRef,
  settings,
  tags,
  tasks,
  subtaskParents,
  onScheduleSubtask,
  occurrences,
  selectedTaskId,
  justWovenTaskId,
  overdueTasks,
  overdueOccupancy,
  overdueBusy,
  activeFocusTaskId,
  onOverdueAction,
  pointerDropGhost,
  pendingOccReschedule,
  onSelectDate,
  onOpenInspector,
  onInspectRecurringRule,
  onToggleTaskDone,
  onToggleSubtaskDone,
  onReorderSubtasks,
  onToggleOccurrenceDone,
  onToggleOccurrenceSubtaskDone,
  onPostponeOccurrence,
  onPostponeTask,
  onSkipOccurrence,
  onReturnToPool,
  onMoveOrResizeTask,
  onRequestRescheduleOccurrence,
  onInlineCreateTask,
  onLocateTodayToast,
  onStartFocus,
  onQuickScheduleSubtask,
  onLocateSubtaskSchedule,
  draggingSubtaskKey = null,
  onSubtaskPointerDown,
  shouldSuppressSubtaskClick,
  allDayDropActive = false,
}: DayTimelineProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const inlineInputRef = useRef<HTMLInputElement>(null);
  const subPopoverRef = useRef<HTMLDivElement>(null);
  const didInitialScrollRef = useRef(false);
  const lastAppliedRestoreTokenRef = useRef<number | null>(null);
  const batchTimersRef = useRef<Record<string, number>>({});
  const copiedNoteTimerRef = useRef<number | null>(null);

  const [copiedNoteKey, setCopiedNoteKey] = useState<string | null>(null);
  const [dragState, setDragState] = useState<DragInteraction | null>(null);
  const [selectState, setSelectState] = useState<SelectCreateInteraction | null>(null);
  const dragStateRef = useRef<DragInteraction | null>(null);
  dragStateRef.current = dragState;
  const selectStateRef = useRef<SelectCreateInteraction | null>(null);
  selectStateRef.current = selectState;
  const pointerSnapshotRef = useRef<{ clientX: number; clientY: number; altKey: boolean }>({
    clientX: 0,
    clientY: 0,
    altKey: false,
  });

  const startDragInteraction = useCallback(
    (
      kind: DragInteraction["kind"],
      entityKind: DragInteraction["entityKind"],
      entityId: string,
      clientX: number,
      clientY: number,
      origStart: number,
      origDur: number,
      altKey = false,
    ) => {
      const next: DragInteraction = {
        kind,
        entityKind,
        entityId,
        startY: clientY,
        startScrollTop: scrollRef.current?.scrollTop ?? 0,
        origStart,
        origDur,
        curStart: origStart,
        curDur: origDur,
        moved: false,
      };
      pointerSnapshotRef.current = { clientX, clientY, altKey };
      dragStateRef.current = next;
      setDragState(next);
    },
    [],
  );
  const [inlineRange, setInlineRange] = useState<{ date: string; startMin: number; duration: number; anchorX: number } | null>(null);
  const [inlineTitle, setInlineTitle] = useState("");
  const [inlineTagId, setInlineTagId] = useState<string>("");
  const [inlinePriority, setInlinePriority] = useState<Priority>("");
  const [pinnedBatchStart, setPinnedBatchStart] = useState<Record<string, number>>({});
  const [subPopover, setSubPopover] = useState<{
    kind: "task" | "occ";
    id: string;
    rect: { left: number; top: number; bottom: number; width: number; height: number };
  } | null>(null);
  const [subPopoverCoords, setSubPopoverCoords] = useState<{ left: number; top: number } | null>(null);
  const [allDayExpanded, setAllDayExpanded] = useState(false);
  const [allDaySubPopover, setAllDaySubPopover] = useState<AllDaySubPopoverAnchor | null>(null);
  const { pending, saving, save } = useSaveAttempt();
  const scheduleWrites = useRef(new Set<string>());
  const changeSchedule = useCallback(async (task: Task, subtask: Subtask, next: SubtaskSchedule | null, successMessage?: string) => {
    const key = JSON.stringify([task.id, subtask.id]);
    if (scheduleWrites.current.has(key) || subtask.done) return;
    scheduleWrites.current.add(key);
    try {
      await onScheduleSubtask(task, subtask, next, successMessage);
    } catch (error) {
      onLocateTodayToast(`子任务安排未保存：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      scheduleWrites.current.delete(key);
    }
  }, [onScheduleSubtask, onLocateTodayToast]);
  const dropGhost = pointerDropGhost;

  // Clear batch auto-advance timers on unmount
  useEffect(() => {
    const timers = batchTimersRef.current;
    return () => {
      Object.values(timers).forEach((id) => window.clearTimeout(id));
      if (copiedNoteTimerRef.current) window.clearTimeout(copiedNoteTimerRef.current);
    };
  }, []);

  const handleCopyNote = useCallback(
    async (copyKey: string, text: string) => {
      const ok = await copyTextToClipboard(text);
      if (ok) {
        setCopiedNoteKey(copyKey);
        if (copiedNoteTimerRef.current) window.clearTimeout(copiedNoteTimerRef.current);
        copiedNoteTimerRef.current = window.setTimeout(() => {
          setCopiedNoteKey((cur) => (cur === copyKey ? null : cur));
        }, 1800);
        onLocateTodayToast("已复制备注");
      } else {
        onLocateTodayToast("复制失败，请稍后重试", true);
      }
    },
    [onLocateTodayToast],
  );

  const renderNoteCopyBtn = (copyKey: string, noteText: string) => {
    const copied = copiedNoteKey === copyKey;
    return (
      <button
        type="button"
        className={`dw-note-copy-btn${copied ? " is-copied" : ""}`}
        aria-label={copied ? "已复制备注" : "复制备注"}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          void handleCopyNote(copyKey, noteText);
        }}
        {...tip(copied ? "已复制备注" : "复制备注", { side: "top" })}
      >
        <CopyIcon copied={copied} size={11} />
      </button>
    );
  };

  const renderCompactNoteBadge = (copyKey: string, noteText: string) => {
    const copied = copiedNoteKey === copyKey;
    return (
      <button
        type="button"
        className={`dw-note-badge-compact${copied ? " is-copied" : ""}`}
        aria-label={copied ? "已复制备注" : "复制备注"}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          void handleCopyNote(copyKey, noteText);
        }}
        {...noteTip(noteText, copied ? "已复制备注" : "点击复制备注")}
      >
        <span className="dw-note-badge-note-ico" aria-hidden="true">
          <NoteIcon />
        </span>
        <span className="dw-note-badge-copy-ico" aria-hidden="true">
          <CopyIcon copied={copied} size={10.5} />
        </span>
      </button>
    );
  };

  // Close subtask popovers when switching date or starting drag/select
  useEffect(() => {
    setSubPopover(null);
    setAllDaySubPopover(null);
  }, [selectedDate]);

  useEffect(() => {
    if (dragState?.moved || selectState?.moved) {
      setSubPopover(null);
      setAllDaySubPopover(null);
    }
  }, [dragState?.moved, selectState?.moved]);

  // Dismiss subtask popover on outside click or Escape
  useEffect(() => {
    if (!subPopover) return;
    function onPointerDown(e: PointerEvent) {
      const target = e.target as HTMLElement | null;
      if (target?.closest(".dw-sub-popover, .dw-sub-popover-trigger")) return;
      setSubPopover(null);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (subPopoverRef.current?.querySelector(".dw-sortable-subtask-row[data-dragging]")) return;
        e.preventDefault();
        e.stopPropagation();
        setSubPopover(null);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [subPopover]);

  const activeSubPopoverEntity = useMemo(() => {
    if (!subPopover) return null;
    if (subPopover.kind === "task") {
      const task = tasks.find((t) => t.id === subPopover.id) ?? null;
      return task ? { kind: "task" as const, task } : null;
    }
    const occ = occurrences.find((o) => o.id === subPopover.id) ?? null;
    return occ ? { kind: "occ" as const, occ } : null;
  }, [subPopover, tasks, occurrences]);

  useLayoutEffect(() => {
    if (!subPopover || !activeSubPopoverEntity || !subPopoverRef.current) {
      setSubPopoverCoords(null);
      return;
    }
    const el = subPopoverRef.current;
    const pw = el.offsetWidth;
    const ph = el.offsetHeight;
    const r = subPopover.rect;
    const left = Math.round(Math.max(12, Math.min(window.innerWidth - pw - 12, r.left + r.width / 2 - pw / 2)));
    let top = Math.round(r.bottom + 8);
    if (top + ph > window.innerHeight - 12) {
      top = Math.round(Math.max(12, r.top - ph - 8));
    }
    setSubPopoverCoords({ left, top });
  }, [subPopover, activeSubPopoverEntity]);

  const handleOpenSubPopover = useCallback(
    (id: string, anchorEl: HTMLElement, kind: "task" | "occ" = "task") => {
      setSubPopover((prev) => {
        if (prev?.kind === kind && prev?.id === id) return null;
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

  const handleOccCardSubtaskToggle = useCallback(
    (occ: RecurringOccurrence, subtaskId: string, displayHeight: number) => {
      const occSubs = occ.subtasks ?? [];
      const maxSubs = getMaxVisibleSubtasks(displayHeight, formatTaskNotePreview(occ.note).length > 0);
      const currentPinned = pinnedBatchStart[occ.id];
      const prevWin = selectSubtaskWindow(occSubs, maxSubs, currentPinned);
      const prevStart = prevWin.batchStart;

      const nextSubtasks = occSubs.map((s) => (s.id === subtaskId ? { ...s, done: !s.done } : s));
      const curBatch = nextSubtasks.slice(prevStart, prevStart + maxSubs);
      const curBatchAllDone = curBatch.length > 0 && curBatch.every((s) => s.done);
      const hasOtherUndone = nextSubtasks.some(
        (s, idx) => !s.done && (idx < prevStart || idx >= prevStart + maxSubs),
      );

      if (batchTimersRef.current[occ.id] !== undefined) {
        window.clearTimeout(batchTimersRef.current[occ.id]);
        delete batchTimersRef.current[occ.id];
      }

      if (maxSubs > 0 && curBatchAllDone && hasOtherUndone) {
        setPinnedBatchStart((prev) => ({ ...prev, [occ.id]: prevStart }));
        batchTimersRef.current[occ.id] = window.setTimeout(() => {
          delete batchTimersRef.current[occ.id];
          setPinnedBatchStart((prev) => {
            if (prev[occ.id] === undefined) return prev;
            const next = { ...prev };
            delete next[occ.id];
            return next;
          });
        }, 650);
      } else if (currentPinned !== undefined) {
        setPinnedBatchStart((prev) => {
          if (prev[occ.id] === undefined) return prev;
          const next = { ...prev };
          delete next[occ.id];
          return next;
        });
      }

      onToggleOccurrenceSubtaskDone?.(occ, subtaskId);
    },
    [onToggleOccurrenceSubtaskDone, pinnedBatchStart],
  );

  const handleCardSubtaskToggle = useCallback(
    (ev: Task, subtaskId: string, displayHeight: number) => {
      const maxSubs = getMaxVisibleSubtasks(displayHeight, formatTaskNotePreview(ev.note).length > 0);
      const currentPinned = pinnedBatchStart[ev.id];
      const prevWin = selectSubtaskWindow(ev.subtasks, maxSubs, currentPinned);
      const prevStart = prevWin.batchStart;

      const nextSubtasks = ev.subtasks.map((s) => (s.id === subtaskId ? { ...s, done: !s.done } : s));
      const curBatch = nextSubtasks.slice(prevStart, prevStart + maxSubs);
      const curBatchAllDone = curBatch.length > 0 && curBatch.every((s) => s.done);
      const hasOtherUndone = nextSubtasks.some(
        (s, idx) => !s.done && (idx < prevStart || idx >= prevStart + maxSubs),
      );

      if (batchTimersRef.current[ev.id] !== undefined) {
        window.clearTimeout(batchTimersRef.current[ev.id]);
        delete batchTimersRef.current[ev.id];
      }

      if (maxSubs > 0 && curBatchAllDone && hasOtherUndone) {
        setPinnedBatchStart((prev) => ({ ...prev, [ev.id]: prevStart }));
        batchTimersRef.current[ev.id] = window.setTimeout(() => {
          delete batchTimersRef.current[ev.id];
          setPinnedBatchStart((prev) => {
            if (prev[ev.id] === undefined) return prev;
            const next = { ...prev };
            delete next[ev.id];
            return next;
          });
        }, 650);
      } else if (currentPinned !== undefined) {
        setPinnedBatchStart((prev) => {
          if (prev[ev.id] === undefined) return prev;
          const next = { ...prev };
          delete next[ev.id];
          return next;
        });
      }

      onToggleSubtaskDone(ev, subtaskId);
    },
    [onToggleSubtaskDone, pinnedBatchStart],
  );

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

  const dayTasks = useMemo(
    () => tasks.filter((t) => t.mode === "timeline" && t.date === selectedDate),
    [tasks, selectedDate],
  );
  const dayOccs = useMemo(
    () => occurrences.filter((o) => o.mode === "timeline" && o.occurrenceDate === selectedDate),
    [occurrences, selectedDate],
  );
  const dayChildren = useMemo(() => scheduledChildrenOn(subtaskParents, selectedDate), [subtaskParents, selectedDate]);
  const dayFlexTasks = useMemo(
    () => tasks.filter((t) => t.mode === "flex" && isDateInRange(selectedDate, t.dateStart, t.dateEnd)),
    [tasks, selectedDate],
  );
  const dayFlexOccs = useMemo(
    () => occurrences.filter((o) => o.mode === "flex" && o.occurrenceDate === selectedDate),
    [occurrences, selectedDate],
  );
  const dayAllDayItems = useMemo(
    () =>
      sortDayAllDayEntries([
        ...dayFlexTasks.map((task) => ({ kind: "task" as const, id: task.id, task })),
        ...dayFlexOccs.map((occ) => ({ kind: "occ" as const, id: occ.id, occ })),
      ]),
    [dayFlexTasks, dayFlexOccs],
  );
  const totalAllDayCount = dayAllDayItems.length;
  const visibleAllDayItems = allDayExpanded ? dayAllDayItems : dayAllDayItems.slice(0, 4);
  const hiddenAllDayCount = Math.max(0, totalAllDayCount - visibleAllDayItems.length);

  // Auto-expand top all-day strip when locating/highlighting an all-day item beyond the collapsed 4-item window
  useEffect(() => {
    if (!justWovenTaskId || allDayExpanded) return;
    const idx = dayAllDayItems.findIndex((item) => item.id === justWovenTaskId);
    if (idx >= 4) setAllDayExpanded(true);
  }, [justWovenTaskId, dayAllDayItems, allDayExpanded]);

  const handleOpenAllDaySubPopover = useCallback(
    (id: string, anchorEl: HTMLElement, kind: "task" | "occ") => {
      setSubPopover(null);
      setAllDaySubPopover((prev) => {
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

  const activeAllDaySubTask = useMemo(
    () => (allDaySubPopover?.kind === "task" ? tasks.find((t) => t.id === allDaySubPopover.id) ?? null : null),
    [allDaySubPopover, tasks],
  );
  const activeAllDaySubOcc = useMemo(
    () => (allDaySubPopover?.kind === "occ" ? occurrences.find((o) => o.id === allDaySubPopover.id) ?? null : null),
    [allDaySubPopover, occurrences],
  );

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
    if (monthEntry || initialScrollTop === null || initialScrollTop === undefined || !scrollRef.current) return;
    scrollRef.current.scrollTop = initialScrollTop;
    didInitialScrollRef.current = true;
    // Restore initial scroll position synchronously on mount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    if (!restoreScroll || !scrollRef.current) return;
    if (restoreScroll.token === lastAppliedRestoreTokenRef.current) return;
    lastAppliedRestoreTokenRef.current = restoreScroll.token;
    if (monthEntry) return;
    didInitialScrollRef.current = true;
    scrollRef.current.scrollTop = restoreScroll.scrollTop;
  }, [restoreScroll, monthEntry]);

  useEffect(() => {
    if (didInitialScrollRef.current || !scrollRef.current || monthEntry?.waiting) return;
    didInitialScrollRef.current = true;
    const hasLocatedTarget = Boolean(
      justWovenTaskId && (
        dayTasks.some((t) => t.id === justWovenTaskId) ||
        dayChildren.some((c) => c.id === justWovenTaskId) ||
        dayOccs.some((o) => o.id === justWovenTaskId)
      ),
    );
    if (hasLocatedTarget) {
      monthEntry?.finish();
      return;
    }
    const firstStart = monthEntry
      ? Math.min(...dayTasks.map((task) => task.startMin), ...dayOccs.map((occ) => occ.startMin ?? 9 * 60 + 30), ...dayChildren.map((item) => item.schedule.startMin))
      : Infinity;
    const timeFallback = nowMinutes >= 8 * 60 && nowMinutes <= 22 * 60 ? Math.max(0, nowMinutes - 140) : 8 * 60 - 20;
    scrollRef.current.scrollTop = Number.isFinite(firstStart) ? Math.max(0, firstStart - 120) : timeFallback;
    monthEntry?.finish();
  }, [dayTasks, dayOccs, dayChildren, monthEntry, nowMinutes, justWovenTaskId]);

  // Auto-scroll to newly created, scheduled or located blocks (centered in viewport).
  useEffect(() => {
    if (!justWovenTaskId || !scrollRef.current) return;
    const taskHit = dayTasks.find((t) => t.id === justWovenTaskId);
    const childHit = !taskHit ? dayChildren.find((c) => c.id === justWovenTaskId) : undefined;
    const occHit = !taskHit && !childHit ? dayOccs.find((o) => o.id === justWovenTaskId) : undefined;
    const targetStart = taskHit?.startMin ?? childHit?.schedule.startMin ?? occHit?.startMin ?? undefined;
    if (targetStart === undefined) return;
    const targetDur = taskHit?.duration ?? childHit?.schedule.duration ?? occHit?.duration ?? 60;
    const scrollEl = scrollRef.current;
    const viewH = scrollEl.clientHeight;
    const centerY = targetStart + Math.min(Math.max(targetDur, 24), 120) / 2;
    const maxScrollTop = Math.max(0, scrollEl.scrollHeight - viewH);
    const desiredTop = viewH > 0
      ? Math.min(maxScrollTop, Math.max(0, centerY - viewH / 2))
      : Math.max(0, targetStart - 120);
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    scrollEl.scrollTo({
      top: desiredTop,
      behavior: reducedMotion ? "auto" : "smooth",
    });
  }, [justWovenTaskId, dayTasks, dayChildren, dayOccs]);

  useEffect(() => {
    if (inlineRange) {
      window.setTimeout(() => inlineInputRef.current?.focus(), 20);
    }
  }, [inlineRange]);

  // Dismiss empty inline-create popover when clicking outside (or on an existing event block)
  useEffect(() => {
    if (!inlineRange) return;
    function onPointerDown(e: PointerEvent) {
      if (pending.current || inlineTitle.trim()) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest(".dw-inline-create, .dw-fselect-menu")) return;
      if (target?.closest(".dw-timeline-grid") && !target?.closest(".dw-event-block")) return;
      setInlineRange(null);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [inlineRange, inlineTitle, pending]);

  const interactionDepsRef = useRef({
    snapStep: settings.snapStep,
    tags,
    tasks,
    dayOccs,
    dayChildren,
    changeSchedule,
    onOpenInspector,
    onInspectRecurringRule,
    onMoveOrResizeTask,
    onRequestRescheduleOccurrence,
  });
  interactionDepsRef.current = {
    snapStep: settings.snapStep,
    tags,
    tasks,
    dayOccs,
    dayChildren,
    changeSchedule,
    onOpenInspector,
    onInspectRecurringRule,
    onMoveOrResizeTask,
    onRequestRescheduleOccurrence,
  };

  const isDragOrSelectActive = dragState !== null || selectState !== null;

  // Global mousemove / mouseup / scroll / rAF auto-scroll / Escape listeners for drag, resize & select-create
  useEffect(() => {
    if (!isDragOrSelectActive) return;

    function dragAt(st: DragInteraction, clientY: number, altKey: boolean): DragInteraction {
      const scrollTop = scrollRef.current?.scrollTop ?? st.startScrollTop;
      const step = altKey ? 5 : interactionDepsRef.current.snapStep;
      const geo = computeTimelineDragGeometry(st, clientY, scrollTop, step, TOTAL_MINS);
      if (geo.moved === st.moved && geo.curStart === st.curStart && geo.curDur === st.curDur) {
        return st;
      }
      return { ...st, curStart: geo.curStart, curDur: geo.curDur, moved: geo.moved };
    }

    function selectAt(
      st: SelectCreateInteraction,
      clientX: number,
      clientY: number,
      altKey: boolean,
    ): SelectCreateInteraction {
      const dy = clientY - st.startY;
      if (!st.moved && Math.abs(dy) <= 6) return st;
      const grid = gridRef.current;
      if (!grid) return st;
      const step = altKey ? 5 : interactionDepsRef.current.snapStep;
      const rect = grid.getBoundingClientRect();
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
      const nextAnchorX = Math.max(0, Math.min(rect.width, clientX - rect.left));
      if (st.moved && st.curStart === s && st.curEnd === en && Math.abs(st.anchorX - nextAnchorX) < 1) {
        return st;
      }
      return {
        ...st,
        anchorX: nextAnchorX,
        curStart: s,
        curEnd: en,
        moved: true,
      };
    }

    function syncFromCurrentPointer() {
      const ptr = pointerSnapshotRef.current;
      const curSelect = selectStateRef.current;
      if (curSelect) {
        const next = selectAt(curSelect, ptr.clientX, ptr.clientY, ptr.altKey);
        if (next !== curSelect) {
          selectStateRef.current = next;
          setSelectState(next);
        }
        return;
      }
      const curDrag = dragStateRef.current;
      if (curDrag) {
        const next = dragAt(curDrag, ptr.clientY, ptr.altKey);
        if (next !== curDrag) {
          dragStateRef.current = next;
          setDragState(next);
        }
      }
    }

    function canDragScrollInDirection(st: DragInteraction, delta: number, clientY: number, rect: DOMRect, scrollTop: number): boolean {
      if (delta > 0) {
        if (st.kind === "resize-bottom" && st.curStart + st.curDur >= TOTAL_MINS) return false;
        if (st.kind === "move" && st.curStart + st.origDur >= TOTAL_MINS) return false;
        if (st.kind === "resize-top" && st.curStart >= st.origStart + st.origDur - 15) return false;
        return clientY >= st.startY - 2 || scrollTop > st.startScrollTop || clientY >= rect.bottom - 16;
      }
      if (delta < 0) {
        if (st.kind === "resize-top" && st.curStart <= 0) return false;
        if (st.kind === "move" && st.curStart <= 0) return false;
        if (st.kind === "resize-bottom" && st.curDur <= 15) return false;
        return clientY <= st.startY + 2 || scrollTop < st.startScrollTop || clientY <= rect.top + 16;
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

      const ptr = pointerSnapshotRef.current;
      const rect = scrollEl.getBoundingClientRect();
      const delta = computeEdgeAutoScrollDelta(ptr.clientY, rect.top, rect.bottom);
      if (delta === 0) return;

      if (curDrag && !canDragScrollInDirection(curDrag, delta, ptr.clientY, rect, scrollEl.scrollTop)) {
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

    function handleMouseMove(e: MouseEvent) {
      pointerSnapshotRef.current = { clientX: e.clientX, clientY: e.clientY, altKey: e.altKey };
      syncFromCurrentPointer();
    }

    function handleContainerScroll() {
      syncFromCurrentPointer();
    }

    function handleMouseUp(e: MouseEvent) {
      pointerSnapshotRef.current = { clientX: e.clientX, clientY: e.clientY, altKey: e.altKey };
      const deps = interactionDepsRef.current;
      const curSelect = selectStateRef.current;
      if (curSelect) {
        const st = selectAt(curSelect, e.clientX, e.clientY, e.altKey);
        selectStateRef.current = null;
        setSelectState(null);
        if (st.moved) {
          setInlineRange({
            date: st.date,
            startMin: st.curStart,
            duration: Math.max(15, st.curEnd - st.curStart),
            anchorX: st.anchorX,
          });
          setInlineTitle("");
          setInlineTagId(getTopLevelTags(deps.tags)[0]?.id ?? deps.tags[0]?.id ?? "");
          setInlinePriority("");
        }
        return;
      }

      const curDrag = dragStateRef.current;
      if (curDrag) {
        const st = dragAt(curDrag, e.clientY, e.altKey);
        dragStateRef.current = null;
        setDragState(null);
        if (st.entityKind === "subtask") {
          const item = deps.dayChildren.find((child) => child.id === st.entityId);
          if (!st.moved) {
            if (item) deps.onOpenInspector(item.task.id);
          } else if (item && !item.subtask.done && (st.origStart !== st.curStart || st.origDur !== st.curDur)) {
            void deps.changeSchedule(item.task, item.subtask, { date: item.schedule.date, startMin: st.curStart, duration: st.curDur });
          }
          return;
        }
        if (!st.moved) {
          if (st.entityKind === "task") {
            deps.onOpenInspector(st.entityId);
          } else {
            const occ = deps.dayOccs.find((o) => o.id === st.entityId);
            if (occ) deps.onInspectRecurringRule?.(occ.ruleId);
          }
        } else if (st.entityKind === "task") {
          const task = deps.tasks.find((t) => t.id === st.entityId);
          if (task && (task.startMin !== st.curStart || task.duration !== st.curDur)) {
            deps.onMoveOrResizeTask(task, st.curStart, st.curDur);
          }
        } else {
          const occ = deps.dayOccs.find((o) => o.id === st.entityId);
          if (occ && (st.origStart !== st.curStart || st.origDur !== st.curDur)) {
            deps.onRequestRescheduleOccurrence(occ, st.origStart, st.origDur, st.curStart, st.curDur);
          }
        }
      }
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        dragStateRef.current = null;
        selectStateRef.current = null;
        setDragState(null);
        setSelectState(null);
      }
    }

    const scrollEl = scrollRef.current;
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    window.addEventListener("keydown", handleKeyDown);
    scrollEl?.addEventListener("scroll", handleContainerScroll, { passive: true });
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      window.removeEventListener("keydown", handleKeyDown);
      scrollEl?.removeEventListener("scroll", handleContainerScroll);
    };
  }, [isDragOrSelectActive]);

  const inlineResolvedTagId = useMemo(() => {
    const parsed = extractTagFromText(inlineTitle, tags).tagId;
    if (parsed) return parsed;
    return tags.some((tg) => tg.id === inlineTagId) ? inlineTagId : "";
  }, [inlineTitle, inlineTagId, tags]);

  const inlineResolvedPriority: Priority = useMemo(() => {
    if (/#P1(?=\s|$)/i.test(inlineTitle)) return "P1";
    if (/#P2(?=\s|$)/i.test(inlineTitle)) return "P2";
    return inlinePriority;
  }, [inlineTitle, inlinePriority]);

  const activeGhost = useMemo(() => {
    if (selectState && selectState.moved && selectState.date === selectedDate) {
      const dur = Math.max(15, selectState.curEnd - selectState.curStart);
      return {
        kind: "select" as const,
        top: selectState.curStart,
        height: dur,
        label: "松手新建安排",
        timeRange: `${fmtMinutes(selectState.curStart)}–${fmtMinutes(selectState.curEnd)}`,
        right: fmtDuration(dur),
        colorClass: "",
        priority: "" as Priority,
      };
    }
    if (inlineRange && inlineRange.date === selectedDate) {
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
        right: fmtDuration(inlineRange.duration),
        colorClass: inlineResolvedTagId ? `ev-${getColorClass(inlineResolvedTagId)}` : "",
        priority: inlineResolvedPriority,
      };
    }
    if (dropGhost) {
      return {
        kind: "drop" as const,
        top: dropGhost.top,
        height: dropGhost.height,
        label: dropGhost.title,
        timeRange: `${fmtMinutes(dropGhost.top)}–${fmtMinutes(dropGhost.top + dropGhost.height)}`,
        right: fmtDuration(dropGhost.height),
        colorClass: "",
        priority: "" as Priority,
      };
    }
    return null;
  }, [selectState, inlineRange, inlineTitle, inlineResolvedTagId, inlineResolvedPriority, tags, dropGhost, selectedDate]);

  // Compute combined overlap layout (including live dragged, pending reschedule, AND active select/drop ghost!)
  const layoutMap = useMemo(() => {
    const spans = [
      ...dayTasks.map((t) => {
        const live = dragState && dragState.entityKind === "task" && dragState.entityId === t.id && dragState.moved;
        return {
          id: t.id,
          startMin: live ? dragState.curStart : t.startMin,
          duration: live ? dragState.curDur : t.duration,
        };
      }),
      ...dayOccs.map((o) => {
        const live = dragState && dragState.entityKind === "occ" && dragState.entityId === o.id && dragState.moved;
        const pendingMatch = pendingOccReschedule && pendingOccReschedule.occ.id === o.id;
        return {
          id: o.id,
          startMin: live
            ? dragState.curStart
            : pendingMatch
              ? pendingOccReschedule.nextStartMin
              : (o.startMin ?? 9 * 60 + 30),
          duration: live
            ? dragState.curDur
            : pendingMatch
              ? pendingOccReschedule.nextDuration
              : o.duration,
        };
      }),
      ...dayChildren.map(({ id, schedule }) => {
        const live = dragState?.entityKind === "subtask" && dragState.entityId === id && dragState.moved;
        return { id, startMin: live ? dragState.curStart : schedule.startMin, duration: live ? dragState.curDur : schedule.duration };
      }),
      ...(activeGhost
        ? [{ id: "__ghost__", startMin: activeGhost.top, duration: activeGhost.height }]
        : []),
    ];
    return layoutOverlappingItems(spans);
  }, [dayTasks, dayOccs, dayChildren, dragState, pendingOccReschedule, activeGhost]);

  const totalCount = dayTasks.length + dayOccs.length + dayChildren.length;
  const doneCount =
    dayTasks.filter((t) => t.done).length +
    dayOccs.filter((o) => o.done).length +
    dayChildren.filter((c) => c.subtask.done).length;
  const progressRatio = totalCount > 0 ? doneCount / totalCount : 0;
  const workState = getCellWorkState(selectedDate);
  const isToday = selectedDate === todayDate;

  function handleGridMouseDown(e: React.MouseEvent) {
    if (!settings.enableDragCreate || e.button !== 0) return;
    if (pending.current || (inlineRange && inlineTitle.trim())) return;
    if ((e.target as HTMLElement).closest(".dw-event-block, .dw-inline-create")) return;
    if (!gridRef.current) return;
    setInlineRange(null);
    const rect = gridRef.current.getBoundingClientRect();
    const relY = Math.max(0, Math.min(TOTAL_MINS, e.clientY - rect.top));
    const step = e.altKey ? 5 : settings.snapStep;
    const anchor = Math.max(0, Math.min(TOTAL_MINS - 15, Math.floor(relY / step) * step));
    const anchorStep = Math.max(15, step);
    const nextSelect: SelectCreateInteraction = {
      date: selectedDate,
      startY: e.clientY,
      anchorX: Math.max(0, Math.min(rect.width, e.clientX - rect.left)),
      anchorMin: anchor,
      anchorStep,
      curStart: anchor,
      curEnd: Math.min(TOTAL_MINS, anchor + anchorStep),
      moved: false,
    };
    pointerSnapshotRef.current = { clientX: e.clientX, clientY: e.clientY, altKey: e.altKey };
    selectStateRef.current = nextSelect;
    setSelectState(nextSelect);
  }

  function handleGridDoubleClick(e: React.MouseEvent) {
    if (pending.current || (inlineRange && inlineTitle.trim())) return;
    if ((e.target as HTMLElement).closest(".dw-event-block, .dw-inline-create")) return;
    if (!gridRef.current) return;
    const rect = gridRef.current.getBoundingClientRect();
    const relY = Math.max(0, Math.min(TOTAL_MINS, e.clientY - rect.top));
    const dur = resolveTimedDuration(settings.defaultDuration);
    const startMin = Math.max(0, Math.min(TOTAL_MINS - dur, snapMinutes(relY, settings.snapStep)));
    setInlineRange({
      date: selectedDate,
      startMin,
      duration: dur,
      anchorX: Math.max(0, Math.min(rect.width, e.clientX - rect.left)),
    });
    setInlineTitle("");
    setInlineTagId(getTopLevelTags(tags)[0]?.id ?? tags[0]?.id ?? "");
    setInlinePriority("");
  }

  async function handleInlineSubmit(e: FormEvent) {
    e.preventDefault();
    if (!inlineRange || pending.current) return;
    const raw = inlineTitle.trim();
    if (!raw) {
      inlineInputRef.current?.focus();
      return;
    }
    const { tagId, cleaned } = extractTagFromText(raw, tags);
    const titleWithoutPrio = cleaned
      .replace(/#P[123](?=\s|$)/gi, " ")
      .replace(/\s{2,}/g, " ")
      .trim();
    const { date, startMin, duration } = inlineRange;
    const resolvedTag = tagId || (tags.some((tg) => tg.id === inlineTagId) ? inlineTagId : "");
    const resolvedPrio: Priority = /#P1(?=\s|$)/i.test(raw)
      ? "P1"
      : /#P2(?=\s|$)/i.test(raw)
        ? "P2"
        : inlinePriority;
    if (!(await save(() => onInlineCreateTask(titleWithoutPrio || raw, resolvedTag, resolvedPrio, date, startMin, duration)))) return;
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

  function locateToday() {
    didInitialScrollRef.current = true;
    monthEntry?.finish();
    onSelectDate(todayDate);
    if (scrollRef.current) {
      scrollRef.current.scrollTo({ top: Math.max(0, nowMinutes - 140), behavior: "smooth" });
    }
    onLocateTodayToast(`已定位到今日 ${fmtMinutes(nowMinutes)}`);
  }

  const ghostPos = activeGhost ? (layoutMap.get("__ghost__") ?? { col: 0, totalCols: 1 }) : null;
  const ghostWidthPct = ghostPos ? 100 / ghostPos.totalCols : 100;
  const ghostLeftPct = ghostPos ? ghostPos.col * ghostWidthPct : 0;

  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
      {/* Day Header */}
      <div className="dw-canvas-header dw-day-header">
        <div className="dw-canvas-header-left">
          <div className="dw-canvas-heading">
            <h2 className="dw-canvas-title tabular-nums">{formatDateLongCn(selectedDate)}</h2>
            <span className="dw-canvas-sub">{getDateSubtitle(selectedDate, settings.showLunar)}</span>
            {workState === "rest" && <span className="dw-holiday-chip is-rest">休</span>}
            {workState === "work" && <span className="dw-holiday-chip is-work">班</span>}
          </div>

          <div
            className="dw-progress-box"
            {...tip(totalCount > 0 ? `当日已完成 ${doneCount} / ${totalCount} 项安排` : "当日暂无定时安排", { side: "bottom" })}
          >
            <span>当日进度</span>
            <div className="dw-progress-track">
              <div className="dw-progress-fill" style={{ transform: `scaleX(${progressRatio})` }} />
            </div>
            <span className="dw-progress-val tabular-nums">
              {totalCount > 0 ? `${doneCount}/${totalCount}` : "暂无安排"}
            </span>
          </div>
        </div>

        <div className="dw-step-group">
          <OverdueRollover selectedDate={selectedDate} today={todayDate} now={nowMinutes} snapStep={settings.snapStep}
            tasks={overdueTasks} occupied={overdueOccupancy} busy={overdueBusy} tags={tags}
            activeFocusTaskId={activeFocusTaskId}
            onAction={onOverdueAction} onToday={locateToday} />
          <button
            type="button"
            className="dw-step-icon-btn"
            onClick={() => onSelectDate(shiftDate(selectedDate, -1))}
            aria-label="前一天"
            {...tip("前一天", { side: "bottom" })}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 18l-6-6 6-6" />
            </svg>
          </button>
          <button
            type="button"
            className="dw-step-icon-btn"
            onClick={() => onSelectDate(shiftDate(selectedDate, 1))}
            aria-label="后一天"
            {...tip("后一天", { side: "bottom" })}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 18l6-6-6-6" />
            </svg>
          </button>
        </div>
      </div>

      {/* Pinned Top All-Day / Multi-Day Strip (Unified with Week View Collapse/Expand, No + Button) */}
      <div
        className={`dw-day-allday-bar${totalAllDayCount === 0 ? " is-empty" : ""}${allDayDropActive ? " is-drop-over" : ""}`}
        data-allday-drop={selectedDate}
      >
        <div className="dw-day-allday-gutter">
          <span className="dw-allday-gutter-label">全天</span>
          {totalAllDayCount > 0 && (
            <span className="dw-allday-gutter-count tabular-nums">{totalAllDayCount}</span>
          )}
          {totalAllDayCount > 4 && (
            <button
              type="button"
              className={`dw-week-allday-expand-btn${allDayExpanded ? " is-open" : ""}`}
              aria-expanded={allDayExpanded}
              aria-label={allDayExpanded ? "收起全天任务" : "展开全部全天任务"}
              onClick={() => setAllDayExpanded((v) => !v)}
              {...tip(allDayExpanded ? "收起全天任务" : "展开全部全天任务", { side: "right" })}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
              </svg>
            </button>
          )}
        </div>

        <div className="dw-day-allday-body">
          {totalAllDayCount === 0 ? (
            <div className="dw-day-allday-empty-row">
              <span>当日暂无全天或多日任务 · 可将左侧待安排拖放至此</span>
            </div>
          ) : (
            <>
              <div className="dw-day-allday-grid win-scroll">
                {visibleAllDayItems.map((entry) => {
                  if (entry.kind === "task") {
                    const t = entry.task;
                    const spanBadge = calcDayProgressLabel(t.dateStart, t.dateEnd, selectedDate);
                    const compactSpan = spanBadge ? spanBadge.replace(/^第\s*|\s+/g, "") : null;
                    const tg = getTag(t.tagId);
                    const canPostpone = !t.done && t.dateStart === t.dateEnd;
                    const hasHover = !t.done && (canPostpone || Boolean(onStartFocus));
                    const hasDual = !t.done && canPostpone && Boolean(onStartFocus);
                    const subDone = t.subtasks.filter((s) => s.done).length;
                    const allSubDone = t.subtasks.length > 0 && subDone === t.subtasks.length;
                    const isPopOpen = allDaySubPopover?.kind === "task" && allDaySubPopover.id === t.id;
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
                        className={`dw-allday-chip ev-${getColorClass(t.tagId)}${hasHover ? " has-hover-action" : ""}${hasDual ? " has-dual-hover-action" : ""}${t.done ? " is-done" : ""}${selectedTaskId === t.id ? " is-selected" : ""}${justWovenTaskId === t.id ? " is-overdue-carried is-just-woven" : ""}`}
                        data-locate-task-id={t.id}
                        {...taskTip(
                          {
                            title: t.title,
                            period: spanBadge ?? "全天",
                            priority: t.priority,
                            tagName: getTagFullPath(tags, tg) || undefined,
                            subtasks: t.subtasks.length > 0 ? `${subDone}/${t.subtasks.length}` : undefined,
                            note: t.note,
                            done: t.done,
                          },
                          "bottom",
                        )}
                      >
                        <input
                          type="checkbox"
                          className="dw-checkbox"
                          checked={t.done}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => onToggleTaskDone(t)}
                        />
                        <span className="dw-allday-chip-title">{t.title}</span>
                        <div className="dw-allday-chip-meta">
                          {t.priority === "P1" && <span className="dw-prio-badge is-p1">P1</span>}
                          {t.priority === "P2" && <span className="dw-prio-badge is-p2">P2</span>}
                          <FocusCount taskId={t.id} />
                          {compactSpan && <span className="dw-allday-span-tag tabular-nums">{compactSpan}</span>}
                          {t.subtasks.length > 0 && (
                            <button
                              type="button"
                              className={`dw-allday-sub-btn dw-sub-popover-trigger${allSubDone ? " is-complete" : ""}${isPopOpen ? " is-open" : ""}`}
                              aria-expanded={isPopOpen}
                              aria-label={`${t.title} 子任务（${subDone}/${t.subtasks.length}）`}
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenAllDaySubPopover(t.id, e.currentTarget, "task");
                              }}
                              {...tip("查看子任务（支持排序与拖入时间轴）", { side: "top" })}
                            >
                              <span className="tabular-nums">{subDone}/{t.subtasks.length}</span>
                              <ChevronDownIcon />
                            </button>
                          )}
                        </div>
                        {hasHover && (
                          <div className={`dw-hover-action-group dw-allday-hover-action${hasDual ? " is-dual" : ""}`}>
                            {onStartFocus && (
                              <button
                                type="button"
                                className="dw-return-pool-btn is-pomo"
                                aria-label={`开始专注：${t.title}`}
                                onMouseDown={(e) => e.stopPropagation()}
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
                  }

                  const occ = entry.occ;
                  const tg = getTag(occ.tagId);
                  const occSubs = occ.subtasks ?? [];
                  const subDone = occSubs.filter((s) => s.done).length;
                  const allSubDone = occSubs.length > 0 && subDone === occSubs.length;
                  const isPopOpen = allDaySubPopover?.kind === "occ" && allDaySubPopover.id === occ.id;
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
                      className={`dw-allday-chip ev-${getColorClass(occ.tagId)} has-hover-action${!occ.done ? " has-dual-hover-action" : ""}${occ.done ? " is-done" : ""}`}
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
                      <input
                        type="checkbox"
                        className="dw-checkbox"
                        checked={occ.done}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => onToggleOccurrenceDone(occ)}
                      />
                      <span className="dw-allday-chip-title">
                        <RecurringIcon />
                        <span>{occ.title}</span>
                      </span>
                      <div className="dw-allday-chip-meta">
                        {occ.priority === "P1" && <span className="dw-prio-badge is-p1">P1</span>}
                        {occ.priority === "P2" && <span className="dw-prio-badge is-p2">P2</span>}
                        <FocusCount taskId={occ.id} />
                        {occSubs.length > 0 && (
                          <button
                            type="button"
                            className={`dw-allday-sub-btn dw-sub-popover-trigger${allSubDone ? " is-complete" : ""}${isPopOpen ? " is-open" : ""}`}
                            aria-expanded={isPopOpen}
                            aria-label={`${occ.title} 子任务（${subDone}/${occSubs.length}）`}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleOpenAllDaySubPopover(occ.id, e.currentTarget, "occ");
                            }}
                            {...tip("查看子任务", { side: "top" })}
                          >
                            <span className="tabular-nums">{subDone}/{occSubs.length}</span>
                            <ChevronDownIcon />
                          </button>
                        )}
                      </div>
                      {!occ.done ? (
                        <div className="dw-hover-action-group dw-allday-hover-action is-dual">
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
                            {...tip("移除当日重复安排", { side: "top" })}
                          >
                            <RemoveIcon />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="dw-return-pool-btn dw-allday-hover-action"
                          aria-label="移除当日重复安排"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSkipOccurrence(occ);
                          }}
                          {...tip("移除当日重复安排", { side: "top" })}
                        >
                          <RemoveIcon />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              {!allDayExpanded && hiddenAllDayCount > 0 && (
                <div className="dw-day-allday-more-row">
                  <button
                    type="button"
                    className="dw-week-allday-more-btn"
                    onClick={() => setAllDayExpanded(true)}
                  >
                    +{hiddenAllDayCount} 更多
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* 00:00 - 24:00 60px/hour Timeline Scroll Container */}
      <div
        ref={scrollRef}
        className="dw-timeline-scroll win-scroll"
        onScroll={() => {
          if (subPopover) setSubPopover(null);
        }}
      >
        <div className="dw-timeline-inner">
          {/* Crisp Vermilion Current Time Indicator */}
          <div
            className="dw-now-line"
            style={{ top: `${nowMinutes}px`, opacity: isToday ? 1 : 0.28 }}
            aria-hidden="true"
          >
            <div className="dw-now-pill tabular-nums">{fmtMinutes(nowMinutes)}</div>
            <div className="dw-now-bar" />
          </div>

          {/* Hour Labels with Anti-Overlap Fade Whenever Intersecting Current Time Pill */}
          <div className="dw-hour-labels">
            {Array.from({ length: 25 }, (_, h) => {
              const y = h * 60;
              const hiddenByNow = Math.abs(y - nowMinutes) < 22;
              return (
                <div
                  key={h}
                  className={`dw-hour-label tabular-nums${hiddenByNow ? " is-hidden-by-now" : ""}`}
                  style={{ top: `${y}px` }}
                >
                  {String(h).padStart(2, "0")}:00
                </div>
              );
            })}
          </div>

          {/* Interactive Timeline Grid */}
          <div
            ref={gridRef}
            className={`dw-timeline-grid${selectState?.moved ? " is-selecting" : ""}`}
            onMouseDown={handleGridMouseDown}
            onDoubleClick={handleGridDoubleClick}
          >
            {/* Hour & Half-Hour Lines (Hide Lines Intersecting Current Time Bar) */}
            {Array.from({ length: 25 }, (_, h) => {
              const hourY = h * 60;
              const halfY = hourY + 30;
              const hourHiddenByNow = Math.abs(hourY - nowMinutes) <= 4;
              const halfHiddenByNow = Math.abs(halfY - nowMinutes) <= 4;
              return (
                <div key={h}>
                  <div
                    className={`dw-grid-line-hour${hourHiddenByNow ? " is-hidden-by-now" : ""}`}
                    style={{ top: `${hourY}px` }}
                  />
                  {h < 24 && (
                    <div
                      className={`dw-grid-line-half${halfHiddenByNow ? " is-hidden-by-now" : ""}`}
                      style={{ top: `${halfY}px` }}
                    />
                  )}
                </div>
              );
            })}

            {/* Dashed Drag / Select / Inline Preview Ghost (side-by-side non-overlapping column) */}
            {activeGhost && (
              <div
                className={`dw-grid-ghost${activeGhost.height < 42 ? " is-compact" : ""}${
                  activeGhost.colorClass ? ` ${activeGhost.colorClass}` : ""
                }${activeGhost.kind === "select" ? " is-selecting" : ""}`}
                style={{
                  top: `${activeGhost.top}px`,
                  height: `${Math.max(MIN_TIMELINE_BLOCK_HEIGHT, activeGhost.height)}px`,
                  left: `calc(${ghostLeftPct}% + 4px)`,
                  width: `calc(${ghostWidthPct}% - 10px)`,
                }}
              >
                <span className="dw-grid-ghost-left">
                  <span className="dw-grid-ghost-title">{activeGhost.label}</span>
                  {activeGhost.priority === "P1" && <span className="dw-prio-badge is-p1">P1</span>}
                  {activeGhost.priority === "P2" && <span className="dw-prio-badge is-p2">P2</span>}
                </span>
                <span className="dw-grid-ghost-time font-mono tabular-nums">
                  {activeGhost.timeRange} · {activeGhost.right}
                </span>
                {activeGhost.kind === "select" && (
                  <div
                    className={`dw-resize-tip tabular-nums${
                      activeGhost.top + activeGhost.height > 22 * 60 ? " is-above" : ""
                    }`}
                  >
                    {activeGhost.timeRange} · {activeGhost.right}
                  </div>
                )}
              </div>
            )}

            {/* Events Layer */}
            <div className="dw-events-layer">
              {totalCount === 0 && (
                <div className="dw-timeline-empty">
                  <div className="dw-timeline-empty-card">
                    {formatDateShortCn(selectedDate)} 暂无日程安排，可拖入左侧待安排任务或双击空白处新建
                  </div>
                </div>
              )}

              {/* Regular Tasks */}
              {dayTasks.map((ev) => {
                const isDragging =
                  dragState?.entityKind === "task" && dragState.entityId === ev.id && dragState.moved;
                const startMin = isDragging ? dragState.curStart : ev.startMin;
                const duration = isDragging ? dragState.curDur : ev.duration;
                const height = Math.max(MIN_TIMELINE_BLOCK_HEIGHT, duration);
                const compact = height <= 35;
                const spacious = height >= 76;
                const durCls = getDurClass(height);
                const pos = layoutMap.get(ev.id) ?? { col: 0, totalCols: 1 };
                const widthPct = 100 / pos.totalCols;
                const leftPct = pos.col * widthPct;
                const tg = getTag(ev.tagId);
                const tagHex = resolveTaskDotCss(tg);
                const subDone = ev.subtasks.filter((s) => s.done).length;
                const allSubDone = ev.subtasks.length > 0 && subDone === ev.subtasks.length;
                const firstUndoneIdx = ev.subtasks.findIndex((s) => !s.done);
                const firstUndone = firstUndoneIdx >= 0 ? ev.subtasks[firstUndoneIdx] : null;
                const cueIdx = firstUndoneIdx >= 0 ? firstUndoneIdx : 0;
                const cueSub = ev.subtasks.length > 0 ? ev.subtasks[cueIdx] : null;
                const rawNote = ev.note.trim();
                const noteText = formatTaskNotePreview(ev.note);
                const hasSubs = ev.subtasks.length > 0;
                const hasNote = noteText.length > 0;
                const maxSubs = getMaxVisibleSubtasks(height, hasNote);
                const subWin: SubtaskWindowResult = selectSubtaskWindow(
                  ev.subtasks,
                  maxSubs,
                  pinnedBatchStart[ev.id],
                );
                const scrollElForHud = scrollRef.current;
                const hudAbove =
                  startMin + duration > 22 * 60 ||
                  Boolean(
                    isDragging &&
                      scrollElForHud &&
                      startMin + duration > scrollElForHud.scrollTop + scrollElForHud.clientHeight - 36,
                  );
                const timeRangeStr = `${fmtMinutes(startMin)}–${fmtMinutes(startMin + duration)}`;
                const isPopOpen = subPopover?.kind === "task" && subPopover.id === ev.id;
                const subTipAttrs = hasSubs
                  ? tip(`子任务 ${subDone}/${ev.subtasks.length}`, {
                      sub: firstUndone ? `${firstUndoneIdx + 1}. ${firstUndone.text}` : "全部已完成",
                      side: "top",
                    })
                  : {};
                const narrowNoteCollapsed = hasNote && (height < 55 || hasSubs);

                const renderSubItem = (sub: IndexedSubtask) => (
                  <div key={sub.id} className={`dw-sub-item${sub.done ? " is-done" : ""}`} data-dw-tip="">
                    <button
                      type="button"
                      className={`dw-sub-check-btn${sub.done ? " is-checked" : ""}`}
                      aria-label={`${sub.done ? "取消完成" : "完成"}第 ${sub.stepNum} 步：${sub.text}`}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleCardSubtaskToggle(ev, sub.id, height);
                      }}
                    >
                      {sub.done && <MiniCheckIcon />}
                    </button>
                    <span className="dw-sub-step-num tabular-nums">{sub.stepNum}.</span>
                    <span className="dw-sub-text">{sub.text}</span>
                    {sub.done && subtaskCompletionLabel(sub, selectedDate) && (
                      <span className="dw-timeline-child-stamp">{subtaskCompletionLabel(sub, selectedDate)}</span>
                    )}
                  </div>
                );

                const renderMoreBtn = () => {
                  if (subWin.hiddenTotal <= 0) return null;
                  const hasUndone = subWin.hiddenUndone > 0;
                  return (
                    <button
                      type="button"
                      className={`dw-sub-more-btn dw-sub-popover-trigger${hasUndone ? " has-undone" : ""}${
                        isPopOpen ? " is-open" : ""
                      }`}
                      aria-label={`展开全部 ${ev.subtasks.length} 步子任务`}
                      aria-expanded={isPopOpen}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenSubPopover(ev.id, e.currentTarget);
                      }}
                      {...subTipAttrs}
                    >
                      <ChevronDownIcon />
                    </button>
                  );
                };

                const renderSubStackRow = (sub: IndexedSubtask, idx: number, totalShown: number) => {
                  if (idx === totalShown - 1 && subWin.hiddenTotal > 0) {
                    return (
                      <div key={sub.id} className="dw-sub-row-wrap">
                        {renderSubItem(sub)}
                        {renderMoreBtn()}
                      </div>
                    );
                  }
                  return renderSubItem(sub);
                };

                const renderSubChip = () => {
                  if (!hasSubs) return null;
                  return (
                    <button
                      type="button"
                      className={`dw-event-micro-chip is-mono is-clickable dw-sub-popover-trigger${
                        allSubDone ? " is-complete" : ""
                      }${isPopOpen ? " is-open" : ""}`}
                      aria-label={`展开子任务清单（${subDone}/${ev.subtasks.length}）`}
                      aria-expanded={isPopOpen}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenSubPopover(ev.id, e.currentTarget);
                      }}
                      {...subTipAttrs}
                    >
                      <SubtaskIcon />
                      <span>
                        {subDone}/{ev.subtasks.length}
                      </span>
                      <ChevronDownIcon />
                    </button>
                  );
                };

                const advCls = subWin.isAdvancing ? " is-advancing" : "";

                return (
                  <div
                    key={ev.id}
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onOpenInspector(ev.id);
                      }
                    }}
                    onMouseDown={(e) => {
                      if (e.button !== 0) return;
                      if ((e.target as HTMLElement).closest("input, button, .dw-resize-top, .dw-resize-bottom")) {
                        return;
                      }
                      e.stopPropagation();
                      startDragInteraction("move", "task", ev.id, e.clientX, e.clientY, ev.startMin, ev.duration, e.altKey);
                    }}
                    className={`dw-event-block ev-${getColorClass(ev.tagId)} ${durCls}${compact ? " is-compact" : ""}${
                      spacious ? " is-spacious" : ""
                    }${ev.done ? " is-done" : ""}${selectedTaskId === ev.id ? " is-selected" : ""}${
                      justWovenTaskId === ev.id ? " is-just-woven" : ""
                    }`}
                    data-locate-task-id={ev.id}
                    style={{
                      top: `${startMin}px`,
                      height: `${height}px`,
                      left: `calc(${leftPct}% + 4px)`,
                      width: `calc(${widthPct}% - 10px)`,
                    }}
                    {...taskTip(
                      {
                        title: ev.title,
                        schedule: `${timeRangeStr}（${fmtDuration(duration)}）`,
                        priority: ev.priority,
                        tagName: getTagFullPath(tags, tg) || undefined,
                        subtasks: ev.subtasks.length > 0 ? `${subDone}/${ev.subtasks.length}` : undefined,
                        note: ev.note,
                        done: ev.done,
                      },
                      "top",
                    )}
                  >
                    <div
                      className="dw-resize-top"
                      onMouseDown={(e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        startDragInteraction("resize-top", "task", ev.id, e.clientX, e.clientY, ev.startMin, ev.duration, e.altKey);
                      }}
                    />

                    <div className="dw-event-inner">
                      {/* ROW 1: Compact Single Header (Wide puts Tag + Subtask Chip + Time on Row 1 to free vertical room) */}
                      <div className="dw-event-head">
                        <div className="dw-event-left">
                          <input
                            type="checkbox"
                            className="dw-checkbox"
                            checked={ev.done}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => onToggleTaskDone(ev)}
                          />
                          <div className={`dw-event-title${ev.done ? " is-done" : ""}`}>{ev.title}</div>
                          {ev.priority === "P1" && <span className="dw-prio-badge is-p1">P1</span>}
                          {ev.priority === "P2" && <span className="dw-prio-badge is-p2">P2</span>}
                          <FocusCount taskId={ev.id} />
                          {compact && cueSub && (
                            <button
                              type="button"
                              className="dw-event-inline-cue dw-event-wide-cue dw-sub-popover-trigger"
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenSubPopover(ev.id, e.currentTarget);
                              }}
                              {...subTipAttrs}
                            >
                              <span className="dw-event-inline-cue-num tabular-nums">{cueIdx + 1}.</span>
                              <span className={`dw-event-inline-cue-text${cueSub.done ? " is-done" : ""}`}>
                                {cueSub.text}
                              </span>
                            </button>
                          )}
                        </div>

                        <div className="dw-event-wide-meta">
                          {tg && (
                            <span className="dw-event-micro-chip">
                              <span className="dw-event-tag-dot" style={{ background: tagHex }} aria-hidden="true" />
                              <span className="dw-event-tag-name">{tg.name}</span>
                            </span>
                          )}
                          {renderSubChip()}
                          {compact && hasNote && renderCompactNoteBadge(ev.id, rawNote)}
                          <span className="dw-event-head-time font-mono tabular-nums">
                            {timeRangeStr}
                            {height >= 60 && <span className="dw-event-head-dur"> · {fmtDuration(duration)}</span>}
                          </span>
                        </div>

                        {compact && (
                          <div className="dw-event-narrow-head-right">
                            {renderSubChip()}
                            {hasNote && renderCompactNoteBadge(ev.id, rawNote)}
                            <span className="dw-event-head-time font-mono tabular-nums">{timeRangeStr}</span>
                          </div>
                        )}
                      </div>

                      {/* Narrow Container Fallback Meta Row (< 330px, >= 45m) */}
                      {!compact && (
                        <div className="dw-event-narrow-meta">
                          <span className="dw-event-head-time font-mono tabular-nums">{timeRangeStr}</span>
                          {tg && (
                            <span className="dw-event-micro-chip">
                              <span className="dw-event-tag-dot" style={{ background: tagHex }} aria-hidden="true" />
                              <span className="dw-event-tag-name">{tg.name}</span>
                            </span>
                          )}
                          {renderSubChip()}
                          {narrowNoteCollapsed && renderCompactNoteBadge(ev.id, rawNote)}
                        </div>
                      )}

                      {/* BODY: Adaptive Numbered Subtasks + Three-Bars Note (45m–120m+) */}
                      {!compact && (hasSubs || hasNote) && (
                        <div
                          className="dw-event-body"
                          style={height >= 70 && height < 85 && hasSubs && hasNote ? { gap: 1 } : undefined}
                        >
                          {height < 55 ? (
                            hasSubs && hasNote ? (
                              <div className={`dw-event-combo-row${advCls}`}>
                                {subWin.visible[0] && renderSubItem(subWin.visible[0])}
                                {renderMoreBtn()}
                                <span className="dw-event-combo-sep is-hide-narrow" aria-hidden="true" />
                                <div className="dw-event-combo-note is-hide-narrow" {...noteTip(rawNote)}>
                                  <span className="dw-note-icon-lead" aria-label="备注">
                                    <NoteIcon />
                                  </span>
                                  <span className="dw-note-text">{noteText}</span>
                                  {renderNoteCopyBtn(ev.id, rawNote)}
                                </div>
                              </div>
                            ) : hasSubs ? (
                              <div
                                className={`dw-event-sub-inline-row${subWin.visible.length === 1 ? " is-single" : ""}${advCls}`}
                              >
                                {subWin.visible.map((s) => renderSubItem(s))}
                                {renderMoreBtn()}
                              </div>
                            ) : (
                              <div className="dw-event-note-strip" {...noteTip(rawNote)}>
                                <span className="dw-note-icon-lead" aria-label="备注">
                                  <NoteIcon />
                                </span>
                                <span className="dw-note-text">{noteText}</span>
                                {renderNoteCopyBtn(ev.id, rawNote)}
                              </div>
                            )
                          ) : height < 70 ? (
                            hasSubs && hasNote ? (
                              <>
                                <div
                                  className={`dw-event-sub-inline-row${subWin.visible.length === 1 ? " is-single" : ""}${advCls}`}
                                >
                                  {subWin.visible.map((s) => renderSubItem(s))}
                                  {renderMoreBtn()}
                                </div>
                                <div className="dw-event-note-strip has-top-sep" {...noteTip(rawNote)}>
                                  <span className="dw-note-icon-lead" aria-label="备注">
                                    <NoteIcon />
                                  </span>
                                  <span className="dw-note-text">{noteText}</span>
                                  {renderNoteCopyBtn(ev.id, rawNote)}
                                </div>
                              </>
                            ) : hasSubs ? (
                              <div className={`dw-event-sub-stack${advCls}`}>
                                {subWin.visible.map((s, idx) => renderSubStackRow(s, idx, subWin.visible.length))}
                              </div>
                            ) : (
                              <div className="dw-event-note-strip is-box" {...noteTip(rawNote)}>
                                <span className="dw-note-icon-lead" aria-label="备注">
                                  <NoteIcon />
                                </span>
                                <span className="dw-note-text is-clamp-2">{noteText}</span>
                                {renderNoteCopyBtn(ev.id, rawNote)}
                              </div>
                            )
                          ) : height < 85 ? (
                            hasSubs && hasNote ? (
                              <>
                                <div className={`dw-event-sub-stack${advCls}`} style={{ gap: 1 }}>
                                  {subWin.visible.map((s, idx) => renderSubStackRow(s, idx, subWin.visible.length))}
                                </div>
                                <div className="dw-event-note-strip has-top-sep" {...noteTip(rawNote)}>
                                  <span className="dw-note-icon-lead" aria-label="备注">
                                    <NoteIcon />
                                  </span>
                                  <span className="dw-note-text">{noteText}</span>
                                  {renderNoteCopyBtn(ev.id, rawNote)}
                                </div>
                              </>
                            ) : hasSubs ? (
                              <div className={`dw-event-sub-stack${advCls}`}>
                                {subWin.visible.map((s, idx) => renderSubStackRow(s, idx, subWin.visible.length))}
                              </div>
                            ) : (
                              <div className="dw-event-note-strip is-box" {...noteTip(rawNote)}>
                                <span className="dw-note-icon-lead" aria-label="备注">
                                  <NoteIcon />
                                </span>
                                <span className="dw-note-text is-clamp-2">{noteText}</span>
                                {renderNoteCopyBtn(ev.id, rawNote)}
                              </div>
                            )
                          ) : height < 110 ? (
                            <>
                              {hasSubs && (
                                <div className={`dw-event-sub-stack${advCls}`}>
                                  {subWin.visible.map((s, idx) => renderSubStackRow(s, idx, subWin.visible.length))}
                                </div>
                              )}
                              {hasNote && (
                                <div
                                  className={`dw-event-note-strip${hasSubs ? " has-top-sep" : " is-box"}`}
                                  {...noteTip(rawNote)}
                                >
                                  <span className="dw-note-icon-lead" aria-label="备注">
                                    <NoteIcon />
                                  </span>
                                  <span className={`dw-note-text${hasSubs ? "" : " is-clamp-3"}`}>{noteText}</span>
                                  {renderNoteCopyBtn(ev.id, rawNote)}
                                </div>
                              )}
                            </>
                          ) : (
                            <>
                              {hasSubs && (
                                <div className={`dw-event-sub-stack${advCls}`}>
                                  {subWin.visible.map((s, idx) => renderSubStackRow(s, idx, subWin.visible.length))}
                                </div>
                              )}
                              {hasNote && (
                                <div
                                  className="dw-event-note-strip is-box"
                                  style={hasSubs ? { marginTop: 1 } : undefined}
                                  {...noteTip(rawNote)}
                                >
                                  <span className="dw-note-icon-lead" aria-label="备注">
                                    <NoteIcon />
                                  </span>
                                  <span className="dw-note-text is-clamp-2">{noteText}</span>
                                  {renderNoteCopyBtn(ev.id, rawNote)}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>

                    {!ev.done && (
                      <div className="dw-hover-action-group dw-event-hover-action is-dual">
                        {onStartFocus && (
                          <button
                            type="button"
                            className="dw-return-pool-btn is-pomo"
                            aria-label={`开始专注：${ev.title}`}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              onStartFocus({ taskId: ev.id, title: ev.title, meta: timeRangeStr });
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
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onReturnToPool(ev);
                          }}
                          {...tip("移回待安排", { side: "top" })}
                        >
                          <ReturnIcon />
                        </button>
                      </div>
                    )}

                    {isDragging && (
                      <div className={`dw-resize-tip tabular-nums${hudAbove ? " is-above" : ""}`}>
                        {timeRangeStr} · {fmtDuration(duration)}
                      </div>
                    )}

                    <div
                      className="dw-resize-bottom"
                      onMouseDown={(e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        startDragInteraction("resize-bottom", "task", ev.id, e.clientX, e.clientY, ev.startMin, ev.duration, e.altKey);
                      }}
                    />
                  </div>
                );
              })}

              {dayChildren.map((item) => {
                const live = dragState?.entityKind === "subtask" && dragState.entityId === item.id && dragState.moved;
                const { col = 0, totalCols = 1 } = layoutMap.get(item.id) ?? {};
                const { startMin, duration } = item.schedule;
                const parentColor = getColorClass(item.task.tagId);
                const parentTag = tagMap.get(item.task.tagId);
                return (
                  <ScheduledSubtaskBlock
                    key={item.id}
                    item={item}
                    color={parentColor}
                    tagHex={EVENT_COLOR_CSS[parentColor]}
                    tagName={parentTag?.name}
                    selected={selectedTaskId === item.task.id}
                    justWoven={justWovenTaskId === item.id}
                    dragging={!!live}
                    startMin={live ? dragState.curStart : startMin}
                    duration={live ? dragState.curDur : duration}
                    style={{ left: `calc(${col * 100 / totalCols}% + 4px)`, width: `calc(${100 / totalCols}% - 10px)` }}
                    onGesture={(kind, e) => {
                      if (e.button !== 0) return;
                      e.stopPropagation();
                      startDragInteraction(kind, "subtask", item.id, e.clientX, e.clientY, startMin, duration, e.altKey);
                    }}
                    onOpenParent={() => onOpenInspector(item.task.id)}
                    onToggle={() => onToggleSubtaskDone(item.task, item.subtask.id)}
                    onPostpone={() => {
                      const date = shiftDate(item.schedule.date, 1);
                      if (date > item.task.dateEnd) {
                        onLocateTodayToast("次日超出父任务的日期范围，无法推迟这条子任务");
                        return;
                      }
                      void changeSchedule(item.task, item.subtask, { ...item.schedule, date },
                        `已将「${item.subtask.text}」推迟至 ${formatDateShortCn(date)}`);
                    }}
                    onQuickRemove={() => void changeSchedule(item.task, item.subtask, null)}
                    onStartFocus={onStartFocus ? () => onStartFocus({
                      taskId: item.task.id,
                      subtaskId: item.subtask.id,
                      title: item.subtask.text,
                      meta: `${fmtMinutes(startMin)}–${fmtMinutes(startMin + duration)}`,
                    }) : undefined}
                  />
                );
              })}

              {/* Recurring Occurrences (Now Draggable & Resizable with Scope Confirmation!) */}
              {dayOccs.map((occ) => {
                const origStart = occ.startMin ?? 9 * 60 + 30;
                const origDur = occ.duration;
                const isDragging =
                  dragState?.entityKind === "occ" && dragState.entityId === occ.id && dragState.moved;
                const isPending = pendingOccReschedule?.occ.id === occ.id;
                const startMin = isDragging
                  ? dragState.curStart
                  : isPending
                    ? pendingOccReschedule.nextStartMin
                    : origStart;
                const duration = isDragging
                  ? dragState.curDur
                  : isPending
                    ? pendingOccReschedule.nextDuration
                    : origDur;
                const height = Math.max(MIN_TIMELINE_BLOCK_HEIGHT, duration);
                const compact = height <= 35;
                const spacious = height >= 76;
                const durCls = getDurClass(height);
                const pos = layoutMap.get(occ.id) ?? { col: 0, totalCols: 1 };
                const widthPct = 100 / pos.totalCols;
                const leftPct = pos.col * widthPct;
                const tg = getTag(occ.tagId);
                const tagHex = resolveTaskDotCss(tg);
                const occSubs = occ.subtasks ?? [];
                const subDone = occSubs.filter((s) => s.done).length;
                const allSubDone = occSubs.length > 0 && subDone === occSubs.length;
                const firstUndoneIdx = occSubs.findIndex((s) => !s.done);
                const firstUndone = firstUndoneIdx >= 0 ? occSubs[firstUndoneIdx] : null;
                const hasSubs = occSubs.length > 0;
                const rawNote = occ.note.trim();
                const noteText = formatTaskNotePreview(occ.note);
                const hasNote = noteText.length > 0;
                const maxSubs = getMaxVisibleSubtasks(height, hasNote);
                const subWin: SubtaskWindowResult = selectSubtaskWindow(
                  occSubs,
                  maxSubs,
                  pinnedBatchStart[occ.id],
                );
                const isPopOpen = subPopover?.kind === "occ" && subPopover.id === occ.id;
                const subTipAttrs = hasSubs
                  ? tip(`子任务 ${subDone}/${occSubs.length}`, {
                      sub: firstUndone ? `${firstUndoneIdx + 1}. ${firstUndone.text}` : "全部已完成",
                      side: "top",
                    })
                  : {};
                const narrowNoteCollapsed = hasNote && (height < 55 || hasSubs);
                const advCls = subWin.isAdvancing ? " is-advancing" : "";

                const renderOccSubItem = (sub: IndexedSubtask) => (
                  <div key={sub.id} className={`dw-sub-item${sub.done ? " is-done" : ""}`} data-dw-tip="">
                    <button
                      type="button"
                      className={`dw-sub-check-btn${sub.done ? " is-checked" : ""}`}
                      aria-label={`${sub.done ? "取消完成" : "完成"}第 ${sub.stepNum} 步：${sub.text}`}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOccCardSubtaskToggle(occ, sub.id, height);
                      }}
                    >
                      {sub.done && <MiniCheckIcon />}
                    </button>
                    <span className="dw-sub-step-num tabular-nums">{sub.stepNum}.</span>
                    <span className="dw-sub-text">{sub.text}</span>
                    {sub.done && subtaskCompletionLabel(sub, selectedDate) && (
                      <span className="dw-timeline-child-stamp">{subtaskCompletionLabel(sub, selectedDate)}</span>
                    )}
                  </div>
                );

                const renderOccMoreBtn = () => {
                  if (subWin.hiddenTotal <= 0) return null;
                  const hasUndone = subWin.hiddenUndone > 0;
                  return (
                    <button
                      type="button"
                      className={`dw-sub-more-btn dw-sub-popover-trigger${hasUndone ? " has-undone" : ""}${
                        isPopOpen ? " is-open" : ""
                      }`}
                      aria-label={`展开全部 ${occSubs.length} 步子任务`}
                      aria-expanded={isPopOpen}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenSubPopover(occ.id, e.currentTarget, "occ");
                      }}
                      {...subTipAttrs}
                    >
                      <ChevronDownIcon />
                    </button>
                  );
                };

                const renderOccSubStackRow = (sub: IndexedSubtask, idx: number, totalShown: number) => {
                  if (idx === totalShown - 1 && subWin.hiddenTotal > 0) {
                    return (
                      <div key={sub.id} className="dw-sub-row-wrap">
                        {renderOccSubItem(sub)}
                        {renderOccMoreBtn()}
                      </div>
                    );
                  }
                  return renderOccSubItem(sub);
                };

                const renderOccSubChip = () => {
                  if (!hasSubs) return null;
                  return (
                    <button
                      type="button"
                      className={`dw-event-micro-chip is-mono is-clickable dw-sub-popover-trigger${
                        allSubDone ? " is-complete" : ""
                      }${isPopOpen ? " is-open" : ""}`}
                      aria-label={`展开子任务清单（${subDone}/${occSubs.length}）`}
                      aria-expanded={isPopOpen}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenSubPopover(occ.id, e.currentTarget, "occ");
                      }}
                      {...subTipAttrs}
                    >
                      <SubtaskIcon />
                      <span>
                        {subDone}/{occSubs.length}
                      </span>
                      <ChevronDownIcon />
                    </button>
                  );
                };
                const scrollElForHud = scrollRef.current;
                const hudAbove =
                  startMin + duration > 22 * 60 ||
                  Boolean(
                    isDragging &&
                      scrollElForHud &&
                      startMin + duration > scrollElForHud.scrollTop + scrollElForHud.clientHeight - 36,
                  );
                const timeRangeStr = `${fmtMinutes(startMin)}–${fmtMinutes(startMin + duration)}`;

                return (
                  <div
                    key={occ.id}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onInspectRecurringRule?.(occ.ruleId);
                      }
                    }}
                    onMouseDown={(e) => {
                      if (e.button !== 0) return;
                      if ((e.target as HTMLElement).closest("input, button, .dw-resize-top, .dw-resize-bottom")) {
                        return;
                      }
                      e.stopPropagation();
                      startDragInteraction("move", "occ", occ.id, e.clientX, e.clientY, origStart, origDur, e.altKey);
                    }}
                    className={`dw-event-block ev-${getColorClass(occ.tagId)} ${durCls}${compact ? " is-compact" : ""}${
                      spacious ? " is-spacious" : ""
                    }${occ.done ? " is-done" : ""}${isPending ? " is-pending-reschedule" : ""}${justWovenTaskId === occ.id ? " is-just-woven" : ""}`}
                    style={{
                      top: `${startMin}px`,
                      height: `${height}px`,
                      left: `calc(${leftPct}% + 4px)`,
                      width: `calc(${widthPct}% - 10px)`,
                    }}
                    {...taskTip(
                      {
                        title: occ.title,
                        schedule: `${timeRangeStr}（${fmtDuration(duration)}）`,
                        priority: occ.priority,
                        tagName: getTagFullPath(tags, tg) || undefined,
                        subtasks: hasSubs ? `${subDone}/${occSubs.length}` : undefined,
                        note: occ.note,
                        done: occ.done,
                      },
                      "top",
                    )}
                  >
                    <div
                      className="dw-resize-top"
                      onMouseDown={(e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        startDragInteraction("resize-top", "occ", occ.id, e.clientX, e.clientY, origStart, origDur, e.altKey);
                      }}
                    />

                    <div className="dw-event-inner">
                      <div className="dw-event-head">
                        <div className="dw-event-left">
                          <input
                            type="checkbox"
                            className="dw-checkbox"
                            checked={occ.done}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => onToggleOccurrenceDone(occ)}
                          />
                          <div className={`dw-event-title${occ.done ? " is-done" : ""}`}>
                            <RecurringIcon />
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{occ.title}</span>
                          </div>
                          {occ.priority === "P1" && <span className="dw-prio-badge is-p1">P1</span>}
                          {occ.priority === "P2" && <span className="dw-prio-badge is-p2">P2</span>}
                          <FocusCount taskId={occ.id} />
                        </div>

                        <div className="dw-event-wide-meta">
                          {tg && (
                            <span className="dw-event-micro-chip">
                              <span className="dw-event-tag-dot" style={{ background: tagHex }} aria-hidden="true" />
                              <span className="dw-event-tag-name">{tg.name}</span>
                            </span>
                          )}
                          <span className="dw-event-micro-chip">重复</span>
                          {renderOccSubChip()}
                          {compact && hasNote && renderCompactNoteBadge(occ.id, rawNote)}
                          <span className="dw-event-head-time font-mono tabular-nums">
                            {timeRangeStr}
                            {height >= 60 && <span className="dw-event-head-dur"> · {fmtDuration(duration)}</span>}
                          </span>
                        </div>

                        {compact && (
                          <div className="dw-event-narrow-head-right">
                            {renderOccSubChip()}
                            {hasNote && renderCompactNoteBadge(occ.id, rawNote)}
                            <span className="dw-event-head-time font-mono tabular-nums">{timeRangeStr}</span>
                          </div>
                        )}
                      </div>

                      {!compact && (
                        <div className="dw-event-narrow-meta">
                          <span className="dw-event-head-time font-mono tabular-nums">{timeRangeStr}</span>
                          {tg && (
                            <span className="dw-event-micro-chip">
                              <span className="dw-event-tag-dot" style={{ background: tagHex }} aria-hidden="true" />
                              <span className="dw-event-tag-name">{tg.name}</span>
                            </span>
                          )}
                          <span className="dw-event-micro-chip">重复</span>
                          {renderOccSubChip()}
                          {narrowNoteCollapsed && renderCompactNoteBadge(occ.id, rawNote)}
                        </div>
                      )}

                      {!compact && (hasSubs || hasNote) && (
                        <div
                          className="dw-event-body"
                          style={height >= 70 && height < 85 && hasSubs && hasNote ? { gap: 1 } : undefined}
                        >
                          {height < 55 ? (
                            hasSubs && hasNote ? (
                              <div className={`dw-event-combo-row${advCls}`}>
                                {subWin.visible[0] && renderOccSubItem(subWin.visible[0])}
                                {renderOccMoreBtn()}
                                <span className="dw-event-combo-sep is-hide-narrow" aria-hidden="true" />
                                <div className="dw-event-combo-note is-hide-narrow" {...noteTip(rawNote)}>
                                  <span className="dw-note-icon-lead" aria-label="备注">
                                    <NoteIcon />
                                  </span>
                                  <span className="dw-note-text">{noteText}</span>
                                  {renderNoteCopyBtn(occ.id, rawNote)}
                                </div>
                              </div>
                            ) : hasSubs ? (
                              <div
                                className={`dw-event-sub-inline-row${subWin.visible.length === 1 ? " is-single" : ""}${advCls}`}
                              >
                                {subWin.visible.map((s) => renderOccSubItem(s))}
                                {renderOccMoreBtn()}
                              </div>
                            ) : (
                              <div className="dw-event-note-strip" {...noteTip(rawNote)}>
                                <span className="dw-note-icon-lead" aria-label="备注">
                                  <NoteIcon />
                                </span>
                                <span className="dw-note-text">{noteText}</span>
                                {renderNoteCopyBtn(occ.id, rawNote)}
                              </div>
                            )
                          ) : height < 70 ? (
                            hasSubs && hasNote ? (
                              <>
                                <div
                                  className={`dw-event-sub-inline-row${subWin.visible.length === 1 ? " is-single" : ""}${advCls}`}
                                >
                                  {subWin.visible.map((s) => renderOccSubItem(s))}
                                  {renderOccMoreBtn()}
                                </div>
                                <div className="dw-event-note-strip has-top-sep" {...noteTip(rawNote)}>
                                  <span className="dw-note-icon-lead" aria-label="备注">
                                    <NoteIcon />
                                  </span>
                                  <span className="dw-note-text">{noteText}</span>
                                  {renderNoteCopyBtn(occ.id, rawNote)}
                                </div>
                              </>
                            ) : hasSubs ? (
                              <div className={`dw-event-sub-stack${advCls}`}>
                                {subWin.visible.map((s, idx) => renderOccSubStackRow(s, idx, subWin.visible.length))}
                              </div>
                            ) : (
                              <div className="dw-event-note-strip is-box" {...noteTip(rawNote)}>
                                <span className="dw-note-icon-lead" aria-label="备注">
                                  <NoteIcon />
                                </span>
                                <span className="dw-note-text is-clamp-2">{noteText}</span>
                                {renderNoteCopyBtn(occ.id, rawNote)}
                              </div>
                            )
                          ) : height < 85 ? (
                            hasSubs && hasNote ? (
                              <>
                                <div className={`dw-event-sub-stack${advCls}`} style={{ gap: 1 }}>
                                  {subWin.visible.map((s, idx) => renderOccSubStackRow(s, idx, subWin.visible.length))}
                                </div>
                                <div className="dw-event-note-strip has-top-sep" {...noteTip(rawNote)}>
                                  <span className="dw-note-icon-lead" aria-label="备注">
                                    <NoteIcon />
                                  </span>
                                  <span className="dw-note-text">{noteText}</span>
                                  {renderNoteCopyBtn(occ.id, rawNote)}
                                </div>
                              </>
                            ) : hasSubs ? (
                              <div className={`dw-event-sub-stack${advCls}`}>
                                {subWin.visible.map((s, idx) => renderOccSubStackRow(s, idx, subWin.visible.length))}
                              </div>
                            ) : (
                              <div className="dw-event-note-strip is-box" {...noteTip(rawNote)}>
                                <span className="dw-note-icon-lead" aria-label="备注">
                                  <NoteIcon />
                                </span>
                                <span className="dw-note-text is-clamp-2">{noteText}</span>
                                {renderNoteCopyBtn(occ.id, rawNote)}
                              </div>
                            )
                          ) : (
                            <>
                              {hasSubs && (
                                <div className={`dw-event-sub-stack${advCls}`}>
                                  {subWin.visible.map((s, idx) => renderOccSubStackRow(s, idx, subWin.visible.length))}
                                </div>
                              )}
                              {hasNote && (
                                <div
                                  className={`dw-event-note-strip${hasSubs ? " has-top-sep" : " is-box"}`}
                                  {...noteTip(rawNote)}
                                >
                                  <span className="dw-note-icon-lead" aria-label="备注">
                                    <NoteIcon />
                                  </span>
                                  <span className={`dw-note-text${hasSubs ? "" : " is-clamp-3"}`}>{noteText}</span>
                                  {renderNoteCopyBtn(occ.id, rawNote)}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>

                    {!occ.done ? (
                      <div className="dw-hover-action-group dw-event-hover-action is-dual">
                        {onStartFocus && (
                          <button
                            type="button"
                            className="dw-return-pool-btn is-pomo"
                            aria-label={`开始专注：${occ.title}`}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              onStartFocus({ taskId: occ.id, title: occ.title, meta: timeRangeStr });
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
                          onMouseDown={(e) => e.stopPropagation()}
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
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSkipOccurrence(occ);
                          }}
                          {...tip("移除当日重复安排", { side: "top" })}
                        >
                          <RemoveIcon />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="dw-return-pool-btn dw-event-hover-action"
                        aria-label="移除当日重复安排"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSkipOccurrence(occ);
                        }}
                        {...tip("移除当日重复安排", { side: "top" })}
                      >
                        <RemoveIcon />
                      </button>
                    )}

                    {isDragging && (
                      <div className={`dw-resize-tip tabular-nums${hudAbove ? " is-above" : ""}`}>
                        {timeRangeStr} · {fmtDuration(duration)}
                      </div>
                    )}

                    <div
                      className="dw-resize-bottom"
                      onMouseDown={(e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        startDragInteraction("resize-bottom", "occ", occ.id, e.clientX, e.clientY, origStart, origDur, e.altKey);
                      }}
                    />
                  </div>
                );
              })}
            </div>

            {/* Compact Anchored Inline Quick-Create Popover */}
            {inlineRange && (() => {
              const popEstHeight = 142;
              const scrollEl = scrollRef.current;
              const viewTop = scrollEl ? scrollEl.scrollTop : 0;
              const viewBottom = scrollEl ? scrollEl.scrollTop + scrollEl.clientHeight : TOTAL_MINS;
              const belowTop = inlineRange.startMin + Math.max(MIN_TIMELINE_BLOCK_HEIGHT, inlineRange.duration) + 8;
              const aboveTop = inlineRange.startMin - popEstHeight - 8;
              const fitsBelow = belowTop + popEstHeight <= Math.min(TOTAL_MINS, viewBottom - 8);
              const fitsAbove = aboveTop >= Math.max(8, viewTop + 8);
              const showAbove = !fitsBelow && (fitsAbove || belowTop + popEstHeight > TOTAL_MINS);
              const popoverTop = showAbove
                ? Math.max(8, aboveTop)
                : Math.min(TOTAL_MINS - popEstHeight - 8, belowTop);
              const gridWidth = gridRef.current?.clientWidth ?? 760;
              const popWidth = Math.min(432, Math.max(260, gridWidth - 16));
              const ghostColLeft = ghostPos !== null ? (ghostLeftPct / 100) * gridWidth + 4 : inlineRange.anchorX;
              const desiredLeft =
                ghostPos && ghostPos.totalCols > 1
                  ? ghostColLeft
                  : inlineRange.anchorX - popWidth / 2;
              const clampedLeft = Math.round(Math.max(8, Math.min(gridWidth - popWidth - 8, desiredLeft)));
              return (
                <div
                  className="dw-inline-create"
                  style={{
                    top: `${popoverTop}px`,
                    left: `${clampedLeft}px`,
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
                        value={inlineResolvedTagId}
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
                        value={inlineResolvedPriority}
                        disabled={saving}
                        options={inlinePriorityOptions}
                        onChange={(nextPrio) => {
                          setInlinePriority(nextPrio);
                          inlineInputRef.current?.focus();
                        }}
                      />
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      </div>

      {/* In-Place Quick Subtask Checklist Popover (Portal, Zero Redundant Copy) */}
      {subPopover && activeSubPopoverEntity && (() => {
        const isTask = activeSubPopoverEntity.kind === "task";
        const popSubs = isTask
          ? activeSubPopoverEntity.task.subtasks
          : (activeSubPopoverEntity.occ.subtasks ?? []);
        if (popSubs.length === 0) return null;
        const popTitle = isTask ? activeSubPopoverEntity.task.title : activeSubPopoverEntity.occ.title;
        const popTagId = isTask ? activeSubPopoverEntity.task.tagId : activeSubPopoverEntity.occ.tagId;
        const popTg = getTag(popTagId);
        const popHex = resolveTaskDotCss(popTg);
        const popDone = popSubs.filter((s) => s.done).length;
        const popAllDone = popDone === popSubs.length;
        return createPortal(
          <div
            ref={subPopoverRef}
            className="dw-sub-popover"
            role="dialog"
            aria-label={`${popTitle} 子任务清单`}
            style={
              subPopoverCoords
                ? { left: `${subPopoverCoords.left}px`, top: `${subPopoverCoords.top}px`, visibility: "visible" }
                : { left: 0, top: 0, visibility: "hidden" }
            }
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="dw-sub-pop-head">
              <div className="dw-sub-pop-title-wrap">
                <span className="dw-sub-pop-dot" style={{ background: popHex }} aria-hidden="true" />
                <span className="dw-sub-pop-title">{popTitle}</span>
              </div>
              <div className="dw-sub-pop-actions">
                <span className={`dw-sub-pop-count tabular-nums${popAllDone ? " is-complete" : ""}`}>
                  {popDone}/{popSubs.length}
                </span>
                <button
                  type="button"
                  className="dw-sub-pop-close"
                  aria-label="关闭"
                  onClick={() => setSubPopover(null)}
                >
                  <RemoveIcon />
                </button>
              </div>
            </div>
            {isTask ? (
              <SortableSubtasks
                key={activeSubPopoverEntity.task.id}
                className="dw-sub-pop-list win-scroll"
                subtasks={activeSubPopoverEntity.task.subtasks}
                onReorder={(subtasks) => onReorderSubtasks(activeSubPopoverEntity.task, subtasks)}
              >
                {(s, idx) => (
                  <button
                    type="button"
                    className={`dw-sub-pop-item${s.done ? " is-done" : ""}`}
                    aria-pressed={s.done}
                    onClick={() => onToggleSubtaskDone(activeSubPopoverEntity.task, s.id)}
                  >
                    <span
                      className={`dw-sub-check-btn${s.done ? " is-checked" : ""}`}
                      style={{ ["--ev-bar" as string]: popHex }}
                      aria-hidden="true"
                    >
                      {s.done && <MiniCheckIcon />}
                    </span>
                    <span className="dw-sub-pop-num tabular-nums">{idx + 1}.</span>
                    <span className="dw-sub-pop-text">{s.text}</span>
                    {s.done && subtaskCompletionLabel(s) && (
                      <span className="dw-timeline-child-stamp">{subtaskCompletionLabel(s)}</span>
                    )}
                  </button>
                )}
              </SortableSubtasks>
            ) : (
              <div className="dw-sub-pop-list win-scroll">
                {popSubs.map((s, idx) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`dw-sub-pop-item${s.done ? " is-done" : ""}`}
                    aria-pressed={s.done}
                    onClick={() => onToggleOccurrenceSubtaskDone?.(activeSubPopoverEntity.occ, s.id)}
                  >
                    <span
                      className={`dw-sub-check-btn${s.done ? " is-checked" : ""}`}
                      style={{ ["--ev-bar" as string]: popHex }}
                      aria-hidden="true"
                    >
                      {s.done && <MiniCheckIcon />}
                    </span>
                    <span className="dw-sub-pop-num tabular-nums">{idx + 1}.</span>
                    <span className="dw-sub-pop-text">{s.text}</span>
                    {s.done && subtaskCompletionLabel(s) && (
                      <span className="dw-timeline-child-stamp">{subtaskCompletionLabel(s)}</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>,
          document.body,
        );
      })()}
      <AllDaySubtaskPopover
        anchor={allDaySubPopover}
        task={activeAllDaySubTask}
        occ={activeAllDaySubOcc}
        tags={tags}
        viewedDate={selectedDate}
        draggingSubtaskKey={draggingSubtaskKey}
        onClose={() => setAllDaySubPopover(null)}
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
