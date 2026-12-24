import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { pomodoroHistory, pomodoroTargetStats } from "../api/client";
import type { PomodoroScope, PomodoroSession } from "../types/timeviewer";
import { focusDuration, focusTime, indexFocusStats } from "../utils/focusStats";
import { FocusIcon } from "./FloatingPomodoro";
import { tip } from "./TooltipHost";

const FocusContext = createContext({
  lookup: indexFocusStats([]), revision: 0, failed: false, retry: () => {},
});

export function FocusProvider({ today, revision, children }: {
  today: string; revision: number; children: ReactNode;
}) {
  const [attempt, setAttempt] = useState(0);
  const [lookup, setLookup] = useState(() => indexFocusStats([]));
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void pomodoroTargetStats(today).then(rows => {
      if (!active) return;
      setLookup(() => indexFocusStats(rows));
      setFailed(false);
    }, () => {
      if (!active) return;
      setLookup(() => indexFocusStats([]));
      setFailed(true);
    });
    return () => { active = false; };
  }, [today, revision, attempt]);
  const value = useMemo(() => ({
    lookup, revision, failed, retry: () => setAttempt(n => n + 1),
  }), [lookup, revision, failed]);
  return <FocusContext.Provider value={value}>{children}</FocusContext.Provider>;
}

export function FocusCount({ taskId, subtaskId }: { taskId: string; subtaskId?: string }) {
  const stats = useContext(FocusContext).lookup(taskId, subtaskId);
  if (!stats?.count) return null;
  const summary = `${stats.count} 次，${focusDuration(stats.seconds)}`;
  const total = `累计专注 ${summary}`;
  const today = `今日专注 ${stats.todayCount} 次，${focusDuration(stats.todaySeconds)}`;
  return (
    <span className="dw-focus-count tabular-nums" role="img" aria-label={`${total}。${today}`}
      data-dw-tip-fallback={`专注：累计 ${summary}`}
      {...tip(total, { sub: today, side: "top" })}>
      <FocusIcon name="tomato" />{stats.count}
    </span>
  );
}

function LoadFailure({ retry }: { retry: () => void }) {
  return <div className="dw-insights-status-banner" role="alert">
    无法读取专注记录
    <button type="button" className="dw-btn-ghost" onClick={retry}>重试</button>
  </div>;
}

// Keep the previous result during a clock refresh, never across periods or tasks.
export function useFocusHistory(scope: PomodoroScope | null) {
  const { revision } = useContext(FocusContext);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ scope: PomodoroScope; rows: PomodoroSession[] | null }>();
  useEffect(() => {
    if (!scope) return;
    let active = true;
    void pomodoroHistory(scope).then(
      rows => { if (active) setResult({ scope, rows }); },
      () => { if (active) setResult({ scope, rows: null }); },
    );
    return () => { active = false; };
  }, [scope, revision, attempt]);
  const sessions = result?.scope === scope ? result.rows : undefined;
  const status = sessions === null
    ? <LoadFailure retry={() => { setResult(undefined); setAttempt(n => n + 1); }} />
    : <div className="dw-focus-loading" role="status">正在读取专注记录…</div>;
  return { sessions, status };
}

export function SessionList({ sessions }: { sessions: PomodoroSession[] }) {
  const [limit, setLimit] = useState(10);
  return <div className="dw-focus-log">
    {sessions.slice(0, limit).map((row, i) => {
      const start = focusTime(row.startedAt);
      const end = focusTime(row.endedAt);
      const extra = row.actualSeconds - row.plannedMinutes * 60;
      const label = !row.taskId ? "自由专注" : row.taskTitleSnapshot || "历史任务";
      return <div className="dw-focus-entry" key={i}>
        <div>
          <span>{row.subtaskId ? `子任务　${label}` : label}</span>
          <time dateTime={row.startedAt}>{start.date} {start.time} 至 {end.date !== start.date ? end.date + " " : ""}{end.time}</time>
        </div>
        <div>
          <span>{focusDuration(row.actualSeconds)}</span>
          {extra > 0 && <small>含心流 {focusDuration(extra)}</small>}
        </div>
      </div>;
    })}
    {limit < sessions.length && <button type="button" className="dw-btn-ghost" onClick={() => setLimit(n => n + 10)}>查看更多</button>}
  </div>;
}

export function TaskFocusHistory({ taskId }: { taskId: string }) {
  const { lookup, failed, retry } = useContext(FocusContext);
  const [open, setOpen] = useState(false);
  const scope = useMemo(() => open ? { kind: "task", taskId } as const : null, [open, taskId]);
  const { sessions, status } = useFocusHistory(scope);
  const stats = lookup(taskId);
  if (failed) return <LoadFailure retry={retry} />;
  if (!stats) return null;
  return <div className="dw-task-focus">
    <button type="button" aria-expanded={open} onClick={() => setOpen(v => !v)}>
      <FocusIcon name="tomato" />
      <span>累计专注 {stats.count} 次</span>
      <strong>{focusDuration(stats.seconds)}</strong>
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d={open ? "M3 10l5-5 5 5" : "M3 6l5 5 5-5"} fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
    </button>
    {open && <>
      <div className="dw-focus-today">今日专注 {stats.todayCount} 次，{focusDuration(stats.todaySeconds)}</div>
      {sessions ? <SessionList sessions={sessions} /> : status}
    </>}
  </div>;
}
