import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AllTasksView } from "./components/AllTasksView";
import { CreateModal, type CreateTaskSeed } from "./components/CreateModal";
import { DayTimeline } from "./components/DayTimeline";
import { scheduledChildId } from "./components/ScheduledSubtaskBlock";
import type { PendingOccReschedule } from "./components/DayTimeline";
import { DraftsDrawer } from "./components/DraftsDrawer";
import { IconRail } from "./components/IconRail";
import { InsightsBoardView } from "./components/InsightsBoardView";
import type { InsightsNotifyAction } from "./components/InsightsBoardView";
import { hasTaskChanges, InspectorDrawer } from "./components/InspectorDrawer";
import { MonthView } from "./components/MonthView";
import { WeekView } from "./components/WeekView";
import { NotesView } from "./components/NotesView";
import { RecurringView } from "./components/RecurringView";
import { SettingsView } from "./components/SettingsView";
import { TitleBar } from "./components/TitleBar";
import { TopQuickCapture } from "./components/TopQuickCapture";
import { PomodoroTitleBarWidget } from "./components/PomodoroTitleBarWidget";
import { WebPomodoroPanel } from "./components/WebPomodoroPanel";
import { FocusProvider } from "./components/FocusHistory";
import { usePomodoro, usePomodoroActions, type FocusTarget } from "./components/FloatingPomodoro";
import { TooltipHost } from "./components/TooltipHost";
import { TrashView } from "./components/TrashView";
import { useSubtaskPointerDrag } from "./components/useTimelineSubtaskDrop";
import { WorkbenchLeftPanel } from "./components/WorkbenchLeftPanel";
import { useHolidayCalendarSync } from "./holiday-calendar-sync";
import {
  appendNote,
  archiveRecurringRule,
  cancelTask,
  createNote,
  createNoteGroup,
  createRecurringRule,
  createTag,
  createTask,
  deleteDraft,
  deleteNoteGroup,
  deleteTag,
  emptyTrash,
  getWorkspaceSnapshot,
  listRecurringOccurrencesRange,
  moveNoteToGroup,
  onWorkspaceRestored,
  postponeRecurringOccurrence,
  purgeNote,
  purgeTask,
  reorderNoteGroups,
  rescheduleRecurringOccurrence,
  restartTask,
  restoreNote,
  restoreRecurringRule,
  restoreTask,
  setAppWindowTitle,
  setRecurringOccurrenceState,
  setRecurringOccurrenceSubtaskDone,
  setUiSetting,
  softDeleteNote,
  softDeleteTask,
  toggleRecurringRule,
  undoCancelTask,
  undoPostponeRecurringOccurrence,
  undoRestartTask,
  updateNote,
  updateNoteGroup,
  updateRecurringRule,
  updateTag,
  updateTask,
  updateTaskSchedules,
  setSubtaskDone,
  setSubtaskSchedule,
  upsertDraft,
} from "./api/client";
import { DEFAULT_SETTINGS, parseSettingsMap, resolveTaskDotCss } from "./types/timeviewer";
import type {
  AppModule,
  AppSettings,
  AuthUser,
  CalendarView,
  Draft,
  DraftInput,
  Note,
  NoteGroup,
  NoteInput,
  Priority,
  RecurringOccurrence,
  RecurringRule,
  RecurringRuleInput,
  RescheduleRecurringScope,
  Tag,
  TagColor,
  Subtask,
  SubtaskSchedule,
  Task,
  TaskInput,
  TrashKind,
} from "./types/timeviewer";
import {
  buildMonthGrid,
  fmtDuration,
  fmtMinutes,
  formatDateShortCn,
  shanghaiNowParts,
  shiftDate,
} from "./utils/dateUtils";
import { parseQuickCapture } from "./utils/quickCapture";
import { getNoteDisplayTitle } from "./utils/markdownNote";
import { isShortcutRecorderTarget, matchesNewTaskShortcut } from "./utils/newTaskShortcut";
import { isMultiDay, overdueTasksOn, planOverdue, scheduleState, todayOccupancy, type OverdueAction, type TaskScheduleChange } from "./utils/overdueRollover";
import { applyParentDoneToSubtasks, computeChangedSubtaskDoneIds } from "./utils/subtaskSchedule";
import { getTaskCancelBlockReason, isRestartTaskExpired } from "./utils/taskCancel";
import {
  applyDocumentTheme,
  applyDocumentThemeStyle,
  nextThemeMode,
  resolveThemeMode,
  THEME_MODE_LABELS,
  THEME_STYLE_LABELS,
  useSystemPrefersDark,
  writeThemeBootCache,
} from "./utils/theme";
import { findAvailableSlot, snapMinutes } from "./utils/timelineLayout";
import {
  createInitialNavigationState,
  pushNavigation,
  stepNavigation,
} from "./utils/workspaceViewState";
import type {
  AllTasksViewSnapshot,
  InsightsViewSnapshot,
  LeavingViewSnapshot,
  NotesViewSnapshot,
  RecurringViewSnapshot,
  TrashViewSnapshot,
  SettingsViewSnapshot,
  WorkbenchLeftPanelSnapshot,
  WorkspaceLocationChange,
} from "./utils/workspaceViewState";

function mergeSubtaskFacts(draft: Task, saved: Task): Task {
  const facts = new Map(saved.subtasks.map((subtask) => [subtask.id, subtask]));
  return { ...draft, subtasks: draft.subtasks.map((subtask) => {
    const fresh = facts.get(subtask.id);
    return fresh
      ? {
          ...subtask,
          done: fresh.done,
          completedAt: fresh.completedAt,
          schedule: fresh.schedule,
          autoCompletedByParent: fresh.autoCompletedByParent,
        }
      : subtask;
  }) };
}

function toTaskInput(task: Task, changedDoneIds: string[] = [], clearConflictingSubtaskSchedules = false): TaskInput {
  return {
    title: task.title,
    note: task.note,
    mode: task.mode,
    tagId: task.tagId,
    priority: task.priority,
    done: task.done,
    date: task.date,
    startMin: task.startMin,
    duration: task.duration,
    dateStart: task.dateStart,
    dateEnd: task.dateEnd,
    subtasks: task.subtasks.map((s) => ({
      id: s.id,
      text: s.text,
      done: s.done,
      autoCompletedByParent: Boolean(s.autoCompletedByParent),
    })),
    changedSubtaskDoneIds: changedDoneIds,
    clearConflictingSubtaskSchedules,
  };
}

interface PoolPointerDrag {
  task: Task;
  startX: number;
  startY: number;
  x: number;
  y: number;
  moved: boolean;
  hoverTimelineDate: string | null;
  hoverTimelineStartMin: number | null;
  hoverAllDayDate: string | null;
  hoverMiniDate: string | null;
  hoverMonthDate: string | null;
}

const NO_OCCURRENCES: RecurringOccurrence[] = [];

type HistoryStep = -1 | 1;

type InspectorLeaveAction =
  | { kind: "close" }
  | { kind: "switchTask"; taskId: string; date?: string }
  | { kind: "openDrafts" }
  | { kind: "switchModule"; module: AppModule; noteId?: string }
  | { kind: "stepHistory"; step: HistoryStep }
  | { kind: "inspectRule"; ruleId: string };

interface AppProps {
  user: AuthUser;
  onUserChange: (user: AuthUser) => void;
  onLogout: () => Promise<void>;
}

export default function App({ user, onUserChange, onLogout }: AppProps) {
  const holidayKey = useHolidayCalendarSync();

  const [clock, setClock] = useState(() => shanghaiNowParts());
  const [navigation, setNavigation] = useState(() => createInitialNavigationState(clock.date));
  const dayScrollGetterRef = useRef<(() => number) | null>(null);
  const weekScrollGetterRef = useRef<(() => number) | null>(null);
  const monthScrollGetterRef = useRef<(() => number) | null>(null);
  const workbenchLeftSnapshotGetterRef = useRef<(() => WorkbenchLeftPanelSnapshot) | null>(null);
  const tasksSnapshotGetterRef = useRef<(() => AllTasksViewSnapshot) | null>(null);
  const insightsSnapshotGetterRef = useRef<(() => InsightsViewSnapshot) | null>(null);
  const notesSnapshotGetterRef = useRef<(() => NotesViewSnapshot) | null>(null);
  const recurringSnapshotGetterRef = useRef<(() => RecurringViewSnapshot) | null>(null);
  const trashSnapshotGetterRef = useRef<(() => TrashViewSnapshot) | null>(null);
  const settingsSnapshotGetterRef = useRef<(() => SettingsViewSnapshot) | null>(null);
  const currentLocation = navigation.entries[navigation.index];
  const { activeModule, calendarView, selectedDate } = currentLocation;
  const captureLeavingSnapshot = useCallback((): LeavingViewSnapshot | null => {
    const dayScroll = dayScrollGetterRef.current?.();
    const weekScroll = weekScrollGetterRef.current?.();
    const monthScroll = monthScrollGetterRef.current?.();
    const leftPanel = workbenchLeftSnapshotGetterRef.current?.();
    if (dayScroll !== undefined || weekScroll !== undefined || monthScroll !== undefined || leftPanel !== undefined) {
      return {
        module: "workbench",
        snapshot: {
          ...(dayScroll !== undefined ? { dayScrollTop: dayScroll } : {}),
          ...(weekScroll !== undefined ? { weekScrollTop: weekScroll } : {}),
          ...(monthScroll !== undefined ? { monthScrollTop: monthScroll } : {}),
          ...(leftPanel !== undefined ? { leftPanel } : {}),
        },
      };
    }
    const tasksSnap = tasksSnapshotGetterRef.current?.();
    if (tasksSnap) return { module: "tasks", snapshot: tasksSnap };
    const insightsSnap = insightsSnapshotGetterRef.current?.();
    if (insightsSnap) return { module: "insights", snapshot: insightsSnap };
    const notesSnap = notesSnapshotGetterRef.current?.();
    if (notesSnap) return { module: "notes", snapshot: notesSnap };
    const recurringSnap = recurringSnapshotGetterRef.current?.();
    if (recurringSnap) return { module: "recurring", snapshot: recurringSnap };
    const trashSnap = trashSnapshotGetterRef.current?.();
    if (trashSnap) return { module: "trash", snapshot: trashSnap };
    const settingsSnap = settingsSnapshotGetterRef.current?.();
    if (settingsSnap) return { module: "settings", snapshot: settingsSnap };
    return null;
  }, []);
  const navigate = useCallback(
    (change: WorkspaceLocationChange) => {
      const leaving = captureLeavingSnapshot();
      setNavigation((prev) => pushNavigation(prev, change, leaving));
    },
    [captureLeavingSnapshot],
  );
  const [monthEntryDate, setMonthEntryDate] = useState<string | null>(null);

  const [tags, setTags] = useState<Tag[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const latestTasks = useRef(tasks);
  latestTasks.current = tasks;
  const [trash, setTrash] = useState<Task[]>([]);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [noteGroups, setNoteGroups] = useState<NoteGroup[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [trashedNotes, setTrashedNotes] = useState<Note[]>([]);
  const [recurringRules, setRecurringRules] = useState<RecurringRule[]>([]);
  const [archivedRecurringRules, setArchivedRecurringRules] = useState<RecurringRule[]>([]);
  const [occurrenceResult, setOccurrenceResult] = useState<{
    request: { from: string; to: string };
    items: RecurringOccurrence[] | null;
  } | null>(null);
  const [occurrenceRetry, setOccurrenceRetry] = useState(0);
  const [insightsOccVersion, setInsightsOccVersion] = useState(0);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [savingSettings, setSavingSettings] = useState(false);
  const settingWritePending = useRef(false);
  const subtaskOrderPending = useRef(new Set<string>());
  const settingsVersion = useRef(0);
  const [loaded, setLoaded] = useState(false);
  const [quickText, setQuickText] = useState("");
  const [hasQuickNote, setHasQuickNote] = useState(false);
  const [revealNoteId, setRevealNoteId] = useState<string | null>(null);
  const noteFlushRef = useRef<(() => Promise<boolean>) | null>(null);
  const [appendingNote, setAppendingNote] = useState(false);

  const systemPrefersDark = useSystemPrefersDark();
  const resolvedTheme = useMemo(
    () => resolveThemeMode(settings.themeMode, systemPrefersDark),
    [settings.themeMode, systemPrefersDark],
  );

  useEffect(() => {
    if (!loaded) return;
    applyDocumentTheme(resolvedTheme);
    applyDocumentThemeStyle(settings.themeStyle);
    writeThemeBootCache(settings.themeMode, resolvedTheme, settings.themeStyle);
  }, [loaded, settings.themeMode, settings.themeStyle, resolvedTheme]);

  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [inspectorPreview, setInspectorPreview] = useState<Task | null>(null);
  const [pendingInspectorLeave, setPendingInspectorLeave] = useState<InspectorLeaveAction | null>(null);
  const [focusRuleId, setFocusRuleId] = useState<string | null>(null);
  const [justWovenTaskId, setJustWovenTaskId] = useState<string | null>(null);
  const [draftsOpen, setDraftsOpen] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [modalDraft, setModalDraft] = useState<Draft | null>(null);
  const [modalSeed, setModalSeed] = useState<CreateTaskSeed | null>(null);
  const [poolDrag, setPoolDrag] = useState<PoolPointerDrag | null>(null);
  const poolDragRef = useRef<PoolPointerDrag | null>(null);
  poolDragRef.current = poolDrag;
  const suppressPoolClickUntilRef = useRef(0);
  const [pendingOccReschedule, setPendingOccReschedule] = useState<PendingOccReschedule | null>(null);
  const [reschedulingOcc, setReschedulingOcc] = useState(false);

  const [toast, setToast] = useState<{
    text: string;
    isError: boolean;
    undo?: () => void | Promise<void>;
    action?: InsightsNotifyAction;
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const wovenHighlightTimerRef = useRef<number | null>(null);

  const showToast = useCallback(
    (
      text: string,
      isError = false,
      undo?: () => void | Promise<void>,
      action?: InsightsNotifyAction,
    ) => {
      setToast({ text, isError, undo, action });
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(
        () => setToast(null),
        undo ? 10_000 : action ? 8_000 : 3000,
      );
    },
    [],
  );
  const { state: pomo, run: runPomo } = usePomodoro(showToast);
  const pomoActions = usePomodoroActions(pomo, runPomo);
  const [pomodoroPanelOpen, setPomodoroPanelOpen] = useState(false);

  const handleOpenPomodoroPanel = useCallback(() => {
    setPomodoroPanelOpen(true);
  }, []);

  const handleTogglePomodoroPanel = useCallback(async () => {
    setPomodoroPanelOpen((v) => !v);
  }, []);

  const handleStartFocus = useCallback(
    async (target: FocusTarget) => {
      const ok = await pomoActions.startFocus({ ...target });
      if (ok) {
        setPomodoroPanelOpen(true);
        showToast(`已开始专注「${target.title ?? "自由专注"}」`, false, undefined, {
          label: "查看番茄钟",
          onClick: handleOpenPomodoroPanel,
        });
      }
    },
    [pomoActions, showToast, handleOpenPomodoroPanel],
  );

  const flashWovenTask = useCallback((taskId: string) => {
    setJustWovenTaskId(taskId);
    if (wovenHighlightTimerRef.current) window.clearTimeout(wovenHighlightTimerRef.current);
    wovenHighlightTimerRef.current = window.setTimeout(() => setJustWovenTaskId(null), 2200);
  }, []);

  const refreshWorkspace = useCallback(async () => {
    const readVersion = settingsVersion.current;
    try {
      const snap = await getWorkspaceSnapshot();
      setTags(snap.tags);
      setTasks(snap.tasks);
      setTrash(snap.trash);
      setDrafts(snap.drafts);
      setNoteGroups(snap.noteGroups ?? []);
      setNotes(snap.notes ?? []);
      setTrashedNotes(snap.trashedNotes ?? []);
      setRecurringRules(snap.recurringRules);
      setArchivedRecurringRules(snap.archivedRecurringRules ?? []);
      if (readVersion === settingsVersion.current) setSettings(parseSettingsMap(snap.settings));
      setLoaded(true);
    } catch (error) {
      showToast(`数据加载失败：${String(error)}`, true);
    }
  }, [showToast]);

  // Initial load + Shanghai clock tick
  useEffect(() => {
    void setAppWindowTitle("Time Viewer");
    void refreshWorkspace();
    const timer = window.setInterval(() => setClock(shanghaiNowParts()), 30_000);
    return () => window.clearInterval(timer);
  }, [refreshWorkspace]);

  // Load recurring occurrences for the 42-day grid surrounding selectedDate
  const { from, to } = useMemo(() => {
    const cells = buildMonthGrid(selectedDate);
    return { from: cells[0].date, to: cells[cells.length - 1].date };
  }, [selectedDate]);
  const occurrenceRequest = useMemo(() => ({ from, to }), [from, to, recurringRules, holidayKey, occurrenceRetry]);
  const currentResult = occurrenceResult?.request === occurrenceRequest ? occurrenceResult : null;
  // Keep valid items for the same date range during background refreshes so
  // theme switches or drawer saves never flash the loading banner and shift the timeline.
  const sameRangeFallback =
    !currentResult &&
    occurrenceResult?.items &&
    occurrenceResult.request.from === from &&
    occurrenceResult.request.to === to
      ? occurrenceResult
      : null;
  const effectiveResult = currentResult ?? sameRangeFallback;
  const occurrences = effectiveResult?.items ?? NO_OCCURRENCES;
  const occurrenceStatus = !effectiveResult ? "loading" : effectiveResult.items ? "ready" : "error";
  const overdueTasks = useMemo(() => overdueTasksOn(tasks, clock.date), [tasks, clock.date]);
  const overdueOccupancy = useMemo(() => selectedDate === clock.date && occurrenceStatus === "ready"
    ? todayOccupancy(tasks, occurrences, clock.date) : null, [selectedDate, clock.date, occurrenceStatus, tasks, occurrences]);

  useEffect(() => {
    if (!loaded) return;
    let current = true;
    void listRecurringOccurrencesRange(occurrenceRequest.from, occurrenceRequest.to).then(
      (items) => { if (current) setOccurrenceResult({ request: occurrenceRequest, items }); },
      () => { if (current) setOccurrenceResult({ request: occurrenceRequest, items: null }); },
    );
    return () => { current = false; };
  }, [loaded, occurrenceRequest]);

  // Reload workspace snapshot after a backup restore
  useEffect(() => {
    return onWorkspaceRestored(() => {
      setToast((current) => (current?.undo ? null : current));
      setSelectedTaskId(null);
      setOccurrenceResult(null);
      void refreshWorkspace();
      setOccurrenceRetry((n) => n + 1);
    });
  }, [refreshWorkspace]);

  useEffect(() => {
    setInspectorPreview(null);
    setPendingInspectorLeave(null);
  }, [selectedTaskId]);

  const selectedTask = useMemo(
    () => tasks.find((t) => t.id === selectedTaskId) ?? null,
    [tasks, selectedTaskId],
  );

  useEffect(() => {
    if (loaded && selectedTaskId && !selectedTask) {
      setSelectedTaskId(null);
      setInspectorPreview(null);
      setPendingInspectorLeave(null);
    }
  }, [loaded, selectedTaskId, selectedTask]);

  const isInspectorDirty = useMemo(
    () =>
      Boolean(
        selectedTask &&
          inspectorPreview &&
          selectedTask.id === inspectorPreview.id &&
          hasTaskChanges(selectedTask, inspectorPreview),
      ),
    [selectedTask, inspectorPreview],
  );

  const applyInspectorLeave = useCallback((action: InspectorLeaveAction) => {
    setPendingInspectorLeave(null);
    setInspectorPreview(null);
    if (action.kind === "close") {
      setSelectedTaskId(null);
    } else if (action.kind === "switchTask") {
      if (action.date) {
        setMonthEntryDate(null);
        navigate({ activeModule: "workbench", calendarView: "day", selectedDate: action.date });
      }
      setDraftsOpen(false);
      setSelectedTaskId(action.taskId);
    } else if (action.kind === "openDrafts") {
      setSelectedTaskId(null);
      setDraftsOpen(true);
    } else if (action.kind === "switchModule" || action.kind === "inspectRule" || action.kind === "stepHistory") {
      setSelectedTaskId(null);
      setDraftsOpen(false);
      if (action.kind === "switchModule") {
        if (action.noteId) setRevealNoteId(action.noteId);
        navigate({ activeModule: action.module });
      } else if (action.kind === "inspectRule") {
        setFocusRuleId(action.ruleId);
        navigate({ activeModule: "recurring" });
      } else {
        const leaving = captureLeavingSnapshot();
        setMonthEntryDate(null);
        setNavigation((prev) => stepNavigation(prev, action.step, leaving));
      }
    }
  }, [navigate, captureLeavingSnapshot]);

  const requestInspectorLeave = useCallback(
    (action: InspectorLeaveAction) => {
      if (action.kind === "switchTask" && action.taskId === selectedTaskId) {
        if (action.date) {
          setMonthEntryDate(null);
          navigate({ activeModule: "workbench", calendarView: "day", selectedDate: action.date });
        }
        setDraftsOpen(false);
        return;
      }
      if (isInspectorDirty) {
        setPendingInspectorLeave(action);
      } else {
        applyInspectorLeave(action);
      }
    },
    [selectedTaskId, isInspectorDirty, applyInspectorLeave, navigate],
  );

  // Global keyboard shortcuts (configurable New Task shortcut, Ctrl+Z undo, Escape)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || document.querySelector("dialog[open]")) return;
      if (isShortcutRecorderTarget(e.target) || isShortcutRecorderTarget(document.activeElement)) return;
      if (matchesNewTaskShortcut(e, settings.newTaskShortcut)) {
        e.preventDefault();
        if (e.repeat || createModalOpen) return;
        setDraftsOpen(false);
        setModalDraft(null);
        setCreateModalOpen(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
        const tag = (document.activeElement as HTMLElement | null)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || !toast?.undo) return;
        e.preventDefault();
        const fn = toast.undo;
        setToast(null);
        void fn();
      } else if (e.key === "Escape") {
        if (pendingOccReschedule && !reschedulingOcc) {
          e.preventDefault();
          setPendingOccReschedule(null);
          return;
        }
        if (createModalOpen) return;
        if (selectedTaskId) {
          e.preventDefault();
          requestInspectorLeave({ kind: "close" });
        } else if (draftsOpen) {
          e.preventDefault();
          setDraftsOpen(false);
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [createModalOpen, selectedTaskId, draftsOpen, toast, pendingOccReschedule, reschedulingOcc, requestInspectorLeave, settings.newTaskShortcut]);

  const displayedTasks = useMemo(
    () =>
      inspectorPreview && selectedTaskId === inspectorPreview.id
        ? tasks.map((t) => (t.id === inspectorPreview.id ? inspectorPreview : t))
        : tasks,
    [tasks, inspectorPreview, selectedTaskId],
  );
  const activeDisplayedTasks = useMemo(
    () => displayedTasks.filter((t) => !t.cancelledAt),
    [displayedTasks],
  );
  const activeTasksCount = useMemo(
    () => tasks.filter((t) => !t.cancelledAt).length,
    [tasks],
  );
  const activeFocusTaskId = pomo && pomo.status !== "idle" ? pomo.boundTaskId : null;

  // ---- Task Mutations ----

  const inspectorDirtyRef = useRef(isInspectorDirty);
  inspectorDirtyRef.current = isInspectorDirty;
  const selectedTaskIdRef = useRef(selectedTaskId);
  selectedTaskIdRef.current = selectedTaskId;
  const postponingTaskIds = useRef(new Set<string>());
  const overduePending = useRef(false);
  const [overdueBusy, setOverdueBusy] = useState(false);
  const saveOverdueChanges = useCallback(async (changes: TaskScheduleChange[]) => {
    const saved = await updateTaskSchedules(changes);
    const byId = new Map(saved.map((task) => [task.id, task]));
    setTasks((previous) => previous.map((task) => byId.get(task.id) ?? task));
    return byId;
  }, []);

  const handleOverdueAction = async (action: OverdueAction, taskId?: string) => {
    if (overduePending.current || selectedDate !== clock.date) return;
    const now = shanghaiNowParts();
    if (now.date !== clock.date) {
      setClock(now);
      showToast("日期已切换，请回到今天后再接续", true);
      return;
    }
    const before = overdueTasksOn(latestTasks.current, now.date).filter((task) => !taskId || task.id === taskId);
    if (!before.length || before.some((task) => postponingTaskIds.current.has(task.id))) return;
    if (isInspectorDirty && before.some((task) => task.id === selectedTaskId)) {
      showToast("请先保存或放弃任务详情中的修改", true);
      return;
    }
    if (action === "cancel") {
      const target = before[0];
      const blockReason = getTaskCancelBlockReason(target, activeFocusTaskId);
      if (blockReason) {
        showToast(blockReason, true);
        return;
      }
      const lockCancel = (busy: boolean) => {
        overduePending.current = busy;
        setOverdueBusy(busy);
        if (busy) postponingTaskIds.current.add(target.id);
        else postponingTaskIds.current.delete(target.id);
      };
      lockCancel(true);
      try {
        const cancelled = await cancelTask(target.id);
        setTasks((prev) => prev.map((t) => (t.id === cancelled.id ? cancelled : t)));
        if (selectedTaskId === cancelled.id) {
          setSelectedTaskId(null);
          setInspectorPreview(null);
        }
        showToast(`已取消「${cancelled.title}」`, false, async () => {
          try {
            const restored = await undoCancelTask(cancelled.id, cancelled.updatedAt);
            setTasks((prev) => prev.map((t) => (t.id === restored.id ? restored : t)));
            showToast(`已撤销取消「${restored.title}」`);
          } catch (error) {
            showToast(`撤销取消失败：${String(error)}`, true);
            void refreshWorkspace();
          }
        });
      } catch (error) {
        showToast(`取消任务失败：${String(error)}`, true);
        void refreshWorkspace();
      } finally {
        lockCancel(false);
      }
      return;
    }
    const occupancy = overdueOccupancy && todayOccupancy(latestTasks.current, occurrences, now.date);
    const result = planOverdue(before, action, now.date, now.minutes, settings.snapStep, occupancy);
    if (!result.changes) {
      showToast(result.error, true);
      return;
    }
    const lock = (busy: boolean) => {
      overduePending.current = busy;
      setOverdueBusy(busy);
      for (const { id } of before) {
        if (busy) postponingTaskIds.current.add(id);
        else postponingTaskIds.current.delete(id);
      }
    };
    lock(true);
    try {
      const saved = await saveOverdueChanges(result.changes);
      const first = before[0];
      const scheduled = saved.get(first.id)!;
      const message = before.length > 1 ? `已将 ${before.length} 项逾期任务排到今天`
        : action === "done" ? `已保留原日期并完成「${first.title}」`
          : action === "pool" ? `已将「${first.title}」移回待安排`
            : isMultiDay(first) ? `已将「${first.title}」延至今日`
              : scheduled.mode === "timeline" ? `已将「${first.title}」排入今日 ${fmtMinutes(scheduled.startMin)}–${fmtMinutes(scheduled.startMin + scheduled.duration)}`
                : `已将「${first.title}」排到今日全天`;
      if (action === "carry") flashWovenTask(first.id);
      showToast(message, false, async () => {
        if (overduePending.current || before.some(({ id }) => postponingTaskIds.current.has(id))) {
          showToast("任务正在保存，暂不能撤销", true);
          return;
        }
        if (inspectorDirtyRef.current && before.some(({ id }) => id === selectedTaskIdRef.current)) {
          showToast("请先保存或放弃任务详情中的修改", true);
          return;
        }
        lock(true);
        try {
          await saveOverdueChanges(before.map((task) => ({
            taskId: task.id, expectedUpdatedAt: saved.get(task.id)!.updatedAt, schedule: scheduleState(task),
          })));
          showToast("已撤销逾期任务操作");
        } catch (error) {
          showToast(`撤销失败：${String(error)}`, true);
          void refreshWorkspace();
        } finally {
          lock(false);
        }
      });
    } catch (error) {
      showToast(`处理逾期任务失败：${String(error)}`, true);
      void refreshWorkspace();
    } finally {
      lock(false);
    }
  };

  const handlePostponeTask = useCallback(async (task: Task) => {
    const pending = postponingTaskIds.current;
    const current = latestTasks.current.find((item) => item.id === task.id);
    if (!current || current.done || current.deletedAt || current.cancelledAt || current.mode === "pool" || pending.has(current.id)) return;
    if (isInspectorDirty && selectedTaskId === current.id) {
      showToast("请先保存或放弃任务详情中的修改", true);
      return;
    }
    const sourceDate = current.mode === "flex" ? current.dateStart : current.date;
    if (current.mode === "flex" && current.dateEnd !== sourceDate) return;
    if (current.subtasks.some((subtask) => subtask.schedule)) {
      showToast("请先调整或取消子任务的时间安排，再推迟这条任务", true);
      return;
    }
    const targetDate = shiftDate(sourceDate, 1);
    const saveDate = async (item: Task, dates: Pick<Task, "date" | "dateStart" | "dateEnd">) => {
      const saved = await updateTask(item.id, toTaskInput({ ...item, ...dates }));
      setTasks((prev) => prev.map((existing) => (existing.id === saved.id ? saved : existing)));
    };
    pending.add(current.id);
    try {
      await saveDate(current, { date: targetDate, dateStart: targetDate, dateEnd: targetDate });
      showToast(`已将「${current.title}」推迟至 ${formatDateShortCn(targetDate)}`, false, async () => {
        const latest = latestTasks.current.find((item) => item.id === current.id);
        if (!latest || latest.done || latest.mode !== current.mode || latest.date !== targetDate ||
          latest.dateStart !== targetDate || latest.dateEnd !== targetDate || pending.has(current.id)) {
          showToast("任务安排已变更，无法撤销推迟", true);
          return;
        }
        pending.add(current.id);
        try {
          await saveDate(latest, { date: current.date, dateStart: current.dateStart, dateEnd: current.dateEnd });
          showToast("已撤销推迟安排");
        } catch (error) {
          showToast(`撤销推迟失败：${String(error)}`, true);
        } finally {
          pending.delete(current.id);
        }
      });
    } catch (error) {
      showToast(`推迟任务失败：${String(error)}`, true);
    } finally {
      pending.delete(current.id);
    }
  }, [isInspectorDirty, selectedTaskId, showToast]);

  const persistTask = useCallback(
    async (nextTask: Task) => {
      try {
        const saved = await updateTask(nextTask.id, toTaskInput(nextTask, []));
        setTasks((prev) => prev.map((t) => (t.id === saved.id ? saved : t)));
      } catch (error) {
        showToast(`保存任务失败：${String(error)}`, true);
        void refreshWorkspace();
      }
    },
    [refreshWorkspace, showToast],
  );

  const handleSaveInspectorTask = useCallback(
    async (draftTask: Task, clearConflicts = false) => {
      try {
        const original = tasks.find((task) => task.id === draftTask.id);
        const saved = await updateTask(
          draftTask.id,
          toTaskInput(draftTask, computeChangedSubtaskDoneIds(original, draftTask), clearConflicts),
        );
        setTasks((prev) => prev.map((t) => (t.id === saved.id ? saved : t)));
        setInspectorPreview(null);
        setSelectedTaskId(null);
        showToast(clearConflicts ? "已保存修改并清除冲突的子任务排期" : "已保存任务修改");
        return true;
      } catch (error) {
        showToast(`保存任务失败：${String(error)}`, true);
        return false;
      }
    },
    [tasks, showToast],
  );

  const handleSaveAndLeaveInspector = useCallback(
    async (draftTask: Task, clearConflicts = false) => {
      try {
        const original = tasks.find((task) => task.id === draftTask.id);
        const saved = await updateTask(
          draftTask.id,
          toTaskInput(draftTask, computeChangedSubtaskDoneIds(original, draftTask), clearConflicts),
        );
        setTasks((prev) => prev.map((t) => (t.id === saved.id ? saved : t)));
        showToast(clearConflicts ? "已保存修改并清除冲突的子任务排期" : "已保存任务修改");
        applyInspectorLeave(pendingInspectorLeave ?? { kind: "close" });
        return true;
      } catch (error) {
        showToast(`保存任务失败：${String(error)}`, true);
        return false;
      }
    },
    [applyInspectorLeave, pendingInspectorLeave, tasks, showToast],
  );

  const handleUpdateTask = useCallback(
    (task: Task, patch: Partial<Task>) => {
      const next: Task = { ...task, ...patch };
      setTasks((prev) => prev.map((t) => (t.id === next.id ? next : t)));
      void persistTask(next);
    },
    [persistTask],
  );

  const handleToggleTaskDone = useCallback(
    (task: Task) => {
      const current = latestTasks.current.find((item) => item.id === task.id) ?? task;
      const nextDone = !current.done;
      const optimisticSubtasks = applyParentDoneToSubtasks(current.subtasks, nextDone);
      handleUpdateTask(current, { done: nextDone, subtasks: optimisticSubtasks });
      showToast(
        nextDone ? `已完成「${current.title}」` : `已恢复「${current.title}」为进行中`,
        false,
        () => {
          const latest = latestTasks.current.find((item) => item.id === current.id) ?? {
            ...current,
            done: nextDone,
            subtasks: optimisticSubtasks,
          };
          handleUpdateTask(latest, {
            done: current.done,
            subtasks: applyParentDoneToSubtasks(latest.subtasks, current.done),
          });
          showToast("已撤销状态变更");
        },
      );
    },
    [handleUpdateTask, showToast],
  );

  const handleToggleSubtaskDone = useCallback(
    async (task: Task, subtaskId: string) => {
      if (subtaskOrderPending.current.has(task.id)) return;
      const realTask = tasks.find((item) => item.id === task.id) ?? task;
      const current = realTask.subtasks.find((subtask) => subtask.id === subtaskId);
      if (!current) return;
      subtaskOrderPending.current.add(task.id);
      try {
        const saved = await setSubtaskDone(realTask.id, subtaskId, !current.done);
        setTasks((prev) => prev.map((item) => (item.id === saved.id ? saved : item)));
        setInspectorPreview((prev) => prev?.id === saved.id ? mergeSubtaskFacts(prev, saved) : prev);
      } catch (error) {
        showToast(`更新子任务失败：${String(error)}`, true);
        void refreshWorkspace();
      } finally {
        subtaskOrderPending.current.delete(task.id);
      }
    },
    [tasks, refreshWorkspace, showToast],
  );

  const handleScheduleSubtask = useCallback(
    async (task: Task, subtask: Subtask, schedule: SubtaskSchedule | null, successMessage?: string) => {
      const currentTask = tasks.find((item) => item.id === task.id) ?? task;
      const current = currentTask.subtasks.find((item) => item.id === subtask.id);
      if (!current || current.done || currentTask.mode !== "flex") throw new Error("该子任务目前不能调整时间安排");
      const previous = current.schedule ?? null;
      if (JSON.stringify(previous) === JSON.stringify(schedule)) return;
      const applySaved = (saved: Task) => {
        setTasks((prev) => prev.map((item) => (item.id === saved.id ? saved : item)));
        setInspectorPreview((prev) => prev?.id === saved.id ? mergeSubtaskFacts(prev, saved) : prev);
      };
      try {
        const saved = await setSubtaskSchedule(task.id, subtask.id, schedule);
        applySaved(saved);
        showToast(successMessage ?? (schedule ? "已更新子任务时间安排" : "已取消子任务时间安排"), false, async () => {
          try {
            applySaved(await setSubtaskSchedule(task.id, subtask.id, previous));
            showToast("已撤销时间安排变更");
          } catch (error) {
            showToast(`撤销时间安排失败：${String(error)}`, true);
          }
        });
      } catch (error) {
        showToast(`保存子任务安排失败：${String(error)}`, true);
        throw error;
      }
    },
    [tasks, showToast],
  );

  const handleQuickScheduleSubtask = useCallback(
    (task: Task, subtask: Subtask) => {
      const currentTask = tasks.find((item) => item.id === task.id) ?? task;
      const current = currentTask.subtasks.find((item) => item.id === subtask.id);
      if (!current || current.done || current.schedule || currentTask.mode !== "flex") return;
      const first = currentTask.dateStart;
      const last = currentTask.dateEnd || first;
      const date = selectedDate < first ? first : selectedDate > last ? last : selectedDate;
      const occupied = [
        ...tasks.filter((t) => t.mode === "timeline" && t.date === date),
        ...occurrences
          .filter((o) => o.mode === "timeline" && o.occurrenceDate === date)
          .map((o) => ({ startMin: o.startMin ?? 9 * 60 + 30, duration: o.duration })),
        ...tasks
          .filter((t) => t.mode === "flex" && !t.deletedAt)
          .flatMap((t) =>
            t.subtasks
              .filter((s) => s.schedule?.date === date)
              .map((s) => ({ startMin: s.schedule!.startMin, duration: s.schedule!.duration })),
          ),
      ];
      const preferredStart =
        date === clock.date ? Math.min(23 * 60 + 30, Math.round(clock.minutes / 30) * 30) : 9 * 60;
      const startMin = findAvailableSlot(occupied, 30, {
        preferredStartMin: preferredStart,
        snapStep: 30,
        minStart: date === clock.date ? 0 : 8 * 60,
        maxEnd: date === clock.date ? 24 * 60 : 22 * 60,
      });
      void handleScheduleSubtask(currentTask, current, { date, startMin, duration: 30 })
        .then(() => {
          navigate({ activeModule: "workbench", calendarView: "day", selectedDate: date });
          flashWovenTask(scheduledChildId(currentTask.id, current.id));
        })
        .catch(() => {});
    },
    [tasks, occurrences, selectedDate, clock.date, clock.minutes, handleScheduleSubtask, navigate, flashWovenTask],
  );

  const handleLocateSubtaskSchedule = useCallback(
    (task: Task, subtask: Subtask) => {
      const schedule = subtask.schedule;
      if (!schedule) return;
      navigate({ activeModule: "workbench", calendarView: "day", selectedDate: schedule.date });
      flashWovenTask(scheduledChildId(task.id, subtask.id));
    },
    [navigate, flashWovenTask],
  );

  const handleReorderSubtasks = useCallback(
    async (task: Task, subtasks: Task["subtasks"]) => {
      const savedTask = tasks.find((item) => item.id === task.id);
      if (!savedTask || subtaskOrderPending.current.has(task.id) || savedTask.subtasks.length !== subtasks.length) return;
      const byId = new Map(savedTask.subtasks.map((subtask) => [subtask.id, subtask]));
      const next = subtasks.map(({ id }) => byId.get(id));
      if (next.some((subtask) => !subtask)) return;
      subtaskOrderPending.current.add(task.id);
      try {
        await persistTask({ ...savedTask, subtasks: next.filter((subtask) => subtask !== undefined) });
      } finally {
        subtaskOrderPending.current.delete(task.id);
      }
    },
    [tasks, persistTask],
  );

  const handleReturnToPool = useCallback(
    (task: Task) => {
      if (task.done) return;
      const prevSnapshot = { mode: task.mode, date: task.date, startMin: task.startMin, dateStart: task.dateStart, dateEnd: task.dateEnd };
      handleUpdateTask(task, { mode: "pool", dateStart: task.date, dateEnd: task.date });
      showToast(`已将「${task.title}」移回待安排`, false, () => {
        handleUpdateTask({ ...task, mode: "pool" }, prevSnapshot);
        flashWovenTask(task.id);
        showToast("已撤销移回");
      });
    },
    [handleUpdateTask, showToast, flashWovenTask],
  );

  const handleQuickWeaveTask = useCallback(
    (task: Task, targetDate?: string) => {
      const date = targetDate ?? selectedDate;
      if (occurrenceStatus !== "ready" || date < from || date > to) {
        showToast(occurrenceStatus === "error" ? "重复事项加载失败，请在日历重试后再安排" : "重复事项尚未就绪，请稍后再安排", true);
        return;
      }
      const occupied = [
        ...tasks.filter((t) => t.mode === "timeline" && t.date === date && t.id !== task.id),
        ...occurrences
          .filter((o) => o.mode === "timeline" && o.occurrenceDate === date)
          .map((o) => ({ startMin: o.startMin ?? 9 * 60 + 30, duration: o.duration })),
      ];
      const preferredStart =
        date === clock.date ? Math.max(8 * 60, Math.min(20 * 60, clock.minutes + 15)) : 9 * 60 + 30;
      const startMin = findAvailableSlot(occupied, task.duration, {
        preferredStartMin: preferredStart,
        snapStep: settings.snapStep,
      });

      const prevSnapshot = { mode: task.mode, date: task.date, startMin: task.startMin, dateStart: task.dateStart, dateEnd: task.dateEnd };
      handleUpdateTask(task, { mode: "timeline", date, startMin, dateStart: date, dateEnd: date });
      navigate({ activeModule: "workbench", ...(targetDate ? { selectedDate: date } : {}) });
      flashWovenTask(task.id);
      showToast(`已排入 ${formatDateShortCn(date)} ${fmtMinutes(startMin)}（${fmtDuration(task.duration)}）`, false, () => {
        handleUpdateTask({ ...task, mode: "timeline", date, startMin }, prevSnapshot);
        showToast("已撤销排入，任务返回待安排");
      });
    },
    [selectedDate, tasks, occurrences, occurrenceStatus, from, to, clock.date, clock.minutes, settings.snapStep, handleUpdateTask, navigate, showToast, flashWovenTask],
  );

  const handleDropPoolTaskAt = useCallback(
    (taskId: string, startMin: number, targetDate?: string) => {
      const task = tasks.find((t) => t.id === taskId);
      if (!task) return;
      const date = targetDate ?? selectedDate;
      const prevSnapshot = { mode: task.mode, date: task.date, startMin: task.startMin, dateStart: task.dateStart, dateEnd: task.dateEnd };
      handleUpdateTask(task, { mode: "timeline", date, startMin, dateStart: date, dateEnd: date });
      flashWovenTask(task.id);
      showToast(`已排入 ${formatDateShortCn(date)} ${fmtMinutes(startMin)}（${fmtDuration(task.duration)}）`, false, () => {
        handleUpdateTask({ ...task, mode: "timeline", date, startMin }, prevSnapshot);
        showToast("已撤销排入");
      });
    },
    [tasks, selectedDate, handleUpdateTask, showToast, flashWovenTask],
  );

  const handleDropPoolTaskAsAllDay = useCallback(
    (taskId: string, date: string) => {
      const task = tasks.find((t) => t.id === taskId);
      if (!task) return;
      const prevSnapshot = { mode: task.mode, date: task.date, startMin: task.startMin, dateStart: task.dateStart, dateEnd: task.dateEnd };
      handleUpdateTask(task, { mode: "flex", date, dateStart: date, dateEnd: date });
      flashWovenTask(task.id);
      showToast(`已将「${task.title}」设为 ${formatDateShortCn(date)} 全天任务`, false, () => {
        handleUpdateTask({ ...task, mode: "flex", date, dateStart: date, dateEnd: date }, prevSnapshot);
        showToast("已撤销设为全天");
      });
    },
    [tasks, handleUpdateTask, showToast, flashWovenTask],
  );

  const handleDropPoolTaskOnDate = useCallback(
    (taskId: string, date: string) => {
      const task = tasks.find((t) => t.id === taskId);
      if (!task) return;
      handleQuickWeaveTask(task, date);
    },
    [tasks, handleQuickWeaveTask],
  );

  const handlePoolPointerDown = useCallback((task: Task, clientX: number, clientY: number) => {
    const next: PoolPointerDrag = {
      task,
      startX: clientX,
      startY: clientY,
      x: clientX,
      y: clientY,
      moved: false,
      hoverTimelineDate: null,
      hoverTimelineStartMin: null,
      hoverAllDayDate: null,
      hoverMiniDate: null,
      hoverMonthDate: null,
    };
    poolDragRef.current = next;
    setPoolDrag(next);
  }, []);

  const shouldSuppressPoolClick = useCallback(() => Date.now() < suppressPoolClickUntilRef.current, []);

  const isPoolDragSession = poolDrag !== null;
  useEffect(() => {
    if (!isPoolDragSession) return;

    function hitTestDropTarget(clientX: number, clientY: number, duration: number) {
      const hits = document.elementsFromPoint(clientX, clientY);
      const miniCell = hits.find((el) => el.classList.contains("dw-minical-cell") && el.hasAttribute("data-date"));
      if (miniCell) {
        return {
          hoverTimelineDate: null,
          hoverTimelineStartMin: null,
          hoverAllDayDate: null,
          hoverMiniDate: miniCell.getAttribute("data-date"),
          hoverMonthDate: null,
        };
      }
      const monthCell = hits.find((el) => el.classList.contains("dw-month-cell") && el.hasAttribute("data-date"));
      if (monthCell) {
        return {
          hoverTimelineDate: null,
          hoverTimelineStartMin: null,
          hoverAllDayDate: null,
          hoverMiniDate: null,
          hoverMonthDate: monthCell.getAttribute("data-date"),
        };
      }
      const allDayEl = hits.find((el) => el.hasAttribute("data-allday-drop"));
      if (allDayEl) {
        return {
          hoverTimelineDate: null,
          hoverTimelineStartMin: null,
          hoverAllDayDate: allDayEl.getAttribute("data-allday-drop"),
          hoverMiniDate: null,
          hoverMonthDate: null,
        };
      }
      const weekScrollEl = hits.find((el) => el.classList.contains("dw-week-scroll"));
      const weekColEl = hits.find((el) => el.hasAttribute("data-week-col"));
      if (weekScrollEl && weekColEl) {
        const scrollRect = weekScrollEl.getBoundingClientRect();
        const stickyTopEl = weekScrollEl.querySelector<HTMLElement>(".dw-week-sticky-top");
        const topEdge = stickyTopEl ? stickyTopEl.getBoundingClientRect().bottom : scrollRect.top;
        if (clientY < topEdge + 44) {
          weekScrollEl.scrollTop = Math.max(0, weekScrollEl.scrollTop - 12);
        } else if (clientY > scrollRect.bottom - 44) {
          weekScrollEl.scrollTop += 12;
        }
        const colRect = weekColEl.getBoundingClientRect();
        const relY = clientY - colRect.top;
        const snapped = Math.max(0, Math.min(24 * 60 - duration, snapMinutes(relY, settings.snapStep)));
        return {
          hoverTimelineDate: weekColEl.getAttribute("data-week-col"),
          hoverTimelineStartMin: snapped,
          hoverAllDayDate: null,
          hoverMiniDate: null,
          hoverMonthDate: null,
        };
      }
      const scrollEl = hits.find((el) => el.classList.contains("dw-timeline-scroll"));
      const gridEl = hits.find((el) => el.classList.contains("dw-timeline-grid"));
      if (scrollEl && gridEl) {
        const scrollRect = scrollEl.getBoundingClientRect();
        if (clientY < scrollRect.top + 44) {
          scrollEl.scrollTop = Math.max(0, scrollEl.scrollTop - 12);
        } else if (clientY > scrollRect.bottom - 44) {
          scrollEl.scrollTop += 12;
        }
        const gridRect = gridEl.getBoundingClientRect();
        const relY = clientY - gridRect.top;
        const snapped = Math.max(0, Math.min(24 * 60 - duration, snapMinutes(relY, settings.snapStep)));
        return {
          hoverTimelineDate: null,
          hoverTimelineStartMin: snapped,
          hoverAllDayDate: null,
          hoverMiniDate: null,
          hoverMonthDate: null,
        };
      }
      return {
        hoverTimelineDate: null,
        hoverTimelineStartMin: null,
        hoverAllDayDate: null,
        hoverMiniDate: null,
        hoverMonthDate: null,
      };
    }

    function handleMouseMove(e: MouseEvent) {
      const cur = poolDragRef.current;
      if (!cur) return;
      const moved = cur.moved || Math.hypot(e.clientX - cur.startX, e.clientY - cur.startY) > 5;
      if (!moved) return;
      const targets = hitTestDropTarget(e.clientX, e.clientY, cur.task.duration);
      const next: PoolPointerDrag = {
        ...cur,
        x: e.clientX,
        y: e.clientY,
        moved: true,
        ...targets,
      };
      poolDragRef.current = next;
      setPoolDrag(next);
    }

    function handleMouseUp(e: MouseEvent) {
      const cur = poolDragRef.current;
      poolDragRef.current = null;
      setPoolDrag(null);
      if (!cur || !cur.moved) return;
      suppressPoolClickUntilRef.current = Date.now() + 250;
      const targets = hitTestDropTarget(e.clientX, e.clientY, cur.task.duration);
      if (targets.hoverMiniDate) {
        handleDropPoolTaskOnDate(cur.task.id, targets.hoverMiniDate);
      } else if (targets.hoverMonthDate) {
        handleDropPoolTaskOnDate(cur.task.id, targets.hoverMonthDate);
      } else if (targets.hoverAllDayDate) {
        handleDropPoolTaskAsAllDay(cur.task.id, targets.hoverAllDayDate);
      } else if (targets.hoverTimelineStartMin !== null) {
        handleDropPoolTaskAt(cur.task.id, targets.hoverTimelineStartMin, targets.hoverTimelineDate ?? undefined);
      }
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        poolDragRef.current = null;
        setPoolDrag(null);
      }
    }

    function handleBlur() {
      poolDragRef.current = null;
      setPoolDrag(null);
    }

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("blur", handleBlur);
    };
  }, [isPoolDragSession, settings.snapStep, handleDropPoolTaskAt, handleDropPoolTaskAsAllDay, handleDropPoolTaskOnDate]);

  const subtaskParents = useMemo(
    () => activeDisplayedTasks.filter((task) => task.mode === "flex" && !task.deletedAt),
    [activeDisplayedTasks],
  );
  const subtaskDropPendingRef = useRef(new Set<string>());
  const handleDropSubtask = useCallback(
    (task: Task, subtask: Subtask, next: SubtaskSchedule) => {
      const key = JSON.stringify([task.id, subtask.id]);
      if (subtaskDropPendingRef.current.has(key) || subtask.done) return;
      subtaskDropPendingRef.current.add(key);
      void handleScheduleSubtask(task, subtask, next)
        .then(() => {
          flashWovenTask(scheduledChildId(task.id, subtask.id));
        })
        .catch(() => {})
        .finally(() => {
          subtaskDropPendingRef.current.delete(key);
        });
    },
    [handleScheduleSubtask, flashWovenTask],
  );
  const subtaskDrag = useSubtaskPointerDrag(
    subtaskParents,
    selectedDate,
    settings.snapStep,
    handleDropSubtask,
    (msg) => showToast(msg, true),
  );

  const handleMoveOrResizeTask = useCallback(
    (task: Task, nextStartMin: number, nextDuration: number, nextDate?: string) => {
      if (nextDate && nextDate !== task.date) {
        handleUpdateTask(task, {
          date: nextDate,
          dateStart: nextDate,
          dateEnd: nextDate,
          startMin: nextStartMin,
          duration: nextDuration,
        });
        showToast(
          `已调整至 ${formatDateShortCn(nextDate)} ${fmtMinutes(nextStartMin)}–${fmtMinutes(nextStartMin + nextDuration)}（${fmtDuration(nextDuration)}）`,
        );
      } else {
        handleUpdateTask(task, { startMin: nextStartMin, duration: nextDuration });
        showToast(`已更新：${fmtMinutes(nextStartMin)} – ${fmtMinutes(nextStartMin + nextDuration)}（${fmtDuration(nextDuration)}）`);
      }
    },
    [handleUpdateTask, showToast],
  );

  const handleInlineCreateTask = useCallback(
    async (title: string, tagId: string, priority: Priority, date: string, startMin: number, duration: number) => {
      try {
        const created = await createTask({
          title,
          note: "",
          mode: "timeline",
          tagId,
          priority,
          done: false,
          date,
          startMin,
          duration,
          dateStart: date,
          dateEnd: date,
          subtasks: [],
        });
        setTasks((prev) => [created, ...prev]);
        showToast(`已在 ${formatDateShortCn(date)} ${fmtMinutes(startMin)} 创建「${created.title}」`);
        return true;
      } catch (error) {
        showToast(`创建失败：${String(error)}`, true);
        return false;
      }
    },
    [showToast],
  );

  const handleQuickCapture = useCallback(
    async (rawText: string) => {
      if (createModalOpen) return false;
      try {
        const today = shanghaiNowParts().date;
        const parsed = parseQuickCapture(rawText, tags, settings.defaultDuration, settings.snapStep, {
          todayDate: today,
          defaultDate: selectedDate,
        });
        const targetDate = parsed.targetDate ?? selectedDate;
        const created = await createTask({
          title: parsed.title,
          note: "",
          mode: parsed.mode,
          tagId: parsed.tagId,
          priority: parsed.priority,
          done: false,
          date: targetDate,
          startMin: parsed.startMin,
          duration: parsed.duration,
          dateStart: targetDate,
          dateEnd: targetDate,
          subtasks: [],
        });
        setTasks((prev) => [created, ...prev]);
        const locateCreatedTask = () => {
          setMonthEntryDate(null);
          if (created.mode === "timeline") {
            if (activeModule !== "workbench" || calendarView !== "day" || targetDate !== selectedDate) {
              navigate({ activeModule: "workbench", calendarView: "day", selectedDate: targetDate });
            }
          } else if (created.mode === "flex") {
            if (activeModule !== "workbench" || targetDate !== selectedDate) {
              navigate({ activeModule: "workbench", calendarView, selectedDate: targetDate });
            }
          } else if (activeModule !== "workbench") {
            navigate({ activeModule: "workbench", calendarView, selectedDate });
          }
          flashWovenTask(created.id);
        };
        if (activeModule === "workbench") {
          locateCreatedTask();
        }
        const tg = tags.find((t) => t.id === created.tagId);
        const tgHint = tg ? ` · #${tg.name}` : "";
        const datePrefixText = targetDate !== selectedDate ? `${formatDateShortCn(targetDate)} ` : "";
        showToast(
          created.mode === "timeline"
            ? `已排入 ${datePrefixText}${fmtMinutes(created.startMin)}（${fmtDuration(created.duration)}${tgHint}）`
            : created.mode === "flex"
              ? `已加入${datePrefixText}全天安排${tgHint}`
              : `已加入待安排（${fmtDuration(created.duration)}${tgHint}）`,
          false,
          undefined,
          activeModule !== "workbench"
            ? { label: "定位查看", onClick: locateCreatedTask }
            : undefined,
        );
        return true;
      } catch (error) {
        showToast(`快速创建失败：${String(error)}`, true);
        return false;
      }
    },
    [
      createModalOpen,
      tags,
      settings.defaultDuration,
      settings.snapStep,
      activeModule,
      calendarView,
      selectedDate,
      navigate,
      flashWovenTask,
      showToast,
    ],
  );

  const handleCreateFromModal = useCallback(
    async (input: TaskInput, fromDraftId: string | null) => {
      try {
        const created = await createTask(input, fromDraftId);
        setTasks((prev) => [created, ...prev]);
        if (fromDraftId) {
          setDrafts((prev) => prev.filter((d) => d.id !== fromDraftId));
        }
        showToast(`已成功创建「${created.title}」`);
        return true;
      } catch (error) {
        showToast(`创建任务失败：${String(error)}`, true);
        return false;
      }
    },
    [showToast],
  );

  const handleCancelTask = useCallback(
    async (task: Task): Promise<boolean> => {
      const current = latestTasks.current.find((t) => t.id === task.id) ?? task;
      const reason = getTaskCancelBlockReason(current, activeFocusTaskId);
      if (reason) {
        showToast(reason, true);
        return false;
      }
      try {
        const cancelled = await cancelTask(current.id);
        setTasks((prev) => prev.map((t) => (t.id === cancelled.id ? cancelled : t)));
        if (selectedTaskIdRef.current === cancelled.id) {
          setSelectedTaskId(null);
          setInspectorPreview(null);
        }
        showToast(`已取消「${cancelled.title}」`, false, async () => {
          try {
            const restored = await undoCancelTask(cancelled.id, cancelled.updatedAt);
            setTasks((prev) => prev.map((t) => (t.id === restored.id ? restored : t)));
            showToast(`已撤销取消「${restored.title}」`);
          } catch (error) {
            showToast(`撤销取消失败：${String(error)}`, true);
            void refreshWorkspace();
          }
        });
        return true;
      } catch (error) {
        showToast(`取消任务失败：${String(error)}`, true);
        return false;
      }
    },
    [activeFocusTaskId, showToast, refreshWorkspace],
  );

  const handleRestartTask = useCallback(
    async (task: Task): Promise<boolean> => {
      const current = latestTasks.current.find((t) => t.id === task.id) ?? task;
      if (!current.cancelledAt) return false;
      const prevCancelledAt = current.cancelledAt;
      const wasExpired = isRestartTaskExpired(current, clock.date);
      try {
        const restarted = await restartTask(current.id);
        setTasks((prev) => prev.map((t) => (t.id === restarted.id ? restarted : t)));
        if (selectedTaskIdRef.current === restarted.id) {
          setInspectorPreview(null);
        }
        showToast(
          wasExpired && restarted.mode === "pool"
            ? `已重启「${restarted.title}」，已放入待安排`
            : `已重启「${restarted.title}」`,
          false,
          async () => {
            try {
              const reverted = await undoRestartTask({
                taskId: restarted.id,
                expectedUpdatedAt: restarted.updatedAt,
                mode: current.mode,
                date: current.date,
                dateStart: current.dateStart,
                dateEnd: current.dateEnd,
                cancelledAt: prevCancelledAt,
              });
              setTasks((prev) => prev.map((t) => (t.id === reverted.id ? reverted : t)));
              showToast(`已撤销重启「${reverted.title}」`);
            } catch (error) {
              showToast(`撤销重启失败：${String(error)}`, true);
              void refreshWorkspace();
            }
          },
        );
        return true;
      } catch (error) {
        showToast(`重启任务失败：${String(error)}`, true);
        return false;
      }
    },
    [clock.date, showToast, refreshWorkspace],
  );

  const handleSoftDeleteTask = useCallback(
    async (task: Task): Promise<boolean> => {
      try {
        const deleted = await softDeleteTask(task.id);
        setTasks((prev) => prev.filter((t) => t.id !== task.id));
        setTrash((prev) => [deleted, ...prev]);
        setSelectedTaskId(null);
        showToast("已移入回收站", false, async () => {
          try {
            const restored = await restoreTask(deleted.id);
            setTrash((prev) => prev.filter((t) => t.id !== deleted.id));
            setTasks((prev) => [restored, ...prev]);
            showToast(`已撤销，恢复「${restored.title}」`);
          } catch (err) {
            showToast(`撤销失败：${String(err)}`, true);
          }
        });
        return true;
      } catch (error) {
        showToast(`移入回收站失败：${String(error)}`, true);
        return false;
      }
    },
    [showToast],
  );

  const handleRestoreTask = useCallback(
    async (task: Task): Promise<boolean> => {
      try {
        const restored = await restoreTask(task.id);
        setTrash((prev) => prev.filter((t) => t.id !== task.id));
        setTasks((prev) => [restored, ...prev]);
        showToast(`已恢复「${restored.title}」`);
        return true;
      } catch (error) {
        showToast(`恢复任务失败：${String(error)}`, true);
        return false;
      }
    },
    [showToast],
  );

  const handlePurgeTask = useCallback(
    async (taskId: string) => {
      try {
        await purgeTask(taskId);
        setTrash((prev) => prev.filter((t) => t.id !== taskId));
        showToast("已彻底删除");
        return true;
      } catch (error) {
        showToast(`删除失败：${String(error)}`, true);
        return false;
      }
    },
    [showToast],
  );

  const handleEmptyTrash = useCallback(async (kind: TrashKind) => {
    try {
      await emptyTrash(kind);
      if (kind === "task") setTrash([]);
      else setTrashedNotes([]);
      showToast(kind === "task" ? "已清空回收站中的任务" : "已清空回收站中的便签");
      return true;
    } catch (error) {
      showToast(`清空回收站失败：${String(error)}`, true);
      return false;
    }
  }, [showToast]);

  // ---- Notes ----

  const sortActiveNotes = useCallback((list: Note[]) => {
    return list
      .slice()
      .sort(
        (a, b) =>
          Number(b.pinned) - Number(a.pinned) ||
          b.updatedAt.localeCompare(a.updatedAt) ||
          b.createdAt.localeCompare(a.createdAt),
      );
  }, []);

  const handleCreateNoteGroup = useCallback(
    async (name: string): Promise<NoteGroup | null> => {
      try {
        const created = await createNoteGroup(name);
        setNoteGroups((prev) =>
          [...prev.filter((g) => g.id !== created.id), created].sort(
            (a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt),
          ),
        );
        showToast(`已新建分组「${created.name}」`);
        return created;
      } catch (error) {
        showToast(`新建分组失败：${String(error)}`, true);
        return null;
      }
    },
    [showToast],
  );

  const handleUpdateNoteGroup = useCallback(
    async (groupId: string, name: string): Promise<NoteGroup | null> => {
      try {
        const updated = await updateNoteGroup(groupId, name);
        setNoteGroups((prev) => prev.map((g) => (g.id === updated.id ? updated : g)));
        showToast(`分组已重命名为「${updated.name}」`);
        return updated;
      } catch (error) {
        showToast(`重命名分组失败：${String(error)}`, true);
        return null;
      }
    },
    [showToast],
  );

  const handleDeleteNoteGroup = useCallback(
    async (groupId: string): Promise<boolean> => {
      try {
        await deleteNoteGroup(groupId);
        setNoteGroups((prev) => prev.filter((g) => g.id !== groupId));
        setNotes((prev) => prev.map((n) => (n.groupId === groupId ? { ...n, groupId: "" } : n)));
        setTrashedNotes((prev) => prev.map((n) => (n.groupId === groupId ? { ...n, groupId: "" } : n)));
        showToast("已删除分组，组内便签已移至「未分组」");
        return true;
      } catch (error) {
        showToast(`删除分组失败：${String(error)}`, true);
        return false;
      }
    },
    [showToast],
  );

  const handleReorderNoteGroups = useCallback(
    async (groupIds: string[]): Promise<boolean> => {
      try {
        const next = await reorderNoteGroups(groupIds);
        setNoteGroups(next);
        return true;
      } catch (error) {
        showToast(`调整分组顺序失败：${String(error)}`, true);
        return false;
      }
    },
    [showToast],
  );

  const handleMoveNoteToGroup = useCallback(
    async (noteId: string, groupId: string): Promise<Note | null> => {
      try {
        const updated = await moveNoteToGroup(noteId, groupId);
        setNotes((prev) => sortActiveNotes(prev.map((n) => (n.id === updated.id ? updated : n))));
        return updated;
      } catch (error) {
        showToast(`移动便签失败：${String(error)}`, true);
        return null;
      }
    },
    [sortActiveNotes, showToast],
  );

  const openSavedNote = useCallback((noteId: string) => {
    requestInspectorLeave({ kind: "switchModule", module: "notes", noteId });
  }, [requestInspectorLeave]);

  const handleQuickCaptureNote = useCallback(
    async (input: NoteInput, targetId: string): Promise<boolean> => {
      if (createModalOpen) return false;
      try {
        if (targetId) {
          setAppendingNote(true);
          if (noteFlushRef.current && !(await noteFlushRef.current())) return false;
        }
        const saved = targetId
          ? await appendNote(targetId, [input.title ? `## ${input.title}` : "", input.content].filter(Boolean).join("\n\n"))
          : await createNote(input);
        setNotes((prev) => sortActiveNotes([saved, ...prev.filter((n) => n.id !== saved.id)]));
        const group = noteGroups.find((g) => g.id === saved.groupId)?.name ?? "未分组";
        showToast(
          targetId ? `已追加到「${getNoteDisplayTitle(saved)}」` : `便签已保存到「${group}」`,
          false,
          undefined,
          { label: "继续写", onClick: () => openSavedNote(saved.id) },
        );
        return true;
      } catch (error) {
        showToast(`保存便签失败：${String(error)}`, true);
        return false;
      } finally {
        if (targetId) setAppendingNote(false);
      }
    },
    [createModalOpen, noteGroups, sortActiveNotes, showToast, openSavedNote],
  );

  const handleCreateNote = useCallback(
    async (input: NoteInput): Promise<Note | null> => {
      try {
        const created = await createNote(input);
        setNotes((prev) => sortActiveNotes([created, ...prev.filter((n) => n.id !== created.id)]));
        return created;
      } catch (error) {
        showToast(`新建便签失败：${String(error)}`, true);
        return null;
      }
    },
    [sortActiveNotes, showToast],
  );

  const handleUpdateNote = useCallback(
    async (noteId: string, input: NoteInput): Promise<Note | null> => {
      try {
        const updated = await updateNote(noteId, input);
        setNotes((prev) => sortActiveNotes(prev.map((n) => (n.id === updated.id ? updated : n))));
        return updated;
      } catch (error) {
        showToast(`保存便签失败：${String(error)}`, true);
        return null;
      }
    },
    [sortActiveNotes, showToast],
  );

  const handleSoftDeleteNote = useCallback(
    async (note: Note): Promise<boolean> => {
      try {
        const deleted = await softDeleteNote(note.id);
        setNotes((prev) => prev.filter((n) => n.id !== note.id));
        setTrashedNotes((prev) => [deleted, ...prev.filter((n) => n.id !== deleted.id)]);
        showToast("便签已移入回收站", false, async () => {
          const restored = await restoreNote(deleted.id);
          setTrashedNotes((prev) => prev.filter((n) => n.id !== deleted.id));
          setNotes((prev) => sortActiveNotes([restored, ...prev.filter((n) => n.id !== restored.id)]));
          showToast("已撤销删除");
        });
        return true;
      } catch (error) {
        showToast(`删除便签失败：${String(error)}`, true);
        return false;
      }
    },
    [sortActiveNotes, showToast],
  );

  const handleRestoreNote = useCallback(
    async (note: Note): Promise<boolean> => {
      try {
        const restored = await restoreNote(note.id);
        setTrashedNotes((prev) => prev.filter((n) => n.id !== note.id));
        setNotes((prev) => sortActiveNotes([restored, ...prev.filter((n) => n.id !== restored.id)]));
        showToast("已恢复便签", false, undefined, { label: "查看", onClick: () => openSavedNote(restored.id) });
        return true;
      } catch (error) {
        showToast(`恢复便签失败：${String(error)}`, true);
        return false;
      }
    },
    [sortActiveNotes, showToast, openSavedNote],
  );

  const handlePurgeNote = useCallback(
    async (noteId: string): Promise<boolean> => {
      try {
        await purgeNote(noteId);
        setTrashedNotes((prev) => prev.filter((n) => n.id !== noteId));
        showToast("已彻底删除便签");
        return true;
      } catch (error) {
        showToast(`删除便签失败：${String(error)}`, true);
        return false;
      }
    },
    [showToast],
  );

  const handleConvertNoteToTask = useCallback(
    (note: Note) => {
      if (createModalOpen) return;
      const firstLine = note.content
        .replace(/\r\n/g, "\n")
        .split("\n")
        .map((line) => line.replace(/^#+\s*/, "").replace(/^[-*]\s+(\[[ xX]\]\s*)?/, "").trim())
        .find(Boolean);
      setModalDraft(null);
      setModalSeed({
        title: note.title.trim() || firstLine || "",
        note: note.content,
        tagId: note.tagId,
        date: note.linkedDate || selectedDate,
      });
      setCreateModalOpen(true);
    },
    [createModalOpen, selectedDate],
  );

  // ---- Drafts ----

  const handleSaveDraft = useCallback(
    async (input: DraftInput) => {
      try {
        const saved = await upsertDraft(input);
        setDrafts((prev) => {
          const exists = prev.some((d) => d.id === saved.id);
          return exists ? prev.map((d) => (d.id === saved.id ? saved : d)) : [saved, ...prev];
        });
        showToast("未提交内容已暂存至草稿箱");
        return true;
      } catch (error) {
        showToast(`暂存草稿失败：${String(error)}`, true);
        return false;
      }
    },
    [showToast],
  );

  const handleDeleteDraft = useCallback(
    async (draftId: string): Promise<boolean> => {
      try {
        await deleteDraft(draftId);
        setDrafts((prev) => prev.filter((d) => d.id !== draftId));
        showToast("已删除草稿");
        return true;
      } catch (error) {
        showToast(`删除草稿失败：${String(error)}`, true);
        return false;
      }
    },
    [showToast],
  );

  // ---- Recurring Rules & Occurrences ----

  const handleCreateRule = useCallback(
    async (input: RecurringRuleInput) => {
      try {
        const created = await createRecurringRule(input);
        setRecurringRules((prev) => [created, ...prev]);
        showToast(`已新建重复规则「${created.title}」`);
        return true;
      } catch (error) {
        showToast(`创建重复规则失败：${String(error)}`, true);
        return false;
      }
    },
    [showToast],
  );

  const handleUpdateRule = useCallback(
    async (ruleId: string, input: RecurringRuleInput) => {
      try {
        const updated = await updateRecurringRule(ruleId, input);
        setRecurringRules((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
        showToast(`已保存重复规则「${updated.title}」`);
        return true;
      } catch (error) {
        showToast(`更新重复规则失败：${String(error)}`, true);
        return false;
      }
    },
    [showToast],
  );

  const handleToggleRule = useCallback(
    async (rule: RecurringRule) => {
      try {
        const updated = await toggleRecurringRule(rule.id, !rule.active);
        setRecurringRules((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
        showToast(`「${updated.title}」已${updated.active ? "启用" : "暂停"}`);
      } catch (error) {
        showToast(`切换状态失败：${String(error)}`, true);
      }
    },
    [showToast],
  );

  const handleArchiveRule = useCallback(
    async (ruleId: string): Promise<boolean> => {
      try {
        const archived = await archiveRecurringRule(ruleId);
        setRecurringRules((prev) => prev.filter((r) => r.id !== ruleId));
        setArchivedRecurringRules((prev) => [archived, ...prev.filter((r) => r.id !== archived.id)]);
        showToast("已归档重复规则，可在「已归档」分栏查看或恢复");
        return true;
      } catch (error) {
        showToast(`归档重复规则失败：${String(error)}`, true);
        return false;
      }
    },
    [showToast],
  );

  const handleRestoreRule = useCallback(
    async (rule: RecurringRule): Promise<boolean> => {
      try {
        const restored = await restoreRecurringRule(rule.id);
        setArchivedRecurringRules((prev) => prev.filter((r) => r.id !== rule.id));
        setRecurringRules((prev) => [restored, ...prev.filter((r) => r.id !== restored.id)]);
        showToast(`已恢复重复规则「${restored.title}」`);
        return true;
      } catch (error) {
        showToast(`恢复重复规则失败：${String(error)}`, true);
        return false;
      }
    },
    [showToast],
  );

  const handleToggleOccurrenceDone = useCallback(
    async (occ: RecurringOccurrence) => {
      try {
        const updated = await setRecurringOccurrenceState({
          ruleId: occ.ruleId,
          occurrenceDate: occ.occurrenceDate,
          done: !occ.done,
        });
        const ruleIsActive = recurringRules.some((r) => r.id === occ.ruleId && r.active);
        setOccurrenceResult((prev) =>
          !prev?.items
            ? prev
            : {
                ...prev,
                items:
                  !updated.done && !ruleIsActive
                    ? prev.items.filter((o) => o.id !== occ.id)
                    : prev.items.map((o) => (o.id === occ.id ? updated : o)),
              },
        );
        setInsightsOccVersion((v) => v + 1);
      } catch (error) {
        showToast(`更新重复事项失败：${String(error)}`, true);
      }
    },
    [recurringRules, showToast],
  );

  const handleToggleOccurrenceSubtaskDone = useCallback(
    async (occ: RecurringOccurrence, subtaskId: string) => {
      const currentOcc = occurrenceResult?.items?.find((item) => item.id === occ.id) ?? occ;
      const targetSub = (currentOcc.subtasks ?? []).find((sub) => sub.id === subtaskId);
      if (!targetSub) return;
      try {
        const updated = await setRecurringOccurrenceSubtaskDone(
          currentOcc.ruleId,
          currentOcc.occurrenceDate,
          subtaskId,
          !targetSub.done,
        );
        setOccurrenceResult((prev) =>
          !prev?.items
            ? prev
            : {
                ...prev,
                items: prev.items.map((o) => (o.id === currentOcc.id ? updated : o)),
              },
        );
        setInsightsOccVersion((v) => v + 1);
      } catch (error) {
        showToast(`更新重复子任务失败：${String(error)}`, true);
      }
    },
    [occurrenceResult, showToast],
  );

  const postponingOccIdsRef = useRef<Set<string>>(new Set());

  const handlePostponeOccurrence = useCallback(
    async (occ: RecurringOccurrence) => {
      if (occ.done || postponingOccIdsRef.current.has(occ.id)) return;
      postponingOccIdsRef.current.add(occ.id);
      try {
        const res = await postponeRecurringOccurrence({
          ruleId: occ.ruleId,
          occurrenceDate: occ.occurrenceDate,
        });
        if (res.status === "blocked_duplicate") {
          showToast(res.message ?? `${formatDateShortCn(res.targetDate)} 已有同一重复事项，无需推迟`);
          return;
        }
        const createdTask = res.createdTask;
        if (!createdTask) return;
        setOccurrenceResult((prev) =>
          !prev?.items
            ? prev
            : { ...prev, items: prev.items.filter((o) => o.id !== occ.id) },
        );
        setTasks((prev) => [createdTask, ...prev.filter((t) => t.id !== createdTask.id)]);
        setInsightsOccVersion((v) => v + 1);
        const timeSuffix =
          createdTask.mode === "timeline"
            ? ` ${fmtMinutes(createdTask.startMin)}–${fmtMinutes(createdTask.startMin + createdTask.duration)}`
            : "（全天）";
        showToast(
          `已将「${occ.title}」推迟至 ${formatDateShortCn(res.targetDate)}${timeSuffix}`,
          false,
          async () => {
            try {
              await undoPostponeRecurringOccurrence({
                ruleId: occ.ruleId,
                occurrenceDate: occ.occurrenceDate,
                taskId: createdTask.id,
              });
              setTasks((prev) => prev.filter((t) => t.id !== createdTask.id));
              setOccurrenceRetry((n) => n + 1);
              setInsightsOccVersion((v) => v + 1);
              showToast("已撤销推迟安排");
            } catch (err) {
              showToast(`撤销推迟失败：${String(err)}`, true);
            }
          },
        );
      } catch (error) {
        showToast(`推迟重复事项失败：${String(error)}`, true);
      } finally {
        postponingOccIdsRef.current.delete(occ.id);
      }
    },
    [showToast],
  );

  const handleSkipOccurrence = useCallback(
    async (occ: RecurringOccurrence) => {
      try {
        await setRecurringOccurrenceState({
          ruleId: occ.ruleId,
          occurrenceDate: occ.occurrenceDate,
          skipped: true,
        });
        setOccurrenceResult((prev) =>
          !prev?.items
            ? prev
            : { ...prev, items: prev.items.filter((o) => o.id !== occ.id) },
        );
        showToast(`已移除 ${formatDateShortCn(occ.occurrenceDate)} 的「${occ.title}」`, false, async () => {
          try {
            await setRecurringOccurrenceState({
              ruleId: occ.ruleId,
              occurrenceDate: occ.occurrenceDate,
              skipped: false,
            });
            setOccurrenceRetry((n) => n + 1);
            showToast("已撤销移除重复安排");
          } catch (err) {
            showToast(`撤销失败：${String(err)}`, true);
          }
        });
      } catch (error) {
        showToast(`移除重复事项失败：${String(error)}`, true);
      }
    },
    [showToast],
  );

  const handleInspectRecurringRule = useCallback(
    (ruleId: string) => {
      requestInspectorLeave({ kind: "inspectRule", ruleId });
    },
    [requestInspectorLeave],
  );

  const handleRequestRescheduleOccurrence = useCallback(
    (
      occ: RecurringOccurrence,
      origStartMin: number,
      origDuration: number,
      nextStartMin: number,
      nextDuration: number,
    ) => {
      setPendingOccReschedule({ occ, origStartMin, origDuration, nextStartMin, nextDuration });
    },
    [],
  );

  const handleConfirmRescheduleOccurrence = useCallback(
    async (scope: RescheduleRecurringScope) => {
      if (!pendingOccReschedule || reschedulingOcc) return;
      const { occ, origStartMin, origDuration, nextStartMin, nextDuration } = pendingOccReschedule;
      setReschedulingOcc(true);
      try {
        const res = await rescheduleRecurringOccurrence({
          ruleId: occ.ruleId,
          occurrenceDate: occ.occurrenceDate,
          startMin: nextStartMin,
          duration: nextDuration,
          scope,
        });
        setRecurringRules(res.recurringRules);
        setOccurrenceRetry((n) => n + 1);
        setPendingOccReschedule(null);
        const rangeLabel = `${fmtMinutes(nextStartMin)}–${fmtMinutes(nextStartMin + nextDuration)}（${fmtDuration(nextDuration)}）`;
        if (scope === "single") {
          showToast(
            `已仅调整 ${formatDateShortCn(occ.occurrenceDate)} 的「${occ.title}」至 ${rangeLabel}`,
            false,
            async () => {
              try {
                await setRecurringOccurrenceState({
                  ruleId: occ.ruleId,
                  occurrenceDate: occ.occurrenceDate,
                  overrideStartMin: origStartMin,
                  overrideDuration: origDuration,
                });
                setOccurrenceRetry((n) => n + 1);
                showToast("已撤销本次重复时间调整");
              } catch (err) {
                showToast(`撤销失败：${String(err)}`, true);
              }
            },
          );
        } else {
          showToast(`已将 ${formatDateShortCn(occ.occurrenceDate)} 及后续「${occ.title}」调整为 ${rangeLabel}`);
        }
      } catch (error) {
        showToast(`调整重复时间失败：${String(error)}`, true);
      } finally {
        setReschedulingOcc(false);
      }
    },
    [pendingOccReschedule, reschedulingOcc, showToast],
  );

  // ---- Tags & Settings ----

  const handleCreateTag = useCallback(
    async (name: string, color: TagColor, parentId?: string): Promise<boolean> => {
      try {
        const created = await createTag(name, color, parentId);
        setTags((prev) => [...prev, created]);
        showToast(created.parentId ? `已新增二级标签 #${created.name}` : `已新增标签 #${created.name}`);
        return true;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        showToast(`新增标签失败：${message}`, true);
        return false;
      }
    },
    [showToast],
  );

  const handleUpdateTag = useCallback(
    async (tagId: string, name: string, color: TagColor, parentId?: string): Promise<boolean> => {
      try {
        const updated = await updateTag(tagId, name, color, parentId);
        setTags((prev) =>
          prev.map((t) => {
            if (t.id === updated.id) return updated;
            if (!updated.parentId && t.parentId === updated.id) {
              return { ...t, color: updated.color };
            }
            return t;
          }),
        );
        showToast(`已更新标签 #${updated.name}`);
        return true;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        showToast(`更新标签失败：${message}`, true);
        return false;
      }
    },
    [showToast],
  );

  const handleDeleteTag = useCallback(
    async (tagId: string): Promise<boolean> => {
      try {
        const target = tags.find((t) => t.id === tagId);
        const parentId = target?.parentId?.trim() ?? "";
        await deleteTag(tagId);
        if (parentId) {
          const fallback = tags.some((t) => t.id === parentId) ? parentId : "";
          setTags((prev) => prev.filter((t) => t.id !== tagId));
          setTasks((prev) => prev.map((t) => (t.tagId === tagId ? { ...t, tagId: fallback } : t)));
          setTrash((prev) => prev.map((t) => (t.tagId === tagId ? { ...t, tagId: fallback } : t)));
          setDrafts((prev) => prev.map((d) => (d.tagId === tagId ? { ...d, tagId: fallback } : d)));
          setNotes((prev) => prev.map((n) => (n.tagId === tagId ? { ...n, tagId: fallback } : n)));
          setTrashedNotes((prev) => prev.map((n) => (n.tagId === tagId ? { ...n, tagId: fallback } : n)));
          setRecurringRules((prev) => prev.map((r) => (r.tagId === tagId ? { ...r, tagId: fallback } : r)));
          setArchivedRecurringRules((prev) => prev.map((r) => (r.tagId === tagId ? { ...r, tagId: fallback } : r)));
          showToast(fallback ? "已删除二级标签，关联事项已退回父标签" : "已删除标签");
        } else {
          const removedIds = new Set<string>([
            tagId,
            ...tags.filter((t) => t.parentId === tagId).map((t) => t.id),
          ]);
          setTags((prev) => prev.filter((t) => !removedIds.has(t.id)));
          setTasks((prev) => prev.map((t) => (removedIds.has(t.tagId) ? { ...t, tagId: "" } : t)));
          setTrash((prev) => prev.map((t) => (removedIds.has(t.tagId) ? { ...t, tagId: "" } : t)));
          setDrafts((prev) => prev.map((d) => (removedIds.has(d.tagId) ? { ...d, tagId: "" } : d)));
          setNotes((prev) => prev.map((n) => (removedIds.has(n.tagId) ? { ...n, tagId: "" } : n)));
          setTrashedNotes((prev) => prev.map((n) => (removedIds.has(n.tagId) ? { ...n, tagId: "" } : n)));
          setRecurringRules((prev) => prev.map((r) => (removedIds.has(r.tagId) ? { ...r, tagId: "" } : r)));
          setArchivedRecurringRules((prev) => prev.map((r) => (removedIds.has(r.tagId) ? { ...r, tagId: "" } : r)));
          showToast(removedIds.size > 1 ? "已删除标签及其二级标签" : "已删除标签");
        }
        return true;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        showToast(message, true);
        return false;
      }
    },
    [tags, showToast],
  );

  const handleUpdateSetting = useCallback(
    async <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
      if (!loaded || settingWritePending.current) return;
      const keyMap: Record<keyof AppSettings, string> = {
        themeMode: "ui.theme_mode",
        themeStyle: "ui.theme_style",
        showLunar: "ui.show_lunar",
        snapStep: "ui.snap_step",
        defaultDuration: "ui.default_duration",
        enableDragCreate: "ui.enable_drag_create",
        autoDraft: "ui.auto_draft",
        newTaskShortcut: "ui.shortcut.new_task",
        reminderEnabled: "ui.reminder.enabled",
        taskLeadMinutes: "ui.reminder.task_lead",
        closeToTray: "ui.desktop.close_to_tray",
        autoCheckAppUpdates: "ui.app_update.auto_check",
      };
      settingWritePending.current = true;
      setSavingSettings(true);
      try {
        await setUiSetting(keyMap[key], String(value));
        if (key === "reminderEnabled" && value === true) {
          const lead = settings.taskLeadMinutes > 0 ? settings.taskLeadMinutes : 5;
          await setUiSetting("ui.reminder.task_lead", String(lead));
        }
        settingsVersion.current += 1;
        setSettings((prev) => ({
          ...prev,
          [key]: value,
          ...(key === "reminderEnabled" && value === true && prev.taskLeadMinutes <= 0
            ? { taskLeadMinutes: 5 }
            : {}),
        }));
        if (key === "reminderEnabled") {
          showToast(value ? "已开启任务桌面通知" : "已关闭任务桌面通知");
        } else if (key === "themeMode") {
          showToast(
            value === "system"
              ? "主应用外观已设为跟随系统"
              : value === "dark"
                ? "主应用已切换为暗色模式"
                : "主应用已切换为浅色模式",
          );
        } else if (key === "themeStyle") {
          showToast(`界面主题已切换为：${THEME_STYLE_LABELS[value as AppSettings["themeStyle"]]}`);
        } else if (key === "newTaskShortcut") {
          showToast(value ? `新建任务快捷键已设为 ${String(value)}` : "已关闭新建任务快捷键");
        } else {
          showToast("偏好设置已生效");
        }
      } catch (error) {
        showToast(`保存设置失败：${String(error)}`, true);
      } finally {
        settingWritePending.current = false;
        setSavingSettings(false);
      }
    },
    [loaded, settings.taskLeadMinutes, showToast],
  );

  const handleQuickToggleTheme = useCallback(async () => {
    if (!loaded || settingWritePending.current) return;
    const nextMode = nextThemeMode(settings.themeMode);
    settingWritePending.current = true;
    setSavingSettings(true);
    try {
      await setUiSetting("ui.theme_mode", nextMode);
      settingsVersion.current += 1;
      setSettings((prev) => ({ ...prev, themeMode: nextMode }));
      const nextResolved = resolveThemeMode(nextMode, systemPrefersDark);
      const label =
        nextMode === "system"
          ? `跟随系统（当前${nextResolved === "dark" ? "暗色" : "浅色"}）`
          : THEME_MODE_LABELS[nextMode];
      showToast(`外观已切换为：${label}`);
    } catch (error) {
      showToast(`切换外观失败：${String(error)}`, true);
    } finally {
      settingWritePending.current = false;
      setSavingSettings(false);
    }
  }, [loaded, settings.themeMode, systemPrefersDark, showToast]);

  const selectWorkbenchDate = (date: string) => {
    setMonthEntryDate(null);
    navigate({ selectedDate: date });
  };
  const enterDayView = (date: string) => {
    setMonthEntryDate(calendarView === "month" && date === clock.date ? date : null);
    navigate({ activeModule: "workbench", selectedDate: date, calendarView: "day" });
  };

  const currentWorkbenchSnapshot = currentLocation.workbenchSnapshot;
  const workbenchRestoreLeftPanel =
    navigation.restoreMountedWorkbench && currentWorkbenchSnapshot?.leftPanel
      ? { token: navigation.restoreToken, snapshot: currentWorkbenchSnapshot.leftPanel }
      : null;
  const workbenchRestoreDayScroll =
    navigation.restoreMountedWorkbench &&
    currentWorkbenchSnapshot?.dayScrollTop !== null &&
    currentWorkbenchSnapshot?.dayScrollTop !== undefined
      ? { token: navigation.restoreToken, scrollTop: currentWorkbenchSnapshot.dayScrollTop }
      : null;
  const workbenchRestoreWeekScroll =
    navigation.restoreMountedWorkbench &&
    currentWorkbenchSnapshot?.weekScrollTop !== null &&
    currentWorkbenchSnapshot?.weekScrollTop !== undefined
      ? { token: navigation.restoreToken, scrollTop: currentWorkbenchSnapshot.weekScrollTop }
      : null;
  const workbenchRestoreMonthScroll =
    navigation.restoreMountedWorkbench && currentWorkbenchSnapshot
      ? { token: navigation.restoreToken, scrollTop: currentWorkbenchSnapshot.monthScrollTop }
      : null;

  return (
    <div className={`win-app${poolDrag?.moved || subtaskDrag.drag?.moved ? " is-pool-dragging" : ""}`}>
      <FocusProvider today={clock.date} revision={pomo?.historyRevision ?? 0}>
      <TitleBar
        activeModule={activeModule}
        calendarView={calendarView}
        canGoBack={navigation.index > 0}
        canGoForward={navigation.index < navigation.entries.length - 1}
        onStepHistory={(step) => requestInspectorLeave({ kind: "stepHistory", step })}
        onSwitchCalendarView={(v) => {
          if (v === "day" && calendarView === "month") enterDayView(selectedDate);
          else navigate({ activeModule: "workbench", calendarView: v });
        }}
        quickCapture={
          <TopQuickCapture
            activeModule={activeModule}
            tags={tags}
            notes={notes}
            noteGroups={noteGroups}
            getNotesContext={() => notesSnapshotGetterRef.current?.()}
            todayDate={clock.date}
            selectedDate={selectedDate}
            nowMinutes={clock.minutes}
            defaultDuration={settings.defaultDuration}
            snapStep={settings.snapStep}
            newTaskShortcut={settings.newTaskShortcut}
            modalOpen={createModalOpen}
            onQuickCapture={handleQuickCapture}
            onQuickCaptureNote={handleQuickCaptureNote}
            onCreateNoteGroup={handleCreateNoteGroup}
            quickText={quickText}
            onQuickTextChange={setQuickText}
            onNoteDraftChange={setHasQuickNote}
            onOpenCreateModal={(draft) => {
              if (createModalOpen) return;
              setDraftsOpen(false);
              setModalSeed(null);
              setModalDraft(draft);
              setCreateModalOpen(true);
            }}
          />
        }
        user={user}
        onOpenAccount={() => {
          if (selectedTaskId) {
            requestInspectorLeave({ kind: "switchModule", module: "settings" });
          } else {
            navigate({ activeModule: "settings" });
            setDraftsOpen(false);
          }
        }}
        pomodoroWidget={
          <PomodoroTitleBarWidget
            state={pomo}
            windowVisible={pomodoroPanelOpen}
            onToggleWindow={handleTogglePomodoroPanel}
          />
        }
      />
      <WebPomodoroPanel
        open={pomodoroPanelOpen}
        onClose={() => setPomodoroPanelOpen(false)}
        state={pomo}
        run={runPomo}
        actions={pomoActions}
        todayDate={clock.date}
        tasks={activeDisplayedTasks}
        tags={tags}
        onToggleTaskDone={(taskId) => {
          const target = tasks.find((t) => t.id === taskId);
          if (target) handleToggleTaskDone(target);
        }}
        onToggleSubtaskDone={(taskId, subtaskId) => {
          const target = tasks.find((t) => t.id === taskId);
          if (target) handleToggleSubtaskDone(target, subtaskId);
        }}
        onNotify={(msg, isError) => showToast(msg, isError)}
      />

      <div className="dw-workspace-body">
        <IconRail
          activeModule={activeModule}
          draftsOpen={draftsOpen}
          totalTasksCount={activeTasksCount}
          notesCount={notes.length}
          draftsCount={drafts.length}
          trashCount={trash.length + trashedNotes.length}
          themeMode={settings.themeMode}
          resolvedTheme={resolvedTheme}
          savingTheme={!loaded || savingSettings}
          onSelectModule={(mod) => {
            if (selectedTaskId) {
              requestInspectorLeave({ kind: "switchModule", module: mod });
            } else {
              navigate({ activeModule: mod });
              setDraftsOpen(false);
            }
          }}
          onToggleDrafts={() => {
            if (draftsOpen) {
              setDraftsOpen(false);
            } else if (selectedTaskId) {
              requestInspectorLeave({ kind: "openDrafts" });
            } else {
              setDraftsOpen(true);
            }
          }}
          onQuickToggleTheme={() => void handleQuickToggleTheme()}
        />

        {/* MODULE 1: WORKBENCH (Day / Week / Month) */}
        {activeModule === "workbench" && (
          <main className="dw-workbench">
            <WorkbenchLeftPanel
              calendarView={calendarView}
              selectedDate={selectedDate}
              todayDate={clock.date}
              showLunar={settings.showLunar}
              tags={tags}
              tasks={activeDisplayedTasks}
              occurrences={occurrences}
              selectedTaskId={selectedTaskId}
              justWovenTaskId={justWovenTaskId}
              initialSnapshot={currentWorkbenchSnapshot?.leftPanel}
              restoreSnapshot={workbenchRestoreLeftPanel}
              snapshotGetterRef={workbenchLeftSnapshotGetterRef}
              onSelectDate={selectWorkbenchDate}
              onEnterDayView={() => enterDayView(selectedDate)}
              onOpenInspector={(id) => requestInspectorLeave({ kind: "switchTask", taskId: id })}
              onJumpToUpcomingTask={(date, taskId) => requestInspectorLeave({ kind: "switchTask", taskId, date })}
              onInspectRecurringRule={handleInspectRecurringRule}
              onToggleTaskDone={handleToggleTaskDone}
              onToggleSubtaskDone={handleToggleSubtaskDone}
              onReorderSubtasks={handleReorderSubtasks}
              onQuickScheduleSubtask={handleQuickScheduleSubtask}
              onLocateSubtaskSchedule={handleLocateSubtaskSchedule}
              onToggleOccurrenceDone={(occ) => void handleToggleOccurrenceDone(occ)}
              onToggleOccurrenceSubtaskDone={(occ, subtaskId) => void handleToggleOccurrenceSubtaskDone(occ, subtaskId)}
              onPostponeOccurrence={(occ) => void handlePostponeOccurrence(occ)}
              onPostponeTask={handlePostponeTask}
              onSkipOccurrence={(occ) => void handleSkipOccurrence(occ)}
              onReturnToPool={handleReturnToPool}
              onQuickWeaveTask={handleQuickWeaveTask}
              onUpdatePoolDuration={(task, mins) => {
                handleUpdateTask(task, { duration: mins });
                showToast(`预计耗时已改为 ${fmtDuration(mins)}`);
              }}
              draggingPoolTaskId={poolDrag?.moved ? poolDrag.task.id : null}
              draggingSubtaskKey={subtaskDrag.draggingKey}
              pointerDropDate={poolDrag?.moved ? poolDrag.hoverMiniDate : null}
              onPoolPointerDown={handlePoolPointerDown}
              shouldSuppressPoolClick={shouldSuppressPoolClick}
              onSubtaskPointerDown={subtaskDrag.startDrag}
              shouldSuppressSubtaskClick={subtaskDrag.shouldSuppressClick}
              onStartFocus={pomo ? (target) => void handleStartFocus(target) : undefined}
            />

            <div className="dw-canvas">
              {loaded && occurrenceStatus !== "ready" && (
                <div className="dw-occurrence-status" role="status">
                  {occurrenceStatus === "loading" ? "正在加载重复事项…" : (
                    <>重复事项加载失败。 <button type="button" className="dw-btn-ghost" onClick={() => setOccurrenceRetry((n) => n + 1)}>重试</button></>
                  )}
                </div>
              )}
              {calendarView === "day" ? (
                <div key="view-day" className="dw-canvas-view">
                  <DayTimeline
                    selectedDate={selectedDate}
                    todayDate={clock.date}
                    nowMinutes={clock.minutes}
                    monthEntry={selectedDate === monthEntryDate ? {
                      waiting: loaded && occurrenceStatus === "loading",
                      finish: () => setMonthEntryDate(null),
                    } : undefined}
                    initialScrollTop={currentWorkbenchSnapshot?.dayScrollTop ?? null}
                    restoreScroll={workbenchRestoreDayScroll}
                    scrollTopGetterRef={dayScrollGetterRef}
                    settings={settings}
                    tags={tags}
                    tasks={activeDisplayedTasks}
                    subtaskParents={subtaskParents}
                    onScheduleSubtask={handleScheduleSubtask}
                    occurrences={occurrences}
                    selectedTaskId={selectedTaskId}
                    justWovenTaskId={justWovenTaskId}
                    overdueTasks={overdueTasks}
                    overdueOccupancy={overdueOccupancy}
                    overdueBusy={overdueBusy}
                    activeFocusTaskId={activeFocusTaskId}
                    onOverdueAction={handleOverdueAction}
                    pointerDropGhost={
                      poolDrag?.moved && poolDrag.hoverTimelineStartMin !== null
                        ? {
                            top: poolDrag.hoverTimelineStartMin,
                            height: poolDrag.task.duration,
                            title: `排入：${poolDrag.task.title}`,
                          }
                        : subtaskDrag.drag?.moved && subtaskDrag.drag.hoverTimelineStartMin !== null
                          ? {
                              top: subtaskDrag.drag.hoverTimelineStartMin,
                              height: subtaskDrag.drag.duration,
                              title: `安排：${subtaskDrag.drag.title}`,
                            }
                          : null
                    }
                    pendingOccReschedule={pendingOccReschedule}
                    onSelectDate={selectWorkbenchDate}
                    onOpenInspector={(id) => requestInspectorLeave({ kind: "switchTask", taskId: id })}
                    onInspectRecurringRule={handleInspectRecurringRule}
                    onToggleTaskDone={handleToggleTaskDone}
                    onToggleSubtaskDone={handleToggleSubtaskDone}
                    onReorderSubtasks={handleReorderSubtasks}
                    onToggleOccurrenceDone={(occ) => void handleToggleOccurrenceDone(occ)}
                    onToggleOccurrenceSubtaskDone={(occ, subtaskId) => void handleToggleOccurrenceSubtaskDone(occ, subtaskId)}
                    onPostponeOccurrence={(occ) => void handlePostponeOccurrence(occ)}
                    onPostponeTask={handlePostponeTask}
                    onSkipOccurrence={(occ) => void handleSkipOccurrence(occ)}
                    onReturnToPool={handleReturnToPool}
                    onMoveOrResizeTask={handleMoveOrResizeTask}
                    onRequestRescheduleOccurrence={handleRequestRescheduleOccurrence}
                    onInlineCreateTask={handleInlineCreateTask}
                    onLocateTodayToast={(msg, isError) => showToast(msg, isError)}
                    onStartFocus={pomo ? (target) => void handleStartFocus(target) : undefined}
                    onQuickScheduleSubtask={handleQuickScheduleSubtask}
                    onLocateSubtaskSchedule={handleLocateSubtaskSchedule}
                    draggingSubtaskKey={subtaskDrag.draggingKey}
                    onSubtaskPointerDown={subtaskDrag.startDrag}
                    shouldSuppressSubtaskClick={subtaskDrag.shouldSuppressClick}
                    allDayDropActive={Boolean(poolDrag?.moved && poolDrag.hoverAllDayDate === selectedDate)}
                  />
                </div>
              ) : calendarView === "week" ? (
                <div key="view-week" className="dw-canvas-view">
                  <WeekView
                    selectedDate={selectedDate}
                    todayDate={clock.date}
                    nowMinutes={clock.minutes}
                    initialScrollTop={currentWorkbenchSnapshot?.weekScrollTop ?? null}
                    restoreScroll={workbenchRestoreWeekScroll}
                    scrollTopGetterRef={weekScrollGetterRef}
                    settings={settings}
                    tags={tags}
                    tasks={activeDisplayedTasks}
                    subtaskParents={subtaskParents}
                    occurrences={occurrences}
                    selectedTaskId={selectedTaskId}
                    justWovenTaskId={justWovenTaskId}
                    pointerDropGhost={
                      poolDrag?.moved && poolDrag.hoverTimelineStartMin !== null && poolDrag.hoverTimelineDate
                        ? {
                            date: poolDrag.hoverTimelineDate,
                            top: poolDrag.hoverTimelineStartMin,
                            height: poolDrag.task.duration,
                            title: `排入：${poolDrag.task.title}`,
                          }
                        : subtaskDrag.drag?.moved &&
                            subtaskDrag.drag.hoverTimelineStartMin !== null &&
                            subtaskDrag.drag.hoverDate
                          ? {
                              date: subtaskDrag.drag.hoverDate,
                              top: subtaskDrag.drag.hoverTimelineStartMin,
                              height: subtaskDrag.drag.duration,
                              title: `安排：${subtaskDrag.drag.title}`,
                            }
                          : null
                    }
                    allDayDropDate={poolDrag?.moved ? poolDrag.hoverAllDayDate : null}
                    pendingOccReschedule={pendingOccReschedule}
                    draggingSubtaskKey={subtaskDrag.draggingKey}
                    onSelectDate={selectWorkbenchDate}
                    onEnterDayView={enterDayView}
                    onOpenInspector={(id) => requestInspectorLeave({ kind: "switchTask", taskId: id })}
                    onInspectRecurringRule={handleInspectRecurringRule}
                    onToggleTaskDone={handleToggleTaskDone}
                    onToggleSubtaskDone={handleToggleSubtaskDone}
                    onReorderSubtasks={handleReorderSubtasks}
                    onToggleOccurrenceDone={(occ) => void handleToggleOccurrenceDone(occ)}
                    onToggleOccurrenceSubtaskDone={(occ, subtaskId) => void handleToggleOccurrenceSubtaskDone(occ, subtaskId)}
                    onScheduleSubtask={handleScheduleSubtask}
                    onQuickScheduleSubtask={handleQuickScheduleSubtask}
                    onLocateSubtaskSchedule={handleLocateSubtaskSchedule}
                    onSubtaskPointerDown={subtaskDrag.startDrag}
                    shouldSuppressSubtaskClick={subtaskDrag.shouldSuppressClick}
                    onMoveOrResizeTask={handleMoveOrResizeTask}
                    onRequestRescheduleOccurrence={handleRequestRescheduleOccurrence}
                    onInlineCreateTask={handleInlineCreateTask}
                    onLocateTodayToast={(msg, isError) => showToast(msg, isError)}
                  />
                </div>
              ) : (
                <div key="view-month" className="dw-canvas-view">
                  <MonthView
                    selectedDate={selectedDate}
                    todayDate={clock.date}
                    showLunar={settings.showLunar}
                    tags={tags}
                    tasks={activeDisplayedTasks}
                    occurrences={occurrences}
                    selectedTaskId={selectedTaskId}
                    pointerDropDate={poolDrag?.moved ? poolDrag.hoverMonthDate : null}
                    initialScrollTop={currentWorkbenchSnapshot?.monthScrollTop ?? 0}
                    restoreScroll={workbenchRestoreMonthScroll}
                    scrollTopGetterRef={monthScrollGetterRef}
                    onSelectDate={selectWorkbenchDate}
                    onEnterDayView={enterDayView}
                    onOpenInspector={(id) => requestInspectorLeave({ kind: "switchTask", taskId: id })}
                    onInspectRecurringRule={handleInspectRecurringRule}
                  />
                </div>
              )}
            </div>
          </main>
        )}

        {/* MODULE 2: ALL TASKS */}
        {activeModule === "tasks" && (
          <AllTasksView
            tasks={displayedTasks}
            tags={tags}
            todayDate={clock.date}
            selectedDate={selectedDate}
            selectedTaskId={selectedTaskId}
            initialSnapshot={currentLocation.tasksSnapshot}
            snapshotGetterRef={tasksSnapshotGetterRef}
            onOpenCreateModal={() => {
              if (createModalOpen) return;
              setDraftsOpen(false);
              setModalDraft(null);
              setCreateModalOpen(true);
            }}
            onOpenInspector={(id) => requestInspectorLeave({ kind: "switchTask", taskId: id })}
            onToggleTaskDone={handleToggleTaskDone}
            onQuickWeaveTask={(task) => handleQuickWeaveTask(task)}
            onRestartTask={handleRestartTask}
            onToggleSubtaskDone={handleToggleSubtaskDone}
            onReorderSubtasks={handleReorderSubtasks}
            onStartFocus={pomo ? (target) => void handleStartFocus(target) : undefined}
          />
        )}

        {/* MODULE 2.5: MULTI-DIMENSIONAL INSIGHTS & UPCOMING BOARD */}
        {activeModule === "insights" && (
          <InsightsBoardView
            tasks={activeDisplayedTasks}
            tags={tags}
            recurringRules={recurringRules}
            todayDate={clock.date}
            selectedTaskId={selectedTaskId}
            holidayKey={holidayKey}
            occurrenceVersion={occurrenceRetry + insightsOccVersion}
            initialSnapshot={currentLocation.insightsSnapshot}
            snapshotGetterRef={insightsSnapshotGetterRef}
            onOpenInspector={(id) => requestInspectorLeave({ kind: "switchTask", taskId: id })}
            onInspectRecurringRule={handleInspectRecurringRule}
            onToggleTaskDone={handleToggleTaskDone}
            onToggleSubtaskDone={handleToggleSubtaskDone}
            onToggleRecurringOccurrence={(occ) => void handleToggleOccurrenceDone(occ)}
            onLocateInSchedule={(date, highlightId) => {
              setMonthEntryDate(null);
              navigate({ activeModule: "workbench", calendarView: "day", selectedDate: date });
              if (highlightId) flashWovenTask(highlightId);
            }}
            onNotify={(text, isError, action) => showToast(text, isError, undefined, action)}
          />
        )}

        {/* MODULE 2.5: INDEPENDENT NOTES */}
        {activeModule === "notes" && (
          <NotesView
            notes={notes}
            noteGroups={noteGroups}
            todayDate={clock.date}
            initialSnapshot={currentLocation.notesSnapshot}
            snapshotGetterRef={notesSnapshotGetterRef}
            flushRef={noteFlushRef}
            appending={appendingNote}
            revealNoteId={revealNoteId}
            onRevealed={setRevealNoteId}
            onCreateNote={handleCreateNote}
            onUpdateNote={handleUpdateNote}
            onMoveNoteToGroup={handleMoveNoteToGroup}
            onDeleteNote={handleSoftDeleteNote}
            onConvertToTask={handleConvertNoteToTask}
            onCreateNoteGroup={handleCreateNoteGroup}
            onUpdateNoteGroup={handleUpdateNoteGroup}
            onDeleteNoteGroup={handleDeleteNoteGroup}
            onReorderNoteGroups={handleReorderNoteGroups}
            onNotify={showToast}
          />
        )}

        {/* MODULE 3: RECURRING RULES */}
        {activeModule === "recurring" && (
          <RecurringView
            rules={recurringRules}
            archivedRules={archivedRecurringRules}
            tags={tags}
            todayDate={clock.date}
            focusRuleId={focusRuleId}
            initialSnapshot={currentLocation.recurringSnapshot}
            snapshotGetterRef={recurringSnapshotGetterRef}
            onConsumeFocusRule={() => setFocusRuleId(null)}
            onCreateRule={handleCreateRule}
            onUpdateRule={handleUpdateRule}
            onToggleRule={(rule) => void handleToggleRule(rule)}
            onArchiveRule={handleArchiveRule}
            onRestoreRule={handleRestoreRule}
          />
        )}

        {/* MODULE 4: TRASH */}
        {activeModule === "trash" && (
          <TrashView
            items={trash}
            noteItems={trashedNotes}
            todayDate={clock.date}
            initialSnapshot={currentLocation.trashSnapshot}
            snapshotGetterRef={trashSnapshotGetterRef}
            onRestore={handleRestoreTask}
            onPurge={handlePurgeTask}
            onRestoreNote={handleRestoreNote}
            onPurgeNote={handlePurgeNote}
            onEmptyTrash={handleEmptyTrash}
          />
        )}

        {/* MODULE 5: SETTINGS & TAG MANAGER */}
        {activeModule === "settings" && (
          <SettingsView
            user={user}
            onUserUpdated={onUserChange}
            onLogout={onLogout}
            settings={settings}
            resolvedTheme={resolvedTheme}
            savingSettings={!loaded || savingSettings}
            hasUnsavedWork={Boolean(quickText.trim() || hasQuickNote || createModalOpen || isInspectorDirty || pendingOccReschedule)}
            tags={tags}
            tasks={tasks}
            initialSnapshot={currentLocation.settingsSnapshot}
            snapshotGetterRef={settingsSnapshotGetterRef}
            onUpdateSetting={(k, v) => void handleUpdateSetting(k, v)}
            onCreateTag={handleCreateTag}
            onUpdateTag={handleUpdateTag}
            onDeleteTag={handleDeleteTag}
            onOpenPomodoroPanel={handleOpenPomodoroPanel}
            onNotify={showToast}
            pomodoroState={pomo}
            onRunPomodoro={runPomo}
          />
        )}

        {/* RIGHT SLIDE-OVER INSPECTOR DRAWER (360px) */}
        <InspectorDrawer
          task={selectedTask}
          previewTask={
            inspectorPreview && selectedTask && inspectorPreview.id === selectedTask.id
              ? inspectorPreview
              : selectedTask
          }
          tags={tags}
          selectedDate={selectedDate}
          todayDate={clock.date}
          activeFocusTaskId={activeFocusTaskId}
          pendingLeave={Boolean(pendingInspectorLeave)}
          onClose={() => requestInspectorLeave({ kind: "close" })}
          onCancelLeave={() => setPendingInspectorLeave(null)}
          onDiscardAndLeave={() => applyInspectorLeave(pendingInspectorLeave ?? { kind: "close" })}
          onSaveAndLeave={handleSaveAndLeaveInspector}
          onPreviewChange={setInspectorPreview}
          onSaveTask={handleSaveInspectorTask}
          onCancelTask={handleCancelTask}
          onRestartTask={handleRestartTask}
          onDeleteTask={handleSoftDeleteTask}
          onNotify={showToast}
          onStartFocus={pomo ? handleStartFocus : undefined}
        />

        {/* LEFT SLIDE-OVER DRAFTS DRAWER (336px) */}
        <DraftsDrawer
          open={draftsOpen}
          drafts={drafts}
          todayDate={clock.date}
          onClose={() => setDraftsOpen(false)}
          onRestoreDraft={(d) => {
            if (createModalOpen) return;
            setDraftsOpen(false);
            setModalSeed(null);
            setModalDraft(d);
            setCreateModalOpen(true);
            showToast("已恢复草稿，可继续完善并提交");
          }}
          onDeleteDraft={handleDeleteDraft}
        />
      </div>

      {/* CENTERED DETAILED CREATE MODAL */}
      {createModalOpen && <CreateModal
        key={modalDraft?.id ?? (modalSeed ? "from-note" : "new")}
        initialDraft={modalDraft}
        initialSeed={modalSeed}
        drafts={drafts}
        tags={tags}
        selectedDate={selectedDate}
        defaultDuration={settings.defaultDuration}
        autoDraft={settings.autoDraft}
        onClose={() => {
          setCreateModalOpen(false);
          setModalDraft(null);
          setModalSeed(null);
        }}
        onSaveDraft={async (input) => {
          const ok = await handleSaveDraft(input);
          if (ok && modalDraft?.id === "") setQuickText("");
          return ok;
        }}
        onSubmitTask={async (input, draftId) => {
          const ok = await handleCreateFromModal(input, draftId);
          if (ok && modalDraft?.id === "") setQuickText("");
          return ok;
        }}
        onPickDraft={(d) => {
          setModalSeed(null);
          setModalDraft(d);
          showToast("已恢复草稿，可继续完善并提交");
        }}
        onResetBlank={() => {
          setModalDraft(null);
          setModalSeed(null);
        }}
        onNotify={(msg, isError) => showToast(msg, isError)}
      />}

      {/* RECURRING OCCURRENCE RESCHEDULE SCOPE CONFIRMATION MODAL */}
      {pendingOccReschedule && (() => {
        const { occ, origStartMin, origDuration, nextStartMin, nextDuration } = pendingOccReschedule;
        const ruleExists = recurringRules.some((r) => r.id === occ.ruleId);
        const dateLabel = formatDateShortCn(occ.occurrenceDate);
        return (
          <div
            className="dw-modal-backdrop"
            onClick={() => {
              if (!reschedulingOcc) setPendingOccReschedule(null);
            }}
          >
            <div
              className="dw-modal dw-reschedule-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="dw-reschedule-title"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="dw-drawer-header">
                <h3 id="dw-reschedule-title" className="dw-drawer-title">调整重复安排时间</h3>
                <button
                  type="button"
                  className="dw-drawer-close"
                  disabled={reschedulingOcc}
                  onClick={() => setPendingOccReschedule(null)}
                  aria-label="关闭确认弹窗"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
                    <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </div>

              <div className="dw-reschedule-body">
                <div className="dw-reschedule-summary">
                  <div className="dw-reschedule-task-name">{occ.title}</div>
                  <div className="dw-reschedule-diff font-mono tabular-nums">
                    <span className="dw-reschedule-date">{dateLabel}</span>
                    <span className="dw-reschedule-old">
                      {fmtMinutes(origStartMin)}–{fmtMinutes(origStartMin + origDuration)}（{fmtDuration(origDuration)}）
                    </span>
                    <span aria-hidden="true">→</span>
                    <span className="dw-reschedule-new">
                      {fmtMinutes(nextStartMin)}–{fmtMinutes(nextStartMin + nextDuration)}（{fmtDuration(nextDuration)}）
                    </span>
                  </div>
                </div>

                <div className="dw-reschedule-options">
                  <button
                    type="button"
                    className="dw-reschedule-option"
                    disabled={reschedulingOcc}
                    onClick={() => void handleConfirmRescheduleOccurrence("single")}
                  >
                    <span className="dw-reschedule-opt-title">仅调整本次（{dateLabel}）</span>
                    <span className="dw-reschedule-opt-desc">只修改这一天的时间，其他日期及原重复规则保持不变</span>
                  </button>

                  <button
                    type="button"
                    className="dw-reschedule-option is-primary"
                    disabled={reschedulingOcc || !ruleExists}
                    onClick={() => void handleConfirmRescheduleOccurrence("this_and_future")}
                  >
                    <span className="dw-reschedule-opt-title">调整本次及未来安排</span>
                    <span className="dw-reschedule-opt-desc">
                      {ruleExists
                        ? `保留 ${dateLabel} 之前的历史记录不变，从本次起后续重复统一改为新时间`
                        : "原重复规则已归档，仅支持调整本次安排"}
                    </span>
                  </button>
                </div>
              </div>

              <div className="dw-drawer-footer" style={{ justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="dw-btn-ghost"
                  disabled={reschedulingOcc}
                  onClick={() => setPendingOccReschedule(null)}
                >
                  取消并还原
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* FLOATING POINTER DRAG PREVIEW FOR POOL TASKS & SUBTASKS */}
      {(poolDrag?.moved || subtaskDrag.drag?.moved) && (() => {
        const isPool = Boolean(poolDrag?.moved);
        const tagId = isPool ? poolDrag!.task.tagId : subtaskDrag.drag!.tagId;
        const title = isPool ? poolDrag!.task.title : subtaskDrag.drag!.title;
        const duration = isPool ? poolDrag!.task.duration : subtaskDrag.drag!.duration;
        const x = isPool ? poolDrag!.x : subtaskDrag.drag!.x;
        const y = isPool ? poolDrag!.y : subtaskDrag.drag!.y;
        const tg = tags.find((t) => t.id === tagId);
        const dotHex = resolveTaskDotCss(tg);
        const invalidTarget = !isPool && Boolean(subtaskDrag.drag!.hoverInvalidReason);
        const targetBadge = isPool
          ? poolDrag!.hoverAllDayDate
            ? `设为 ${formatDateShortCn(poolDrag!.hoverAllDayDate)} 全天`
            : poolDrag!.hoverTimelineStartMin !== null
              ? poolDrag!.hoverTimelineDate
                ? `排入 ${formatDateShortCn(poolDrag!.hoverTimelineDate)} ${fmtMinutes(poolDrag!.hoverTimelineStartMin)}`
                : `排入 ${fmtMinutes(poolDrag!.hoverTimelineStartMin)}`
              : poolDrag!.hoverMiniDate
                ? `排入 ${formatDateShortCn(poolDrag!.hoverMiniDate)}`
                : poolDrag!.hoverMonthDate
                  ? `排入 ${formatDateShortCn(poolDrag!.hoverMonthDate)}`
                  : null
          : subtaskDrag.drag!.hoverInvalidReason
            ? subtaskDrag.drag!.hoverInvalidReason
            : subtaskDrag.drag!.hoverTimelineStartMin !== null
              ? subtaskDrag.drag!.hoverDate && calendarView === "week"
                ? `安排 ${formatDateShortCn(subtaskDrag.drag!.hoverDate)} ${fmtMinutes(subtaskDrag.drag!.hoverTimelineStartMin)}`
                : `安排 ${fmtMinutes(subtaskDrag.drag!.hoverTimelineStartMin)}`
              : null;
        return (
          <div
            className="dw-pool-drag-ghost"
            style={{
              left: `${Math.min(window.innerWidth - 230, x + 14)}px`,
              top: `${Math.max(12, Math.min(window.innerHeight - 64, y - 18))}px`,
            }}
            aria-hidden="true"
          >
            <div className="dw-pool-drag-ghost-row">
              <span className="dw-section-dot" style={{ background: dotHex }} />
              <span className="dw-pool-drag-ghost-title">{title}</span>
              <span className="dw-pool-drag-ghost-dur font-mono tabular-nums">
                {fmtDuration(duration)}
              </span>
            </div>
            {targetBadge && (
              <div className={`dw-pool-drag-ghost-target font-mono tabular-nums${invalidTarget ? " is-invalid" : ""}`}>
                {targetBadge}
              </div>
            )}
          </div>
        );
      })()}

      {/* WHITE-CARD UNDO TOAST */}
      {toast && (
        <div className={`dw-toast${toast.isError ? " is-error" : ""}`} role="status" aria-live="polite">
          <span className="dw-toast-dot" />
          <span className="dw-toast-text">{toast.text}</span>
          {toast.action && (
            <button
              type="button"
              className="dw-toast-action"
              onClick={() => {
                const fn = toast.action?.onClick;
                setToast(null);
                if (fn) void fn();
              }}
            >
              <span>{toast.action.label}</span>
            </button>
          )}
          {toast.undo && (
            <button
              type="button"
              className="dw-toast-undo"
              onClick={() => {
                const fn = toast.undo;
                setToast(null);
                if (fn) void fn();
              }}
            >
              <span>撤销</span>
              <kbd className="dw-kbd">Ctrl+Z</kbd>
            </button>
          )}
        </div>
      )}

      {pomoActions.dialog}
      {/* UNIFIED WHITE-CARD PORTAL TOOLTIP HOST */}
      <TooltipHost />
      </FocusProvider>
    </div>
  );
}
