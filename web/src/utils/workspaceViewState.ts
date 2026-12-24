import type { AppModule, CalendarView, Priority, ScheduleMode, TrashKind } from "../types/timeviewer";
import type {
  BoardFocus,
  BoardMode,
  CurveMode,
  GroupBy,
  PrioFilter,
  ReviewRange,
  ReviewViz,
  StatusFilter,
  TypeFilter,
  UpcomingHorizon,
} from "./insightsBoard";
import type { PoolFilter } from "./poolFilter";

export type AllTasksStatusTab = "all" | "active" | "pool" | "overdue" | "done" | "cancelled";

export interface WorkbenchLeftPanelSnapshot {
  miniExpanded: boolean;
  flexCollapsed: boolean;
  bottomTab: "pool" | "allday" | "upcoming";
  poolFilter: PoolFilter;
  poolTagFilter: string;
  wovenScrollTop: number;
  flexScrollTop: number;
  poolScrollTop: number;
  upcomingScrollTop: number;
}

export interface WorkbenchViewSnapshot {
  dayScrollTop: number | null;
  weekScrollTop?: number | null;
  monthScrollTop: number;
  leftPanel?: WorkbenchLeftPanelSnapshot;
}

export interface WorkbenchViewSnapshotPartial {
  dayScrollTop?: number | null;
  weekScrollTop?: number | null;
  monthScrollTop?: number;
  leftPanel?: WorkbenchLeftPanelSnapshot;
}

export interface AllTasksViewSnapshot {
  tab: AllTasksStatusTab;
  search: string;
  tagFilter: string;
  prioFilter: "all" | Priority;
  modeFilter: "all" | ScheduleMode;
  scrollTop: number;
}

export interface InsightsViewSnapshot {
  boardMode: BoardMode;
  focusReview?: boolean;
  range: ReviewRange;
  horizon: UpcomingHorizon;
  offset: number;
  tagFilter: string;
  prioFilter: PrioFilter;
  typeFilter: TypeFilter;
  statusFilter: StatusFilter;
  viz: ReviewViz;
  curveMode: CurveMode;
  showHolidays: boolean;
  showSubtaskBlocks: boolean;
  groupBy: GroupBy;
  search: string;
  focus: BoardFocus | null;
  collapsedGroups: string[];
  expandedSubtaskRows: string[];
  scrollTop: number;
}

export interface RecurringViewSnapshot {
  tab: "active" | "archived";
  scrollTop: number;
}

export interface TrashViewSnapshot {
  category?: TrashKind;
  scrollTop: number;
}

export type NotesEditorViewMode = "wysiwyg" | "source";

export interface NotesViewSnapshot {
  search: string;
  groupFilter?: string;
  tagFilter?: string;
  selectedNoteId: string | null;
  viewMode: NotesEditorViewMode;
  scrollTop: number;
}

export type SettingsSection =
  | "account"
  | "appearance"
  | "holidays"
  | "tags"
  | "timeline"
  | "pomodoro"
  | "data"
  | "about";

export interface SettingsViewSnapshot {
  section: SettingsSection;
  scrollTop: number;
}

export interface ModuleSnapshotMap {
  workbench?: WorkbenchViewSnapshot;
  tasks?: AllTasksViewSnapshot;
  insights?: InsightsViewSnapshot;
  notes?: NotesViewSnapshot;
  recurring?: RecurringViewSnapshot;
  trash?: TrashViewSnapshot;
  settings?: SettingsViewSnapshot;
}

export type LeavingViewSnapshot =
  | { module: "workbench"; snapshot: WorkbenchViewSnapshotPartial }
  | { module: "tasks"; snapshot: AllTasksViewSnapshot }
  | { module: "insights"; snapshot: InsightsViewSnapshot }
  | { module: "notes"; snapshot: NotesViewSnapshot }
  | { module: "recurring"; snapshot: RecurringViewSnapshot }
  | { module: "trash"; snapshot: TrashViewSnapshot }
  | { module: "settings"; snapshot: SettingsViewSnapshot };

export interface WorkspaceLocation {
  activeModule: AppModule;
  calendarView: CalendarView;
  selectedDate: string;
  workbenchSnapshot?: WorkbenchViewSnapshot;
  tasksSnapshot?: AllTasksViewSnapshot;
  insightsSnapshot?: InsightsViewSnapshot;
  notesSnapshot?: NotesViewSnapshot;
  recurringSnapshot?: RecurringViewSnapshot;
  trashSnapshot?: TrashViewSnapshot;
  settingsSnapshot?: SettingsViewSnapshot;
}

export type WorkspaceLocationChange = Pick<
  Partial<WorkspaceLocation>,
  "activeModule" | "calendarView" | "selectedDate"
>;

export interface NavigationState {
  entries: WorkspaceLocation[];
  index: number;
  moduleSnapshots: ModuleSnapshotMap;
  restoreToken: number;
  restoreMountedWorkbench: boolean;
}

export function createInitialNavigationState(initialDate: string): NavigationState {
  return {
    entries: [{ activeModule: "workbench", calendarView: "day", selectedDate: initialDate }],
    index: 0,
    moduleSnapshots: {},
    restoreToken: 0,
    restoreMountedWorkbench: false,
  };
}

export function mergeWorkbenchSnapshot(
  prev: WorkbenchViewSnapshot | undefined,
  partial: WorkbenchViewSnapshotPartial | undefined,
): WorkbenchViewSnapshot | undefined {
  if (!partial) return prev;
  const dayScrollTop = partial.dayScrollTop !== undefined ? partial.dayScrollTop : (prev?.dayScrollTop ?? null);
  const weekScrollTop = partial.weekScrollTop !== undefined ? partial.weekScrollTop : (prev?.weekScrollTop ?? null);
  const monthScrollTop = partial.monthScrollTop !== undefined ? partial.monthScrollTop : (prev?.monthScrollTop ?? 0);
  const leftPanel = partial.leftPanel ?? prev?.leftPanel;
  return { dayScrollTop, weekScrollTop, monthScrollTop, leftPanel };
}

function applyLeavingSnapshot(
  entry: WorkspaceLocation,
  moduleSnapshots: ModuleSnapshotMap,
  leaving?: LeavingViewSnapshot | null,
): { entry: WorkspaceLocation; moduleSnapshots: ModuleSnapshotMap } {
  if (!leaving || leaving.module !== entry.activeModule) {
    return { entry, moduleSnapshots };
  }

  switch (leaving.module) {
    case "workbench": {
      const nextStoreSnapshot = mergeWorkbenchSnapshot(moduleSnapshots.workbench, leaving.snapshot);
      const nextEntrySnapshot = mergeWorkbenchSnapshot(
        entry.workbenchSnapshot ?? moduleSnapshots.workbench,
        leaving.snapshot,
      );
      return {
        entry: nextEntrySnapshot ? { ...entry, workbenchSnapshot: nextEntrySnapshot } : entry,
        moduleSnapshots: nextStoreSnapshot
          ? { ...moduleSnapshots, workbench: nextStoreSnapshot }
          : moduleSnapshots,
      };
    }
    case "tasks":
      return {
        entry: { ...entry, tasksSnapshot: leaving.snapshot },
        moduleSnapshots: { ...moduleSnapshots, tasks: leaving.snapshot },
      };
    case "insights":
      return {
        entry: { ...entry, insightsSnapshot: leaving.snapshot },
        moduleSnapshots: { ...moduleSnapshots, insights: leaving.snapshot },
      };
    case "notes":
      return {
        entry: { ...entry, notesSnapshot: leaving.snapshot },
        moduleSnapshots: { ...moduleSnapshots, notes: leaving.snapshot },
      };
    case "recurring":
      return {
        entry: { ...entry, recurringSnapshot: leaving.snapshot },
        moduleSnapshots: { ...moduleSnapshots, recurring: leaving.snapshot },
      };
    case "trash":
      return {
        entry: { ...entry, trashSnapshot: leaving.snapshot },
        moduleSnapshots: { ...moduleSnapshots, trash: leaving.snapshot },
      };
    case "settings":
      return {
        entry: { ...entry, settingsSnapshot: leaving.snapshot },
        moduleSnapshots: { ...moduleSnapshots, settings: leaving.snapshot },
      };
  }
}

function withSavedModuleSnapshot(
  base: WorkspaceLocation,
  moduleSnapshots: ModuleSnapshotMap,
): WorkspaceLocation {
  switch (base.activeModule) {
    case "workbench":
      return moduleSnapshots.workbench ? { ...base, workbenchSnapshot: moduleSnapshots.workbench } : base;
    case "tasks":
      return moduleSnapshots.tasks ? { ...base, tasksSnapshot: moduleSnapshots.tasks } : base;
    case "insights":
      return moduleSnapshots.insights ? { ...base, insightsSnapshot: moduleSnapshots.insights } : base;
    case "notes":
      return moduleSnapshots.notes ? { ...base, notesSnapshot: moduleSnapshots.notes } : base;
    case "recurring":
      return moduleSnapshots.recurring ? { ...base, recurringSnapshot: moduleSnapshots.recurring } : base;
    case "trash":
      return moduleSnapshots.trash ? { ...base, trashSnapshot: moduleSnapshots.trash } : base;
    case "settings":
      return moduleSnapshots.settings ? { ...base, settingsSnapshot: moduleSnapshots.settings } : base;
  }
}

export function pushNavigation(
  prev: NavigationState,
  change: WorkspaceLocationChange,
  leaving?: LeavingViewSnapshot | null,
): NavigationState {
  const current = prev.entries[prev.index];
  const nextModule = change.activeModule ?? current.activeModule;
  const nextCalendarView = change.calendarView ?? current.calendarView;
  const nextSelectedDate = change.selectedDate ?? current.selectedDate;

  if (
    nextModule === current.activeModule &&
    nextCalendarView === current.calendarView &&
    nextSelectedDate === current.selectedDate
  ) {
    return prev;
  }

  const { entry: updatedCurrent, moduleSnapshots } = applyLeavingSnapshot(current, prev.moduleSnapshots, leaving);
  const nextEntry = withSavedModuleSnapshot(
    {
      activeModule: nextModule,
      calendarView: nextCalendarView,
      selectedDate: nextSelectedDate,
    },
    moduleSnapshots,
  );

  return {
    entries: [...prev.entries.slice(0, prev.index), updatedCurrent, nextEntry],
    index: prev.index + 1,
    moduleSnapshots,
    restoreToken: prev.restoreToken,
    restoreMountedWorkbench: false,
  };
}

export function stepNavigation(
  prev: NavigationState,
  step: -1 | 1,
  leaving?: LeavingViewSnapshot | null,
): NavigationState {
  const nextIndex = prev.index + step;
  const target = prev.entries[nextIndex];
  if (!target) return prev;

  const current = prev.entries[prev.index];
  const { entry: updatedCurrent, moduleSnapshots } = applyLeavingSnapshot(current, prev.moduleSnapshots, leaving);
  const entries = prev.entries.slice();
  entries[prev.index] = updatedCurrent;

  return {
    entries,
    index: nextIndex,
    moduleSnapshots,
    restoreToken: prev.restoreToken + 1,
    restoreMountedWorkbench: target.activeModule === "workbench" && current.activeModule === "workbench",
  };
}
