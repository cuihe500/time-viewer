import { useMemo, useState } from "react";
import {
  pomodoroEnterFlow,
  pomodoroFinishFlow,
  pomodoroHoldGrace,
  pomodoroToggle,
} from "../api/client";
import type { PomodoroBinding, PomodoroState, Tag, Task } from "../types/timeviewer";
import { resolveTaskDotCss } from "../types/timeviewer";
import { fmtMinutes } from "../utils/dateUtils";
import {
  FloatingPomodoro,
  flowTimerText,
  type FocusActions,
  type FocusDrawer,
  type FocusRun,
} from "./FloatingPomodoro";

interface WebPomodoroPanelProps {
  open: boolean;
  onClose: () => void;
  state?: PomodoroState;
  run: FocusRun;
  actions: FocusActions;
  todayDate: string;
  tasks: Task[];
  tags: Tag[];
  onToggleTaskDone: (taskId: string, done: boolean) => void;
  onToggleSubtaskDone: (taskId: string, subtaskId: string, done: boolean) => void;
  onNotify: (message: string, isError?: boolean) => void;
}

export function WebPomodoroPanel({
  open,
  onClose,
  state,
  run,
  actions,
  todayDate,
  tasks,
  tags,
  onToggleTaskDone,
  onToggleSubtaskDone,
  onNotify,
}: WebPomodoroPanelProps) {
  const [drawer, setDrawer] = useState<FocusDrawer>(null);
  const [notice, setNotice] = useState("");

  const tagMap = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);

  const queue = useMemo(() => {
    const items: (PomodoroBinding & {
      id: string;
      color: string;
      selected: boolean;
      done: boolean;
    })[] = [];
    for (const task of tasks) {
      if (task.deletedAt || task.cancelledAt) continue;
      const isToday =
        (task.mode === "timeline" && task.date === todayDate) ||
        (task.mode === "flex" && task.dateStart <= todayDate && task.dateEnd >= todayDate);
      if (!isToday && task.mode !== "pool") continue;
      const color = resolveTaskDotCss(tagMap.get(task.tagId));
      const meta =
        task.mode === "timeline"
          ? `${fmtMinutes(task.startMin)} · ${task.duration}m`
          : task.mode === "flex"
            ? "全天"
            : "待安排";
      items.push({
        id: task.id,
        taskId: task.id,
        title: task.title,
        meta,
        color,
        done: task.done,
        selected: state?.boundTaskId === task.id && !state?.boundSubtaskId,
      });
    }
    return items;
  }, [tasks, tagMap, todayDate, state?.boundTaskId, state?.boundSubtaskId]);

  if (!open || !state) return null;

  const boundTask = state.boundTaskId
    ? tasks.find((t) => t.id === state.boundTaskId && !t.deletedAt)
    : undefined;
  const boundSub =
    boundTask && state.boundSubtaskId
      ? boundTask.subtasks.find((s) => s.id === state.boundSubtaskId)
      : undefined;
  const done = boundSub ? boundSub.done : boundTask ? boundTask.done : undefined;

  const toggleDone = () => {
    if (!boundTask) return;
    if (boundSub) {
      onToggleSubtaskDone(boundTask.id, boundSub.id, !boundSub.done);
    } else {
      onToggleTaskDone(boundTask.id, !boundTask.done);
    }
  };

  const isGrace = state.status === "grace";
  const isFlow = state.status === "flow";

  return (
    <aside
      className="tv-pomo-popover"
      aria-label="番茄专注面板"
      data-phase={state.phase}
      onMouseEnter={() => {
        if (isGrace) void run(pomodoroHoldGrace(true));
      }}
      onMouseLeave={() => {
        if (isGrace) void run(pomodoroHoldGrace(false));
      }}
    >
      <div className="tv-pomo-popover-head">
        <span className="tv-pomo-popover-title">番茄专注</span>
        <button
          type="button"
          className="dw-btn-ghost tv-pomo-close"
          aria-label="收起番茄面板"
          onClick={onClose}
        >
          收起
        </button>
      </div>

      {isGrace || isFlow ? (
        <div className="tv-pomo-flow-box">
          <div className="tv-pomo-flow-badge">
            {isGrace
              ? `本轮专注完成 · ${state.graceRemainingSeconds ?? 3}s 后自动进入心流延伸`
              : `心流延伸计时中 · ${flowTimerText(state.flowSeconds ?? 0)}`}
          </div>
          <div className="tv-pomo-flow-title">{state.boundTitle ?? "自由专注"}</div>
          <div className="tv-pomo-flow-actions">
            {isGrace && (
              <button
                type="button"
                className="dw-btn-ghost"
                onClick={() => void run(pomodoroEnterFlow(state.generation))}
              >
                继续心流
              </button>
            )}
            <button
              type="button"
              className="dw-btn-primary"
              onClick={() => void run(pomodoroFinishFlow(true, state.generation))}
            >
              结束并进入休息
            </button>
            <button
              type="button"
              className="dw-btn-ghost"
              onClick={() => void run(pomodoroFinishFlow(false, state.generation))}
            >
              仅结束待命
            </button>
          </div>
        </div>
      ) : (
        <FloatingPomodoro
          state={state}
          run={run}
          actions={actions}
          notice={notice}
          onSelectFeedback={(label) => {
            setNotice(`已切换到「${label}」`);
            onNotify(`番茄专注已绑定：${label}`);
            window.setTimeout(() => setNotice(""), 2400);
          }}
          drawer={drawer}
          changeDrawer={setDrawer}
          toggle={() =>
            void run(
              pomodoroToggle({
                expectedGeneration: state.generation,
                expectedPhaseId: state.phaseId,
              }),
            )
          }
          done={done}
          toggleDone={toggleDone}
          quickForm={null}
          queue={queue}
        />
      )}
    </aside>
  );
}
