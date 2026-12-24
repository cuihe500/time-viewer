import { useEffect, useMemo, useRef } from "react";
import { playPomodoroChime, updatePomodoroSettings } from "../api/client";
import type { PomodoroAfterFocus, PomodoroSettings, PomodoroState } from "../types/timeviewer";
import type { FocusRun } from "./FloatingPomodoro";
import { tip } from "./TooltipHost";

interface PomodoroSettingsSectionProps {
  headingId?: string;
  state?: PomodoroState;
  run: FocusRun;
  onOpenPanel?: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

const RHYTHM_PRESETS = [
  { id: "sprint", name: "短冲", ratio: "15/3", focusMinutes: 15, shortBreakMinutes: 3, longBreakMinutes: 10, roundsPerCycle: 4 },
  { id: "classic", name: "经典", ratio: "25/5", focusMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15, roundsPerCycle: 4 },
  { id: "deep", name: "深度", ratio: "45/10", focusMinutes: 45, shortBreakMinutes: 10, longBreakMinutes: 20, roundsPerCycle: 3 },
] as const;

const RHYTHM_FIELDS = [
  {
    key: "focusMinutes",
    label: "专注时长",
    shortLabel: "专注",
    tone: "focus",
    hint: "单次番茄专注（1–90 分钟）",
    min: 1,
    max: 90,
    step: 5,
    unit: "分",
    unitFull: "分钟",
  },
  {
    key: "shortBreakMinutes",
    label: "短休息时长",
    shortLabel: "短休",
    tone: "short",
    hint: "每轮专注后的短休（1–30 分钟）",
    min: 1,
    max: 30,
    step: 1,
    unit: "分",
    unitFull: "分钟",
  },
  {
    key: "longBreakMinutes",
    label: "长休息时长",
    shortLabel: "长休",
    tone: "long",
    hint: "整轮循环结束后的长休（1–60 分钟）",
    min: 1,
    max: 60,
    step: 5,
    unit: "分",
    unitFull: "分钟",
  },
  {
    key: "roundsPerCycle",
    label: "每轮番茄数",
    shortLabel: "每轮",
    tone: "neutral",
    hint: "几个番茄后进入长休（1–12 轮）",
    min: 1,
    max: 12,
    step: 1,
    unit: "轮",
    unitFull: "轮",
  },
] as const;

const AFTER_FOCUS_OPTIONS = [
  { value: "flow", label: "自动进心流" },
  { value: "break", label: "自动休息" },
  { value: "manual", label: "等待手动" },
] as const satisfies readonly { value: PomodoroAfterFocus; label: string }[];

const SoundPreviewIcon = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
    <path d="M15.5 8.5a5 5 0 0 1 0 7" />
  </svg>
);

const OpenFloatIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <path d="M11 13l5-5M12 8h4v4" />
  </svg>
);

export function PomodoroSettingsSection({ headingId, state, run, onOpenPanel, onNotify }: PomodoroSettingsSectionProps) {
  const settings = state?.settings;
  const saves = useRef(Promise.resolve());
  const latest = useRef(settings);

  useEffect(() => {
    latest.current = settings;
  }, [settings]);

  const activePreset = useMemo(() => {
    if (!settings) return null;
    return (
      RHYTHM_PRESETS.find(
        (preset) =>
          preset.focusMinutes === settings.focusMinutes &&
          preset.shortBreakMinutes === settings.shortBreakMinutes &&
          preset.longBreakMinutes === settings.longBreakMinutes &&
          preset.roundsPerCycle === settings.roundsPerCycle,
      ) ?? null
    );
  }, [settings]);

  if (!settings) return null;

  const activeAfterFocus: PomodoroAfterFocus =
    settings.afterFocus ?? (settings.autoStartBreak ? "break" : "flow");
  const afterFocusIndex = activeAfterFocus === "flow" ? 0 : activeAfterFocus === "break" ? 1 : 2;

  const focusTotal = settings.focusMinutes * settings.roundsPerCycle;
  const shortBreaks = Math.max(0, settings.roundsPerCycle - 1);
  const shortTotal = settings.shortBreakMinutes * shortBreaks;
  const cycleTotal = focusTotal + shortTotal + settings.longBreakMinutes;

  function save(patch: Partial<PomodoroSettings>, successText?: string) {
    saves.current = saves.current.then(async () => {
      if (!latest.current) return;
      const next = { ...latest.current, ...patch };
      if (await run(updatePomodoroSettings(next))) {
        latest.current = next;
        if (successText) onNotify(successText);
      }
    });
  }

  return (
    <div className="dw-settings-pomo-block" aria-label="番茄专注设置">
      {/* Header */}
      <div className="dw-pomo-set-head">
        <div>
          <div id={headingId} className="dw-settings-card-title">番茄专注</div>
          <div className="dw-settings-row-sub">
            管理专注休息节奏、心流延伸与提示音；修改即时保存并同步至番茄专注面板
          </div>
        </div>
        {onOpenPanel && (
          <button
            type="button"
            className="dw-btn-ghost dw-pomo-open-btn"
            onClick={onOpenPanel}
          >
            <OpenFloatIcon />
            <span>打开面板</span>
          </button>
        )}
      </div>

      {/* Group 1: Rhythm & Timing */}
      <div className="dw-pomo-set-group">
        <div className="dw-pomo-group-head">
          <div className="dw-pomo-group-title-wrap">
            <span className="dw-pomo-group-label">节奏与时长</span>
            {!activePreset && <span className="dw-pomo-custom-pill">自定义</span>}
          </div>
          <div className="dw-pomo-preset-seg" role="group" aria-label="节奏预设">
            {RHYTHM_PRESETS.map((preset) => {
              const selected = activePreset?.id === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={selected}
                  className={`dw-pomo-preset-btn${selected ? " is-active" : ""}`}
                  onClick={() => {
                    if (selected) return;
                    save(
                      {
                        focusMinutes: preset.focusMinutes,
                        shortBreakMinutes: preset.shortBreakMinutes,
                        longBreakMinutes: preset.longBreakMinutes,
                        roundsPerCycle: preset.roundsPerCycle,
                      },
                      `已切换为「${preset.name}」节奏（${preset.focusMinutes}/${preset.shortBreakMinutes}/${preset.longBreakMinutes} 分钟 · ${preset.roundsPerCycle} 轮）`,
                    );
                  }}
                >
                  <span>{preset.name}</span>
                  <span className="dw-pomo-preset-ratio font-mono tabular-nums">{preset.ratio}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="dw-pomo-rhythm-panel">
          <div className="dw-pomo-rhythm-grid">
            {RHYTHM_FIELDS.map(({ key, label, shortLabel, tone, hint, min, max, step, unit, unitFull }) => {
              const value = settings[key];
              return (
                <div key={key} className="dw-pomo-rhythm-cell" {...tip(hint, { side: "top" })}>
                  <div className="dw-pomo-cell-label">
                    <span className={`dw-pomo-phase-dot is-${tone}`} aria-hidden="true" />
                    <span>{shortLabel}</span>
                  </div>
                  <div className="dw-pomo-stepper">
                    <button
                      type="button"
                      className="dw-pomo-step-btn"
                      disabled={value <= min}
                      aria-label={`减少${label}`}
                      onClick={() => {
                        const next = Math.max(min, value - step);
                        if (next !== value) save({ [key]: next });
                      }}
                    >
                      −
                    </button>
                    <label className="dw-pomo-step-value">
                      <input
                        type="number"
                        className="dw-pomo-step-input font-mono tabular-nums"
                        aria-label={label}
                        min={min}
                        max={max}
                        key={`${key}-${value}`}
                        defaultValue={value}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.currentTarget.blur();
                          } else if (e.key === "Escape") {
                            e.currentTarget.value = String(value);
                            e.currentTarget.blur();
                          }
                        }}
                        onBlur={(e) => {
                          const raw = e.currentTarget.valueAsNumber;
                          const clamped = Number.isFinite(raw) ? Math.max(min, Math.min(max, Math.round(raw))) : value;
                          e.currentTarget.value = String(clamped);
                          if (clamped !== value) {
                            save({ [key]: clamped }, `已保存${label}：${clamped} ${unitFull}`);
                          }
                        }}
                      />
                      <span className="dw-pomo-step-unit">{unit}</span>
                    </label>
                    <button
                      type="button"
                      className="dw-pomo-step-btn"
                      disabled={value >= max}
                      aria-label={`增加${label}`}
                      onClick={() => {
                        const next = Math.min(max, value + step);
                        if (next !== value) save({ [key]: next });
                      }}
                    >
                      +
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="dw-pomo-cycle-summary" aria-label="完整番茄周期概览">
            <div className="dw-pomo-cycle-visual" aria-hidden="true">
              {settings.roundsPerCycle <= 6 ? (
                Array.from({ length: settings.roundsPerCycle }, (_, i) => (
                  <span key={i} className="dw-pomo-cycle-pair">
                    <i className="dw-pomo-cycle-seg is-focus" />
                    {i < settings.roundsPerCycle - 1 && <i className="dw-pomo-cycle-seg is-short" />}
                  </span>
                ))
              ) : (
                <span className="dw-pomo-cycle-compact font-mono tabular-nums">
                  <i className="dw-pomo-cycle-seg is-focus" />
                  <span>×{settings.roundsPerCycle}</span>
                </span>
              )}
              <i className="dw-pomo-cycle-seg is-long" />
            </div>
            <span className="dw-pomo-cycle-text tabular-nums">
              完整 1 轮共 <strong>{cycleTotal} 分钟</strong>
              <span className="dw-pomo-cycle-sep">·</span>
              专注 {focusTotal}m
              {shortBreaks > 0 ? ` / 短休 ${shortTotal}m` : ""}
              {" / "}长休 {settings.longBreakMinutes}m
            </span>
          </div>
        </div>

        <div className="dw-settings-row">
          <div>
            <div className="dw-settings-row-title">专注结束后</div>
            {activeAfterFocus !== "flow" && (
              <div className="dw-settings-row-sub">
                {activeAfterFocus === "break"
                  ? "专注结束时自动进入短休或长休；休息结束后保持待机，由你手动开启下一轮专注"
                  : "专注结束时停在 00:00 保持提醒，等你主动选择开始休息或继续专注"}
              </div>
            )}
          </div>
          <div className="dw-theme-seg" role="group" aria-label="专注结束后动作">
            <span
              className="dw-theme-seg-thumb"
              aria-hidden="true"
              style={{ transform: `translateX(${afterFocusIndex * 100}%)` }}
            />
            {AFTER_FOCUS_OPTIONS.map((opt) => {
              const selected = activeAfterFocus === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={selected}
                  className={`dw-theme-seg-btn${selected ? " is-active" : ""}`}
                  onClick={() => {
                    if (selected) return;
                    save(
                      { afterFocus: opt.value, autoStartBreak: opt.value === "break" },
                      opt.value === "flow"
                        ? "专注结束后将自动进入心流延续"
                        : opt.value === "break"
                          ? "专注结束后将自动开始休息"
                          : "专注结束后将等待手动操作",
                    );
                  }}
                >
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Group 2: Alerts & Sound */}
      <div className="dw-pomo-set-group">
        <div className="dw-pomo-group-head">
          <span className="dw-pomo-group-label">提醒与声音</span>
        </div>

        <div className="dw-settings-row dw-pomo-sound-row">
          <div>
            <div className="dw-settings-row-title">阶段结束提示音</div>
            <div className="dw-settings-row-sub">
              专注或休息结束时通过浏览器 Web Audio 播放轻柔提示音
            </div>
          </div>
          <div className="dw-pomo-sound-controls">
            <div className={`dw-settings-pomo-chimes${settings.soundEnabled ? "" : " is-muted"}`}>
              <button
                type="button"
                className="dw-pomo-chime-btn"
                aria-label="试听专注结束音"
                onClick={() => void playPomodoroChime(true).catch((e) => onNotify(`播放失败：${String(e)}`, true))}
                {...tip("试听专注结束提示音", { side: "top" })}
              >
                <SoundPreviewIcon />
                <span>专注音</span>
              </button>
              <button
                type="button"
                className="dw-pomo-chime-btn"
                aria-label="试听休息结束音"
                onClick={() => void playPomodoroChime(false).catch((e) => onNotify(`播放失败：${String(e)}`, true))}
                {...tip("试听休息结束提示音", { side: "top" })}
              >
                <SoundPreviewIcon />
                <span>休息音</span>
              </button>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="阶段结束提示音"
              aria-checked={settings.soundEnabled}
              onClick={() => save({ soundEnabled: !settings.soundEnabled })}
              className={`sw-track${settings.soundEnabled ? " on" : ""}`}
            >
              <div className="sw-thumb" />
            </button>
          </div>
        </div>

        <div className="dw-settings-row">
          <div>
            <div className="dw-settings-row-title">专注中静默同任务日程提醒</div>
            <div className="dw-settings-row-sub">正在专注某项任务时，跳过该任务对应的日程桌面弹窗提醒</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="番茄中静默同任务日程提醒"
            aria-checked={settings.muteScheduleReminder}
            onClick={() => save({ muteScheduleReminder: !settings.muteScheduleReminder })}
            className={`sw-track${settings.muteScheduleReminder ? " on" : ""}`}
          >
            <div className="sw-thumb" />
          </button>
        </div>
      </div>
    </div>
  );
}
