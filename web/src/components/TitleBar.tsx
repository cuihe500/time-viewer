import { type Dispatch, FormEvent, type ReactNode, type SetStateAction, useEffect, useMemo, useRef, useState } from "react";
import { Logo } from "../logo";
import { TAG_COLOR_CSS } from "../types/timeviewer";
import type { AppModule, AuthUser, CalendarView, Tag } from "../types/timeviewer";
import { fmtMinutes, formatDateLongCn, formatDateShortCn, weekdayIndexSun0 } from "../utils/dateUtils";
import {
  getActiveQuickDirectives,
  parseQuickCapture,
  toggleQuickDatePrefix,
  toggleQuickDirective,
  type QuickDirectiveKind,
} from "../utils/quickCapture";
import { snapMinutes } from "../utils/timelineLayout";
import { useSaveAttempt } from "../utils/useSaveAttempt";
import { tip } from "./TooltipHost";

const WEEKDAY_SHORT_PREFIX = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;
const DATE_PREFIX_TOKENS: readonly string[] = ["今天", "明天", "后天", "下周一"];

function formatQuickPreviewDateText(datePrefix: string | null, targetDate: string, todayDate: string): string {
  const sameYear = targetDate.slice(0, 4) === todayDate.slice(0, 4);
  const dateText = sameYear ? formatDateShortCn(targetDate) : formatDateLongCn(targetDate);
  const weekday = WEEKDAY_SHORT_PREFIX[weekdayIndexSun0(targetDate)];
  if (!datePrefix || /\d/.test(datePrefix)) {
    return `${dateText} ${weekday}`;
  }
  return `${datePrefix} · ${dateText} ${weekday}`;
}

interface TitleBarProps {
  activeModule: AppModule;
  calendarView: CalendarView;
  canGoBack: boolean;
  canGoForward: boolean;
  onStepHistory: (step: -1 | 1) => void;
  tags: Tag[];
  todayDate: string;
  selectedDate: string;
  nowMinutes: number;
  defaultDuration: number;
  snapStep: number;
  newTaskShortcut: string;
  onSwitchCalendarView: (view: CalendarView) => void;
  onQuickCapture: (rawText: string) => Promise<boolean>;
  quickText: string;
  onQuickTextChange: Dispatch<SetStateAction<string>>;
  onOpenCreateModal: () => void;
  onError: (message: string) => void;
  pomodoroWidget?: ReactNode;
  user: AuthUser;
  onOpenAccount: () => void;
}

export function TitleBar({
  activeModule,
  calendarView,
  canGoBack,
  canGoForward,
  onStepHistory,
  tags,
  todayDate,
  selectedDate,
  nowMinutes,
  defaultDuration,
  snapStep,
  newTaskShortcut,
  onSwitchCalendarView,
  onQuickCapture,
  quickText,
  onQuickTextChange: setQuickText,
  onOpenCreateModal,
  pomodoroWidget,
  user,
  onOpenAccount,
}: TitleBarProps) {
  const { pending, saving, save } = useSaveAttempt();
  const [hintsOpen, setHintsOpen] = useState(false);
  const [previewDismissed, setPreviewDismissed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const quickWrapRef = useRef<HTMLDivElement>(null);
  const suggestedTime = fmtMinutes(Math.min(24 * 60 - snapStep, snapMinutes(nowMinutes, snapStep)));
  const quickPreview = useMemo(() => {
    const clean = quickText.trim();
    if (!clean) return null;
    return parseQuickCapture(clean, tags, defaultDuration, snapStep, { todayDate, defaultDate: selectedDate });
  }, [quickText, tags, defaultDuration, snapStep, todayDate, selectedDate]);
  const activeDirectives = useMemo(
    () => getActiveQuickDirectives(quickText, tags),
    [quickText, tags],
  );
  const showDatePreview = Boolean(quickPreview?.datePrefix && quickPreview.targetDate && !hintsOpen && !previewDismissed);
  const showHintsInlinePreview = Boolean(
    hintsOpen &&
      quickPreview &&
      (quickPreview.datePrefix ||
        quickPreview.hasExplicitTime ||
        quickPreview.priority ||
        quickPreview.tagId ||
        activeDirectives.isFlex),
  );

  useEffect(() => {
    if (!hintsOpen && !showDatePreview) return;
    const onPointerDown = (e: PointerEvent) => {
      if (quickWrapRef.current && !quickWrapRef.current.contains(e.target as Node)) {
        setHintsOpen(false);
        setPreviewDismissed(true);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        if (hintsOpen) setHintsOpen(false);
        else setPreviewDismissed(true);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [hintsOpen, showDatePreview]);

  function applyDirective(kind: QuickDirectiveKind, token: string) {
    if (pending.current) return;
    setPreviewDismissed(false);
    setQuickText((prev) => toggleQuickDirective(prev, kind, token, tags));
    window.setTimeout(() => inputRef.current?.focus(), 10);
  }

  function applyDateToken(token: string) {
    if (pending.current) return;
    setPreviewDismissed(false);
    setQuickText((prev) => toggleQuickDatePrefix(prev, token));
    window.setTimeout(() => inputRef.current?.focus(), 10);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const raw = quickText.trim();
    if (!raw || !(await save(() => onQuickCapture(raw)))) return;
    setQuickText("");
    setHintsOpen(false);
    setPreviewDismissed(false);
  }

  return (
    <header className="dw-titlebar" aria-label="应用标题栏">
      {/* Left: Brand */}
      <div className="dw-brand">
        <div className="dw-brand-logo">
          <Logo />
        </div>
        <span className="dw-brand-name">Time Viewer</span>
        <div className="dw-history-nav" role="group" aria-label="浏览历史">
          <button
            type="button"
            aria-label="后退"
            disabled={!canGoBack}
            onClick={() => onStepHistory(-1)}
            {...tip("后退", { side: "bottom" })}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m12 4-8 8 8 8M4 12h16" />
            </svg>
          </button>
          <button
            type="button"
            aria-label="前进"
            disabled={!canGoForward}
            onClick={() => onStepHistory(1)}
            {...tip("前进", { side: "bottom" })}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m12 4 8 8-8 8M4 12h16" />
            </svg>
          </button>
        </div>
      </div>

      {/* Center: Quiet Smart Quick-Capture Bar (on-demand syntax helper) */}
      <div className="dw-quick-wrap" ref={quickWrapRef}>
        <form onSubmit={handleSubmit} className="dw-quick-form">
          <span className="dw-quick-plus" aria-hidden="true">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v14M5 12h14" />
            </svg>
          </span>
          <input
            ref={inputRef}
            type="text"
            autoComplete="off"
            readOnly={saving}
            value={quickText}
            onChange={(e) => {
              const next = e.target.value;
              setQuickText(next);
              setPreviewDismissed(false);
              if (next.endsWith("#") || next.endsWith("/")) {
                setHintsOpen(true);
              } else if (!next.trim() && hintsOpen) {
                setHintsOpen(false);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.nativeEvent.isComposing || e.keyCode === 229)) {
                e.preventDefault();
              }
            }}
            placeholder="快速新建，支持 下周五 / 12月25日 / 14:30 / #标签（/ 看指令，回车创建）"
            className="dw-quick-input"
            aria-label="快速新建输入框"
          />
          <div className="dw-quick-actions">
            <button
              type="button"
              onClick={() => setHintsOpen((v) => !v)}
              aria-label="快捷输入提示"
              aria-expanded={hintsOpen}
              className={`dw-quick-help-btn${hintsOpen ? " is-active" : ""}`}
              {...tip("快捷输入提示", { shortcut: "/", side: "bottom" })}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
                <circle cx="12" cy="12" r="9" />
                <path strokeLinecap="round" d="M9.5 9.5a2.5 2.5 0 0 1 4.8.8c0 1.5-2.3 2-2.3 3.2" />
                <circle cx="12" cy="17" r="0.8" fill="currentColor" stroke="none" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => {
                setHintsOpen(false);
                setPreviewDismissed(true);
                onOpenCreateModal();
              }}
              className="dw-quick-detail-btn"
              {...tip("打开详细新建弹窗", newTaskShortcut ? { shortcut: newTaskShortcut, side: "bottom" } : { side: "bottom" })}
            >
              <span>详细</span>
            </button>
          </div>
        </form>

        {showDatePreview && quickPreview && quickPreview.targetDate && (
          <div className="dw-quick-preview" role="status" aria-live="polite">
            <span className="dw-quick-preview-date">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <rect x="3" y="4" width="18" height="17" rx="2.5" />
                <path d="M8 2.5v3M16 2.5v3M3 9.5h18" />
              </svg>
              <span>
                {formatQuickPreviewDateText(quickPreview.datePrefix, quickPreview.targetDate, todayDate)}
              </span>
            </span>
            <span className="dw-quick-preview-slot font-mono tabular-nums">
              {quickPreview.mode === "timeline"
                ? `${fmtMinutes(quickPreview.startMin)}–${fmtMinutes(Math.min(24 * 60, quickPreview.startMin + quickPreview.duration))}`
                : "全天"}
            </span>
            {quickPreview.priority && (
              <span className={`dw-prio-badge is-${quickPreview.priority.toLowerCase()}`}>{quickPreview.priority}</span>
            )}
            {quickPreview.tagId && (() => {
              const matchedTag = tags.find((tg) => tg.id === quickPreview.tagId);
              if (!matchedTag) return null;
              return (
                <span className="dw-quick-preview-tag">
                  <span className="dw-hint-chip-dot" style={{ background: TAG_COLOR_CSS[matchedTag.color] ?? TAG_COLOR_CSS.blue }} />
                  #{matchedTag.name}
                </span>
              );
            })()}
            <span className="dw-quick-preview-enter">回车创建</span>
          </div>
        )}

        {hintsOpen && (
          <div className="dw-quick-hints" role="region" aria-label="快捷输入提示">
            <div className="dw-quick-hint-head">
              <span>点击组合快捷指令</span>
              <kbd className="dw-kbd">Esc</kbd>
            </div>
            <div className="dw-quick-hint-row">
              <span className="dw-quick-hint-label">时间与属性</span>
              <button
                type="button"
                aria-pressed={activeDirectives.timeToken === suggestedTime}
                onClick={() => applyDirective("time", suggestedTime)}
                className={`dw-hint-chip font-mono${activeDirectives.timeToken === suggestedTime ? " is-active" : ""}`}
              >
                {suggestedTime}
              </button>
              <button
                type="button"
                aria-pressed={activeDirectives.durationToken === "45m"}
                onClick={() => applyDirective("duration", "45m")}
                className={`dw-hint-chip font-mono${activeDirectives.durationToken === "45m" ? " is-active" : ""}`}
              >
                45m
              </button>
              <button
                type="button"
                aria-pressed={activeDirectives.durationToken === "1h"}
                onClick={() => applyDirective("duration", "1h")}
                className={`dw-hint-chip font-mono${activeDirectives.durationToken === "1h" ? " is-active" : ""}`}
              >
                1h
              </button>
              <button
                type="button"
                aria-pressed={activeDirectives.isP1}
                onClick={() => applyDirective("priority", "#P1")}
                className={`dw-hint-chip is-p1${activeDirectives.isP1 ? " is-active" : ""}`}
              >
                #P1
              </button>
              <button
                type="button"
                aria-pressed={activeDirectives.isFlex}
                onClick={() => applyDirective("flex", "#全天")}
                className={`dw-hint-chip${activeDirectives.isFlex ? " is-active" : ""}`}
              >
                #全天
              </button>
            </div>
            <div className="dw-quick-hint-row">
              <span className="dw-quick-hint-label">日期与周几</span>
              {DATE_PREFIX_TOKENS.map((token) => {
                const isActive = activeDirectives.datePrefix === token;
                return (
                  <button
                    key={token}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => applyDateToken(token)}
                    className={`dw-hint-chip${isActive ? " is-active" : ""}`}
                  >
                    {token}
                  </button>
                );
              })}
              <span className="dw-quick-hint-note">也支持 周三 / 下周五 / 12月25日 / 12/25</span>
            </div>
            {tags.length > 0 && (
              <div className="dw-quick-hint-row">
                <span className="dw-quick-hint-label">任务标签</span>
                {tags.map((tg) => {
                  const isActive = activeDirectives.tagId === tg.id;
                  return (
                    <button
                      key={tg.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => applyDirective("tag", `#${tg.name}`)}
                      className={`dw-hint-chip${isActive ? " is-active" : ""}`}
                    >
                      <span
                        className="dw-hint-chip-dot"
                        style={{ background: TAG_COLOR_CSS[tg.color] ?? TAG_COLOR_CSS.blue }}
                      />
                      #{tg.name}
                    </button>
                  );
                })}
              </div>
            )}
            {showHintsInlinePreview && quickPreview && (
              <div className="dw-quick-hint-preview" role="status" aria-live="polite">
                {quickPreview.targetDate && (quickPreview.datePrefix || quickPreview.mode !== "pool") && (
                  <span className="dw-quick-preview-date">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                      <rect x="3" y="4" width="18" height="17" rx="2.5" />
                      <path d="M8 2.5v3M16 2.5v3M3 9.5h18" />
                    </svg>
                    <span>
                      {formatQuickPreviewDateText(quickPreview.datePrefix, quickPreview.targetDate, todayDate)}
                    </span>
                  </span>
                )}
                <span className="dw-quick-preview-slot font-mono tabular-nums">
                  {quickPreview.mode === "timeline"
                    ? `${fmtMinutes(quickPreview.startMin)}–${fmtMinutes(Math.min(24 * 60, quickPreview.startMin + quickPreview.duration))}`
                    : quickPreview.mode === "flex"
                      ? "全天"
                      : "待安排"}
                </span>
                {quickPreview.priority && (
                  <span className={`dw-prio-badge is-${quickPreview.priority.toLowerCase()}`}>{quickPreview.priority}</span>
                )}
                {quickPreview.tagId && (() => {
                  const matchedTag = tags.find((tg) => tg.id === quickPreview.tagId);
                  if (!matchedTag) return null;
                  return (
                    <span className="dw-quick-preview-tag">
                      <span className="dw-hint-chip-dot" style={{ background: TAG_COLOR_CSS[matchedTag.color] ?? TAG_COLOR_CSS.blue }} />
                      #{matchedTag.name}
                    </span>
                  );
                })()}
                <span className="dw-quick-preview-enter">回车创建</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Right: Mini Pomodoro + [日 | 月] Switcher + User Chip */}
      <div className="dw-titlebar-right">
        {pomodoroWidget}
        {activeModule === "workbench" && (
          <div className="dw-view-switch" role="group" aria-label="日历视图切换">
            <span
              className={`dw-view-thumb${calendarView === "month" ? " is-month" : ""}`}
              aria-hidden="true"
            />
            <button
              type="button"
              aria-pressed={calendarView === "day"}
              onClick={() => onSwitchCalendarView("day")}
              className={`dw-view-btn${calendarView === "day" ? " is-active" : ""}`}
            >
              日
            </button>
            <button
              type="button"
              aria-pressed={calendarView === "month"}
              onClick={() => onSwitchCalendarView("month")}
              className={`dw-view-btn${calendarView === "month" ? " is-active" : ""}`}
            >
              月
            </button>
          </div>
        )}

        <button
          type="button"
          className="tv-user-chip"
          onClick={onOpenAccount}
          aria-label={`当前账号：${user.displayName}`}
          {...tip(`${user.displayName} (@${user.username})`, { side: "bottom", sub: "打开账号与偏好设置" })}
        >
          <span className="tv-user-avatar" aria-hidden="true">
            {(user.displayName || user.username).slice(0, 1).toUpperCase()}
          </span>
          <span className="tv-user-name">{user.displayName || user.username}</span>
        </button>
      </div>
    </header>
  );
}
