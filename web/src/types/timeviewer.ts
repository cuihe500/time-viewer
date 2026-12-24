export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: "admin" | "member" | string;
  createdAt: string;
}

export interface AuthStatus {
  initialized: boolean;
  allowOpenRegister: boolean;
  authenticated: boolean;
  user: AuthUser | null;
}

export interface InviteCode {
  code: string;
  note: string;
  createdBy: string;
  usedBy: string | null;
  usedByUsername: string | null;
  usedAt: string | null;
  expiresAt: string | null;
  revoked: boolean;
  createdAt: string;
}

export type ScheduleMode = "pool" | "flex" | "timeline";
export type TagColor = "blue" | "indigo" | "emerald" | "amber" | "rose";
export type EventBlockColor = TagColor | "slate";
export type Priority = "" | "P1" | "P2";
export type RecurrenceFrequency = "daily" | "weekdays" | "weekly" | "monthly" | "yearly";
export type AppModule = "workbench" | "tasks" | "insights" | "notes" | "recurring" | "trash" | "settings";
export type CalendarView = "day" | "week" | "month";
export type FloatingExpandedView = "today" | "week-compact" | "week-board" | "month-compact" | "month-board";
export type FloatingView = FloatingExpandedView | "capsule";

export type PomodoroPhase = "focus" | "short" | "long";
export type PomodoroAfterFocus = "flow" | "break" | "manual";
export interface PomodoroSettings {
  focusMinutes: number;
  shortBreakMinutes: number;
  longBreakMinutes: number;
  roundsPerCycle: number;
  autoStartBreak: boolean;
  afterFocus?: PomodoroAfterFocus;
  keepDockedVisible: boolean;
  alwaysOnTop: boolean;
  avoidSidebar: boolean;
  soundEnabled: boolean;
  muteScheduleReminder: boolean;
  theme?: FloatingTheme;
}
export interface PomodoroWindowState {
  visible: boolean;
  mini: boolean;
  dockedEdge?: "left" | "right" | null;
  dockCollapsed?: boolean;
  alwaysOnTop: boolean;
  avoidSidebar: boolean;
  dodging: boolean;
  miniWidth?: number;
  miniHeight?: number;
  miniCustomSize?: boolean;
}
export interface PomodoroBinding {
  taskId?: string;
  subtaskId?: string;
  title?: string;
  meta?: string;
}
export interface PomodoroState {
  historyRevision: number;
  revision: number;
  generation: number;
  phaseId: number;
  ready: boolean;
  phase: PomodoroPhase;
  status: "idle" | "running" | "paused" | "grace" | "flow";
  totalSeconds: number;
  remainingSeconds: number;
  graceRemainingSeconds?: number;
  flowSeconds?: number;
  boundTaskId: string | null;
  boundSubtaskId: string | null;
  boundTitle: string | null;
  boundMeta: string | null;
  todayCompletedCount: number;
  todayFocusMinutes: number;
  settings: PomodoroSettings;
}
export interface PomodoroDailyStat {
  date: string;
  completedCount: number;
  focusMinutes: number;
}
export interface PomodoroTargetStat {
  taskId: string;
  subtaskId: string | null;
  count: number;
  seconds: number;
  todayCount: number;
  todaySeconds: number;
}
export interface PomodoroSession {
  date: string;
  taskId: string | null;
  subtaskId: string | null;
  taskTitleSnapshot: string | null;
  plannedMinutes: number;
  actualSeconds: number;
  startedAt: string;
  endedAt: string;
}
export type PomodoroScope = { kind: "task"; taskId: string } | { kind: "period"; from: string; to: string };
export interface PomodoroCompleted {
  minutes: number;
  completedPhase: PomodoroPhase;
  nextPhase: PomodoroPhase;
  nextPhaseId: number;
  boundTaskId: string | null;
  boundTitle: string | null;
  soundEnabled: boolean;
}
export type FloatingLayer = "top" | "desktop";
export type FloatingTheme = "light" | "dark" | "follow_main";
export type ThemeMode = "system" | "light" | "dark";
export type ThemeStyle = "skylight" | "coral" | "terrazzo";
export type ResolvedTheme = "light" | "dark";
export type FloatingDockEdge = "none" | "left" | "right" | "top" | "bottom";

export interface FloatingState {
  visible: boolean;
  view: FloatingView;
  lastExpandedView: FloatingExpandedView;
  layer: FloatingLayer;
  theme: FloatingTheme;
  opacity: number;
  hoverClarify: boolean;
  locked: boolean;
  edgeSnap: boolean;
  dockedEdge: FloatingDockEdge;
  dockCollapsed: boolean;
  shortcut: string;
  launchOnStart: boolean;
}

export const DEFAULT_FLOATING_STATE: FloatingState = {
  visible: true,
  view: "today",
  lastExpandedView: "today",
  layer: "top",
  theme: "follow_main",
  opacity: 16,
  hoverClarify: true,
  locked: false,
  edgeSnap: true,
  dockedEdge: "none",
  dockCollapsed: false,
  shortcut: "Ctrl+Alt+D",
  launchOnStart: true,
};

export interface Tag {
  id: string;
  name: string;
  color: TagColor;
  parentId?: string;
}

export interface SubtaskSchedule {
  date: string;
  startMin: number;
  duration: number;
}

export interface Subtask {
  id: string;
  text: string;
  done: boolean;
  completedAt?: string | null;
  schedule?: SubtaskSchedule | null;
  autoCompletedByParent?: boolean;
}

export interface Task {
  id: string;
  title: string;
  note: string;
  mode: ScheduleMode;
  tagId: string;
  priority: Priority;
  done: boolean;
  date: string; // YYYY-MM-DD (used in timeline mode)
  startMin: number; // minutes from 00:00
  duration: number; // minutes
  dateStart: string; // YYYY-MM-DD (used in flex / multi-day mode)
  dateEnd: string; // YYYY-MM-DD
  subtasks: Subtask[];
  cancelledAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UndoRestartTaskInput {
  taskId: string;
  expectedUpdatedAt: string;
  mode: ScheduleMode;
  date: string;
  dateStart: string;
  dateEnd: string;
  cancelledAt: string;
}

export type TaskInput = {
  title: string;
  note: string;
  mode: ScheduleMode;
  tagId: string;
  priority: Priority;
  done: boolean;
  date: string;
  startMin: number;
  duration: number;
  dateStart: string;
  dateEnd: string;
  subtasks: { id?: string; text: string; done: boolean; autoCompletedByParent?: boolean }[];
  changedSubtaskDoneIds?: string[];
  clearConflictingSubtaskSchedules?: boolean;
};

export interface Draft {
  id: string;
  title: string;
  note: string;
  mode: ScheduleMode;
  tagId: string;
  priority: Priority;
  duration: number;
  startMin: number;
  dateStart: string;
  dateEnd: string;
  updatedAt: string;
}

export type DraftInput = Omit<Draft, "id" | "updatedAt"> & { id?: string };

export type TrashKind = "task" | "note";

export interface NoteGroup {
  id: string;
  name: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface Note {
  id: string;
  title: string;
  content: string;
  tagId: string;
  groupId: string;
  pinned: boolean;
  linkedDate: string;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NoteInput {
  title: string;
  content: string;
  tagId: string;
  groupId?: string;
  pinned: boolean;
  linkedDate: string;
}

export interface RecurringSubtaskTemplate {
  id: string;
  text: string;
}

export interface RecurringSubtaskInput {
  id?: string;
  text: string;
}

export interface RecurringOccurrenceSubtask {
  id: string;
  text: string;
  done: boolean;
  completedAt?: string | null;
  autoCompletedByParent?: boolean;
}

export interface RecurringRule {
  id: string;
  title: string;
  note: string;
  tagId: string;
  priority: Priority;
  frequency: RecurrenceFrequency;
  interval: number; // >= 1, weekdays always 1
  weekdays: number[]; // 1..7 Mon..Sun
  monthDay: number | null;
  mode: "timeline" | "flex";
  startMin: number | null;
  duration: number;
  startsOn: string;
  endsOn: string | null;
  active: boolean;
  subtasks: RecurringSubtaskTemplate[];
  createdAt: string;
  updatedAt: string;
}

export type RecurringRuleInput = Omit<RecurringRule, "id" | "createdAt" | "updatedAt" | "subtasks" | "interval"> & {
  interval?: number;
  subtasks?: RecurringSubtaskInput[];
};

export interface RecurringOccurrence {
  id: string;
  ruleId: string;
  occurrenceDate: string;
  title: string;
  note: string;
  tagId: string;
  priority: Priority;
  mode: "timeline" | "flex";
  startMin: number | null;
  duration: number;
  done: boolean;
  skipped: boolean;
  subtasks: RecurringOccurrenceSubtask[];
}

export interface RecurringOccurrenceStateInput {
  ruleId: string;
  occurrenceDate: string;
  done?: boolean;
  skipped?: boolean;
  overrideStartMin?: number | null;
  overrideDuration?: number | null;
}

export type RescheduleRecurringScope = "single" | "this_and_future";

export interface RescheduleRecurringOccurrenceInput {
  ruleId: string;
  occurrenceDate: string;
  startMin: number;
  duration: number;
  scope: RescheduleRecurringScope;
}

export interface RescheduleRecurringResult {
  scope: RescheduleRecurringScope;
  recurringRules: RecurringRule[];
  occurrence: RecurringOccurrence;
}

export interface PostponeRecurringOccurrenceInput {
  ruleId: string;
  occurrenceDate: string;
}

export interface UndoPostponeRecurringOccurrenceInput {
  ruleId: string;
  occurrenceDate: string;
  taskId: string;
}

export interface PostponeRecurringResult {
  status: "postponed" | "blocked_duplicate";
  targetDate: string;
  message: string | null;
  occurrence: RecurringOccurrence | null;
  createdTask: Task | null;
}

export interface AppSettings {
  themeMode: ThemeMode;
  themeStyle: ThemeStyle;
  showLunar: boolean;
  snapStep: 15 | 30;
  defaultDuration: number;
  enableDragCreate: boolean;
  autoDraft: boolean;
  newTaskShortcut: string;
  reminderEnabled: boolean;
  taskLeadMinutes: number;
  closeToTray: boolean;
  autoCheckAppUpdates: boolean;
}

export interface McpStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  endpointUrl: string;
  token: string;
  lastError: string | null;
}

export interface WorkspaceSnapshot {
  tags: Tag[];
  tasks: Task[];
  trash: Task[];
  drafts: Draft[];
  noteGroups: NoteGroup[];
  notes: Note[];
  trashedNotes: Note[];
  recurringRules: RecurringRule[];
  archivedRecurringRules: RecurringRule[];
  settings: Record<string, string>;
}

export const TAG_COLOR_HEX: Record<TagColor, string> = {
  blue: "#2563EB",
  indigo: "#6366F1",
  emerald: "#10B981",
  amber: "#F59E0B",
  rose: "#F43F5E",
};

export const TAG_COLOR_CSS: Record<TagColor, string> = {
  blue: "var(--w-tag-blue, #2563EB)",
  indigo: "var(--w-tag-indigo, #6366F1)",
  emerald: "var(--w-tag-emerald, #10B981)",
  amber: "var(--w-tag-amber, #F59E0B)",
  rose: "var(--w-tag-rose, #F43F5E)",
};

export const UNTAGGED_COLOR_CSS = "var(--w-slate, #64748B)";

export const EVENT_COLOR_CSS: Record<EventBlockColor, string> = {
  ...TAG_COLOR_CSS,
  slate: UNTAGGED_COLOR_CSS,
};

export function resolveTaskColor(tag: Tag | null | undefined): EventBlockColor {
  return tag?.color ?? "slate";
}

export function resolveTaskDotCss(tag: Tag | null | undefined): string {
  return tag ? (TAG_COLOR_CSS[tag.color] ?? UNTAGGED_COLOR_CSS) : UNTAGGED_COLOR_CSS;
}

export const TAG_COLOR_LABELS: Record<TagColor, string> = {
  blue: "蓝色",
  indigo: "靛紫色",
  emerald: "翠绿色",
  amber: "琥珀黄",
  rose: "玫红色",
};

export const TAG_COLOR_SHORT_LABELS: Record<TagColor, string> = {
  blue: "蓝色",
  indigo: "靛紫",
  emerald: "翠绿",
  amber: "琥珀",
  rose: "玫红",
};

export const DARK_TAG_COLOR_LABELS: Record<TagColor, string> = {
  blue: "蓝色",
  indigo: "靛紫",
  emerald: "翠绿",
  amber: "琥珀",
  rose: "玫红",
};

export function getTagColorLabel(color: TagColor, resolvedTheme: ResolvedTheme, compact = false): string {
  if (resolvedTheme === "dark") {
    return DARK_TAG_COLOR_LABELS[color];
  }
  return compact ? TAG_COLOR_SHORT_LABELS[color] : TAG_COLOR_LABELS[color];
}

export const DEFAULT_DURATION_ALL_DAY = 0;

export function resolveTimedDuration(defaultDuration: number): number {
  return Number.isFinite(defaultDuration) && defaultDuration >= 15 && defaultDuration <= 240
    ? defaultDuration
    : 60;
}

export const DEFAULT_NEW_TASK_SHORTCUT_VALUE = "Ctrl+N";

const RESERVED_NEW_TASK_SHORTCUTS = new Set([
  "Ctrl+A", "Ctrl+C", "Ctrl+F", "Ctrl+L", "Ctrl+P", "Ctrl+R", "Ctrl+S", "Ctrl+T", "Ctrl+V", "Ctrl+W", "Ctrl+X", "Ctrl+Y", "Ctrl+Z",
  "Ctrl+Shift+I", "Ctrl+Shift+R", "Ctrl+Shift+T", "Ctrl+Shift+W", "Ctrl+Shift+Z",
  "Alt+F4",
]);

function parseNewTaskShortcutSetting(raw: string | undefined): string {
  if (raw === undefined) return DEFAULT_NEW_TASK_SHORTCUT_VALUE;
  const trimmed = raw.trim();
  if (trimmed === "") return "";
  const parts = trimmed.split("+").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return DEFAULT_NEW_TASK_SHORTCUT_VALUE;
  const mods = new Set<"Ctrl" | "Alt" | "Shift">();
  let mainKey = "";
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "ctrl" || lower === "control") mods.add("Ctrl");
    else if (lower === "alt") mods.add("Alt");
    else if (lower === "shift") mods.add("Shift");
    else if (lower === "win" || lower === "meta" || lower === "cmd" || lower === "command") return DEFAULT_NEW_TASK_SHORTCUT_VALUE;
    else {
      const upper = part.toUpperCase();
      if (mainKey || (!/^[A-Z0-9]$/.test(upper) && !/^F(?:[1-9]|1[01])$/.test(upper))) return DEFAULT_NEW_TASK_SHORTCUT_VALUE;
      mainKey = upper;
    }
  }
  if (!mainKey || (!mods.has("Ctrl") && !mods.has("Alt"))) return DEFAULT_NEW_TASK_SHORTCUT_VALUE;
  const normalized = [...(["Ctrl", "Alt", "Shift"] as const).filter((m) => mods.has(m)), mainKey].join("+");
  return RESERVED_NEW_TASK_SHORTCUTS.has(normalized) ? DEFAULT_NEW_TASK_SHORTCUT_VALUE : normalized;
}

export const DEFAULT_SETTINGS: AppSettings = {
  themeMode: "light",
  themeStyle: "skylight",
  showLunar: true,
  snapStep: 15,
  defaultDuration: DEFAULT_DURATION_ALL_DAY,
  enableDragCreate: true,
  autoDraft: true,
  newTaskShortcut: DEFAULT_NEW_TASK_SHORTCUT_VALUE,
  reminderEnabled: true,
  taskLeadMinutes: 5,
  closeToTray: true,
  autoCheckAppUpdates: true,
};

export function parseSettingsMap(map: Record<string, string>): AppSettings {
  const rawThemeMode = map["ui.theme_mode"];
  const themeMode: ThemeMode =
    rawThemeMode === "dark" ? "dark" : rawThemeMode === "system" ? "system" : "light";
  const rawThemeStyle = map["ui.theme_style"];
  const themeStyle: ThemeStyle =
    rawThemeStyle === "coral" ? "coral" : rawThemeStyle === "terrazzo" ? "terrazzo" : "skylight";
  const snapRaw = Number(map["ui.snap_step"]);
  const rawDur = map["ui.default_duration"];
  const durNum = Number(rawDur);
  const defaultDuration =
    rawDur === undefined || rawDur === "" || rawDur === "0" || rawDur === "all_day"
      ? DEFAULT_DURATION_ALL_DAY
      : Number.isFinite(durNum) && durNum >= 15 && durNum <= 240
        ? durNum
        : DEFAULT_DURATION_ALL_DAY;
  const leadRaw = Number(map["ui.reminder.task_lead"]);
  const validLead = Number.isInteger(leadRaw) && leadRaw >= 0 && leadRaw <= 60 ? leadRaw : 5;
  const rawEnabled = map["ui.reminder.enabled"];
  const reminderEnabled = rawEnabled === undefined ? validLead > 0 : rawEnabled !== "false";
  return {
    themeMode,
    themeStyle,
    showLunar: map["ui.show_lunar"] !== "false",
    snapStep: snapRaw === 30 ? 30 : 15,
    defaultDuration,
    enableDragCreate: map["ui.enable_drag_create"] !== "false",
    autoDraft: map["ui.auto_draft"] !== "false",
    newTaskShortcut: parseNewTaskShortcutSetting(map["ui.shortcut.new_task"]),
    reminderEnabled,
    taskLeadMinutes: validLead > 0 ? validLead : 5,
    closeToTray: map["ui.desktop.close_to_tray"] !== "false",
    autoCheckAppUpdates: map["ui.app_update.auto_check"] !== "false",
  };
}
