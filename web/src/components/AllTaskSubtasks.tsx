import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Subtask, Task } from "../types/timeviewer";
import { fmtMinutes, shanghaiNowParts } from "../utils/dateUtils";
import {
  formatSubtaskCompletionMeta,
  mergeReorderedSubtaskSubset,
  partitionHistoricalSubtasks,
} from "../utils/subtaskSchedule";
import "../styles/subtaskSchedule.css";
import { SortableSubtasks } from "./SortableSubtasks";
import { tip } from "./TooltipHost";
import { subtaskDragKey } from "./useTimelineSubtaskDrop";

interface AllTaskSubtasksProps {
  task: Task;
  viewedDate?: string;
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
  onToggleSubtaskDone: (task: Task, subtaskId: string) => void;
  onReorderSubtasks: (task: Task, subtasks: Task["subtasks"]) => Promise<void>;
  onExpand?: (trigger: HTMLButtonElement) => void;
  onCollapse?: (trigger: HTMLButtonElement) => void;
}

const SubtaskIcon = () => (
  <svg width="11.5" height="11.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
    <rect x="3" y="3" width="18" height="18" rx="3.5" />
    <path strokeLinecap="round" strokeLinejoin="round" d="M8 12l2.5 2.5L16 9" />
  </svg>
);

const ChevronIcon = () => (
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

export function AllTaskSubtasks({
  task,
  viewedDate,
  onQuickScheduleSubtask,
  onLocateSubtaskSchedule,
  draggingSubtaskKey,
  onSubtaskPointerDown,
  shouldSuppressSubtaskClick,
  onToggleSubtaskDone,
  onReorderSubtasks,
  onExpand,
  onCollapse,
}: AllTaskSubtasksProps) {
  const [expanded, setExpanded] = useState(false);
  const [showHistoricalDone, setShowHistoricalDone] = useState(false);
  const prevExpandedRef = useRef(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setShowHistoricalDone(false);
  }, [task.id, expanded]);
  useLayoutEffect(() => {
    const prev = prevExpandedRef.current;
    prevExpandedRef.current = expanded;
    if (!triggerRef.current) return;
    if (expanded && !prev) onExpand?.(triggerRef.current);
    else if (!expanded && prev) onCollapse?.(triggerRef.current);
  }, [expanded, onExpand, onCollapse]);
  if (task.subtasks.length === 0) return null;

  const doneCount = task.subtasks.filter((subtask) => subtask.done).length;
  const allDone = doneCount === task.subtasks.length;
  const toggleText = expanded ? "收起子任务" : "查看子任务";

  return (
    <div
      className="dw-all-task-subtasks"
      aria-label={`${task.title} 子任务`}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`dw-all-task-subtasks-toggle${allDone ? " is-complete" : ""}`}
        aria-expanded={expanded}
        aria-label={`${toggleText}（${doneCount}/${task.subtasks.length}）`}
        onClick={(event) => {
          event.stopPropagation();
          setExpanded((value) => !value);
        }}
        {...tip(toggleText, { side: "top" })}
      >
        <span className="dw-all-task-subtasks-pill">
          <SubtaskIcon />
          <span className="tabular-nums">{doneCount}/{task.subtasks.length}</span>
          <ChevronIcon />
        </span>
      </button>
      {expanded && (() => {
        const referenceDate = shanghaiNowParts().date;
        const { shouldGroupHistorical, active, historical } = partitionHistoricalSubtasks(
          task.subtasks,
          referenceDate,
        );
        const renderSubtaskDetails = (subtask: Subtask) => {
          const schedule = subtask.schedule;
          const isFlex = task.mode === "flex";
          const canQuickSchedule = isFlex && !task.deletedAt && !subtask.done && !schedule && Boolean(onQuickScheduleSubtask);
          const planned = schedule
            ? `${schedule.date} ${fmtMinutes(schedule.startMin)}–${fmtMinutes(schedule.startMin + schedule.duration)}`
            : null;
          const completionMeta = subtask.done ? formatSubtaskCompletionMeta(subtask, viewedDate) : null;
          const showActions = Boolean(canQuickSchedule || (isFlex && planned));
          return (
            <div className={`dw-subtask-details${completionMeta ? " has-completion" : ""}`}>
              <div className="dw-subtask-main">
                <label className="dw-all-task-subtask">
                  <input type="checkbox" className="dw-checkbox" checked={subtask.done}
                    aria-label={subtask.text} onChange={() => onToggleSubtaskDone(task, subtask.id)} />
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
                  {isFlex && planned && (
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
                          onLocateSubtaskSchedule(task, subtask);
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
                      className={`dw-subtask-arrange${draggingSubtaskKey === subtaskDragKey(task.id, subtask.id) ? " is-dragging" : ""}`}
                      data-no-drag
                      aria-label={`安排到时间线：${subtask.text}`}
                      onPointerDown={(event) => {
                        event.stopPropagation();
                        if (event.button !== 0 || !event.isPrimary) return;
                        onSubtaskPointerDown?.(task, subtask, event.clientX, event.clientY, event.pointerId);
                      }}
                      onMouseDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        if (shouldSuppressSubtaskClick?.()) return;
                        onQuickScheduleSubtask!(task, subtask);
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
            <SortableSubtasks className="dw-all-task-subtasks-list" subtasks={task.subtasks}
              onReorder={(subtasks) => onReorderSubtasks(task, subtasks)}>
              {(subtask) => renderSubtaskDetails(subtask)}
            </SortableSubtasks>
          );
        }

        return (
          <div className="dw-all-task-subtasks-list dw-all-task-subtasks-grouped">
            {active.length > 0 && (
              <SortableSubtasks
                className="dw-all-task-subtasks-sublist"
                subtasks={active}
                onReorder={(reordered) =>
                  onReorderSubtasks(task, mergeReorderedSubtaskSubset(task.subtasks, reordered))
                }
              >
                {(subtask) => renderSubtaskDetails(subtask)}
              </SortableSubtasks>
            )}
            <div className="dw-subtask-history-group is-compact">
              <button
                type="button"
                className={`dw-subtask-history-toggle is-compact${showHistoricalDone ? " is-open" : ""}`}
                aria-expanded={showHistoricalDone}
                onClick={(event) => {
                  event.stopPropagation();
                  setShowHistoricalDone((v) => !v);
                }}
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
                  className="dw-all-task-subtasks-sublist dw-subtask-history-list"
                  subtasks={historical}
                  onReorder={(reordered) =>
                    onReorderSubtasks(task, mergeReorderedSubtaskSubset(task.subtasks, reordered))
                  }
                >
                  {(subtask) => renderSubtaskDetails(subtask)}
                </SortableSubtasks>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}
