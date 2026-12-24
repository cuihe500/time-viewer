import { FormEvent, type MutableRefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { applyTimeWheelSelection } from "../time-range-control";
import { resolveTaskDotCss, TAG_COLOR_CSS, UNTAGGED_COLOR_CSS } from "../types/timeviewer";
import type {
  Priority,
  RecurrenceFrequency,
  RecurringRule,
  RecurringRuleInput,
  RecurringSubtaskTemplate,
  Subtask,
  Tag,
} from "../types/timeviewer";
import {
  fmtDuration,
  fmtMinutes,
  formatRelativeTimestamp,
  isStatutoryWorkday,
  parseDateParts,
  parseTimeToMinutes,
  WEEKDAY_SHORT_CN,
  weekdayNumMon1,
} from "../utils/dateUtils";
import {
  computeNextOccurrenceLabel,
  describeFrequency,
  INTERVAL_PRESETS,
  intervalUnitLabel,
  MAX_RECURRING_INTERVAL,
  MIN_RECURRING_INTERVAL,
  normalizeRecurringInterval,
} from "../utils/recurring";
import { useSaveAttempt } from "../utils/useSaveAttempt";
import type { RecurringViewSnapshot } from "../utils/workspaceViewState";
import { FluentDatePicker } from "./FluentDatePicker";
import { FluentSelect } from "./FluentSelect";
import { FluentTimeField } from "./FluentTimeField";
import { SortableSubtasks } from "./SortableSubtasks";
import { tip } from "./TooltipHost";

interface RecurringViewProps {
  rules: RecurringRule[];
  archivedRules: RecurringRule[];
  tags: Tag[];
  todayDate: string;
  focusRuleId?: string | null;
  initialSnapshot?: RecurringViewSnapshot;
  snapshotGetterRef?: MutableRefObject<(() => RecurringViewSnapshot) | null>;
  onConsumeFocusRule?: () => void;
  onCreateRule: (input: RecurringRuleInput) => Promise<boolean>;
  onUpdateRule: (ruleId: string, input: RecurringRuleInput) => Promise<boolean>;
  onToggleRule: (rule: RecurringRule) => void;
  onArchiveRule: (ruleId: string) => Promise<boolean>;
  onRestoreRule: (rule: RecurringRule) => Promise<boolean>;
}

type RecurringConfirmAction =
  | { kind: "archive"; rule: RecurringRule }
  | { kind: "restore"; rule: RecurringRule };

export function RecurringView({
  rules,
  archivedRules,
  tags,
  todayDate,
  focusRuleId = null,
  initialSnapshot,
  snapshotGetterRef,
  onConsumeFocusRule,
  onCreateRule,
  onUpdateRule,
  onToggleRule,
  onArchiveRule,
  onRestoreRule,
}: RecurringViewProps) {
  const [tab, setTab] = useState<"active" | "archived">(() => initialSnapshot?.tab ?? "active");
  const scrollBodyRef = useRef<HTMLDivElement>(null);
  const latestTabRef = useRef<"active" | "archived">(tab);
  latestTabRef.current = tab;
  const [highlightedRuleId, setHighlightedRuleId] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const { pending, saving, save } = useSaveAttempt();
  const [editingRule, setEditingRule] = useState<RecurringRule | null>(null);
  const confirmDialogRef = useRef<HTMLDialogElement>(null);
  const [confirmAction, setConfirmAction] = useState<RecurringConfirmAction | null>(null);
  const [confirmFailed, setConfirmFailed] = useState(false);
  const confirmAttempt = useSaveAttempt();

  // Modal form fields
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [tagId, setTagId] = useState("");
  const [priority, setPriority] = useState<Priority>("");
  const [frequency, setFrequency] = useState<RecurrenceFrequency>("weekdays");
  const [interval, setInterval] = useState<number>(1);
  const [weekdays, setWeekdays] = useState<number[]>([1, 3, 5]);
  const [monthDay, setMonthDay] = useState<number>(1);
  const [mode, setMode] = useState<"timeline" | "flex">("timeline");
  const [startStr, setStartStr] = useState("09:30");
  const [duration, setDuration] = useState(30);
  const [startsOn, setStartsOn] = useState(todayDate);
  const [endsOn, setEndsOn] = useState("");
  const [subtasks, setSubtasks] = useState<RecurringSubtaskTemplate[]>([]);
  const [newSubText, setNewSubText] = useState("");
  const [editingSubtask, setEditingSubtask] = useState<{ id: string; text: string } | null>(null);
  const subtaskEditBtnRef = useRef<HTMLButtonElement>(null);

  const tagMap = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);

  useEffect(() => {
    if (!snapshotGetterRef) return;
    snapshotGetterRef.current = () => ({
      tab: latestTabRef.current,
      scrollTop: scrollBodyRef.current?.scrollTop ?? 0,
    });
    return () => {
      snapshotGetterRef.current = null;
    };
  }, [snapshotGetterRef]);

  useLayoutEffect(() => {
    if (focusRuleId || !initialSnapshot || initialSnapshot.scrollTop <= 0 || !scrollBodyRef.current) return;
    scrollBodyRef.current.scrollTop = initialSnapshot.scrollTop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!modalOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || pending.current) return;
      e.preventDefault();
      setModalOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modalOpen, pending]);

  useEffect(() => {
    if (!confirmAction) return;
    const dlg = confirmDialogRef.current;
    if (dlg && !dlg.open) {
      dlg.showModal();
    }
  }, [confirmAction]);

  useEffect(() => {
    if (!focusRuleId) return;
    const activeRule = rules.find((r) => r.id === focusRuleId);
    if (activeRule) {
      setTab("active");
      setHighlightedRuleId(activeRule.id);
      openEditModal(activeRule);
      onConsumeFocusRule?.();
      return;
    }
    const archivedRule = archivedRules.find((r) => r.id === focusRuleId);
    if (archivedRule) {
      setTab("archived");
      setHighlightedRuleId(archivedRule.id);
      onConsumeFocusRule?.();
      return;
    }
    onConsumeFocusRule?.();
  }, [focusRuleId, rules, archivedRules, onConsumeFocusRule]);

  useEffect(() => {
    if (!highlightedRuleId) return;
    const card = scrollBodyRef.current?.querySelector<HTMLElement>(`[data-rule-id="${CSS.escape(highlightedRuleId)}"]`);
    card?.scrollIntoView({ block: "nearest" });
    const timer = window.setTimeout(() => setHighlightedRuleId(null), 2200);
    return () => window.clearTimeout(timer);
  }, [highlightedRuleId]);

  function openConfirm(next: RecurringConfirmAction) {
    if (confirmAttempt.pending.current) return;
    setConfirmFailed(false);
    setConfirmAction(next);
  }

  function openNewModal() {
    setEditingRule(null);
    setTitle("");
    setNote("");
    setTagId(tags[0]?.id ?? "");
    setPriority("");
    setFrequency("weekdays");
    setInterval(1);
    setWeekdays([1, 3, 5]);
    setMonthDay(parseDateParts(todayDate).day);
    setMode("timeline");
    setStartStr("09:30");
    setDuration(30);
    setStartsOn(todayDate);
    setEndsOn("");
    setSubtasks([]);
    setNewSubText("");
    setEditingSubtask(null);
    setModalOpen(true);
  }

  function openEditModal(rule: RecurringRule) {
    setEditingRule(rule);
    setTitle(rule.title);
    setNote(rule.note);
    setTagId(rule.tagId);
    setPriority(rule.priority);
    setFrequency(rule.frequency);
    setInterval(normalizeRecurringInterval(rule.frequency, rule.interval));
    setWeekdays(rule.weekdays.length ? rule.weekdays : [weekdayNumMon1(todayDate)]);
    setMonthDay(rule.monthDay ?? parseDateParts(rule.startsOn).day);
    setMode(rule.mode);
    setStartStr(rule.startMin !== null ? fmtMinutes(rule.startMin) : "09:30");
    setDuration(rule.duration);
    setStartsOn(rule.startsOn);
    setEndsOn(rule.endsOn ?? "");
    setSubtasks((rule.subtasks ?? []).map((s) => ({ id: s.id, text: s.text })));
    setNewSubText("");
    setEditingSubtask(null);
    setModalOpen(true);
  }

  function handleFrequencyChange(next: RecurrenceFrequency) {
    setFrequency(next);
    if (next === "weekdays") {
      setInterval(1);
    }
  }

  function handleAddSubtask() {
    const trimmed = newSubText.trim();
    if (!trimmed) return;
    const id = `rs-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setSubtasks((prev) => [...prev, { id, text: trimmed }]);
    setNewSubText("");
  }

  function handleRemoveSubtask(subId: string) {
    setSubtasks((prev) => prev.filter((s) => s.id !== subId));
    if (editingSubtask?.id === subId) setEditingSubtask(null);
  }

  function updateSubtaskText(subId: string, text: string) {
    setSubtasks((prev) => prev.map((s) => (s.id === subId ? { ...s, text } : s)));
  }

  const sortableTemplateSubtasks = useMemo<Subtask[]>(
    () => subtasks.map((s) => ({ id: s.id, text: s.text, done: false })),
    [subtasks],
  );

  function toggleWeekday(w: number) {
    setWeekdays((prev) => {
      if (prev.includes(w)) {
        return prev.length > 1 ? prev.filter((x) => x !== w) : prev;
      }
      return [...prev, w].sort((a, b) => a - b);
    });
  }

  const startMinVal = parseTimeToMinutes(startStr);
  const endStr = fmtMinutes(Math.min(24 * 60, startMinVal + duration));

  function handleStartChange(val: string) {
    const current = { start: startStr, end: endStr };
    const next = applyTimeWheelSelection("start", val, current, {
      minimumDuration: 15,
      allowMidnightEnd: true,
    });
    const nextStart = parseTimeToMinutes(next.start);
    const nextEnd = next.end === "24:00" ? 24 * 60 : parseTimeToMinutes(next.end);
    setStartStr(next.start);
    setDuration(Math.max(15, nextEnd - nextStart));
  }

  function handleEndChange(val: string) {
    const current = { start: startStr, end: endStr };
    const next = applyTimeWheelSelection("end", val, current, {
      minimumDuration: 15,
      allowMidnightEnd: true,
    });
    const nextStart = parseTimeToMinutes(next.start);
    const nextEnd = next.end === "24:00" ? 24 * 60 : parseTimeToMinutes(next.end);
    setStartStr(next.start);
    setDuration(Math.max(15, nextEnd - nextStart));
  }

  function handleQuickDuration(mins: number) {
    setDuration(Math.max(15, Math.min(24 * 60 - startMinVal, mins)));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || pending.current) return;
    const pendingSub = newSubText.trim();
    const finalSubtasks = [
      ...subtasks.map((s) => ({ id: s.id, text: s.text.trim() })).filter((s) => s.text.length > 0),
      ...(pendingSub ? [{ text: pendingSub }] : []),
    ];
    const payload: RecurringRuleInput = {
      title: title.trim(),
      note: note.trim(),
      tagId,
      priority,
      frequency,
      interval: normalizeRecurringInterval(frequency, interval),
      weekdays: frequency === "weekly" ? weekdays : [],
      monthDay: frequency === "monthly" ? monthDay : null,
      mode,
      startMin: mode === "timeline" ? parseTimeToMinutes(startStr) : null,
      duration,
      startsOn: startsOn || todayDate,
      endsOn: endsOn.trim() ? endsOn.trim() : null,
      active: editingRule ? editingRule.active : true,
      subtasks: finalSubtasks,
    };
    const saved = await save(() => (editingRule ? onUpdateRule(editingRule.id, payload) : onCreateRule(payload)));
    if (saved) {
      setNewSubText("");
      setModalOpen(false);
      if (!editingRule) setTab("active");
    }
  }

  const visibleRules = tab === "active" ? rules : archivedRules;
  const frequencySummary = useMemo(
    () =>
      describeFrequency({
        frequency,
        interval,
        weekdays,
        monthDay,
        startsOn: startsOn || todayDate,
      }),
    [frequency, interval, weekdays, monthDay, startsOn, todayDate],
  );

  return (
    <main className="dw-module" aria-label="重复规则">
      <div className="dw-module-header">
        <div>
          <h2 className="dw-module-title">重复规则</h2>
          <p className="dw-module-desc">为固定例会、日常习惯和周期事项自动生成日程</p>
        </div>
        <div className="dw-recurring-header-actions">
          <div className="dw-tab-group" role="tablist" aria-label="重复规则分栏">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "active"}
              onClick={() => setTab("active")}
              className={`dw-tab-btn${tab === "active" ? " is-active" : ""}`}
            >
              <span>当前规则</span>
              <span className="dw-tab-count tabular-nums">{rules.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "archived"}
              onClick={() => setTab("archived")}
              className={`dw-tab-btn${tab === "archived" ? " is-active" : ""}`}
            >
              <span>已归档</span>
              <span className="dw-tab-count tabular-nums">{archivedRules.length}</span>
            </button>
          </div>
          <button type="button" className="dw-btn-primary" onClick={openNewModal}>
            + 新建重复规则
          </button>
        </div>
      </div>

      <div ref={scrollBodyRef} className="dw-module-body win-scroll">
        {visibleRules.length === 0 ? (
          <div className="dw-empty-state">
            {tab === "active" ? "暂无重复规则，点击右上角「+ 新建重复规则」创建" : "暂无已归档的重复规则"}
          </div>
        ) : (
          <div className="dw-recurring-grid">
            {visibleRules.map((r) => {
              const isArchived = tab === "archived";
              const tg = tagMap.get(r.tagId);
              const dotColor = !isArchived && r.active ? resolveTaskDotCss(tg) : "var(--w-prio-dot-normal)";
              const timeText =
                r.mode === "timeline" && r.startMin !== null
                  ? `${fmtMinutes(r.startMin)}–${fmtMinutes(r.startMin + r.duration)} · ${fmtDuration(r.duration)}`
                  : "全天";

              return (
                <div
                  key={r.id}
                  data-rule-id={r.id}
                  className={`dw-recurring-card${isArchived ? " is-archived" : r.active ? "" : " is-paused"}${highlightedRuleId === r.id ? " is-focused" : ""}`}
                >
                  <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: 999,
                          background: dotColor,
                          flexShrink: 0,
                        }}
                        aria-hidden="true"
                      />
                      <span style={{ fontSize: 13, fontWeight: 600, color: "var(--w-text)" }}>
                        {r.title}
                      </span>
                    </div>

                    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, fontSize: 12, color: "var(--w-text-2)" }}>
                      {tg && <span className="dw-badge-subtle">{tg.name}</span>}
                      <span className="dw-badge-subtle" style={{ fontWeight: 500 }}>
                        {describeFrequency(r)}
                      </span>
                      {(r.subtasks?.length ?? 0) > 0 && (
                        <span
                          className="dw-badge-subtle tabular-nums"
                          {...tip(
                            `固定子任务清单（${r.subtasks.length} 项）`,
                            {
                              sub: r.subtasks
                                .slice(0, 4)
                                .map((s, idx) => `${idx + 1}. ${s.text}`)
                                .join(" · "),
                              side: "top",
                            },
                          )}
                        >
                          清单 {r.subtasks.length} 项
                        </span>
                      )}
                      <span className="font-mono tabular-nums">{timeText}</span>
                    </div>

                    <div style={{ fontSize: 12, color: "var(--w-text-3)" }} className="tabular-nums">
                      {isArchived
                        ? `归档于 ${formatRelativeTimestamp(r.updatedAt, todayDate)}`
                        : `下次安排：${computeNextOccurrenceLabel(r, todayDate, isStatutoryWorkday)}`}
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4 }}>
                      {isArchived ? (
                        <button
                          type="button"
                          className="dw-btn-ghost"
                          style={{ height: 28, padding: "0 10px" }}
                          disabled={confirmAttempt.saving}
                          onClick={() => openConfirm({ kind: "restore", rule: r })}
                        >
                          恢复规则
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="dw-btn-ghost"
                            style={{ height: 28, padding: "0 10px" }}
                            onClick={() => openEditModal(r)}
                          >
                            编辑
                          </button>
                          <button
                            type="button"
                            className="dw-btn-danger-soft"
                            disabled={confirmAttempt.saving}
                            onClick={() => openConfirm({ kind: "archive", rule: r })}
                            {...tip("停止生成，保留已完成记录", { side: "top" })}
                          >
                            归档
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {isArchived ? (
                    <span className="dw-badge-subtle" style={{ flexShrink: 0 }}>
                      已归档
                    </span>
                  ) : (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={r.active}
                      aria-label={`启停 ${r.title}`}
                      onClick={() => onToggleRule(r)}
                      className={`sw-track${r.active ? " on" : ""}`}
                    >
                      <div className="sw-thumb" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create / Edit Recurring Rule Modal */}
      {modalOpen && (
        <div
          className="dw-modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !pending.current) setModalOpen(false);
          }}
        >
          <div className="dw-modal dw-recurring-modal" role="dialog" aria-modal="true" aria-label="重复规则编辑">
            <div className="dw-modal-header">
              <span className="dw-modal-title">{editingRule ? "编辑重复规则" : "新建重复规则"}</span>
              <button
                type="button"
                className="dw-drawer-close"
                disabled={saving}
                onClick={() => setModalOpen(false)}
                aria-label="关闭弹窗"
                {...tip("关闭弹窗", { shortcut: "Esc", side: "left" })}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                  <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>

            <form onSubmit={handleSubmit} className="dw-recurring-modal-form">
              <fieldset disabled={saving} style={{ display: "contents" }}>
                <div className="dw-recurring-modal-body win-scroll">
                  <input
                    type="text"
                    autoFocus
                    className="dw-input dw-recurring-title-input"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="重复事项名称（如：晨间站会）"
                    required
                  />

                  <div className="dw-recurring-columns">
                    {/* Left Column: Task attributes + Recurrence schedule */}
                    <div className="dw-recurring-col">
                      <div className="dw-grid-2">
                        <div>
                          <label className="dw-field-label">任务标签</label>
                          <FluentSelect
                            ariaLabel="任务标签"
                            value={tagId}
                            onChange={setTagId}
                            options={[
                              { value: "", label: "无标签（默认）", dotColor: UNTAGGED_COLOR_CSS },
                              ...tags.map((tg) => ({
                                value: tg.id,
                                label: tg.name,
                                dotColor: TAG_COLOR_CSS[tg.color] ?? TAG_COLOR_CSS.blue,
                              })),
                            ]}
                          />
                        </div>

                        <div>
                          <label className="dw-field-label">优先级</label>
                          <FluentSelect<Priority>
                            ariaLabel="优先级"
                            value={priority}
                            onChange={setPriority}
                            options={[
                              { value: "", label: "普通", dotColor: "var(--w-prio-dot-normal)" },
                              { value: "P1", label: "P1 紧急", dotColor: "var(--w-prio-dot-p1)" },
                              { value: "P2", label: "P2 重要", dotColor: "var(--w-prio-dot-p2)" },
                            ]}
                          />
                        </div>
                      </div>

                      <div className="dw-insp-box dw-recurring-section dw-recurring-cycle-card">
                        <div className="dw-recurring-section-head">
                          <span className="dw-recurring-section-title">重复周期</span>
                          <span className="dw-recurring-summary-chip" title={frequencySummary}>
                            {frequencySummary}
                          </span>
                        </div>

                        {frequency === "weekdays" ? (
                          <div>
                            <label className="dw-field-label">重复频率</label>
                            <FluentSelect<RecurrenceFrequency>
                              ariaLabel="重复频率"
                              value={frequency}
                              onChange={handleFrequencyChange}
                              options={[
                                { value: "daily", label: "按天" },
                                { value: "weekdays", label: "每个法定工作日" },
                                { value: "weekly", label: "按周" },
                                { value: "monthly", label: "按月" },
                                { value: "yearly", label: "按年" },
                              ]}
                            />
                            <p className="dw-recurring-hint" style={{ marginTop: 8 }}>
                              自动遵循法定节假日与调休工作日安排
                            </p>
                          </div>
                        ) : (
                          <>
                            <div className="dw-recurring-freq-row">
                              <div>
                                <label className="dw-field-label">重复频率</label>
                                <FluentSelect<RecurrenceFrequency>
                                  ariaLabel="重复频率"
                                  value={frequency}
                                  onChange={handleFrequencyChange}
                                  options={[
                                    { value: "daily", label: "按天" },
                                    { value: "weekdays", label: "每个法定工作日" },
                                    { value: "weekly", label: "按周" },
                                    { value: "monthly", label: "按月" },
                                    { value: "yearly", label: "按年" },
                                  ]}
                                />
                              </div>

                              <div>
                                <label className="dw-field-label" htmlFor="dw-recurring-interval">
                                  重复间隔
                                </label>
                                <div className="dw-recurring-interval-stepper">
                                  <span>每</span>
                                  <input
                                    id="dw-recurring-interval"
                                    type="number"
                                    min={MIN_RECURRING_INTERVAL}
                                    max={MAX_RECURRING_INTERVAL}
                                    className="dw-input dw-recurring-interval-input font-mono tabular-nums"
                                    value={interval}
                                    onChange={(e) =>
                                      setInterval(normalizeRecurringInterval(frequency, Number(e.target.value) || 1))
                                    }
                                  />
                                  <span>{intervalUnitLabel(frequency)}</span>
                                </div>
                              </div>
                            </div>

                            <div className="dw-recurring-preset-row">
                              {INTERVAL_PRESETS[frequency].map((preset) => (
                                <button
                                  key={preset.value}
                                  type="button"
                                  onClick={() => setInterval(preset.value)}
                                  className={`dw-recurring-preset-btn${interval === preset.value ? " is-accent" : ""}`}
                                >
                                  {preset.label}
                                </button>
                              ))}
                            </div>
                          </>
                        )}

                        {frequency === "weekly" && (
                          <div>
                            <span className="dw-field-label">选择重复星期</span>
                            <div className="dw-weekday-picks">
                              {WEEKDAY_SHORT_CN.map((label, idx) => {
                                const w = idx + 1;
                                return (
                                  <button
                                    key={w}
                                    type="button"
                                    aria-pressed={weekdays.includes(w)}
                                    onClick={() => toggleWeekday(w)}
                                    className={`dw-weekday-btn${weekdays.includes(w) ? " is-active" : ""}`}
                                  >
                                    {label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {frequency === "monthly" && (
                          <div>
                            <label className="dw-field-label" htmlFor="dw-recurring-monthday">
                              每月重复日
                            </label>
                            <div className="dw-recurring-monthday-row">
                              <div className="dw-recurring-interval-stepper">
                                <span>第</span>
                                <input
                                  id="dw-recurring-monthday"
                                  type="number"
                                  min={1}
                                  max={31}
                                  className="dw-input dw-recurring-interval-input font-mono tabular-nums"
                                  value={monthDay}
                                  onChange={(e) => setMonthDay(Math.max(1, Math.min(31, Number(e.target.value) || 1)))}
                                />
                                <span>日</span>
                              </div>
                              <span className="dw-recurring-inline-note">1–31，遇小月自动落到月末</span>
                            </div>
                          </div>
                        )}

                        {frequency === "yearly" && (() => {
                          const sp = parseDateParts(startsOn || todayDate);
                          return (
                            <p className="dw-recurring-hint">
                              将按开始日期的 {sp.month}月{sp.day}日 重复
                              {sp.month === 2 && sp.day === 29 ? "（平年顺延至 2月28日）" : ""}
                            </p>
                          );
                        })()}

                        <div className="dw-recurring-divider">
                          <div className="dw-grid-2">
                            <div>
                              <label className="dw-field-label">开始日期</label>
                              <FluentDatePicker ariaLabel="重复开始日期" value={startsOn} onChange={(d) => d && setStartsOn(d)} />
                            </div>
                            <div>
                              <label className="dw-field-label">结束日期</label>
                              <FluentDatePicker
                                ariaLabel="重复结束日期"
                                value={endsOn}
                                placeholder="长期有效"
                                clearable
                                clearLabel="设为长期"
                                onChange={setEndsOn}
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Right Column: Time schedule + Subtask checklist template */}
                    <div className="dw-recurring-col">
                      <div className="dw-insp-box dw-recurring-section">
                        <div className="dw-recurring-section-head">
                          <span className="dw-recurring-section-title">时间安排</span>
                          <div className="dw-recurring-mode-seg" role="radiogroup" aria-label="安排方式">
                            <button
                              type="button"
                              role="radio"
                              aria-checked={mode === "timeline"}
                              onClick={() => setMode("timeline")}
                              className={`dw-recurring-mode-btn${mode === "timeline" ? " is-active" : ""}`}
                            >
                              固定时段
                            </button>
                            <button
                              type="button"
                              role="radio"
                              aria-checked={mode === "flex"}
                              onClick={() => setMode("flex")}
                              className={`dw-recurring-mode-btn${mode === "flex" ? " is-active" : ""}`}
                            >
                              全天
                            </button>
                          </div>
                        </div>

                        {mode === "timeline" ? (
                          <>
                            <div className="dw-grid-2">
                              <div>
                                <label className="dw-field-label">开始时间</label>
                                <FluentTimeField edge="start" value={startStr} onChange={handleStartChange} />
                              </div>
                              <div>
                                <label className="dw-field-label">结束时间</label>
                                <FluentTimeField edge="end" allowMidnight value={endStr} onChange={handleEndChange} />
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
                                  {fmtDuration(duration)}
                                </span>
                              </div>
                              <div className="dw-recurring-dur-grid">
                                {[15, 30, 45, 60, 90, 120].map((m) => (
                                  <button
                                    key={m}
                                    type="button"
                                    onClick={() => handleQuickDuration(m)}
                                    className={`dw-dur-quick-btn${duration === m ? " is-accent" : ""}`}
                                  >
                                    {fmtDuration(m)}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </>
                        ) : (
                          <p className="dw-recurring-hint">
                            在对应日期的全天区域展示，不占用时间线具体时段。
                          </p>
                        )}
                      </div>

                      <div className="dw-insp-box dw-recurring-section dw-recurring-subtask-card">
                        <div className="dw-recurring-section-head">
                          <span className="dw-recurring-section-title">子任务清单模板</span>
                          <span className="dw-recurring-section-meta tabular-nums">{subtasks.length} 项</span>
                        </div>
                        {subtasks.length > 0 && (
                          <SortableSubtasks
                            className="dw-subtask-list dw-recurring-subtask-list win-scroll"
                            subtasks={sortableTemplateSubtasks}
                            disabled={saving}
                            rowClassName={() => "dw-subtask-item"}
                            onReorder={(next) => setSubtasks(next.map((s) => ({ id: s.id, text: s.text })))}
                          >
                            {(s, idx) => {
                              const editing = editingSubtask?.id === s.id ? editingSubtask : null;
                              return (
                                <>
                                  <span className="dw-recurring-subtask-idx font-mono tabular-nums">{idx + 1}.</span>
                                  {editing ? (
                                    <input
                                      type="text"
                                      className="dw-input dw-subtask-edit-input"
                                      aria-label="编辑模板子任务"
                                      autoFocus
                                      disabled={saving}
                                      defaultValue={editing.text}
                                      onChange={(ev) => updateSubtaskText(s.id, ev.currentTarget.value.trim() || editing.text)}
                                      onBlur={() => setEditingSubtask(null)}
                                      onKeyDown={(ev) => {
                                        if (ev.nativeEvent.isComposing || (ev.key !== "Enter" && ev.key !== "Escape")) return;
                                        ev.preventDefault();
                                        ev.stopPropagation();
                                        if (ev.key === "Escape") updateSubtaskText(s.id, editing.text);
                                        setEditingSubtask(null);
                                        subtaskEditBtnRef.current?.focus({ preventScroll: true });
                                      }}
                                    />
                                  ) : (
                                    <span className="dw-subtask-text" style={{ flex: 1 }} {...tip(s.text, { side: "top" })}>
                                      {s.text}
                                    </span>
                                  )}
                                  <button
                                    ref={editing ? subtaskEditBtnRef : undefined}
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
                                    aria-label={`删除子任务：${s.text}`}
                                    {...tip("删除子任务", { side: "left" })}
                                  >
                                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                                      <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
                                    </svg>
                                  </button>
                                </>
                              );
                            }}
                          </SortableSubtasks>
                        )}
                        <div className="dw-recurring-subtask-add">
                          <input
                            type="text"
                            className="dw-input"
                            style={{ flex: 1, height: 32, padding: "0 10px" }}
                            disabled={saving}
                            value={newSubText}
                            onChange={(e) => setNewSubText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.nativeEvent.isComposing || e.key !== "Enter") return;
                              e.preventDefault();
                              handleAddSubtask();
                            }}
                            placeholder="添加固定检查步骤，回车添加"
                          />
                          <button
                            type="button"
                            className="dw-btn-ghost"
                            disabled={saving || !newSubText.trim()}
                            onClick={handleAddSubtask}
                          >
                            添加
                          </button>
                        </div>
                        <p className="dw-recurring-hint">
                          每次自动生成日程时带出固定检查项{subtasks.length > 1 ? "，支持拖拽排序" : ""}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="dw-modal-footer dw-recurring-modal-footer">
                  <span style={{ fontSize: 12, color: "var(--w-text-3)" }}>生效后自动在对应日期显示</span>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button type="button" className="dw-btn-ghost" onClick={() => setModalOpen(false)}>
                      取消
                    </button>
                    <button type="submit" className="dw-btn-primary" disabled={saving}>
                      {saving ? "保存中…" : editingRule ? "保存修改" : "创建规则"}
                    </button>
                  </div>
                </div>
              </fieldset>
            </form>
          </div>
        </div>
      )}

      {confirmAction && (
        <dialog
          ref={confirmDialogRef}
          className="dw-modal"
          aria-labelledby="dw-recurring-confirm-title"
          aria-describedby="dw-recurring-confirm-desc"
          onKeyDown={(e) => {
            if (e.key === "Escape") e.stopPropagation();
          }}
          onCancel={(e) => {
            if (confirmAttempt.pending.current) e.preventDefault();
          }}
          onClose={() => {
            if (confirmAttempt.pending.current) return;
            setConfirmAction(null);
            setConfirmFailed(false);
          }}
        >
          <div className="dw-modal-header">
            <span className="dw-modal-title" id="dw-recurring-confirm-title">
              {confirmAction.kind === "archive" ? "归档重复规则？" : "恢复重复规则？"}
            </span>
          </div>
          <div className="dw-modal-form">
            <p id="dw-recurring-confirm-desc" style={{ margin: 0, overflowWrap: "anywhere" }}>
              {confirmAction.kind === "archive"
                ? `将归档「${confirmAction.rule.title}」并停止生成后续日程，未完成的实例会一并移除；已完成的历史记录仍保留在原日期。归档后可在「已归档」分栏查看或随时恢复。`
                : `将恢复「${confirmAction.rule.title}」并重新启用，自动按规则生成后续日程。`}
            </p>
            {confirmFailed && (
              <p role="alert" style={{ margin: 0, color: "var(--w-rose-text)" }}>
                {confirmAction.kind === "archive" ? "归档未完成，请重试或取消。" : "恢复未完成，请重试或取消。"}
              </p>
            )}
            <div className="dw-modal-footer">
              <button
                type="button"
                className="dw-btn-ghost"
                autoFocus
                disabled={confirmAttempt.saving}
                onClick={() => {
                  confirmDialogRef.current?.close();
                  setConfirmAction(null);
                  setConfirmFailed(false);
                }}
              >
                取消
              </button>
              <button
                type="button"
                className={confirmAction.kind === "archive" ? "dw-btn-danger-outline" : "dw-btn-primary"}
                disabled={confirmAttempt.saving}
                onClick={async () => {
                  if (!confirmAction || confirmAttempt.pending.current) return;
                  setConfirmFailed(false);
                  const ok = await confirmAttempt.save(() =>
                    confirmAction.kind === "archive"
                      ? onArchiveRule(confirmAction.rule.id)
                      : onRestoreRule(confirmAction.rule),
                  );
                  if (ok) {
                    confirmDialogRef.current?.close();
                    setConfirmAction(null);
                    setConfirmFailed(false);
                  } else {
                    setConfirmFailed(true);
                  }
                }}
              >
                {confirmAction.kind === "archive" ? "确认归档" : "确认恢复"}
              </button>
            </div>
          </div>
        </dialog>
      )}
    </main>
  );
}
