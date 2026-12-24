import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { resolveTaskDotCss, type Tag, type Task } from "../types/timeviewer";
import { fmtMinutes, formatDateShortCn, shiftDate } from "../utils/dateUtils";
import { blockedBySubtasks, isMultiDay, overdueDate, planOverdue, type OverdueAction } from "../utils/overdueRollover";
import { getTaskCancelBlockReason } from "../utils/taskCancel";
import { tip } from "./TooltipHost";
import "../styles/overdue-rollover.css";

export interface OverdueRolloverProps {
  selectedDate: string;
  today: string;
  now: number;
  snapStep: number;
  tasks: Task[];
  occupied: Parameters<typeof planOverdue>[5];
  tags: Tag[];
  busy: boolean;
  activeFocusTaskId?: string | null;
  onAction: (action: OverdueAction, taskId?: string) => void;
  onToday: () => void;
}

export function OverdueRollover({ selectedDate, today, now, snapStep, tasks, occupied, tags, busy, activeFocusTaskId, onAction, onToday }: OverdueRolloverProps) {
  const isToday = selectedDate === today;
  const count = tasks.length;
  const [openedDate, setOpenedDate] = useState<string | null>(null);
  const open = openedDate === selectedDate && isToday && count > 0;
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const dialogId = useId();
  const titleId = useId();

  useLayoutEffect(() => {
    if (open) closeButton.current?.focus();
    else if (openedDate) {
      setOpenedDate(null);
      if (isToday && !count) root.current?.parentElement?.querySelector<HTMLButtonElement>(".dw-step-icon-btn")?.focus();
    }
  }, [open, openedDate, isToday, count]);

  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Element && !root.current?.contains(event.target) && !event.target.closest(".dw-toast")) setOpenedDate(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      event.stopPropagation();
      setOpenedDate(null);
      trigger.current?.focus();
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);

  const yesterday = shiftDate(today, -1);
  const plans = useMemo(() => open ? new Map(tasks.map((task) => [task.id, planOverdue([task], "carry", today, now, snapStep, occupied)])) : null,
    [open, tasks, today, now, snapStep, occupied]);
  const batchError = open && count > 1 ? planOverdue(tasks, "carry", today, now, snapStep, occupied).error : undefined;
  const groups = [
    { title: `昨天 · ${formatDateShortCn(yesterday)}`, items: tasks.filter((task) => overdueDate(task) === yesterday) },
    { title: "更早", items: tasks.filter((task) => overdueDate(task) < yesterday) },
  ].filter((group) => group.items.length > 0);
  const showGroupHeaders = groups.length > 1;
  const todayTip = count > 0 ? `回到今天当前时刻 · 另有 ${count} 项逾期未完，回到今天后可处理` : "回到今天当前时刻";

  return (
    <div className="dw-overdue-slot" ref={root}>
      {(!isToday || count > 0) && (
        <button type="button" ref={trigger} className={`dw-btn-ghost dw-overdue-trigger${open ? " is-open" : ""}`}
          aria-expanded={isToday ? open : undefined} aria-haspopup={isToday ? "dialog" : undefined}
          aria-controls={open ? dialogId : undefined} aria-description={isToday ? undefined : todayTip}
          onClick={isToday ? () => setOpenedDate(open ? null : selectedDate) : onToday}
          {...(isToday ? {} : tip(todayTip, { side: "bottom" }))}>
          {isToday ? <><i className="dw-overdue-dot" aria-hidden="true" />逾期 <span className="dw-overdue-count" title={String(count)}>{count}</span></>
            : <>回到今天{count > 0 && <i className="dw-overdue-dot is-corner" aria-hidden="true" />}</>}
        </button>
      )}
      {open && (
        <div className="dw-overdue-popover" id={dialogId} role="dialog" aria-labelledby={titleId}>
          <header className="dw-overdue-head">
            <i className="dw-overdue-dot" aria-hidden="true" />
            <h3 id={titleId}>逾期未完</h3><span className="dw-overdue-count">{count}</span>
            <button type="button" className="dw-overdue-close" ref={closeButton} aria-label="关闭逾期列表"
              onClick={() => { setOpenedDate(null); trigger.current?.focus(); }}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path strokeLinecap="round" d="m6 6 12 12M18 6 6 18" /></svg>
            </button>
          </header>
          <div className="dw-overdue-list win-scroll" aria-busy={busy}>
            {groups.map(({ title, items }) => (
              <section key={title} aria-label={title}>
                {showGroupHeaders && <h4 className="dw-overdue-group">{title}</h4>}
                {items.map((task) => {
                  const multi = isMultiDay(task);
                  const when = overdueDate(task);
                  const original = multi ? `${formatDateShortCn(task.dateStart)}–${formatDateShortCn(task.dateEnd)}`
                    : `${when === yesterday ? "昨天" : formatDateShortCn(when)} ${task.mode === "timeline" ? fmtMinutes(task.startMin) : "全天"}`;
                  const plan = plans?.get(task.id);
                  const tag = tags.find((item) => item.id === task.tagId);
                  const hasError = Boolean(plan?.error);
                  const slotHint = plan?.error
                    ?? (task.mode === "timeline" && plan?.changes
                      ? `空档 ${fmtMinutes(plan.changes[0].schedule.startMin)}`
                      : multi ? `延至 ${formatDateShortCn(today)}` : "排入今日全天");
                  const subCountText = task.subtasks.length
                    ? `子任务 ${task.subtasks.filter((s) => s.done).length}/${task.subtasks.length}`
                    : "";
                  const hasAttrs = Boolean(tag || subCountText);
                  const cancelBlockReason = getTaskCancelBlockReason(task, activeFocusTaskId);
                  return (
                    <article className="dw-overdue-row" key={task.id} data-task-id={task.id}>
                      <div className="dw-overdue-line dw-overdue-main">
                        <strong title={task.title}>{task.title}</strong>
                        {task.priority && <span className={`dw-prio-badge is-${task.priority.toLowerCase()}`}>{task.priority}</span>}
                        <span className="dw-overdue-when">{original}</span>
                      </div>
                      {hasAttrs && (
                        <div className="dw-overdue-attrs">
                          {tag && (
                            <span className="dw-overdue-attr-tag">
                              <i className="dw-overdue-tag" aria-hidden="true" style={{ background: resolveTaskDotCss(tag) }} />
                              <span>{tag.name}</span>
                            </span>
                          )}
                          {tag && subCountText && <span className="dw-overdue-sep" aria-hidden="true">·</span>}
                          {subCountText && <span className="tabular-nums">{subCountText}</span>}
                        </div>
                      )}
                      <div className="dw-overdue-line dw-overdue-bar">
                        <span className={`dw-overdue-meta${hasError ? " is-warn" : task.mode === "timeline" ? " is-slot" : ""}`} title={slotHint}>
                          {slotHint}
                        </span>
                        <div className="dw-overdue-actions">
                          <button type="button" className="dw-weave-btn dw-overdue-btn-primary" disabled={busy || hasError}
                            onClick={() => { closeButton.current?.focus(); onAction("carry", task.id); }}>
                            {multi ? "延至今日" : "排到今天"}
                          </button>
                          <button type="button" className="dw-overdue-btn" disabled={busy || blockedBySubtasks(task, "pool")}
                            title={blockedBySubtasks(task, "pool") ? "请先调整或取消子任务的时间安排" : undefined}
                            onClick={() => { closeButton.current?.focus(); onAction("pool", task.id); }}>
                            待安排
                          </button>
                          <button type="button" className="dw-overdue-btn is-cancel" disabled={busy || Boolean(cancelBlockReason)}
                            title={cancelBlockReason ?? "取消该任务，保留记录以便后续重启"}
                            onClick={() => { closeButton.current?.focus(); onAction("cancel", task.id); }}>
                            取消
                          </button>
                          <button type="button" className="dw-overdue-btn is-complete" disabled={busy}
                            onClick={() => { closeButton.current?.focus(); onAction("done", task.id); }}>
                            完成
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </section>
            ))}
          </div>
          {count > 1 && (
            <footer className="dw-overdue-foot">
              <span>{batchError ?? "时段任务自动避开已有安排"}</span>
              <button type="button" className="dw-btn-ghost" disabled={busy || Boolean(batchError)} onClick={() => { closeButton.current?.focus(); onAction("carry"); }}>全部排到今天</button>
            </footer>
          )}
        </div>
      )}
    </div>
  );
}
