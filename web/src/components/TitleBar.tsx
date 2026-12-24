import { type ReactNode } from "react";
import { Logo } from "../logo";
import type { AppModule, AuthUser, CalendarView } from "../types/timeviewer";
import { tip } from "./TooltipHost";

interface TitleBarProps {
  activeModule: AppModule;
  calendarView: CalendarView;
  canGoBack: boolean;
  canGoForward: boolean;
  onStepHistory: (step: -1 | 1) => void;
  onSwitchCalendarView: (view: CalendarView) => void;
  quickCapture?: ReactNode;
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
  onSwitchCalendarView,
  quickCapture,
  pomodoroWidget,
  user,
  onOpenAccount,
}: TitleBarProps) {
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
              <path d="m12 4 8 8-8 8M20 12H4" />
            </svg>
          </button>
        </div>
      </div>

      {quickCapture}

      {/* Right: Mini Pomodoro + [日 | 周 | 月] Switcher + User Chip */}
      <div className="dw-titlebar-right">
        {pomodoroWidget}
        {activeModule === "workbench" && (
          <div className="dw-view-switch" role="group" aria-label="日历视图切换">
            <span
              className={`dw-view-thumb${calendarView === "week" ? " is-week" : calendarView === "month" ? " is-month" : ""}`}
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
              aria-pressed={calendarView === "week"}
              onClick={() => onSwitchCalendarView("week")}
              className={`dw-view-btn${calendarView === "week" ? " is-active" : ""}`}
            >
              周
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
