import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  getPomodoroState, onPomodoroCompleted, playPomodoroChime, pomodoroAddMinutes,
  pomodoroBindTask, pomodoroReset, pomodoroSkip, pomodoroStart, updatePomodoroSettings,
} from "../api/client";
import type {
  PomodoroBinding, PomodoroSettings, PomodoroState,
} from "../types/timeviewer";
import { tip } from "./TooltipHost";

export const phases = { focus: "专注", short: "短休", long: "长休" } as const;
export type FocusDrawer = "tasks" | "settings" | null;
export function timerText(seconds: number) {
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, "0")).join(":");
}

export function usePomodoro(showToast: (text: string, error: boolean) => void) {
  const [state, setState] = useState<PomodoroState>();
  const run = useCallback(async (command: Promise<PomodoroState>) => {
    try {
      const next = await command;
      setState(prev => prev && prev.revision > next.revision ? prev : next);
      return true;
    } catch (error) {
      showToast(`番茄专注：${error instanceof Error ? error.message : String(error)}`, true);
      return false;
    }
  }, [showToast]);

  useEffect(() => {
    let disposed = false;
    const refresh = () => {
      void getPomodoroState()
        .then((next) => {
          if (!disposed) setState(prev => prev && prev.revision > next.revision ? prev : next);
        })
        .catch(() => {});
    };
    refresh();
    const stopCompleted = onPomodoroCompleted((ev) => {
      if (disposed) return;
      const msg = ev.completedPhase === "focus"
        ? `完成一轮专注（${ev.minutes} 分钟）${ev.boundTitle ? ` · ${ev.boundTitle}` : ""}`
        : "休息结束，准备开始下一轮专注";
      showToast(msg, false);
    });
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      disposed = true;
      stopCompleted();
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [showToast]);

  const activeTicking = state?.status === "running" || state?.status === "grace" || state?.status === "flow";
  useEffect(() => {
    if (!activeTicking) return;
    let disposed = false;
    const timer = window.setInterval(() => {
      void getPomodoroState()
        .then((next) => {
          if (!disposed) setState(prev => prev && prev.revision > next.revision ? prev : next);
        })
        .catch(() => {});
    }, 1000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [activeTicking]);

  return { state, run };
}

const paths = {
  more: "M5 12h.1M12 12h.1M19 12h.1",
  check: "M5 12l5 5L20 7",
  play: "M6 4 18 12 6 20Z", pause: "M7 5h3v14H7zM14 5h3v14h-3z",
  reset: "M3 5v6h6M3.5 11A8.5 8.5 0 1 1 5 17", skip: "M5 5l10 7-10 7zM19 5v14",
  sound: "M3 9h4l5-4v14l-5-4H3zM16 9q3 3 0 6M19 6q6 6 0 12",
  mute: "M3 9h4l5-4v14l-5-4H3zM16 10l5 5m0-5-5 5",
  list: "M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11",
  settings: "M4 7h5m4 0h7M4 17h9m4 0h3M9 5h4v4H9zM13 15h4v4h-4z",
  tomato: "M12 7C1 3 0 21 12 21S23 3 12 7Zm0 0 1-5m-1 5L7 4m5 3 5-3",
};
export function FocusIcon({ name }: { name: keyof typeof paths }) {
  return <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill={name === "play" || name === "pause" ? "currentColor" : "none"}
    stroke="currentColor" strokeWidth={name === "more" ? 3.3 : 1.8} strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

export type FocusRun = ReturnType<typeof usePomodoro>["run"];
export type FocusTarget = PomodoroBinding & { openFloating?: boolean };

export const ENDING_WARNING_SECONDS = 5;
export function flowTimerText(seconds: number) {
  return `+${timerText(Math.max(0, seconds))}`;
}
export function isTimerEnding(state?: PomodoroState) {
  return state?.status === "running" && state.remainingSeconds > 0 && state.remainingSeconds <= ENDING_WARNING_SECONDS;
}

interface ConfirmRequest { text: string; confirm: string; resolve: (ok: boolean) => void }

export function PomodoroConfirm({ text, confirmLabel, onAnswer }: {
  text: string; confirmLabel: string; onAnswer: (ok: boolean) => void;
}) {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancel.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onAnswer(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onAnswer]);
  return <div className="dw-pomo-confirm" role="alertdialog" aria-modal="true" aria-label="番茄专注确认"
    onPointerDown={e => e.stopPropagation()}>
    <div className="dw-pomo-confirm-card">
      <p>{text}</p>
      <div>
        <button type="button" ref={cancel} onClick={() => onAnswer(false)}>取消</button>
        <button type="button" className="is-primary" onClick={() => onAnswer(true)}>{confirmLabel}</button>
      </div>
    </div>
  </div>;
}

/**
 * Every entry point that could throw away a running phase goes through here, so a click can never
 * silently reset the clock or move the running pomodoro to another task.
 */
export function usePomodoroActions(state: PomodoroState | undefined, run: FocusRun) {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const open = useRef<ConfirmRequest | null>(null);
  const answer = useCallback((ok: boolean) => {
    const current = open.current;
    open.current = null;
    setRequest(null);
    current?.resolve(ok);
  }, []);
  const ask = useCallback((text: string, confirm: string) => new Promise<boolean>(resolve => {
    open.current?.resolve(false);
    open.current = { text, confirm, resolve };
    setRequest(open.current);
  }), []);
  useEffect(() => () => { open.current?.resolve(false); }, []);
  // A confirmation for an expired phase must not operate on its successor.
  useEffect(() => { answer(false); }, [state?.phaseId, answer]);

  const sameTarget = (binding: PomodoroBinding) => !!state
    && (binding.taskId ?? null) === state.boundTaskId && (binding.subtaskId ?? null) === state.boundSubtaskId;
  const elapsed = state ? state.totalSeconds - state.remainingSeconds : 0;

  const startFocus = useCallback(async (target: FocusTarget) => {
    const title = target.title ?? "自由专注";
    if (state && state.status !== "idle" && !(state.phase === "focus" && sameTarget(target))) {
      const expectedGeneration = state.generation;
      const text = state.phase === "focus"
        ? `正在专注「${state.boundTitle ?? "自由专注"}」，剩 ${timerText(state.remainingSeconds)}。停止并切换到「${title}」，重新开始计时？`
        : `正在${phases[state.phase]}。结束${phases[state.phase]}并开始专注「${title}」？`;
      if (!await ask(text, "停止并切换")) return false;
      return run(pomodoroStart({ ...target, phase: "focus", replace: true, expectedGeneration }));
    }
    return run(pomodoroStart({ ...target, phase: "focus", expectedGeneration: state?.generation }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, run, ask]);

  const bindTask = useCallback(async (binding: PomodoroBinding) => {
    if (state && state.status !== "idle" && state.phase === "focus" && !sameTarget(binding)) {
      const expectedGeneration = state.generation;
      if (!await ask(`本次专注已进行 ${timerText(elapsed)}，切换后将记到「${binding.title ?? "自由专注"}」。确认切换任务？`, "切换任务")) return false;
      return run(pomodoroBindTask({ ...binding, replace: true, expectedGeneration }));
    }
    return run(pomodoroBindTask({ ...binding, expectedGeneration: state?.generation }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, run, ask]);

  const reset = useCallback(async (phase?: PomodoroState["phase"]) => {
    if (state && state.status !== "idle" && state.phase === "focus" && elapsed > 0) {
      const expectedGeneration = state.generation;
      const verb = phase && phase !== state.phase ? `切换到${phases[phase]}` : "重置";
      if (!await ask(`${verb}会放弃当前专注（已进行 ${timerText(elapsed)}，不计入统计）。确认？`, "放弃并继续")) return false;
      return run(pomodoroReset(phase, expectedGeneration));
    }
    if (state && state.status !== "idle" && state.phase !== "focus" && elapsed > 0 &&
      !await ask(`当前${phases[state.phase]}还剩 ${timerText(state.remainingSeconds)}，确定要结束吗？`, "结束休息")) return false;
    return run(pomodoroReset(phase, state?.generation));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, run, ask]);

  const skip = useCallback(async () => {
    if (state && state.status !== "idle" && state.phase === "focus" && elapsed > 0) {
      const expectedGeneration = state.generation;
      if (!await ask(`跳过会放弃当前专注（已进行 ${timerText(elapsed)}，不计入统计）。确认？`, "放弃并跳过")) return false;
      return run(pomodoroSkip(expectedGeneration));
    }
    if (state && state.status !== "idle" && state.phase !== "focus" && elapsed > 0 &&
      !await ask(`当前${phases[state.phase]}还剩 ${timerText(state.remainingSeconds)}，确定要跳过吗？`, "跳过休息")) return false;
    return run(pomodoroSkip(state?.generation));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, run, ask]);

  const dialog = request ? <PomodoroConfirm text={request.text} confirmLabel={request.confirm} onAnswer={answer} /> : null;
  return { startFocus, bindTask, reset, skip, dialog };
}
export type FocusActions = ReturnType<typeof usePomodoroActions>;

interface Props {
  state: PomodoroState;
  run: ReturnType<typeof usePomodoro>["run"];
  actions: FocusActions;
  notice: string;
  onSelectFeedback?: (label: string) => void;
  drawer: FocusDrawer;
  changeDrawer: (next: FocusDrawer) => void;
  toggle: () => void;
  done?: boolean;
  toggleDone: () => void;
  quickForm: ReactNode;
  queue: (PomodoroBinding & { id: string; color: string; selected: boolean; done: boolean })[];
}

const durations = [
  ["focusMinutes", "专注", 90], ["shortBreakMinutes", "短休", 30], ["longBreakMinutes", "长休", 60],
] as const;

export function FloatingPomodoro({ state: s, run, actions, notice, onSelectFeedback, drawer, changeDrawer, toggle, done, toggleDone, quickForm, queue }: Props) {
  const { phase, remainingSeconds, settings } = s;
  const running = s.status === "running";
  const label = phases[phase];
  const ratio = remainingSeconds / s.totalSeconds;
  const round = s.todayCompletedCount % settings.roundsPerCycle;
  const waitingForBreak = phase !== "focus" && s.status === "idle";
  const selected = queue.find(t => t.selected);
  const binding = { taskId: s.boundTaskId ?? undefined, subtaskId: s.boundSubtaskId ?? undefined, meta: s.boundMeta ?? undefined };
  // A blur save and a click on a switch can occur in the same frame.
  const saves = useRef(Promise.resolve());
  const latest = useRef(settings);
  useEffect(() => { latest.current = settings; }, [settings]);
  function save(patch: Partial<PomodoroSettings>) {
    saves.current = saves.current.then(async () => {
      const next = { ...latest.current, ...patch };
      if (await run(updatePomodoroSettings(next))) latest.current = next;
    });
  }
  async function pickTarget(target: PomodoroBinding, feedbackLabel: string) {
    if (await actions.bindTask(target)) {
      changeDrawer(null);
      onSelectFeedback?.(feedbackLabel);
    }
  }
  return <div className="dw-pomo-shell">
    {!drawer && <section className="dw-pomo" aria-label="番茄专注">
      <div className="dw-pomo-row">
        <div className="dw-fl-view-switch" role="tablist" aria-label="计时阶段">
          {(["focus", "short", "long"] as const).map(key => <button key={key} role="tab" aria-selected={phase === key}
            className={`dw-fl-view-btn${phase === key ? " is-phase" : ""}`} onClick={() => { if (phase !== key) void actions.reset(key); }}>{phases[key]}</button>)}
        </div>
        <button type="button" className="dw-fl-ico dw-pomo-settings-btn" aria-label="计时设置"
          {...tip("计时设置", { side: "bottom" })} onClick={() => changeDrawer("settings")}>
          <FocusIcon name="settings" />
        </button>
      </div>
      <div className="dw-pomo-row">
        <div>
          <div className="dw-pomo-status">
            {notice ? <span className="dw-pomo-notice" role="status"><FocusIcon name="check" />{notice}</span> : <>
              <i className="dw-pomo-dot" />
              {running ? `${label}中 · 共 ${s.totalSeconds / 60} 分钟` : s.status === "paused" ? `已暂停 · ${label}` : `准备${label} · ${s.totalSeconds / 60} 分钟`}
            </>}
          </div>
          <div className="dw-pomo-time" role="timer">{timerText(remainingSeconds)}</div>
        </div>
        <div className="dw-pomo-ring">
          <svg width="68" height="68" viewBox="0 0 68 68" fill="none" strokeWidth="5.5" aria-hidden="true">
            <circle cx="34" cy="34" r="28" stroke="var(--w-border)" />
            <circle cx="34" cy="34" r="28" pathLength="100" stroke="var(--phase)" strokeDasharray="100" strokeDashoffset={100 * (1 - ratio)} strokeLinecap="round" />
          </svg>
          <span>{Math.max(1, Math.round(ratio * 100))}%<small>剩余</small></span>
        </div>
      </div>
      <div className="dw-pomo-current">
        {done !== undefined && <input className="dw-checkbox" type="checkbox" aria-label="勾选完成任务" checked={done} onChange={toggleDone} />}
        <input key={`${s.boundTaskId}/${s.boundSubtaskId}/${s.boundTitle}`} aria-label="当前专注任务" className={done ? "is-done" : ""}
          defaultValue={s.boundTitle ?? ""} placeholder="自由专注" maxLength={200}
          title="编辑本次专注标题，不修改任务名称"
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape") e.currentTarget.value = s.boundTitle ?? "";
            if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
          }}
          onBlur={e => {
            const title = e.currentTarget.value.trim() || "自由专注";
            if (title !== (s.boundTitle ?? "自由专注")) void run(pomodoroBindTask({ ...binding, title, expectedGeneration: s.generation }));
          }} />
        <button className="dw-pomo-meta" onClick={() => changeDrawer("tasks")} aria-label="切换专注任务" title="切换专注任务">
          {selected?.meta || s.boundMeta || "换任务"}
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.45" aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
        </button>
      </div>
      <div className="dw-pomo-row">
        <div className="dw-pomo-cycle" title={`今日完成 ${s.todayCompletedCount} 个番茄 · ${s.todayFocusMinutes} 分钟`}>
          <div>{Array.from({ length: settings.roundsPerCycle }, (_, i) => <i key={i} className={i < round ? "done" : i === round ? "current" : ""} />)}</div>
          <span>本轮第 {round + 1} / {settings.roundsPerCycle} 个番茄</span>
          <span>今日已完成 {s.todayCompletedCount} 个 · {s.todayFocusMinutes} 分钟</span>
        </div>
        <div className="dw-pomo-actions">
          {waitingForBreak
            ? <button className="dw-pomo-square" onClick={() => void actions.skip()}>跳过休息</button>
            : <button className="dw-pomo-square" title="延长 5 分钟" onClick={() => void run(pomodoroAddMinutes(5, s.generation))}>+5 分钟</button>}
          <button className="dw-pomo-primary" onClick={toggle}><FocusIcon name={running ? "pause" : "play"} />{running ? "暂停" : s.status === "paused" ? "继续" : waitingForBreak ? "开始休息" : "开始专注"}</button>
        </div>
      </div>
    </section>}
    {drawer && <section className="dw-pomo-drawer" aria-label={drawer === "tasks" ? "选择专注任务" : "计时设置"}>
      <div className="dw-pomo-drawer-head">
        <div role="tablist" aria-label="专注抽屉">
          <button type="button" role="tab" aria-selected={drawer === "tasks"} onClick={() => changeDrawer("tasks")}><FocusIcon name="list" />今日任务</button>
          <button type="button" role="tab" aria-selected={drawer === "settings"} onClick={() => changeDrawer("settings")}><FocusIcon name="settings" />计时设置</button>
        </div>
        <button type="button" className="dw-fl-ico dw-pomo-drawer-close" aria-label="关闭抽屉" onClick={() => changeDrawer(null)}>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
            <path d="M4.5 4.5 11.5 11.5M11.5 4.5 4.5 11.5" />
          </svg>
        </button>
      </div>
      {drawer === "tasks" ? <>
        {quickForm}
        <div className="dw-pomo-queue win-scroll">
          <button type="button" aria-pressed={!s.boundTaskId} onClick={() => void pickTarget({ title: "自由专注" }, "自由专注")}>
            <span>自由专注</span>
            {!s.boundTaskId && <small>当前</small>}
          </button>
          {queue.filter(task => !task.done || task.selected).map(({ id, selected, color, done, ...task }) => <button type="button" key={id} aria-pressed={selected}
            onClick={() => void pickTarget(task, task.title ?? "自由专注")}>
            <i className="dw-pomo-dot" style={{ background: color }} /><span className={done ? "is-done" : ""}>{task.title}</span><small>{selected ? "当前" : task.meta}</small>
          </button>)}
        </div>
      </> : <>
        <div className="dw-pomo-fields">
          {durations.map(([key, name, max]) => <label key={key}>{name} (分)
            <input type="number" min={1} max={max} key={settings[key]} defaultValue={settings[key]}
              onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }}
              onBlur={e => {
                const value = Math.max(1, Math.min(max, Math.round(e.target.valueAsNumber || settings[key])));
                e.target.value = String(settings[key]);
                if (value !== settings[key]) save({ [key]: value });
              }} />
          </label>)}
        </div>
        {([["autoStartBreak", "专注结束后自动休息"], ["soundEnabled", "阶段结束提示音"],
          ["muteScheduleReminder", "专注时静默同任务日程提醒"]] as const).map(([key, name]) =>
          <div key={key} className="dw-pomo-row">{name}<button type="button" role="switch" aria-label={name} aria-checked={settings[key]} onClick={() => save({ [key]: !settings[key] })}><i /></button></div>)}
        <div className="dw-pomo-row">试听提示音<span className="dw-pomo-actions">
          <button type="button" className="dw-pomo-square" onClick={() => void playPomodoroChime(true)}>专注结束</button>
          <button type="button" className="dw-pomo-square" onClick={() => void playPomodoroChime(false)}>休息结束</button>
        </span></div>
      </>}
    </section>}
  </div>;
}
