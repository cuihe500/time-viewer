import type { AppModule, ResolvedTheme, ThemeMode } from "../types/timeviewer";
import { nextThemeMode, THEME_MODE_LABELS } from "../utils/theme";
import { ThemeModeIcon } from "./ThemeModeIcon";
import { tip } from "./TooltipHost";

interface IconRailProps {
  activeModule: AppModule;
  draftsOpen: boolean;
  totalTasksCount: number;
  notesCount: number;
  draftsCount: number;
  trashCount: number;
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  savingTheme: boolean;
  onSelectModule: (mod: AppModule) => void;
  onToggleDrafts: () => void;
  onQuickToggleTheme: () => void;
}

export function IconRail({
  activeModule,
  draftsOpen,
  totalTasksCount,
  notesCount,
  draftsCount,
  trashCount,
  themeMode,
  resolvedTheme,
  savingTheme,
  onSelectModule,
  onToggleDrafts,
  onQuickToggleTheme,
}: IconRailProps) {
  const isDark = resolvedTheme === "dark";
  const nextMode = nextThemeMode(themeMode);
  const themeTipTitle = `切换为${THEME_MODE_LABELS[nextMode]}`;
  const themeTipSub =
    themeMode === "system"
      ? `当前：跟随系统 · ${isDark ? "暗色" : "浅色"}`
      : `当前：${THEME_MODE_LABELS[themeMode]}`;
  return (
    <aside className="dw-rail" aria-label="主功能导航">
      <div className="dw-rail-group">
        <button
          type="button"
          aria-label="日程"
          onClick={() => onSelectModule("workbench")}
          className={`dw-rail-btn${activeModule === "workbench" && !draftsOpen ? " is-active" : ""}`}
          {...tip("日程（日 / 月）", { side: "right" })}
        >
          {activeModule === "workbench" && !draftsOpen && <span className="dw-rail-pill" />}
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <path d="M9 4v16" />
          </svg>
        </button>

        <button
          type="button"
          aria-label="便签"
          onClick={() => onSelectModule("notes")}
          className={`dw-rail-btn${activeModule === "notes" && !draftsOpen ? " is-active" : ""}`}
          {...tip("便签", { sub: notesCount > 0 ? `${notesCount} 条便签` : "想法 · 纪要 · 复盘", side: "right" })}
        >
          {activeModule === "notes" && !draftsOpen && <span className="dw-rail-pill" />}
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M6 4h9l5 5v11a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"
            />
            <path strokeLinecap="round" strokeLinejoin="round" d="M14 4v5h5M8.5 13h7M8.5 16.5h4.5" />
          </svg>
        </button>

        <button
          type="button"
          aria-label="全部任务管理"
          onClick={() => onSelectModule("tasks")}
          className={`dw-rail-btn${activeModule === "tasks" && !draftsOpen ? " is-active" : ""}`}
          {...tip("全部任务", { sub: `${totalTasksCount} 项`, side: "right" })}
        >
          {activeModule === "tasks" && !draftsOpen && <span className="dw-rail-pill" />}
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
            <circle cx="12" cy="12" r="9" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M8.5 12.2l2.3 2.3 4.7-4.8" />
          </svg>
        </button>

        <button
          type="button"
          aria-label="多维看板"
          onClick={() => onSelectModule("insights")}
          className={`dw-rail-btn${activeModule === "insights" && !draftsOpen ? " is-active" : ""}`}
          {...tip("多维看板", { sub: "复盘洞察 · 未来安排", side: "right" })}
        >
          {activeModule === "insights" && !draftsOpen && <span className="dw-rail-pill" />}
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
            <rect x="3" y="3" width="18" height="18" rx="3" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M7.5 15.5l3-3.5 2.8 2.2 3.2-4.7" />
            <path strokeLinecap="round" d="M7.5 18h9" />
          </svg>
        </button>

        <button
          type="button"
          aria-label="草稿箱"
          onClick={onToggleDrafts}
          className={`dw-rail-btn${draftsOpen ? " is-active" : ""}`}
          {...tip("草稿箱", { sub: draftsCount > 0 ? `${draftsCount} 条未提交` : undefined, side: "right" })}
        >
          {draftsOpen && <span className="dw-rail-pill is-amber" />}
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"
            />
          </svg>
          {draftsCount > 0 && <span className="dw-rail-count tabular-nums" aria-hidden="true">{draftsCount}</span>}
        </button>

        <div className="dw-rail-divider" aria-hidden="true" />

        <button
          type="button"
          aria-label="重复规则"
          onClick={() => onSelectModule("recurring")}
          className={`dw-rail-btn${activeModule === "recurring" && !draftsOpen ? " is-active" : ""}`}
          {...tip("重复规则", { side: "right" })}
        >
          {activeModule === "recurring" && !draftsOpen && <span className="dw-rail-pill" />}
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M17 2l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3"
            />
          </svg>
        </button>

        <button
          type="button"
          aria-label="回收站"
          onClick={() => onSelectModule("trash")}
          className={`dw-rail-btn${activeModule === "trash" && !draftsOpen ? " is-active" : ""}`}
          {...tip("回收站", { sub: trashCount > 0 ? `${trashCount} 项` : undefined, side: "right" })}
        >
          {activeModule === "trash" && !draftsOpen && <span className="dw-rail-pill" />}
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"
            />
          </svg>
          {trashCount > 0 && <span className="dw-rail-count is-slate tabular-nums" aria-hidden="true">{trashCount}</span>}
        </button>
      </div>

      {/* Bottom: 3-State Theme Cycle + Preferences & Tag Manager */}
      <div className="dw-rail-group">
        <button
          type="button"
          aria-label={themeTipTitle}
          disabled={savingTheme}
          onClick={onQuickToggleTheme}
          className="dw-rail-btn"
          {...tip(themeTipTitle, { sub: themeTipSub, side: "right" })}
        >
          <ThemeModeIcon mode={themeMode} size={18} />
        </button>

        <button
          type="button"
          aria-label="设置"
          onClick={() => onSelectModule("settings")}
          className={`dw-rail-btn${activeModule === "settings" && !draftsOpen ? " is-active" : ""}`}
          {...tip("设置", { side: "right" })}
        >
          {activeModule === "settings" && !draftsOpen && <span className="dw-rail-pill" />}
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
            <circle cx="12" cy="12" r="3" />
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"
            />
          </svg>
        </button>
      </div>
    </aside>
  );
}
