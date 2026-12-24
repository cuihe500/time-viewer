import { pomodoroStart } from "../api/client";
import { TaskFocusHistory } from "./FocusHistory";
import type { FocusTarget } from "./FloatingPomodoro";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { applyTimeWheelSelection } from "../time-range-control";
import { TAG_COLOR_CSS, UNTAGGED_COLOR_CSS } from "../types/timeviewer";
import type { Priority, ScheduleMode, Subtask, Tag, Task } from "../types/timeviewer";
import {
  calcDaySpan,
  fmtDuration,
  fmtMinutes,
  formatDateShortCn,
  parseTimeToMinutes,
} from "../utils/dateUtils";
import { useSaveAttempt } from "../utils/useSaveAttempt";
import { copyTextToClipboard } from "../utils/clipboard";
import { CopyIcon } from "./CopyIcon";
import { FluentDatePicker } from "./FluentDatePicker";
import { FluentTimeField } from "./FluentTimeField";
import { SortableSubtasks } from "./SortableSubtasks";
import { tip } from "./TooltipHost";
import { findConflictingSubtaskSchedules, subtaskCompletionLabel } from "../utils/subtaskSchedule";

interface InspectorDrawerProps {
  task: Task | null;
  previewTask: Task | null;
  tags: Tag[];
  selectedDate: string;
  todayDate: string;
  pendingLeave?: boolean;
  onClose: () => void;
  onCancelLeave?: () => void;
  onDiscardAndLeave?: () => void;
  onSaveAndLeave?: (next: Task, clearConflicts?: boolean) => Promise<boolean>;
  onPreviewChange: (next: Task) => void;
  onSaveTask: (next: Task, clearConflicts?: boolean) => Promise<boolean>;
  onDeleteTask: (task: Task) => Promise<boolean>;
  onNotify: (msg: string, isError?: boolean) => void;
  onStartFocus?: (target: FocusTarget) => void | Promise<void>;
}

export function hasTaskChanges(orig: Task, draft: Task): boolean {
  if (
    orig.title !== draft.title ||
    orig.note !== draft.note ||
    orig.mode !== draft.mode ||
    orig.tagId !== draft.tagId ||
    orig.priority !== draft.priority ||
    orig.done !== draft.done ||
    orig.date !== draft.date ||
    orig.startMin !== draft.startMin ||
    orig.duration !== draft.duration ||
    orig.dateStart !== draft.dateStart ||
    orig.dateEnd !== draft.dateEnd ||
    orig.subtasks.length !== draft.subtasks.length
  ) {
    return true;
  }
  for (let i = 0; i < orig.subtasks.length; i += 1) {
    const a = orig.subtasks[i];
    const b = draft.subtasks[i];
    if (a.id !== b.id || a.text !== b.text || a.done !== b.done) return true;
  }
  return false;
}

const CloseIcon = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
    <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
  </svg>
);

export function InspectorDrawer({
  task,
  previewTask,
  tags,
  selectedDate,
  todayDate,
  pendingLeave = false,
  onClose,
  onCancelLeave,
  onDiscardAndLeave,
  onSaveAndLeave,
  onPreviewChange,
  onSaveTask,
  onDeleteTask,
  onNotify,
  onStartFocus,
}: InspectorDrawerProps) {
  const [newSubText, setNewSubText] = useState("");
  const [editingSubtask, setEditingSubtask] = useState<{ id: string; text: string } | null>(null);
  const [noteCopied, setNoteCopied] = useState(false);
  const noteCopyTimerRef = useRef<number | null>(null);
  const subtaskEditButtonRef = useRef<HTMLButtonElement>(null);
  const { pending, saving, save } = useSaveAttempt();
  const trashDialogRef = useRef<HTMLDialogElement>(null);
  const leaveDialogRef = useRef<HTMLDialogElement>(null);
  const conflictDialogRef = useRef<HTMLDialogElement>(null);
  const [confirmTrashOpen, setConfirmTrashOpen] = useState(false);
  const [trashFailed, setTrashFailed] = useState(false);
  const [pendingConflictSave, setPendingConflictSave] = useState<{
    next: Task;
    leave: boolean;
    conflicts: Subtask[];
  } | null>(null);
  const trashAttempt = useSaveAttempt();
  const titleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setNewSubText("");
    setEditingSubtask(null);
    setConfirmTrashOpen(false);
    setTrashFailed(false);
    setPendingConflictSave(null);
    setNoteCopied(false);
    if (noteCopyTimerRef.current) {
      window.clearTimeout(noteCopyTimerRef.current);
      noteCopyTimerRef.current = null;
    }
  }, [task?.id]);

  useEffect(() => {
    return () => {
      if (noteCopyTimerRef.current) window.clearTimeout(noteCopyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!pendingConflictSave) return;
    const dlg = conflictDialogRef.current;
    if (dlg && !dlg.open) dlg.showModal();
  }, [pendingConflictSave]);

  useEffect(() => {
    if (!confirmTrashOpen) return;
    const dlg = trashDialogRef.current;
    if (dlg && !dlg.open) {
      dlg.showModal();
    }
  }, [confirmTrashOpen]);

  useEffect(() => {
    if (!pendingLeave) return;
    const dlg = leaveDialogRef.current;
    if (dlg && !dlg.open) {
      dlg.showModal();
    }
  }, [pendingLeave]);

  const draft = previewTask ?? task;
  const isDirty = useMemo(
    () => (task && draft ? hasTaskChanges(task, draft) : false),
    [task, draft],
  );

  const handleCopyNote = useCallback(async () => {
    const text = draft?.note.trim() ?? "";
    if (!text) return;
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setNoteCopied(true);
      if (noteCopyTimerRef.current) window.clearTimeout(noteCopyTimerRef.current);
      noteCopyTimerRef.current = window.setTimeout(() => {
        setNoteCopied(false);
        noteCopyTimerRef.current = null;
      }, 1800);
      onNotify("已复制备注");
    } else {
      onNotify("复制失败，请稍后重试", true);
    }
  }, [draft?.note, onNotify]);

  const handleSave = useCallback(async () => {
    if (!task || !draft || pending.current || !isDirty) return;
    if (!draft.title.trim()) {
      onNotify("请先填写任务标题", true);
      titleInputRef.current?.focus();
      return;
    }
    const nextTask = { ...draft, title: draft.title.trim() };
    const conflicts = findConflictingSubtaskSchedules(task, nextTask);
    if (conflicts.length > 0) {
      setPendingConflictSave({ next: nextTask, leave: false, conflicts });
      return;
    }
    await save(() => onSaveTask(nextTask));
  }, [task, draft, pending, isDirty, onNotify, save, onSaveTask]);

  useEffect(() => {
    if (!task) return;
    function onKeyDown(e: KeyboardEvent) {
      if (document.querySelector("dialog[open]")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (isDirty && !pending.current) void handleSave();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [task, isDirty, pending, handleSave]);

  if (!task || !draft) return null;

  function applyPatch(patch: Partial<Task>) {
    if (!draft || saving) return;
    onPreviewChange({ ...draft, ...patch });
  }

  const badgeText =
    draft.mode === "timeline"
      ? `已安排 · ${formatDateShortCn(draft.date)}`
      : draft.mode === "flex"
        ? "全天 / 多日"
        : "待安排";

  const spanDays = calcDaySpan(draft.dateStart, draft.dateEnd);
  const subDoneCount = draft.subtasks.filter((s) => s.done).length;
  const poolDisabled = draft.done && draft.mode !== "pool";

  function handleStartChange(val: string) {
    if (!draft) return;
    const current = { start: fmtMinutes(draft.startMin), end: fmtMinutes(draft.startMin + draft.duration) };
    const next = applyTimeWheelSelection("start", val, current, {
      minimumDuration: 15,
      allowMidnightEnd: true,
    });
    const nextStart = parseTimeToMinutes(next.start);
    const nextEnd = next.end === "24:00" ? 24 * 60 : parseTimeToMinutes(next.end);
    applyPatch({ startMin: nextStart, duration: Math.max(15, nextEnd - nextStart) });
  }

  function handleEndChange(val: string) {
    if (!draft) return;
    const current = { start: fmtMinutes(draft.startMin), end: fmtMinutes(draft.startMin + draft.duration) };
    const next = applyTimeWheelSelection("end", val, current, {
      minimumDuration: 15,
      allowMidnightEnd: true,
    });
    const nextStart = parseTimeToMinutes(next.start);
    const nextEnd = next.end === "24:00" ? 24 * 60 : parseTimeToMinutes(next.end);
    applyPatch({ startMin: nextStart, duration: Math.max(15, nextEnd - nextStart) });
  }

  function setDuration(mins: number) {
    if (!draft) return;
    const clamped =
      draft.mode === "timeline" ? Math.max(15, Math.min(24 * 60 - draft.startMin, mins)) : Math.max(15, mins);
    applyPatch({ duration: clamped });
  }

  function handleAddSubtask(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const text = newSubText.trim();
    if (!text) return;
    applyPatch({
      subtasks: [...draft.subtasks, { id: `st-${Date.now()}`, text, done: false }],
    });
    setNewSubText("");
  }

  function updateSubtaskText(id: string, text: string) {
    if (!draft) return;
    applyPatch({
      subtasks: draft.subtasks.map((s) => (s.id === id ? { ...s, text } : s)),
    });
  }

  function handleToggleSubtask(id: string) {
    if (!draft) return;
    applyPatch({
      subtasks: draft.subtasks.map((s) => (s.id === id ? { ...s, done: !s.done } : s)),
    });
  }

  function handleRemoveSubtask(id: string) {
    if (!draft) return;
    applyPatch({
      subtasks: draft.subtasks.filter((s) => s.id !== id),
    });
  }

  return (
    <>
      <div className="dw-drawer-scrim" onClick={() => !saving && onClose()} aria-hidden="true" />
      <aside className="dw-drawer-right" aria-label="任务详情抽屉">
        <div className="dw-drawer-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            <span className="dw-insp-badge">{badgeText}</span>
            {isDirty && <span className="dw-insp-dirty-badge">未保存</span>}
            {!task.done && !task.deletedAt && (
              <button type="button" className="dw-pomo-entry" disabled={saving}
                onClick={() => {
                  const target: FocusTarget = { taskId: task.id, title: task.title };
                  if (onStartFocus) {
                    void onStartFocus(target);
                  } else {
                    void pomodoroStart({ ...target, phase: "focus", openFloating: true })
                      .catch((err) => onNotify(`开启专注失败：${String(err)}`, true));
                  }
                }}>
                番茄专注
              </button>
            )}
          </div>
          <button
            type="button"
            className="dw-drawer-close"
            disabled={saving}
            onClick={onClose}
            aria-label="关闭详情"
            {...tip(isDirty ? "放弃未保存修改并关闭" : "关闭详情", { shortcut: "Esc", side: "left" })}
          >
            <CloseIcon />
          </button>
        </div>

        <div className="dw-drawer-body win-scroll">
          {/* Title & Done */}
          <div className="dw-insp-title-row">
            <input
              type="checkbox"
              className="dw-checkbox"
              style={{ marginTop: 4 }}
              disabled={saving}
              checked={draft.done}
              onChange={(e) => applyPatch({ done: e.target.checked })}
            />
            <input
              ref={titleInputRef}
              type="text"
              className="dw-insp-title-input"
              disabled={saving}
              value={draft.title}
              onChange={(e) => applyPatch({ title: e.target.value })}
              placeholder="任务标题"
            />
          </div>

          <TaskFocusHistory key={task.id} taskId={task.id} />

          {/* Colored Tag Picker */}
          <div>
            <span className="dw-field-label">标签</span>
            <div className="dw-chip-wrap">
              {tags.map((tg) => {
                const active = draft.tagId === tg.id;
                return (
                  <button
                    key={tg.id}
                    type="button"
                    disabled={saving}
                    onClick={() => applyPatch({ tagId: tg.id })}
                    className={`dw-choice-pill${active ? " is-active" : ""}`}
                  >
                    <span
                      className="dw-section-dot"
                      style={{ background: TAG_COLOR_CSS[tg.color] ?? TAG_COLOR_CSS.blue }}
                    />
                    {tg.name}
                  </button>
                );
              })}
              <button
                type="button"
                disabled={saving}
                onClick={() => applyPatch({ tagId: "" })}
                className={`dw-choice-pill${!draft.tagId ? " is-neutral-active" : ""}`}
              >
                <span className="dw-section-dot" style={{ background: UNTAGGED_COLOR_CSS }} />
                无标签
              </button>
            </div>
          </div>

          {/* Priority */}
          <div>
            <span className="dw-field-label">优先级</span>
            <div className="dw-chip-wrap">
              {(
                [
                  ["P1", "P1 紧急"],
                  ["P2", "P2 重要"],
                  ["", "普通"],
                ] as [Priority, string][]
              ).map(([val, label]) => (
                <button
                  key={label}
                  type="button"
                  disabled={saving}
                  onClick={() => applyPatch({ priority: val })}
                  className={`dw-prio-btn${draft.priority === val ? " is-active" : ""}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Schedule Mode */}
          <div>
            <span className="dw-field-label">安排方式</span>
            <div className="dw-mode-seg">
              {(
                [
                  ["timeline", "固定时段"],
                  ["flex", "全天 / 多日"],
                  ["pool", "待安排"],
                ] as [ScheduleMode, string][]
              ).map(([m, label]) => {
                const disabled = saving || (m === "pool" && poolDisabled);
                return (
                  <button
                    key={m}
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      if (disabled) return;
                      if (m === "pool" && task.mode === "pool") {
                        applyPatch({
                          mode: "pool",
                          date: task.date,
                          dateStart: task.dateStart,
                          dateEnd: task.dateEnd,
                        });
                        return;
                      }
                      if (draft.mode === "pool" && m !== "pool") {
                        applyPatch({
                          mode: m,
                          date: todayDate,
                          dateStart: todayDate,
                          dateEnd: todayDate,
                        });
                        return;
                      }
                      const nextDate = draft.date || selectedDate || todayDate;
                      if (m === "flex") {
                        const nextStart = draft.dateStart || nextDate;
                        const nextEnd = draft.dateEnd && draft.dateEnd >= nextStart ? draft.dateEnd : nextStart;
                        applyPatch({ mode: m, dateStart: nextStart, dateEnd: nextEnd });
                      } else {
                        applyPatch({ mode: m, date: nextDate, dateStart: nextDate, dateEnd: nextDate });
                      }
                    }}
                    className={`dw-mode-btn${draft.mode === m ? " is-active" : ""}`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            {poolDisabled && (
              <div className="dw-inline-hint">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" style={{ flexShrink: 0 }} aria-hidden="true">
                  <circle cx="12" cy="12" r="9" />
                  <path strokeLinecap="round" d="M12 8v4M12 16h.01" />
                </svg>
                <span>已完成任务不可移回待安排，请先取消勾选完成</span>
              </div>
            )}
          </div>

          {/* Timeline Time & Duration */}
          {draft.mode === "timeline" && (
            <div className="dw-insp-box">
              <div>
                <label className="dw-field-label">日期</label>
                <FluentDatePicker
                  ariaLabel="任务日期"
                  value={draft.date}
                  onChange={(d) => {
                    if (d) applyPatch({ date: d, dateStart: d, dateEnd: d });
                  }}
                />
              </div>

              <div className="dw-grid-2">
                <div>
                  <label className="dw-field-label">开始时间</label>
                  <FluentTimeField
                    edge="start"
                    value={fmtMinutes(draft.startMin)}
                    onChange={handleStartChange}
                  />
                </div>
                <div>
                  <label className="dw-field-label">结束时间</label>
                  <FluentTimeField
                    edge="end"
                    allowMidnight
                    value={fmtMinutes(draft.startMin + draft.duration)}
                    onChange={handleEndChange}
                  />
                </div>
              </div>

              <div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    fontSize: 12,
                    color: "var(--w-text-2)",
                    marginBottom: 6,
                  }}
                >
                  <span>快捷时长</span>
                  <span className="font-mono tabular-nums" style={{ fontWeight: 600, color: "var(--w-accent-ink)" }}>
                    {fmtDuration(draft.duration)}
                  </span>
                </div>
                <div className="dw-chip-wrap">
                  {[15, 30, 45, 60, 90, 120].map((m) => (
                    <button
                      key={m}
                      type="button"
                      disabled={saving}
                      onClick={() => setDuration(m)}
                      className={`dw-dur-quick-btn${draft.duration === m ? " is-accent" : ""}`}
                    >
                      {fmtDuration(m)}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={saving || draft.duration <= 15}
                    onClick={() => setDuration(draft.duration - 15)}
                    className="dw-dur-quick-btn"
                  >
                    -15m
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setDuration(draft.duration + 15)}
                    className="dw-dur-quick-btn"
                  >
                    +15m
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Flex / Multi-Day Date Range */}
          {draft.mode === "flex" && (
            <div className="dw-insp-box">
              <div className="dw-grid-2">
                <div>
                  <label className="dw-field-label">开始日期</label>
                  <FluentDatePicker
                    ariaLabel="开始日期"
                    value={draft.dateStart}
                    onChange={(s) => {
                      if (!s) return;
                      applyPatch({
                        dateStart: s,
                        dateEnd: draft.dateEnd < s ? s : draft.dateEnd,
                      });
                    }}
                  />
                </div>
                <div>
                  <label className="dw-field-label">结束日期</label>
                  <FluentDatePicker
                    ariaLabel="结束日期"
                    value={draft.dateEnd}
                    onChange={(end) => {
                      if (!end) return;
                      applyPatch({
                        dateEnd: end < draft.dateStart ? draft.dateStart : end,
                      });
                    }}
                  />
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 12 }}>
                <span style={{ color: "var(--w-text-2)" }}>持续天数</span>
                <span className="dw-badge-multi tabular-nums">
                  {spanDays > 1 ? `跨多日 · 共 ${spanDays} 天` : "全天"}
                </span>
              </div>
            </div>
          )}

          {/* Pool Estimated Duration */}
          {draft.mode === "pool" && (
            <div className="dw-insp-box">
              <span style={{ fontSize: 12, color: "var(--w-text-2)" }}>预计耗时</span>
              <div className="dw-chip-wrap">
                {[15, 30, 45, 60, 90, 120].map((m) => (
                  <button
                    key={m}
                    type="button"
                    disabled={saving}
                    onClick={() => setDuration(m)}
                    className={`dw-dur-quick-btn${draft.duration === m ? " is-accent" : ""}`}
                  >
                    {fmtDuration(m)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Subtasks Checklist */}
          <div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 6,
              }}
            >
              <span className="dw-field-label" style={{ marginBottom: 0 }}>
                子任务
              </span>
              <span style={{ fontSize: 12, color: "var(--w-text-3)" }} className="tabular-nums">
                {subDoneCount}/{draft.subtasks.length}
              </span>
            </div>
            {draft.subtasks.length > 0 && (
              <SortableSubtasks className="dw-subtask-list" subtasks={draft.subtasks} disabled={saving}
                rowClassName={() => "dw-subtask-item"} onReorder={(subtasks) => applyPatch({ subtasks })}>
                {(s) => {
                  const editing = editingSubtask?.id === s.id ? editingSubtask : null;
                  const original = task.subtasks.find((subtask) => subtask.id === s.id);
                  const completion = s.done && original?.done ? subtaskCompletionLabel({ ...s, completedAt: original.completedAt }) : null;
                  const schedule = s.schedule;
                  return <>
                    <label className={`dw-subtask-label${editing ? " is-editing" : ""}`}>
                      <input
                        type="checkbox"
                        className="dw-checkbox"
                        disabled={saving}
                        checked={s.done}
                        aria-label={s.text}
                        onChange={() => handleToggleSubtask(s.id)}
                      />
                      {!editing && (
                        <span className={`dw-subtask-text${s.done ? " is-done" : ""}`} {...tip(s.text, { side: "left" })}>
                          {s.text}
                        </span>
                      )}
                    </label>
                    {(schedule || completion) && <div className="dw-subtask-facts">
                      {schedule && (
                        <span
                          className="dw-subtask-scheduled-icon"
                          aria-label={`已安排：${schedule.date} ${fmtMinutes(schedule.startMin)}–${fmtMinutes(schedule.startMin + schedule.duration)}`}
                          {...tip(`已安排：${schedule.date} ${fmtMinutes(schedule.startMin)}–${fmtMinutes(schedule.startMin + schedule.duration)}`, { side: "top" })}
                        >
                          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <circle cx="8" cy="8" r="5.75" />
                            <path d="M8 4.8v3.2l2.2 1.3" />
                          </svg>
                        </span>
                      )}
                      {completion && (
                         <span
                           className="dw-subtask-scheduled-icon dw-subtask-completion-icon"
                           aria-label={`完成于 ${completion.replace(/^✓\s*/, "")}`}
                           {...tip(`完成于 ${completion.replace(/^✓\s*/, "")}`, { side: "top" })}
                         >
                           <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                             <circle cx="8" cy="8" r="5.75" />
                             <path d="M5.6 8.2l1.8 1.8 3.2-3.6" />
                           </svg>
                         </span>
                       )}
                    </div>}
                    {editing && (
                      <input
                        type="text"
                        className="dw-input dw-subtask-edit-input"
                        aria-label="子任务标题"
                        autoFocus
                        disabled={saving}
                        defaultValue={editing.text}
                        onChange={(event) => updateSubtaskText(s.id, event.currentTarget.value.trim() || editing.text)}
                        onBlur={() => setEditingSubtask(null)}
                        onKeyDown={(event) => {
                          if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
                          event.preventDefault();
                          event.stopPropagation();
                          if (event.key === "Escape") updateSubtaskText(s.id, editing.text);
                          subtaskEditButtonRef.current?.focus({ preventScroll: true });
                        }}
                      />
                    )}
                    <button
                      ref={editing ? subtaskEditButtonRef : undefined}
                      type="button"
                      className="dw-drawer-close dw-subtask-action"
                      disabled={saving}
                      onClick={() => setEditingSubtask({ id: s.id, text: s.text })}
                      aria-label={`编辑子任务：${s.text}`}
                      {...tip("编辑子任务", { side: "left" })}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M14.5 5.5l4 4M4 20l4.5-1 12-12a2.8 2.8 0 0 0-4-4l-12 12L4 20Z" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      className="dw-drawer-close dw-subtask-action"
                      disabled={saving}
                      onClick={() => handleRemoveSubtask(s.id)}
                      aria-label="删除子任务"
                      {...tip("删除子任务", { side: "left" })}
                    >
                      <CloseIcon size={13} />
                    </button>
                  </>;
                }}
              </SortableSubtasks>
            )}
            <form onSubmit={handleAddSubtask} style={{ display: "flex", gap: 6 }}>
              <input
                type="text"
                className="dw-input"
                style={{ flex: 1, height: 32, padding: "0 10px" }}
                disabled={saving}
                value={newSubText}
                onChange={(e) => setNewSubText(e.target.value)}
                placeholder="添加子步骤，回车确认"
              />
              <button type="submit" className="dw-btn-ghost" disabled={saving}>
                添加
              </button>
            </form>
          </div>

          {/* Notes */}
          <div>
            <div className="dw-field-label-row">
              <label className="dw-field-label" htmlFor="dw-inspector-note" style={{ marginBottom: 0 }}>
                备注
              </label>
              {draft.note.trim().length > 0 && (
                <button
                  type="button"
                  className={`dw-drawer-note-copy-btn${noteCopied ? " is-copied" : ""}`}
                  aria-label={noteCopied ? "已复制备注" : "复制备注"}
                  onClick={() => void handleCopyNote()}
                  {...tip(noteCopied ? "已复制备注" : "复制备注", { side: "left" })}
                >
                  <CopyIcon copied={noteCopied} size={13} />
                </button>
              )}
            </div>
            <textarea
              id="dw-inspector-note"
              rows={3}
              className="dw-textarea"
              style={{ width: "100%", padding: 10, resize: "vertical" }}
              disabled={saving}
              value={draft.note}
              onChange={(e) => applyPatch({ note: e.target.value })}
              placeholder="补充背景说明或参考链接"
            />
          </div>
        </div>

        <div className="dw-drawer-footer">
          <button
            type="button"
            className="dw-btn-text-danger"
            disabled={saving || trashAttempt.saving}
            onClick={() => {
              if (trashAttempt.pending.current) return;
              setTrashFailed(false);
              setConfirmTrashOpen(true);
            }}
          >
            移入回收站
          </button>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              className="dw-btn-ghost"
              disabled={saving}
              onClick={onClose}
              {...tip(isDirty ? "放弃修改并还原" : "关闭详情", { shortcut: "Esc", side: "top" })}
            >
              {isDirty ? "取消" : "关闭"}
            </button>
            <button
              type="button"
              className="dw-btn-primary"
              disabled={!isDirty || saving}
              onClick={() => void handleSave()}
              {...tip(isDirty ? "保存修改并生效" : "当前暂无改动", {
                shortcut: isDirty ? "Ctrl+S" : undefined,
                side: "top",
              })}
            >
              {saving ? "保存中…" : "保存"}
            </button>
          </div>
        </div>
      </aside>

      {confirmTrashOpen && (
        <dialog
          ref={trashDialogRef}
          className="dw-modal"
          aria-labelledby="dw-move-trash-confirm-title"
          aria-describedby="dw-move-trash-confirm-desc"
          onKeyDown={(e) => {
            if (e.key === "Escape") e.stopPropagation();
          }}
          onCancel={(e) => {
            if (trashAttempt.pending.current) e.preventDefault();
          }}
          onClose={() => {
            if (trashAttempt.pending.current) return;
            setConfirmTrashOpen(false);
            setTrashFailed(false);
          }}
        >
          <div className="dw-modal-header">
            <span className="dw-modal-title" id="dw-move-trash-confirm-title">
              移入回收站？
            </span>
          </div>
          <div className="dw-modal-form">
            <p id="dw-move-trash-confirm-desc" style={{ margin: 0, overflowWrap: "anywhere" }}>
              将「{task.title}」移入回收站，可在 30 天内从回收站恢复。
            </p>
            {trashFailed && (
              <p role="alert" style={{ margin: 0, color: "var(--w-rose-text)" }}>
                移入回收站未完成，请重试或取消。
              </p>
            )}
            <div className="dw-modal-footer">
              <button
                type="button"
                className="dw-btn-ghost"
                autoFocus
                disabled={trashAttempt.saving}
                onClick={() => {
                  trashDialogRef.current?.close();
                  setConfirmTrashOpen(false);
                  setTrashFailed(false);
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="dw-btn-danger-outline"
                disabled={trashAttempt.saving}
                onClick={async () => {
                  if (trashAttempt.pending.current) return;
                  setTrashFailed(false);
                  if (await trashAttempt.save(() => onDeleteTask(task))) {
                    trashDialogRef.current?.close();
                    setConfirmTrashOpen(false);
                    setTrashFailed(false);
                  } else {
                    setTrashFailed(true);
                  }
                }}
              >
                确认移入
              </button>
            </div>
          </div>
        </dialog>
      )}

      {pendingLeave && (
        <dialog
          ref={leaveDialogRef}
          className="dw-modal"
          aria-labelledby="dw-leave-dirty-title"
          aria-describedby="dw-leave-dirty-desc"
          onKeyDown={(e) => {
            if (e.key === "Escape") e.stopPropagation();
          }}
          onCancel={(e) => {
            if (pending.current) e.preventDefault();
          }}
          onClose={() => {
            if (pending.current) return;
            onCancelLeave?.();
          }}
        >
          <div className="dw-modal-header">
            <span className="dw-modal-title" id="dw-leave-dirty-title">
              放弃未保存修改？
            </span>
          </div>
          <div className="dw-modal-form">
            <p id="dw-leave-dirty-desc" style={{ margin: 0, overflowWrap: "anywhere" }}>
              任务「{draft.title.trim() || task.title}」还有尚未保存的改动，离开后将丢失这些修改。
            </p>
            <div className="dw-modal-footer">
              <button
                type="button"
                className="dw-btn-ghost"
                autoFocus
                disabled={saving}
                onClick={() => {
                  leaveDialogRef.current?.close();
                  onCancelLeave?.();
                }}
              >
                继续编辑
              </button>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <button
                  type="button"
                  className="dw-btn-danger-outline"
                  disabled={saving}
                  onClick={() => {
                    leaveDialogRef.current?.close();
                    onDiscardAndLeave?.();
                  }}
                >
                  放弃修改
                </button>
                <button
                  type="button"
                  className="dw-btn-primary"
                  disabled={saving}
                  onClick={async () => {
                    if (!draft || pending.current) return;
                    if (!draft.title.trim()) {
                      leaveDialogRef.current?.close();
                      onCancelLeave?.();
                      onNotify("请先填写任务标题", true);
                      titleInputRef.current?.focus();
                      return;
                    }
                    const nextTask = { ...draft, title: draft.title.trim() };
                    const conflicts = findConflictingSubtaskSchedules(task, nextTask);
                    if (conflicts.length > 0) {
                      leaveDialogRef.current?.close();
                      setPendingConflictSave({ next: nextTask, leave: true, conflicts });
                      return;
                    }
                    const ok = await save(() => (onSaveAndLeave ?? onSaveTask)(nextTask));
                    if (ok) {
                      leaveDialogRef.current?.close();
                    }
                  }}
                >
                  {saving ? "保存中…" : "保存并离开"}
                </button>
              </div>
            </div>
          </div>
        </dialog>
      )}
      {pendingConflictSave && (
        <dialog
          ref={conflictDialogRef}
          className="dw-modal"
          aria-labelledby="dw-subtask-conflict-title"
          aria-describedby="dw-subtask-conflict-desc"
          onKeyDown={(e) => {
            if (e.key === "Escape") e.stopPropagation();
          }}
          onCancel={(e) => {
            if (pending.current) e.preventDefault();
          }}
          onClose={() => {
            if (pending.current) return;
            setPendingConflictSave(null);
          }}
        >
          <div className="dw-modal-header">
            <span className="dw-modal-title" id="dw-subtask-conflict-title">
              清除冲突的子任务时间安排？
            </span>
          </div>
          <div className="dw-modal-form">
            <p id="dw-subtask-conflict-desc" style={{ margin: 0, overflowWrap: "anywhere" }}>
              本次修改会影响以下已排期子任务，确认保存后将自动清除它们的时间安排：
            </p>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, color: "var(--w-text-2)", display: "grid", gap: 4 }}>
              {pendingConflictSave.conflicts.map((sub) => (
                <li key={sub.id} className="tabular-nums">
                  {sub.text}（{sub.schedule!.date} {fmtMinutes(sub.schedule!.startMin)}–{fmtMinutes(sub.schedule!.startMin + sub.schedule!.duration)}）
                </li>
              ))}
            </ul>
            <div className="dw-modal-footer">
              <button
                type="button"
                className="dw-btn-ghost"
                autoFocus
                disabled={saving}
                onClick={() => {
                  conflictDialogRef.current?.close();
                  setPendingConflictSave(null);
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="dw-btn-primary"
                disabled={saving}
                onClick={async () => {
                  if (pending.current) return;
                  const target = pendingConflictSave;
                  const action = target.leave ? (onSaveAndLeave ?? onSaveTask) : onSaveTask;
                  const ok = await save(() => action(target.next, true));
                  if (ok) {
                    conflictDialogRef.current?.close();
                    setPendingConflictSave(null);
                  }
                }}
              >
                {saving ? "保存中…" : "确认清除并保存"}
              </button>
            </div>
          </div>
        </dialog>
      )}
    </>
  );
}
