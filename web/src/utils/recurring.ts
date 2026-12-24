import type { RecurrenceFrequency, RecurringRule } from "../types/timeviewer";

const WEEKDAY_SHORT_CN = ["一", "二", "三", "四", "五", "六", "日"] as const;
const MS_PER_DAY = 86_400_000;

export const MIN_RECURRING_INTERVAL = 1;
export const MAX_RECURRING_INTERVAL = 99;

export interface IntervalPreset {
  value: number;
  label: string;
}

export const INTERVAL_PRESETS: Record<Exclude<RecurrenceFrequency, "weekdays">, readonly IntervalPreset[]> = {
  daily: [
    { value: 1, label: "每天" },
    { value: 2, label: "每 2 天" },
    { value: 3, label: "每 3 天" },
  ],
  weekly: [
    { value: 1, label: "每周" },
    { value: 2, label: "每两周" },
    { value: 4, label: "每 4 周" },
  ],
  monthly: [
    { value: 1, label: "每月" },
    { value: 2, label: "每 2 月" },
    { value: 3, label: "每季度" },
    { value: 6, label: "每半年" },
  ],
  yearly: [
    { value: 1, label: "每年" },
    { value: 2, label: "每 2 年" },
  ],
};

export function intervalUnitLabel(frequency: RecurrenceFrequency): string {
  if (frequency === "daily") return "天";
  if (frequency === "weekly") return "周";
  if (frequency === "monthly") return "个月";
  if (frequency === "yearly") return "年";
  return "";
}

export function normalizeRecurringInterval(frequency: RecurrenceFrequency, raw?: number | null): number {
  if (frequency === "weekdays") return 1;
  const num = Number(raw);
  if (!Number.isFinite(num)) return 1;
  return Math.max(MIN_RECURRING_INTERVAL, Math.min(MAX_RECURRING_INTERVAL, Math.round(num)));
}

function parseYmd(dateStr: string): { year: number; month: number; day: number } {
  const [y, m, d] = dateStr.split("-").map(Number);
  return { year: y || 2026, month: m || 1, day: d || 1 };
}

function toUtcMs(dateStr: string): number {
  const { year, month, day } = parseYmd(dateStr);
  return Date.UTC(year, month - 1, day);
}

function addDaysYmd(dateStr: string, delta: number): string {
  const dt = new Date(toUtcMs(dateStr) + delta * MS_PER_DAY);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function weekdayMon1(dateStr: string): number {
  const dow = new Date(toUtcMs(dateStr)).getUTCDay();
  return dow === 0 ? 7 : dow;
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function fmtMin(minutes: number): string {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(minutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function fmtShortDate(dateStr: string, refYear?: number): string {
  const { year, month, day } = parseYmd(dateStr);
  if (refYear !== undefined && year !== refYear) {
    return `${year}年${month}月${day}日`;
  }
  return `${month}月${day}日`;
}

export function ruleOccursOn(
  rule: Pick<RecurringRule, "active" | "startsOn" | "endsOn" | "frequency" | "interval" | "weekdays" | "monthDay">,
  dateStr: string,
  isWorkday: (dateStr: string) => boolean = (d) => weekdayMon1(d) <= 5,
): boolean {
  if (!rule.active) return false;
  if (dateStr < rule.startsOn) return false;
  if (rule.endsOn && dateStr > rule.endsOn) return false;

  const interval = normalizeRecurringInterval(rule.frequency, rule.interval);
  if (rule.frequency === "daily") {
    const daysDiff = Math.round((toUtcMs(dateStr) - toUtcMs(rule.startsOn)) / MS_PER_DAY);
    return daysDiff >= 0 && daysDiff % interval === 0;
  }
  if (rule.frequency === "weekdays") {
    return isWorkday(dateStr);
  }
  if (rule.frequency === "weekly") {
    if (!rule.weekdays.includes(weekdayMon1(dateStr))) return false;
    const startMonMs = toUtcMs(rule.startsOn) - (weekdayMon1(rule.startsOn) - 1) * MS_PER_DAY;
    const dateMonMs = toUtcMs(dateStr) - (weekdayMon1(dateStr) - 1) * MS_PER_DAY;
    const weeksDiff = Math.round((dateMonMs - startMonMs) / (7 * MS_PER_DAY));
    return weeksDiff >= 0 && weeksDiff % interval === 0;
  }
  if (rule.frequency === "monthly") {
    const sp = parseYmd(rule.startsOn);
    const dp = parseYmd(dateStr);
    const monthsDiff = (dp.year - sp.year) * 12 + (dp.month - sp.month);
    if (monthsDiff < 0 || monthsDiff % interval !== 0) return false;
    const target = Math.min(rule.monthDay ?? sp.day, lastDayOfMonth(dp.year, dp.month));
    return dp.day === target;
  }
  if (rule.frequency === "yearly") {
    const sp = parseYmd(rule.startsOn);
    const dp = parseYmd(dateStr);
    const yearsDiff = dp.year - sp.year;
    if (yearsDiff < 0 || yearsDiff % interval !== 0) return false;
    const target = Math.min(sp.day, lastDayOfMonth(dp.year, sp.month));
    return dp.month === sp.month && dp.day === target;
  }
  return false;
}

export function describeFrequency(
  rule: Pick<RecurringRule, "frequency" | "interval" | "weekdays" | "monthDay" | "startsOn">,
): string {
  const interval = normalizeRecurringInterval(rule.frequency, rule.interval);
  if (rule.frequency === "daily") {
    return interval === 1 ? "每天" : `每 ${interval} 天`;
  }
  if (rule.frequency === "weekdays") {
    return "每个法定工作日";
  }
  if (rule.frequency === "weekly") {
    const names = rule.weekdays
      .slice()
      .sort((a, b) => a - b)
      .map((w) => WEEKDAY_SHORT_CN[w - 1])
      .filter(Boolean);
    const prefix = interval === 1 ? "每周" : interval === 2 ? "每两周" : `每 ${interval} 周`;
    return names.length ? `${prefix}${names.join("、")}` : prefix;
  }
  if (rule.frequency === "monthly") {
    const sp = parseYmd(rule.startsOn);
    const day = rule.monthDay ?? sp.day;
    const prefix = interval === 1 ? "每月" : interval === 3 ? "每季度" : `每 ${interval} 个月`;
    return `${prefix} ${day} 日`;
  }
  const sp = parseYmd(rule.startsOn);
  const prefix = interval === 1 ? "每年" : `每 ${interval} 年`;
  return `${prefix} ${sp.month}月${sp.day}日`;
}

export function computeNextOccurrenceLabel(
  rule: Pick<RecurringRule, "active" | "startsOn" | "endsOn" | "frequency" | "interval" | "weekdays" | "monthDay" | "mode" | "startMin">,
  todayDate: string,
  isWorkday: (dateStr: string) => boolean = (d) => weekdayMon1(d) <= 5,
): string {
  if (!rule.active) return "已暂停";
  if (rule.endsOn && todayDate > rule.endsOn) return "已结束";

  const todayYear = parseYmd(todayDate).year;
  // Support long custom intervals (e.g. quarterly, yearly, biennial)
  const maxLookaheadDays =
    rule.frequency === "yearly" ? Math.min(366 * 12, Math.max(400, normalizeRecurringInterval("yearly", rule.interval) * 366 + 10))
    : rule.frequency === "monthly" ? Math.min(366 * 6, Math.max(120, normalizeRecurringInterval("monthly", rule.interval) * 32 + 10))
    : rule.frequency === "weekly" ? Math.min(366 * 3, Math.max(60, normalizeRecurringInterval("weekly", rule.interval) * 7 + 14))
    : Math.min(366 * 2, Math.max(60, normalizeRecurringInterval("daily", rule.interval) + 14));

  const searchOrigin = rule.startsOn > todayDate ? rule.startsOn : todayDate;
  const originOffset = Math.max(0, Math.round((toUtcMs(searchOrigin) - toUtcMs(todayDate)) / MS_PER_DAY));

  for (let i = 0; i <= maxLookaheadDays; i++) {
    const d = addDaysYmd(searchOrigin, i);
    if (rule.endsOn && d > rule.endsOn) return "已结束";
    if (ruleOccursOn(rule, d, isWorkday)) {
      const totalOffset = originOffset + i;
      const dayLabel =
        totalOffset === 0 ? "今天" : totalOffset === 1 ? "明天" : fmtShortDate(d, todayYear);
      const timeLabel =
        rule.mode === "timeline" && rule.startMin !== null ? ` ${fmtMin(rule.startMin)}` : "";
      return `${dayLabel}${timeLabel}`;
    }
  }
  return "待排期";
}
