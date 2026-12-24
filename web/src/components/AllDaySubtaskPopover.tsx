import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { resolveTaskDotCss } from "../types/timeviewer";
import type { RecurringOccurrence, Subtask, Tag, Task } from "../types/timeviewer";
import { fmtMinutes, shanghaiNowParts } from "../utils/dateUtils";
import {
  formatSubtaskCompletionMeta,
  mergeReorderedSubtaskSubset,
  partitionHistoricalSubtasks,
  subtaskCompletionLabel,
} from "../utils/subtaskSchedule";
import { SortableSubtasks } from "./SortableSubtasks";
import { tip } from "./TooltipHost";
import { subtaskDragKey } from "./useTimelineSubtaskDrop";
import "../styles/subtaskSchedule.css";

export interface AllDaySubPopoverAnchor {
  kind: "task" | "occ";
  id: string;
  rect: { left: number; top: number; bottom: number; width: number; height: number };
}

interface AllDaySubtaskPopoverProps {
  anchor: AllDaySubPopoverAnchor | null;
  task: Task | null;
  occ: RecurringOccurrence | null;
  tags: Tag[];
  viewedDate: string;
  draggingSubtaskKey?: string | null;
  onClose: () => void;
  onToggleSubtaskDone: (task: Task, subtaskId: string) => void;
  onReorderSubtasks: (task: Task, subtasks: Task["subtasks"]) => Promise<void>;
  onToggleOccurrenceSubtaskDone?: (occ: RecurringOccurrence, subtaskId: string) => void;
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
}

const RemoveIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
    <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
  </svg>
);

const ScheduledClockIcon = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="8" cy="8" r="5.75" />
    <path d="M8 4.8v3.2l2.2 1.3" />
  </svg>
);

const ArrangeClockIcon = () => (
  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M13.5 8A5.5 5.5 0 1 1 8 2.5" />
    <path d="M8 5v3l2 1.2" />
    <path d="M12.5 2v3.5M10.75 3.75h3.5" />
  </svg>
);

const CompletionCheckIcon = () => (
  <svg width="10" height="10" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="7" cy="7" r="5.3" />
    <path d="M4.7 7.1l1.6 1.6 3-3.2" />
  </svg>
);

export function AllDaySubtaskPopover({
  anchor,
  task,
  occ,
  tags,
  viewedDate,
  draggingSubtaskKey = null,
  onClose,
  onToggleSubtaskDone,
  onReorderSubtasks,
  onToggleOccurrenceSubtaskDone,
  onQuickScheduleSubtask,
  onLocateSubtaskSchedule,
  onSubtaskPointerDown,
  shouldSuppressSubtaskClick,
}: AllDaySubtaskPopoverProps) {
  const popRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);
  const [showHistoricalDone, setShowHistoricalDone] = useState(false);

  useEffect(() => {
    setShowHistoricalDone(false);
  }, [anchor?.kind, anchor?.id]);

  const isTask = anchor?.kind === "task" && Boolean(task);
  const isOcc = anchor?.kind === "occ" && Boolean(occ);
  const visible = Boolean(anchor && (isTask || isOcc));

  useEffect(() => {
    if (!visible) return;
    function onPointerDown(e: PointerEvent) {
      const target = e.target as HTMLElement | null;
      if (target?.closest(".dw-sub-popover, .dw-sub-popover-trigger")) return;
      onClose();
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (popRef.current?.querySelector(".dw-sortable-subtask-row[data-dragging]")) return;
        if (draggingSubtaskKey) return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [visible, onClose, draggingSubtaskKey]);

  useLayoutEffect(() => {
    if (!visible || !anchor || !popRef.current) {
      setCoords(null);
      return;
    }
    const el = popRef.current;
    const pw = el.offsetWidth;
    const ph = el.offsetHeight;
    const r = anchor.rect;
    const left = Math.round(Math.max(12, Math.min(window.innerWidth - pw - 12, r.left + r.width / 2 - pw / 2)));
    let top = Math.round(r.bottom + 8);
    if (top + ph > window.innerHeight - 12) {
      top = Math.round(Math.max(12, r.top - ph - 8));
    }
    setCoords({ left, top });
  }, [visible, anchor, task?.subtasks.length, occ?.subtasks?.length, showHistoricalDone]);

  if (!visible || !anchor) return null;

  const popSubs = isTask ? task!.subtasks : (occ!.subtasks ?? []);
  if (popSubs.length === 0) return null;

  const popTitle = isTask ? task!.title : occ!.title;
  const popTagId = isTask ? task!.tagId : occ!.tagId;
  const popTag = tags.find((tg) => tg.id === popTagId) ?? null;
  const popHex = resolveTaskDotCss(popTag);
  const popDone = popSubs.filter((s) => s.done).length;
  const popAllDone = popDone === popSubs.length;
  const isFlexTask = isTask && task!.mode === "flex" && !task!.deletedAt;
  const hasSchedulable = isFlexTask && task!.subtasks.some((s) => !s.done && !s.schedule);
  const canReorder = isTask && task!.subtasks.length > 1;
  const isDraggingAny = Boolean(draggingSubtaskKey);

  return createPortal(
    <div
      ref={popRef}
      className={`dw-sub-popover dw-allday-sub-popover${isDraggingAny ? " is-drag-passthrough" : ""}`}
      role="dialog"
      aria-label={`${popTitle} 子任务清单`}
      style={
        coords
          ? { left: `${coords.left}px`, top: `${coords.top}px`, visibility: "visible" }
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
            onClick={onClose}
          >
            <RemoveIcon />
          </button>
        </div>
      </div>

      {isTask ? (() => {
        const referenceDate = shanghaiNowParts().date;
        const { shouldGroupHistorical, active, historical } = partitionHistoricalSubtasks(
          task!.subtasks,
          referenceDate,
        );
        const renderPopSubtask = (subtask: Subtask, idx: number, showStepNum: boolean) => {
          const schedule = subtask.schedule;
          const canQuickSchedule = isFlexTask && !subtask.done && !schedule && Boolean(onQuickScheduleSubtask);
          const planned = schedule
            ? `${schedule.date} ${fmtMinutes(schedule.startMin)}–${fmtMinutes(schedule.startMin + schedule.duration)}`
            : null;
          const completionMeta = subtask.done ? formatSubtaskCompletionMeta(subtask, viewedDate) : null;
          const showActions = Boolean(canQuickSchedule || (isFlexTask && planned));
          return (
            <div className={`dw-subtask-details${completionMeta ? " has-completion" : ""}`}>
              <div className="dw-subtask-main">
                <label className="dw-all-task-subtask">
                  <input
                    type="checkbox"
                    className="dw-checkbox"
                    checked={subtask.done}
                    aria-label={subtask.text}
                    onChange={() => onToggleSubtaskDone(task!, subtask.id)}
                  />
                  {showStepNum && <span className="dw-sub-pop-num tabular-nums">{idx + 1}.</span>}
                  <span className={subtask.done ? "is-done" : undefined} {...tip(subtask.text, { side: "top" })}>
                    {subtask.text}
                  </span>
                </label>
                {completionMeta && (
                  <span
                    className="dw-subtask-completion"
                    aria-label={completionMeta.full}
                    {...tip(completionMeta.full, { side: "top" })}
                  >
                    <CompletionCheckIcon />
                    <span className="dw-subtask-completion-text">{completionMeta.short}</span>
                  </span>
                )}
              </div>
              {showActions && (
                <div className="dw-subtask-facts">
                  {isFlexTask && planned && (
                    onLocateSubtaskSchedule ? (
                      <button
                        type="button"
                        className="dw-subtask-arrange is-scheduled"
                        data-no-drag
                        aria-label={`定位到时间轴（已安排 ${planned}）：${subtask.text}`}
                        onPointerDown={(event) => event.stopPropagation()}
                        onMouseDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation();
                          onLocateSubtaskSchedule(task!, subtask);
                          onClose();
                        }}
                        {...tip(`已安排：${planned}`, { side: "right" })}
                      >
                        <ScheduledClockIcon />
                      </button>
                    ) : (
                      <span
                        className="dw-subtask-scheduled-icon"
                        aria-label={`已安排：${planned}`}
                        {...tip(`已安排：${planned}`, { side: "right" })}
                      >
                        <ScheduledClockIcon />
                      </span>
                    )
                  )}
                  {canQuickSchedule && (
                    <button
                      type="button"
                      className={`dw-subtask-arrange${draggingSubtaskKey === subtaskDragKey(task!.id, subtask.id) ? " is-dragging" : ""}`}
                      data-no-drag
                      aria-label={`安排到时间线：${subtask.text}`}
                      onPointerDown={(event) => {
                        event.stopPropagation();
                        if (event.button !== 0 || !event.isPrimary) return;
                        onSubtaskPointerDown?.(task!, subtask, event.clientX, event.clientY, event.pointerId);
                      }}
                      onMouseDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        if (shouldSuppressSubtaskClick?.()) return;
                        onQuickScheduleSubtask!(task!, subtask);
                      }}
                      {...tip("拖到时间线，或单击快速安排", { side: "right" })}
                    >
                      <ArrangeClockIcon />
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        };

        if (!shouldGroupHistorical) {
          return (
            <SortableSubtasks
              key={task!.id}
              className="dw-sub-pop-list dw-all-task-subtasks-list win-scroll"
              subtasks={task!.subtasks}
              onReorder={(subtasks) => onReorderSubtasks(task!, subtasks)}
            >
              {(subtask, idx) => renderPopSubtask(subtask, idx, true)}
            </SortableSubtasks>
          );
        }

        return (
          <div className="dw-sub-pop-list dw-all-task-subtasks-list dw-all-task-subtasks-grouped win-scroll">
            {active.length > 0 && (
              <SortableSubtasks
                key={`${task!.id}:active`}
                className="dw-all-task-subtasks-sublist"
                subtasks={active}
                onReorder={(reordered) =>
                  onReorderSubtasks(task!, mergeReorderedSubtaskSubset(task!.subtasks, reordered))
                }
              >
                {(subtask, idx) => renderPopSubtask(subtask, idx, true)}
              </SortableSubtasks>
            )}
            <div className="dw-subtask-history-group is-compact">
              <button
                type="button"
                className={`dw-subtask-history-toggle is-compact${showHistoricalDone ? " is-open" : ""}`}
                aria-expanded={showHistoricalDone}
                onClick={() => setShowHistoricalDone((v) => !v)}
              >
                <svg
                  className="dw-subtask-history-chev"
                  width="11"
                  height="11"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  aria-hidden="true"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 3.75L10.25 8 6 12.25" />
                </svg>
                <span className="dw-subtask-history-label">历史已完成</span>
                <span className="dw-subtask-history-count tabular-nums">{historical.length}</span>
                <span className="dw-subtask-history-action">{showHistoricalDone ? "收起" : "展开"}</span>
              </button>
              {showHistoricalDone && (
                <SortableSubtasks
                  key={`${task!.id}:history`}
                  className="dw-all-task-subtasks-sublist dw-subtask-history-list"
                  subtasks={historical}
                  onReorder={(reordered) =>
                    onReorderSubtasks(task!, mergeReorderedSubtaskSubset(task!.subtasks, reordered))
                  }
                >
                  {(subtask, idx) => renderPopSubtask(subtask, idx, false)}
                </SortableSubtasks>
              )}
            </div>
          </div>
        );
      })() : (
        <div className="dw-sub-pop-list win-scroll">
          {popSubs.map((s, idx) => (
            <label key={s.id} className={`dw-occ-subtask-row${s.done ? " is-done" : ""}`}>
              <input
                type="checkbox"
                className="dw-checkbox"
                checked={s.done}
                aria-label={s.text}
                onChange={() => onToggleOccurrenceSubtaskDone?.(occ!, s.id)}
              />
              <span className="dw-sub-pop-num tabular-nums">{idx + 1}.</span>
              <span className="dw-sub-pop-text">{s.text}</span>
              {s.done && subtaskCompletionLabel(s) && (
                <span className="dw-timeline-child-stamp">{subtaskCompletionLabel(s)}</span>
              )}
            </label>
          ))}
        </div>
      )}

      {(canReorder || hasSchedulable) && (
        <div className="dw-sub-pop-hint">
          <span>
            {canReorder ? "上下拖动行调整顺序" : ""}
            {canReorder && hasSchedulable ? " · " : ""}
            {hasSchedulable ? "按住时钟图标拖到时间轴排期" : ""}
          </span>
        </div>
      )}
    </div>,
    document.body,
  );
}
