import type { HolidayCalendarSnapshot } from "../official-holiday-calendar";
import type {
  AuthStatus,
  AuthUser,
  Draft,
  DraftInput,
  InviteCode,
  Note,
  NoteGroup,
  NoteInput,
  PomodoroBinding,
  PomodoroCompleted,
  PomodoroDailyStat,
  PomodoroPhase,
  PomodoroScope,
  PomodoroSession,
  PomodoroSettings,
  PomodoroState,
  PomodoroTargetStat,
  PostponeRecurringOccurrenceInput,
  PostponeRecurringResult,
  RecurringOccurrence,
  RecurringOccurrenceStateInput,
  RecurringRule,
  RecurringRuleInput,
  RescheduleRecurringOccurrenceInput,
  RescheduleRecurringResult,
  SubtaskSchedule,
  Tag,
  TagColor,
  Task,
  TaskInput,
  TrashKind,
  UndoPostponeRecurringOccurrenceInput,
  UndoRestartTaskInput,
  WorkspaceSnapshot,
} from "../types/timeviewer";
import type { TaskScheduleChange } from "../utils/overdueRollover";
import { playWebPomodoroChime } from "../utils/pomodoroChime";

export interface WorkspaceBackupPreview {
  token: string;
  fileName: string;
  exportedAt: string;
  tasks: number;
  trash: number;
  drafts: number;
  recurringRules: number;
  notes: number;
  noteGroups: number;
}

interface PomodoroDispatchPayload {
  state: PomodoroState;
  completed: PomodoroCompleted | null;
}

type UnauthListener = () => void;
type PomodoroCompletedListener = (event: PomodoroCompleted) => void;
type WorkspaceRestoredListener = () => void;

const unauthListeners = new Set<UnauthListener>();
const pomodoroCompletedListeners = new Set<PomodoroCompletedListener>();
const workspaceRestoredListeners = new Set<WorkspaceRestoredListener>();

export function onUnauthorized(listener: UnauthListener): () => void {
  unauthListeners.add(listener);
  return () => {
    unauthListeners.delete(listener);
  };
}

export function onPomodoroCompleted(listener: PomodoroCompletedListener): () => void {
  pomodoroCompletedListeners.add(listener);
  return () => {
    pomodoroCompletedListeners.delete(listener);
  };
}

export function onWorkspaceRestored(listener: WorkspaceRestoredListener): () => void {
  workspaceRestoredListeners.add(listener);
  return () => {
    workspaceRestoredListeners.delete(listener);
  };
}

function notifyPomodoroCompleted(completed: PomodoroCompleted | null) {
  if (!completed) return;
  if (completed.soundEnabled) {
    void playWebPomodoroChime(completed.completedPhase === "focus").catch(() => {});
  }
  for (const listener of pomodoroCompletedListeners) {
    listener(completed);
  }
}

async function apiRequest<T>(
  path: string,
  options: RequestInit & { skipAuthNotify?: boolean } = {},
): Promise<T> {
  const { skipAuthNotify, headers, ...rest } = options;
  const finalHeaders = new Headers(headers);
  if (rest.body !== undefined && !finalHeaders.has("Content-Type")) {
    finalHeaders.set("Content-Type", "application/json");
  }
  const resp = await fetch(path, {
    credentials: "same-origin",
    headers: finalHeaders,
    ...rest,
  });
  if (resp.status === 401 && !skipAuthNotify) {
    for (const listener of unauthListeners) {
      listener();
    }
  }
  if (!resp.ok) {
    let message = `请求失败 (${resp.status})`;
    try {
      const data = (await resp.json()) as { message?: string };
      if (data?.message) message = data.message;
    } catch {
      const text = await resp.text().catch(() => "");
      if (text.trim()) message = text.trim();
    }
    throw new Error(message);
  }
  if (resp.status === 204) {
    return undefined as T;
  }
  return (await resp.json()) as T;
}

// ---- Auth & Admin ----

export function getAuthStatus(): Promise<AuthStatus> {
  return apiRequest<AuthStatus>("/api/v1/auth/status", { skipAuthNotify: true });
}

export async function registerAccount(input: {
  username: string;
  displayName?: string;
  password: string;
  inviteCode?: string;
}): Promise<AuthUser> {
  const data = await apiRequest<{ user: AuthUser }>("/api/v1/auth/register", {
    method: "POST",
    body: JSON.stringify(input),
    skipAuthNotify: true,
  });
  return data.user;
}

export async function loginAccount(input: {
  username: string;
  password: string;
}): Promise<AuthUser> {
  const data = await apiRequest<{ user: AuthUser }>("/api/v1/auth/login", {
    method: "POST",
    body: JSON.stringify(input),
    skipAuthNotify: true,
  });
  return data.user;
}

export async function logoutAccount(): Promise<void> {
  await apiRequest<void>("/api/v1/auth/logout", {
    method: "POST",
    skipAuthNotify: true,
  });
}

export async function updateDisplayName(displayName: string): Promise<AuthUser> {
  const data = await apiRequest<{ user: AuthUser }>("/api/v1/auth/me", {
    method: "PATCH",
    body: JSON.stringify({ displayName }),
  });
  return data.user;
}

export async function changePassword(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  await apiRequest<void>("/api/v1/auth/password", {
    method: "POST",
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

export function listAdminUsers(): Promise<AuthUser[]> {
  return apiRequest<AuthUser[]>("/api/v1/admin/users");
}

export function listInviteCodes(): Promise<InviteCode[]> {
  return apiRequest<InviteCode[]>("/api/v1/admin/invites");
}

export function createInviteCode(input: {
  note?: string;
  expiresInDays?: number | null;
}): Promise<InviteCode> {
  return apiRequest<InviteCode>("/api/v1/admin/invites", {
    method: "POST",
    body: JSON.stringify({
      note: input.note ?? "",
      expiresInDays: input.expiresInDays ?? null,
    }),
  });
}

export function revokeInviteCode(code: string): Promise<void> {
  return apiRequest<void>(`/api/v1/admin/invites/${encodeURIComponent(code)}`, {
    method: "DELETE",
  });
}

// ---- Document Title Helper ----

export function setAppWindowTitle(title: string): Promise<void> {
  if (typeof document !== "undefined") {
    document.title = title;
  }
  return Promise.resolve();
}

// ---- Workspace, Tags, Tasks, Subtasks, Trash, Drafts ----

export function getWorkspaceSnapshot(): Promise<WorkspaceSnapshot> {
  return apiRequest<WorkspaceSnapshot>("/api/v1/workspace");
}

export function setUiSetting(key: string, value: string): Promise<void> {
  return apiRequest<void>(`/api/v1/settings/${encodeURIComponent(key)}`, {
    method: "PUT",
    body: JSON.stringify({ value }),
  });
}

export function createTag(
  name: string,
  color: TagColor,
  parentId?: string,
): Promise<Tag> {
  return apiRequest<Tag>("/api/v1/tags", {
    method: "POST",
    body: JSON.stringify({
      name,
      color,
      ...(parentId !== undefined ? { parentId } : {}),
    }),
  });
}

export function updateTag(
  tagId: string,
  name: string,
  color: TagColor,
  parentId?: string,
): Promise<Tag> {
  return apiRequest<Tag>(`/api/v1/tags/${encodeURIComponent(tagId)}`, {
    method: "PUT",
    body: JSON.stringify({
      name,
      color,
      ...(parentId !== undefined ? { parentId } : {}),
    }),
  });
}

export function deleteTag(tagId: string): Promise<void> {
  return apiRequest<void>(`/api/v1/tags/${encodeURIComponent(tagId)}`, {
    method: "DELETE",
  });
}

export function createTask(
  input: TaskInput,
  fromDraftId: string | null = null,
): Promise<Task> {
  return apiRequest<Task>("/api/v1/tasks", {
    method: "POST",
    body: JSON.stringify({ input, fromDraftId }),
  });
}

export function updateTask(taskId: string, input: TaskInput): Promise<Task> {
  return apiRequest<Task>(`/api/v1/tasks/${encodeURIComponent(taskId)}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function updateTaskSchedules(changes: TaskScheduleChange[]): Promise<Task[]> {
  return apiRequest<Task[]>("/api/v1/tasks/schedules", {
    method: "POST",
    body: JSON.stringify({ changes }),
  });
}

export function setSubtaskDone(
  taskId: string,
  subtaskId: string,
  done: boolean,
): Promise<Task> {
  return apiRequest<Task>(
    `/api/v1/tasks/${encodeURIComponent(taskId)}/subtasks/${encodeURIComponent(subtaskId)}/done`,
    {
      method: "PATCH",
      body: JSON.stringify({ done }),
    },
  );
}

export function setSubtaskSchedule(
  taskId: string,
  subtaskId: string,
  schedule: SubtaskSchedule | null,
): Promise<Task> {
  return apiRequest<Task>(
    `/api/v1/tasks/${encodeURIComponent(taskId)}/subtasks/${encodeURIComponent(subtaskId)}/schedule`,
    {
      method: "PUT",
      body: JSON.stringify({ schedule }),
    },
  );
}

export function cancelTask(taskId: string): Promise<Task> {
  return apiRequest<Task>(`/api/v1/tasks/${encodeURIComponent(taskId)}/cancel`, {
    method: "POST",
  });
}

export function undoCancelTask(
  taskId: string,
  expectedUpdatedAt?: string,
): Promise<Task> {
  return apiRequest<Task>(`/api/v1/tasks/${encodeURIComponent(taskId)}/undo-cancel`, {
    method: "POST",
    body: JSON.stringify(expectedUpdatedAt ? { expectedUpdatedAt } : {}),
  });
}

export function restartTask(taskId: string): Promise<Task> {
  return apiRequest<Task>(`/api/v1/tasks/${encodeURIComponent(taskId)}/restart`, {
    method: "POST",
  });
}

export function undoRestartTask(input: UndoRestartTaskInput): Promise<Task> {
  return apiRequest<Task>("/api/v1/tasks/undo-restart", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function softDeleteTask(taskId: string): Promise<Task> {
  return apiRequest<Task>(`/api/v1/tasks/${encodeURIComponent(taskId)}`, {
    method: "DELETE",
  });
}

export function restoreTask(taskId: string): Promise<Task> {
  return apiRequest<Task>(`/api/v1/trash/${encodeURIComponent(taskId)}/restore`, {
    method: "POST",
  });
}

export function purgeTask(taskId: string): Promise<void> {
  return apiRequest<void>(`/api/v1/trash/${encodeURIComponent(taskId)}`, {
    method: "DELETE",
  });
}

export async function emptyTrash(kind: TrashKind = "task"): Promise<number> {
  const params = new URLSearchParams({ kind });
  const data = await apiRequest<{ deleted: number }>(`/api/v1/trash?${params.toString()}`, {
    method: "DELETE",
  });
  return data.deleted;
}

export function upsertDraft(input: DraftInput): Promise<Draft> {
  return apiRequest<Draft>("/api/v1/drafts", {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function deleteDraft(draftId: string): Promise<void> {
  return apiRequest<void>(`/api/v1/drafts/${encodeURIComponent(draftId)}`, {
    method: "DELETE",
  });
}

// ---- Note Groups & Notes ----

export function createNoteGroup(name: string): Promise<NoteGroup> {
  return apiRequest<NoteGroup>("/api/v1/note-groups", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export function updateNoteGroup(groupId: string, name: string): Promise<NoteGroup> {
  return apiRequest<NoteGroup>(`/api/v1/note-groups/${encodeURIComponent(groupId)}`, {
    method: "PUT",
    body: JSON.stringify({ name }),
  });
}

export function deleteNoteGroup(groupId: string): Promise<void> {
  return apiRequest<void>(`/api/v1/note-groups/${encodeURIComponent(groupId)}`, {
    method: "DELETE",
  });
}

export function reorderNoteGroups(groupIds: string[]): Promise<NoteGroup[]> {
  return apiRequest<NoteGroup[]>("/api/v1/note-groups/reorder", {
    method: "PUT",
    body: JSON.stringify({ groupIds }),
  });
}

export function createNote(input: NoteInput): Promise<Note> {
  return apiRequest<Note>("/api/v1/notes", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateNote(noteId: string, input: NoteInput): Promise<Note> {
  return apiRequest<Note>(`/api/v1/notes/${encodeURIComponent(noteId)}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function appendNote(noteId: string, content: string): Promise<Note> {
  return apiRequest<Note>(`/api/v1/notes/${encodeURIComponent(noteId)}/append`, {
    method: "POST",
    body: JSON.stringify({ content }),
  });
}

export function moveNoteToGroup(noteId: string, groupId: string): Promise<Note> {
  return apiRequest<Note>(`/api/v1/notes/${encodeURIComponent(noteId)}/group`, {
    method: "PATCH",
    body: JSON.stringify({ groupId }),
  });
}

export function softDeleteNote(noteId: string): Promise<Note> {
  return apiRequest<Note>(`/api/v1/notes/${encodeURIComponent(noteId)}`, {
    method: "DELETE",
  });
}

export function restoreNote(noteId: string): Promise<Note> {
  return apiRequest<Note>(`/api/v1/trash/notes/${encodeURIComponent(noteId)}/restore`, {
    method: "POST",
  });
}

export function purgeNote(noteId: string): Promise<void> {
  return apiRequest<void>(`/api/v1/trash/notes/${encodeURIComponent(noteId)}`, {
    method: "DELETE",
  });
}

export async function openExternalUrl(url: string): Promise<void> {
  const clean = url.trim();
  const lower = clean.toLowerCase();
  if (!(lower.startsWith("http://") || lower.startsWith("https://")) || /[\s\u0000-\u001f]/.test(clean)) {
    throw new Error("仅支持打开 http:// 或 https:// 链接");
  }
  if (typeof window !== "undefined") {
    window.open(clean, "_blank", "noopener,noreferrer");
  }
}

// ---- Recurring Rules & Occurrences ----

export function createRecurringRule(input: RecurringRuleInput): Promise<RecurringRule> {
  return apiRequest<RecurringRule>("/api/v1/recurring/rules", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateRecurringRule(
  ruleId: string,
  input: RecurringRuleInput,
): Promise<RecurringRule> {
  return apiRequest<RecurringRule>(`/api/v1/recurring/rules/${encodeURIComponent(ruleId)}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function toggleRecurringRule(ruleId: string, active: boolean): Promise<RecurringRule> {
  return apiRequest<RecurringRule>(
    `/api/v1/recurring/rules/${encodeURIComponent(ruleId)}/toggle`,
    {
      method: "PATCH",
      body: JSON.stringify({ active }),
    },
  );
}

export function archiveRecurringRule(ruleId: string): Promise<RecurringRule> {
  return apiRequest<RecurringRule>(
    `/api/v1/recurring/rules/${encodeURIComponent(ruleId)}/archive`,
    {
      method: "POST",
    },
  );
}

export function restoreRecurringRule(ruleId: string): Promise<RecurringRule> {
  return apiRequest<RecurringRule>(
    `/api/v1/recurring/rules/${encodeURIComponent(ruleId)}/restore`,
    {
      method: "POST",
    },
  );
}

export function listRecurringOccurrencesRange(
  fromDate: string,
  toDate: string,
): Promise<RecurringOccurrence[]> {
  const params = new URLSearchParams({ from: fromDate, to: toDate });
  return apiRequest<RecurringOccurrence[]>(`/api/v1/recurring/occurrences?${params.toString()}`);
}

export function setRecurringOccurrenceState(
  input: RecurringOccurrenceStateInput,
): Promise<RecurringOccurrence> {
  return apiRequest<RecurringOccurrence>("/api/v1/recurring/occurrences/state", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function setRecurringOccurrenceSubtaskDone(
  ruleId: string,
  occurrenceDate: string,
  subtaskId: string,
  done: boolean,
): Promise<RecurringOccurrence> {
  return apiRequest<RecurringOccurrence>("/api/v1/recurring/occurrences/subtask-done", {
    method: "POST",
    body: JSON.stringify({ ruleId, occurrenceDate, subtaskId, done }),
  });
}

export function rescheduleRecurringOccurrence(
  input: RescheduleRecurringOccurrenceInput,
): Promise<RescheduleRecurringResult> {
  return apiRequest<RescheduleRecurringResult>("/api/v1/recurring/occurrences/reschedule", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function postponeRecurringOccurrence(
  input: PostponeRecurringOccurrenceInput,
): Promise<PostponeRecurringResult> {
  return apiRequest<PostponeRecurringResult>("/api/v1/recurring/occurrences/postpone", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function undoPostponeRecurringOccurrence(
  input: UndoPostponeRecurringOccurrenceInput,
): Promise<RecurringOccurrence> {
  return apiRequest<RecurringOccurrence>("/api/v1/recurring/occurrences/undo-postpone", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

// ---- Pomodoro ----

async function dispatchPomodoro(path: string, method: "GET" | "POST" | "PUT", body?: unknown): Promise<PomodoroState> {
  const payload = await apiRequest<PomodoroDispatchPayload>(path, {
    method,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  notifyPomodoroCompleted(payload.completed);
  return payload.state;
}

export function getPomodoroState(): Promise<PomodoroState> {
  return dispatchPomodoro("/api/v1/pomodoro/state", "GET");
}

export function pomodoroStart(
  input?: PomodoroBinding & {
    phase?: PomodoroPhase;
    openFloating?: boolean;
    replace?: boolean;
    expectedGeneration?: number;
  },
): Promise<PomodoroState> {
  return dispatchPomodoro("/api/v1/pomodoro/start", "POST", input ?? {});
}

export function pomodoroToggle(
  input?: PomodoroBinding & {
    phase?: PomodoroPhase;
    replace?: boolean;
    expectedGeneration?: number;
    expectedPhaseId?: number;
  },
): Promise<PomodoroState> {
  return dispatchPomodoro("/api/v1/pomodoro/toggle", "POST", input ?? {});
}

export function pomodoroPause(expectedGeneration?: number): Promise<PomodoroState> {
  return dispatchPomodoro("/api/v1/pomodoro/pause", "POST", { expectedGeneration });
}

export function pomodoroResume(expectedGeneration?: number): Promise<PomodoroState> {
  return dispatchPomodoro("/api/v1/pomodoro/resume", "POST", { expectedGeneration });
}

export function pomodoroReset(
  phase?: PomodoroPhase,
  expectedGeneration?: number,
): Promise<PomodoroState> {
  return dispatchPomodoro("/api/v1/pomodoro/reset", "POST", { phase, expectedGeneration });
}

export function pomodoroSkip(expectedGeneration?: number): Promise<PomodoroState> {
  return dispatchPomodoro("/api/v1/pomodoro/skip", "POST", { expectedGeneration });
}

export function pomodoroAddMinutes(
  minutes: number,
  expectedGeneration?: number,
): Promise<PomodoroState> {
  return dispatchPomodoro("/api/v1/pomodoro/add-minutes", "POST", {
    minutes,
    expectedGeneration,
  });
}

export function pomodoroEnterFlow(expectedGeneration?: number): Promise<PomodoroState> {
  return dispatchPomodoro("/api/v1/pomodoro/enter-flow", "POST", { expectedGeneration });
}

export function pomodoroFinishFlow(
  startBreak: boolean,
  expectedGeneration?: number,
): Promise<PomodoroState> {
  return dispatchPomodoro("/api/v1/pomodoro/finish-flow", "POST", {
    startBreak,
    expectedGeneration,
  });
}

export function pomodoroHoldGrace(hold: boolean): Promise<PomodoroState> {
  return dispatchPomodoro("/api/v1/pomodoro/hold-grace", "POST", { hold });
}

export function pomodoroBindTask(
  input: PomodoroBinding & { replace?: boolean; expectedGeneration?: number },
): Promise<PomodoroState> {
  return dispatchPomodoro("/api/v1/pomodoro/bind", "POST", input);
}

export function updatePomodoroSettings(settings: PomodoroSettings): Promise<PomodoroState> {
  return dispatchPomodoro("/api/v1/pomodoro/settings", "PUT", settings);
}

export function listPomodoroDailyStats(
  fromDate: string,
  toDate: string,
): Promise<PomodoroDailyStat[]> {
  const params = new URLSearchParams({ from: fromDate, to: toDate });
  return apiRequest<PomodoroDailyStat[]>(`/api/v1/pomodoro/stats/daily?${params.toString()}`);
}

export function pomodoroTargetStats(today: string): Promise<PomodoroTargetStat[]> {
  const params = new URLSearchParams({ today });
  return apiRequest<PomodoroTargetStat[]>(`/api/v1/pomodoro/stats/targets?${params.toString()}`);
}

export function pomodoroHistory(scope: PomodoroScope): Promise<PomodoroSession[]> {
  return apiRequest<PomodoroSession[]>("/api/v1/pomodoro/history", {
    method: "POST",
    body: JSON.stringify(scope),
  });
}

export function playPomodoroChime(focusDone: boolean): Promise<void> {
  return playWebPomodoroChime(focusDone);
}

// ---- Holidays ----

export function getHolidayCalendar(): Promise<HolidayCalendarSnapshot> {
  return apiRequest<HolidayCalendarSnapshot>("/api/v1/holidays");
}

export function checkHolidayUpdates(
  years: number[] = [],
  force = false,
): Promise<HolidayCalendarSnapshot> {
  return apiRequest<HolidayCalendarSnapshot>("/api/v1/holidays/refresh", {
    method: "POST",
    body: JSON.stringify({ years, force }),
  });
}

// ---- Browser Exports & Workspace Backups ----

function triggerBrowserDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
    a.remove();
  }, 1000);
}

export async function exportTextFile(fileName: string, content: string): Promise<string> {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  triggerBrowserDownload(blob, fileName);
  return fileName;
}

export async function exportWorkspaceBackup(): Promise<string> {
  const resp = await fetch("/api/v1/backup/export", { credentials: "same-origin" });
  if (!resp.ok) {
    let message = `导出失败 (${resp.status})`;
    try {
      const data = (await resp.json()) as { message?: string };
      if (data?.message) message = data.message;
    } catch {
      // ignore
    }
    throw new Error(message);
  }
  const disp = resp.headers.get("Content-Disposition") ?? "";
  const match = disp.match(/filename="([^"]+)"/);
  const fileName = match?.[1] ?? "time-viewer-backup.tv-backup";
  const blob = await resp.blob();
  triggerBrowserDownload(blob, fileName);
  return fileName;
}

export async function previewWorkspaceBackupFile(file: File): Promise<WorkspaceBackupPreview> {
  const text = await file.text();
  let backup: unknown;
  try {
    backup = JSON.parse(text);
  } catch {
    throw new Error("备份文件不是有效的 JSON 格式");
  }
  return apiRequest<WorkspaceBackupPreview>("/api/v1/backup/preview", {
    method: "POST",
    body: JSON.stringify({ fileName: file.name, backup }),
  });
}

export async function restoreWorkspaceBackup(token: string): Promise<string> {
  const res = await apiRequest<{ restoredAt: string }>("/api/v1/backup/restore", {
    method: "POST",
    body: JSON.stringify({ token }),
  });
  for (const listener of workspaceRestoredListeners) {
    listener();
  }
  return res.restoredAt;
}

export function cancelWorkspaceRestore(token: string): Promise<void> {
  return apiRequest<void>("/api/v1/backup/cancel", {
    method: "POST",
    body: JSON.stringify({ token }),
  });
}
