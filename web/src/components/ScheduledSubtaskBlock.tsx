import type { CSSProperties, MouseEvent } from "react";
import type { Subtask, SubtaskSchedule, Task } from "../types/timeviewer";
import { fmtDuration, fmtMinutes } from "../utils/dateUtils";
import { subtaskCompletionLabel } from "../utils/subtaskSchedule";
import { MIN_TIMELINE_BLOCK_HEIGHT } from "../utils/timelineLayout";
import { taskTip, tip } from "./TooltipHost";
import { PostponeDayButton } from "./PostponeDayButton";
import { FocusIcon } from "./FloatingPomodoro";
import { FocusCount } from "./FocusHistory";

export interface ScheduledChild {
  id: string;
  task: Task;
  subtask: Subtask;
  schedule: SubtaskSchedule;
}

export type ScheduleGesture = "move" | "resize-top" | "resize-bottom";

export function scheduledChildId(taskId: string, subtaskId: string): string {
  return `child:${JSON.stringify([taskId, subtaskId])}`;
}

export function scheduledChildrenOn(parents: Task[], date: string): ScheduledChild[] {
  return parents.flatMap((task) => task.mode !== "flex" || task.deletedAt ? [] : task.subtasks.flatMap((subtask) => {
    const schedule = subtask.schedule;
    return schedule?.date === date ? [{ id: scheduledChildId(task.id, subtask.id), task, subtask, schedule }] : [];
  }));
}

function getDurClass(height: number): string {
  if (height <= 35) return "is-dur-30";
  if (height < 55) return "is-dur-45";
  if (height < 70) return "is-dur-60";
  if (height < 85) return "is-dur-75";
  if (height < 110) return "is-dur-90";
  return "is-dur-120";
}

export function ScheduledSubtaskBlock({
  item,
  startMin,
  duration,
  style,
  color,
  tagHex,
  tagName,
  selected,
  justWoven,
  dragging,
  onGesture,
  onOpenParent,
  onToggle,
  onPostpone,
  onQuickRemove,
  onStartFocus,
}: {
  item: ScheduledChild;
  startMin: number;
  duration: number;
  style: CSSProperties;
  color: string;
  tagHex: string;
  tagName?: string;
  selected: boolean;
  justWoven: boolean;
  dragging: boolean;
  onGesture: (kind: ScheduleGesture, e: MouseEvent) => void;
  onOpenParent: () => void;
  onToggle: () => void;
  onPostpone: () => void;
  onQuickRemove: () => void;
  onStartFocus?: () => void;
}) {
  const { task, subtask } = item;
  const height = Math.max(MIN_TIMELINE_BLOCK_HEIGHT, duration);
  const compact = height <= 35;
  const spacious = height >= 76;
  const durCls = getDurClass(height);
  const timeRangeStr = `${fmtMinutes(startMin)}–${fmtMinutes(startMin + duration)}`;
  const completion = subtask.done ? subtaskCompletionLabel(subtask) : null;
  const blockTip = taskTip(
    {
      title: subtask.text,
      parent: task.title,
      schedule: `${timeRangeStr}（${fmtDuration(duration)}）`,
      priority: task.priority,
      tagName,
      done: subtask.done,
      completedText: completion,
    },
    "top",
  );

  return (
    <div
      tabIndex={0}
      aria-label={`子任务：${subtask.text}，属于 ${task.title}，${timeRangeStr}`}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpenParent();
        }
      }}
      onMouseDown={(e) => {
        if (e.button !== 0) return;
        if ((e.target as HTMLElement).closest("input, button, .dw-resize-top, .dw-resize-bottom")) return;
        e.stopPropagation();
        if (subtask.done) return;
        onGesture("move", e);
      }}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("input, button, .dw-resize-top, .dw-resize-bottom")) return;
        if (subtask.done) onOpenParent();
      }}
      className={`dw-event-block ev-${color} ${durCls}${compact ? " is-compact" : ""}${spacious ? " is-spacious" : ""}${
        subtask.done ? " is-done" : ""
      }${selected ? " is-selected" : ""}${justWoven ? " is-just-woven" : ""}`}
      style={{ ...style, top: `${startMin}px`, height: `${height}px` }}
      {...blockTip}
    >
      {!subtask.done && (
        <div
          className="dw-resize-top"
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            onGesture("resize-top", e);
          }}
        />
      )}

      <div className="dw-event-inner">
        <div className="dw-event-head">
          <div className="dw-event-left">
            <input
              type="checkbox"
              className="dw-checkbox"
              checked={subtask.done}
              aria-label={`${subtask.done ? "取消完成" : "完成"}：${subtask.text}`}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              onChange={onToggle}
            />
            <div className={`dw-event-title${subtask.done ? " is-done" : ""}`}>{subtask.text}</div>
            {task.priority === "P1" && <span className="dw-prio-badge is-p1">P1</span>}
            {task.priority === "P2" && <span className="dw-prio-badge is-p2">P2</span>}
            <FocusCount taskId={task.id} subtaskId={subtask.id} />
          </div>

          <div className="dw-event-wide-meta">
            <span className="dw-event-micro-chip">
              <span className="dw-event-tag-dot" style={{ background: tagHex }} aria-hidden="true" />
              <span className="dw-event-tag-name dw-event-parent-name">{task.title}</span>
            </span>
            <span className="dw-event-head-time font-mono tabular-nums">
              {timeRangeStr}
              {height >= 60 && <span className="dw-event-head-dur"> · {fmtDuration(duration)}</span>}
            </span>
          </div>

          {compact && (
            <div className="dw-event-narrow-head-right">
              <span className="dw-event-head-time font-mono tabular-nums">{timeRangeStr}</span>
            </div>
          )}
        </div>

        {!compact && (
          <div className="dw-event-narrow-meta">
            <span className="dw-event-head-time font-mono tabular-nums">{timeRangeStr}</span>
            <span className="dw-event-micro-chip">
              <span className="dw-event-tag-dot" style={{ background: tagHex }} aria-hidden="true" />
              <span className="dw-event-tag-name dw-event-parent-name">{task.title}</span>
            </span>
          </div>
        )}
      </div>

      {!subtask.done && (
        <div className="dw-hover-action-group dw-event-hover-action is-dual">
          {onStartFocus && (
            <button
              type="button"
              className="dw-return-pool-btn is-pomo"
              aria-label={`开始专注：${subtask.text}`}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onStartFocus();
              }}
              {...tip("开始番茄专注", { side: "top" })}
            >
              <FocusIcon name="tomato" />
            </button>
          )}
          <PostponeDayButton date={item.schedule.date} onPostpone={onPostpone} />
          <button
            type="button"
            className="dw-return-pool-btn"
            aria-label={`退回全天/多日任务：${subtask.text}`}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onQuickRemove();
            }}
            {...tip("退回全天/多日任务", { side: "top" })}
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 14L4 9l5-5" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
            </svg>
          </button>
        </div>
      )}

      {dragging && (
        <div className={`dw-resize-tip tabular-nums${startMin + duration > 1320 ? " is-above" : ""}`}>
          {timeRangeStr} · {fmtDuration(duration)}
        </div>
      )}

      {!subtask.done && (
        <div
          className="dw-resize-bottom"
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            onGesture("resize-bottom", e);
          }}
        />
      )}
    </div>
  );
}
