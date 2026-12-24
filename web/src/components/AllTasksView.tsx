import { type MutableRefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { resolveTaskDotCss } from "../types/timeviewer";
import type { Priority, ScheduleMode, Tag, Task } from "../types/timeviewer";
import { fmtDuration, fmtMinutes, formatDateShortCn, formatRelativeTimestamp } from "../utils/dateUtils";
import { buildHierarchicalTagSelectOptions, getTagFullPath, matchesTagFilter } from "../utils/tags";
import { formatTaskNotePreview } from "../utils/markdownNote";
import { isRestartTaskExpired } from "../utils/taskCancel";
import type { AllTasksStatusTab, AllTasksViewSnapshot } from "../utils/workspaceViewState";
import { FluentSelect } from "./FluentSelect";
import { tip } from "./TooltipHost";
import { AllTaskSubtasks } from "./AllTaskSubtasks";
import { FocusIcon, type FocusTarget } from "./FloatingPomodoro";
import { FocusCount } from "./FocusHistory";

interface AllTasksViewProps {
  tasks: Task[];
  tags: Tag[];
  todayDate: string;
  selectedDate: string;
  selectedTaskId: string | null;
  initialSnapshot?: AllTasksViewSnapshot;
  snapshotGetterRef?: MutableRefObject<(() => AllTasksViewSnapshot) | null>;
  onOpenCreateModal: () => void;
  onOpenInspector: (taskId: string) => void;
  onToggleTaskDone: (task: Task) => void;
  onToggleSubtaskDone: (task: Task, subtaskId: string) => void;
  onReorderSubtasks: (task: Task, subtasks: Task["subtasks"]) => Promise<void>;
  onQuickWeaveTask: (task: Task) => void;
  onRestartTask: (task: Task) => Promise<boolean>;
  onStartFocus?: (target: FocusTarget) => void;
}
type StatusTab = AllTasksStatusTab;

const MODE_LABELS = {
  timeline: "已安排",
  flex: "全天 / 多日",
  pool: "待安排",
} as const;

export function AllTasksView({
  tasks,
  tags,
  todayDate,
  selectedDate,
  selectedTaskId,
  initialSnapshot,
  snapshotGetterRef,
  onOpenCreateModal,
  onOpenInspector,
  onToggleTaskDone,
  onQuickWeaveTask,
  onRestartTask,
  onToggleSubtaskDone,
  onReorderSubtasks,
  onStartFocus,
}: AllTasksViewProps) {
  const [tab, setTab] = useState<StatusTab>(() => initialSnapshot?.tab ?? "all");
  const [search, setSearch] = useState(() => initialSnapshot?.search ?? "");
  const [tagFilter, setTagFilter] = useState(() => initialSnapshot?.tagFilter ?? "all");
  const [prioFilter, setPrioFilter] = useState<"all" | Priority>(() => initialSnapshot?.prioFilter ?? "all");
  const [modeFilter, setModeFilter] = useState<"all" | ScheduleMode>(() => initialSnapshot?.modeFilter ?? "all");
  const scrollBodyRef = useRef<HTMLDivElement>(null);

  const tagMap = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);
  const effectiveTagFilter =
    tagFilter === "all" || tagFilter === "" || tagMap.has(tagFilter) ? tagFilter : "all";

  const latestStateRef = useRef<Omit<AllTasksViewSnapshot, "scrollTop">>({
    tab,
    search,
    tagFilter: effectiveTagFilter,
    prioFilter,
    modeFilter,
  });
  latestStateRef.current = {
    tab,
    search,
    tagFilter: effectiveTagFilter,
    prioFilter,
    modeFilter,
  };

  useEffect(() => {
    if (!snapshotGetterRef) return;
    snapshotGetterRef.current = () => ({
      ...latestStateRef.current,
      scrollTop: scrollBodyRef.current?.scrollTop ?? 0,
    });
    return () => {
      snapshotGetterRef.current = null;
    };
  }, [snapshotGetterRef]);

  useLayoutEffect(() => {
    if (!initialSnapshot || initialSnapshot.scrollTop <= 0 || !scrollBodyRef.current) return;
    scrollBodyRef.current.scrollTop = initialSnapshot.scrollTop;
    // Restore only on initial mount for this snapshot instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const counts = useMemo(() => {
    const nonCancelled = tasks.filter((t) => !t.cancelledAt);
    const active = nonCancelled.filter((t) => !t.done).length;
    const pool = nonCancelled.filter((t) => t.mode === "pool" && !t.done).length;
    const done = nonCancelled.filter((t) => t.done).length;
    const overdue = nonCancelled.filter((t) => {
      if (t.done) return false;
      if (t.mode === "timeline") return t.date < todayDate;
      if (t.mode === "flex") return t.dateEnd < todayDate;
      return false;
    }).length;
    const cancelled = tasks.length - nonCancelled.length;
    return { all: nonCancelled.length, active, pool, overdue, done, cancelled };
  }, [tasks, todayDate]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      const isCancelled = Boolean(t.cancelledAt);
      if (tab === "cancelled") {
        if (!isCancelled) return false;
      } else {
        if (isCancelled) return false;
        if (tab === "active" && t.done) return false;
        if (tab === "pool" && (t.mode !== "pool" || t.done)) return false;
        if (tab === "done" && !t.done) return false;
        if (tab === "overdue") {
          if (t.done) return false;
          const isOverdue =
            (t.mode === "timeline" && t.date < todayDate) || (t.mode === "flex" && t.dateEnd < todayDate);
          if (!isOverdue) return false;
        }
      }
      if (!matchesTagFilter(tags, t.tagId, effectiveTagFilter)) return false;
      if (prioFilter !== "all" && t.priority !== prioFilter) return false;
      if (modeFilter !== "all" && t.mode !== modeFilter) return false;
      if (
        q &&
        !(
          t.title.toLowerCase().includes(q) ||
          t.note.toLowerCase().includes(q) ||
          formatTaskNotePreview(t.note).toLowerCase().includes(q)
        )
      ) {
        return false;
      }
      return true;
    });
  }, [tasks, tags, tab, search, effectiveTagFilter, prioFilter, modeFilter, todayDate]);

  return (
    <main className="dw-module" aria-label="全部任务管理">
      <div className="dw-module-header">
        <div>
          <h2 className="dw-module-title">全部任务</h2>
          <p className="dw-module-desc">按状态、标签和优先级管理全部任务</p>
        </div>
        <button type="button" className="dw-btn-primary" onClick={onOpenCreateModal}>
          + 新建任务
        </button>
      </div>

      <div className="dw-module-toolbar">
        <div className="dw-module-toolbar-inner">
          <div className="dw-tab-group" role="tablist">
            {(
              [
                ["all", "全部", counts.all],
                ["active", "进行中", counts.active],
                ["pool", "待安排", counts.pool],
                ["overdue", "逾期", counts.overdue],
                ["done", "已完成", counts.done],
                ["cancelled", "已取消", counts.cancelled],
              ] as [StatusTab, string, number][]
            ).map(([k, label, count]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={tab === k}
                onClick={() => setTab(k)}
                className={`dw-tab-btn${tab === k ? " is-active" : ""}`}
              >
                <span>{label}</span>
                <span className="dw-tab-count tabular-nums">{count}</span>
              </button>
            ))}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div className="dw-search-wrap">
              <input
                type="text"
                className="dw-input"
                style={{ width: 200, height: 28, padding: search ? "0 26px 0 10px" : "0 10px", fontSize: 12 }}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索任务标题或备注"
              />
              {search && (
                <button
                  type="button"
                  className="dw-search-clear"
                  aria-label="清空搜索"
                  onClick={() => setSearch("")}
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              )}
            </div>
            <FluentSelect
              compact
              ariaLabel="按标签筛选"
              style={{ width: 128 }}
              value={effectiveTagFilter}
              onChange={setTagFilter}
              options={buildHierarchicalTagSelectOptions(tags, {
                includeAll: true,
                allLabel: "全部标签",
                includeUntagged: true,
                untaggedLabel: "无标签",
              })}
            />

            <FluentSelect<"all" | Priority>
              compact
              ariaLabel="按优先级筛选"
              style={{ width: 120 }}
              value={prioFilter}
              onChange={setPrioFilter}
              options={[
                { value: "all", label: "全部优先级" },
                { value: "P1", label: "仅 P1 紧急", dotColor: "var(--w-prio-dot-p1)" },
                { value: "P2", label: "仅 P2 重要", dotColor: "var(--w-prio-dot-p2)" },
                { value: "", label: "普通", dotColor: "var(--w-prio-dot-normal)" },
              ]}
            />

            <FluentSelect<"all" | ScheduleMode>
              compact
              ariaLabel="按类型筛选"
              style={{ width: 118 }}
              value={modeFilter}
              onChange={setModeFilter}
              options={[
                { value: "all", label: "全部类型" },
                { value: "timeline", label: "定时任务" },
                { value: "flex", label: "全天 / 多日" },
                { value: "pool", label: "待安排" },
              ]}
            />
          </div>
        </div>
      </div>

      <div ref={scrollBodyRef} className="dw-module-body win-scroll">
        {filtered.length === 0 ? (
          <div className="dw-empty-state" style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
            <span>没有符合条件的任务</span>
            {(tab !== "all" || search || effectiveTagFilter !== "all" || prioFilter !== "all" || modeFilter !== "all") && (
              <button
                type="button"
                className="dw-btn-ghost dw-btn-sm"
                onClick={() => {
                  setTab("all");
                  setSearch("");
                  setTagFilter("all");
                  setPrioFilter("all");
                  setModeFilter("all");
                }}
              >
                重置筛选
              </button>
            )}
          </div>
        ) : (
          <div className="dw-list-stack">
            {filtered.map((t) => {
              const tg = tagMap.get(t.tagId);
              const isCancelled = Boolean(t.cancelledAt);
              const isOverdue =
                !isCancelled &&
                !t.done &&
                ((t.mode === "timeline" && t.date < todayDate) ||
                  (t.mode === "flex" && t.dateEnd < todayDate));
              const restartTip = isRestartTaskExpired(t, todayDate)
                ? "原排期已过，重启后将放入待安排"
                : "恢复为进行中并保留原安排";
              return (
                <div
                  key={t.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpenInspector(t.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onOpenInspector(t.id);
                    }
                  }}
                  className={`dw-task-row${selectedTaskId === t.id ? " is-selected" : ""}${isCancelled ? " is-cancelled" : ""}`}
                >
                  <div className="dw-task-row-left">
                    {isCancelled ? (
                      <span className="dw-task-cancelled-mark" aria-hidden="true" title="已取消">
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                          <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
                        </svg>
                      </span>
                    ) : (
                      <input
                        type="checkbox"
                        className="dw-checkbox"
                        checked={t.done}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => onToggleTaskDone(t)}
                      />
                    )}
                    <div style={{ minWidth: 0 }}>
                      <div className={`dw-task-row-title${t.done ? " is-done" : ""}${isCancelled ? " is-cancelled" : ""}`}>{t.title}</div>
                      <div className="dw-task-row-meta">
                        <span className="dw-pool-tag-inline">
                          <span
                            className="dw-section-dot"
                            style={{ background: resolveTaskDotCss(tg) }}
                          />
                          {tg ? getTagFullPath(tags, tg) : "无标签"}
                        </span>
                        <span className="dw-badge-subtle">{MODE_LABELS[t.mode]}</span>
                        {isCancelled && <span className="dw-badge-cancelled">已取消</span>}
                        <FocusCount taskId={t.id} />
                        {isOverdue && <span className="dw-badge-overdue">逾期</span>}
                        {isCancelled && t.cancelledAt ? (
                          <span className="tabular-nums">取消于 {formatRelativeTimestamp(t.cancelledAt, todayDate)}</span>
                        ) : t.mode === "timeline" ? (
                          <span
                            className="font-mono tabular-nums"
                            style={isOverdue ? { color: "var(--w-rose-text)", fontWeight: 500 } : undefined}
                          >
                            {formatDateShortCn(t.date)} {fmtMinutes(t.startMin)} · {fmtDuration(t.duration)}
                          </span>
                        ) : t.mode === "flex" ? (
                          <span
                            className="font-mono tabular-nums"
                            style={isOverdue ? { color: "var(--w-rose-text)", fontWeight: 500 } : undefined}
                          >
                            {formatDateShortCn(t.dateStart)}
                            {t.dateEnd > t.dateStart ? ` – ${formatDateShortCn(t.dateEnd)}` : ""}
                          </span>
                        ) : (
                          <span className="font-mono tabular-nums">预计 {fmtDuration(t.duration)}</span>
                        )}
                      </div>
                      {!isCancelled && t.mode === "flex" && (
                        <AllTaskSubtasks task={t} onToggleSubtaskDone={onToggleSubtaskDone} onReorderSubtasks={onReorderSubtasks} />
                      )}
                    </div>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                    {t.priority === "P1" && <span className="dw-badge-p1">P1</span>}
                    {t.priority === "P2" && <span className="dw-badge-p2">P2</span>}
                    {isCancelled ? (
                      <button
                        type="button"
                        className="dw-btn-ghost dw-btn-sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          void onRestartTask(t);
                        }}
                        {...tip(restartTip, { side: "left" })}
                      >
                        重启任务
                      </button>
                    ) : (
                      <>
                        {onStartFocus && !t.done && (
                          <button
                            type="button"
                            className="dw-task-row-pomo"
                            aria-label={`开始专注：${t.title}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onStartFocus({
                                taskId: t.id,
                                title: t.title,
                                meta: t.mode === "timeline" ? `${fmtMinutes(t.startMin)}–${fmtMinutes(t.startMin + t.duration)}` : "全天",
                              });
                            }}
                            {...tip("开始番茄专注", { side: "top" })}
                          >
                            <FocusIcon name="tomato" />
                          </button>
                        )}
                        {t.mode === "pool" && !t.done && (
                          <button
                            type="button"
                            className="dw-weave-btn"
                            style={{ height: 28, padding: "0 10px" }}
                            onClick={(e) => {
                              e.stopPropagation();
                              onQuickWeaveTask(t);
                            }}
                            {...tip(`排入 ${formatDateShortCn(selectedDate)} 空闲时段`, { side: "left" })}
                          >
                            排入 {formatDateShortCn(selectedDate)}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}
