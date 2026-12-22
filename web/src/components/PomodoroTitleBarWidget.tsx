import type { PomodoroState } from "../types/timeviewer";
import { FocusIcon, flowTimerText, isTimerEnding, phases, timerText } from "./FloatingPomodoro";
import { tip } from "./TooltipHost";

interface PomodoroTitleBarWidgetProps {
  state?: PomodoroState;
  windowVisible: boolean;
  onToggleWindow: () => Promise<void>;
}

/**
 * Quiet toggle button in the main TitleBar for the independent Pomodoro floating window:
 * - Always stays a compact 30x30 icon button (no duplicate countdown pill next to the always-on-top window)
 * - Highlights subtly while the floating window is visible, and shows a tiny corner dot when a session is active
 * - Clicking toggles the Pomodoro floating window visible / hidden
 */
export function PomodoroTitleBarWidget({
  state,
  windowVisible,
  onToggleWindow,
}: PomodoroTitleBarWidgetProps) {
  if (!state) return null;

  const active = state.status !== "idle";
  const paused = state.status === "paused";
  const flowing = state.status === "flow";
  const grace = state.status === "grace";
  const ending = isTimerEnding(state);
  const label = phases[state.phase];
  const time = flowing ? flowTimerText(state.flowSeconds ?? 0) : timerText(state.remainingSeconds);
  const boundLabel = state.boundTitle ?? "自由专注";
  const actionLabel = windowVisible ? "收起番茄专注面板" : "打开番茄专注面板";
  const sub = active
    ? flowing
      ? `心流延续 ${time} · ${boundLabel}`
      : grace
        ? `专注完成 · ${boundLabel}`
        : `${label}${paused ? "已暂停" : "中"} ${time} · ${boundLabel}`
    : undefined;

  return (
    <div
      className="dw-tb-pomo-wrap"
      data-phase={state.phase}
      data-status={state.status}
      data-ending={ending || undefined}
      data-open={windowVisible || undefined}
    >
      <button
        type="button"
        className={`dw-tb-pomo-icon-btn${windowVisible ? " is-open" : ""}`}
        aria-label={actionLabel}
        aria-pressed={windowVisible}
        onClick={() => void onToggleWindow()}
        {...tip(actionLabel, { side: "bottom", sub })}
      >
        <FocusIcon name="tomato" />
        {active && <i className="dw-tb-pomo-badge" aria-hidden="true" />}
      </button>
    </div>
  );
}
