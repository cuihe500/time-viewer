import type { NoteGroup, Priority, ScheduleMode, Tag } from "../types/timeviewer.ts";
import { getParentTag, orderTagsHierarchically } from "./tags.ts";

export type QuickCaptureMode = "task" | "note";

export type RelativeDateToken = "今天" | "明天" | "后天" | "大后天" | "今日" | "明日";

export interface QuickCaptureOptions {
  /** Beijing today (YYYY-MM-DD), used to resolve relative prefixes like 明天/下周五/12月25日. */
  todayDate?: string;
  /** Fallback date (YYYY-MM-DD) when no explicit date token is entered. */
  defaultDate?: string;
}

export interface ParsedQuickCapture {
  title: string;
  hasTitle: boolean;
  mode: ScheduleMode;
  startMin: number;
  duration: number;
  priority: Priority;
  tagId: string;
  datePrefix: string | null;
  targetDate: string | null;
  hasExplicitTime: boolean;
  hasExplicitDuration: boolean;
  isFlex: boolean;
}

export interface ParsedQuickNoteCapture {
  content: string;
  displayTitle: string;
  hasContent: boolean;
  groupId: string;
  groupName: string;
  matchedGroupToken: string | null;
  datePrefix: string | null;
  linkedDate: string | null;
}

export type QuickAutocompleteCategory = "priority" | "mode" | "tag" | "group";

export interface QuickAutocompleteItem {
  id: string;
  category: QuickAutocompleteCategory;
  label: string;
  hint?: string;
  token: string;
  badge?: string;
  badgeTone?: "p1" | "p2" | "accent" | "neutral";
  dotColor?: string;
  keywords: string[];
}

export interface QuickAutocompleteMatch {
  triggerStart: number;
  triggerEnd: number;
  query: string;
  items: QuickAutocompleteItem[];
}

const RELATIVE_DATE_OFFSETS: Record<string, number> = {
  今天: 0,
  今日: 0,
  明天: 1,
  明日: 1,
  后天: 2,
  大后天: 3,
};

const WEEKDAY_CHAR_MAP: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  日: 7,
  天: 7,
  "1": 1,
  "2": 2,
  "3": 3,
  "4": 4,
  "5": 5,
  "6": 6,
  "7": 7,
};

const CN_DIGIT_MAP: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

const TAG_COLOR_CSS_MAP: Record<string, string> = {
  blue: "var(--w-tag-blue, #2563EB)",
  indigo: "var(--w-tag-indigo, #6366F1)",
  emerald: "var(--w-tag-emerald, #10B981)",
  amber: "var(--w-tag-amber, #F59E0B)",
  rose: "var(--w-tag-rose, #F43F5E)",
};

export type QuickDirectiveKind = "time" | "duration" | "priority" | "flex" | "tag";

const WEEKDAY_TOKEN_RE = /^(本|这|下下|下)?(?:周|星期|礼拜)([一二三四五六日天1-7])$/;
const FULL_DATE_SEP_RE = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/;
const FULL_DATE_CN_RE = /^(\d{4})年(\d{1,2})月(\d{1,2})[日号]?$/;
const MONTH_DAY_CN_RE = /^(\d{1,2})月(\d{1,2})[日号]?$/;
const MONTH_DAY_SEP_RE = /^(\d{1,2})[/-](\d{1,2})$/;

const HASH_PREFIX = "[#＃]";
const PERIOD_GROUP = "(今早|今晚|明早|明晚|凌晨|清晨|早上|早晨|上午|中午|下午|傍晚|晚上)";
const COLON_TIME_RE = new RegExp(`^${PERIOD_GROUP}?([01]?\\d|2[0-3])[:：]([0-5]\\d)$`);
const CN_NUM_CHARS = "[零〇一二两三四五六七八九十]";
const CN_TIME_RE = new RegExp(
  `^${PERIOD_GROUP}?(\\d{1,2}|${CN_NUM_CHARS}{1,3})点(整|半|一刻|三刻|零?\\d{1,2}分?|${CN_NUM_CHARS}{1,3}分?)?$`,
);

const DURATION_EN_H_RE = /^(\d+(?:\.\d+)?)h$/i;
const DURATION_EN_M_RE = /^(\d+)m$/i;
const DURATION_CN_M_RE = new RegExp(`^(\\d+|${CN_NUM_CHARS}{1,3})分钟?$`);
const DURATION_CN_H_COMBO_RE = new RegExp(
  `^(\\d+(?:\\.\\d+)?|${CN_NUM_CHARS}{1,3})(?:个)?小时(?:(半)|(\\d+|${CN_NUM_CHARS}{1,3})分钟?)?$`,
);
const DURATION_CN_HALF_H_RE = new RegExp(`^(\\d+|${CN_NUM_CHARS}{1,3})个半小时$`);

const PRIORITY_P1_RE = new RegExp(`^(?:${HASH_PREFIX}?(?:P1|高优|紧急|重要))$`, "i");
const PRIORITY_P2_RE = new RegExp(`^(?:${HASH_PREFIX}?(?:P2|中优))$`, "i");
const PRIORITY_CLEAR_RE = new RegExp(`^(?:${HASH_PREFIX}?(?:P3|低优))$`, "i");
const FLEX_SINGLE_RE = new RegExp(`^(?:${HASH_PREFIX}?(?:全天|不限时))$`);

function normalizeWhitespace(text: string): string {
  return text.replace(/\s{2,}/g, " ").trim();
}

function stripTrailingTrigger(rawText: string, stripHash: boolean): string {
  const trimmedEnd = rawText.trimEnd();
  if (trimmedEnd.endsWith("/") || trimmedEnd.endsWith("、")) return trimmedEnd.slice(0, -1).trimEnd();
  if (stripHash && /(?:^|\s|[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef])[#＃]$/.test(trimmedEnd)) {
    return trimmedEnd.slice(0, -1).trimEnd();
  }
  return trimmedEnd;
}

function parseCnInteger(raw: string): number | null {
  if (/^\d+$/.test(raw)) {
    return Number.parseInt(raw, 10);
  }
  const s = raw.replace(/^零/, "");
  if (!s) return 0;
  if (s.length === 1) {
    if (s === "十") return 10;
    return CN_DIGIT_MAP[s] ?? null;
  }
  const tenIdx = s.indexOf("十");
  if (tenIdx !== -1) {
    const tensRaw = s.slice(0, tenIdx);
    const onesRaw = s.slice(tenIdx + 1);
    const tens = tensRaw ? CN_DIGIT_MAP[tensRaw] : 1;
    if (tens === undefined) return null;
    if (!onesRaw) return tens * 10;
    const ones = CN_DIGIT_MAP[onesRaw];
    if (ones === undefined) return null;
    return tens * 10 + ones;
  }
  return null;
}

function parseCnFloat(raw: string): number | null {
  if (/^\d+(?:\.\d+)?$/.test(raw)) {
    const n = Number.parseFloat(raw);
    return Number.isFinite(n) ? n : null;
  }
  return parseCnInteger(raw);
}

interface ParsedTimeToken {
  hour: number;
  minute: number;
  impliedDateOffset: number | null;
  impliedDatePrefix: string | null;
}

function applyPeriodToHour(period: string | undefined, hour: number): {
  hour: number;
  impliedDateOffset: number | null;
  impliedDatePrefix: string | null;
} | null {
  if (hour < 0 || hour > 23) return null;
  if (!period) return { hour, impliedDateOffset: null, impliedDatePrefix: null };

  let impliedDateOffset: number | null = null;
  let impliedDatePrefix: string | null = null;
  if (period === "今早" || period === "今晚") {
    impliedDateOffset = 0;
    impliedDatePrefix = "今天";
  } else if (period === "明早" || period === "明晚") {
    impliedDateOffset = 1;
    impliedDatePrefix = "明天";
  }

  if (period === "下午" || period === "傍晚" || period === "晚上" || period === "今晚" || period === "明晚") {
    if (hour >= 1 && hour <= 11) {
      return { hour: hour + 12, impliedDateOffset, impliedDatePrefix };
    }
    return { hour, impliedDateOffset, impliedDatePrefix };
  }
  if (period === "中午") {
    if (hour >= 1 && hour <= 2) {
      return { hour: hour + 12, impliedDateOffset, impliedDatePrefix };
    }
    return { hour, impliedDateOffset, impliedDatePrefix };
  }
  if (period === "凌晨") {
    if (hour === 12) return { hour: 0, impliedDateOffset, impliedDatePrefix };
    return { hour, impliedDateOffset, impliedDatePrefix };
  }
  // 上午 / 早上 / 早晨 / 清晨 / 今早 / 明早
  return { hour, impliedDateOffset, impliedDatePrefix };
}

function parseSingleTimeToken(tok: string): ParsedTimeToken | null {
  const colonMatch = COLON_TIME_RE.exec(tok);
  if (colonMatch) {
    const period = colonMatch[1];
    const rawHour = Number.parseInt(colonMatch[2], 10);
    const minute = Number.parseInt(colonMatch[3], 10);
    const adjusted = applyPeriodToHour(period, rawHour);
    if (!adjusted) return null;
    return {
      hour: adjusted.hour,
      minute,
      impliedDateOffset: adjusted.impliedDateOffset,
      impliedDatePrefix: adjusted.impliedDatePrefix,
    };
  }

  const cnMatch = CN_TIME_RE.exec(tok);
  if (cnMatch) {
    const period = cnMatch[1];
    const rawHour = parseCnInteger(cnMatch[2]);
    if (rawHour === null || rawHour < 0 || rawHour > 23) return null;
    const suffix = cnMatch[3] ?? "";
    let minute = 0;
    if (!suffix || suffix === "整") {
      minute = 0;
    } else if (suffix === "半") {
      minute = 30;
    } else if (suffix === "一刻") {
      minute = 15;
    } else if (suffix === "三刻") {
      minute = 45;
    } else {
      const cleaned = suffix.replace(/分$/, "");
      const parsedMin = parseCnInteger(cleaned);
      if (parsedMin === null || parsedMin < 0 || parsedMin > 59) return null;
      minute = parsedMin;
    }
    const adjusted = applyPeriodToHour(period, rawHour);
    if (!adjusted) return null;
    return {
      hour: adjusted.hour,
      minute,
      impliedDateOffset: adjusted.impliedDateOffset,
      impliedDatePrefix: adjusted.impliedDatePrefix,
    };
  }

  return null;
}

function parseSingleDurationMinutes(tok: string): number | null {
  if (tok === "半小时" || tok === "半个小时") return 30;
  if (tok === "一刻钟") return 15;

  const enH = DURATION_EN_H_RE.exec(tok);
  if (enH) {
    const hrs = Number.parseFloat(enH[1]);
    return Number.isFinite(hrs) && hrs > 0 ? hrs * 60 : null;
  }

  const enM = DURATION_EN_M_RE.exec(tok);
  if (enM) {
    const mins = Number.parseInt(enM[1], 10);
    return Number.isFinite(mins) && mins > 0 ? mins : null;
  }

  const cnHalfH = DURATION_CN_HALF_H_RE.exec(tok);
  if (cnHalfH) {
    const hrs = parseCnInteger(cnHalfH[1]);
    return hrs !== null && hrs > 0 ? hrs * 60 + 30 : null;
  }

  const cnHCombo = DURATION_CN_H_COMBO_RE.exec(tok);
  if (cnHCombo) {
    const hrs = parseCnFloat(cnHCombo[1]);
    if (hrs === null || hrs <= 0) return null;
    let extra = 0;
    if (cnHCombo[2] === "半") {
      extra = 30;
    } else if (cnHCombo[3]) {
      const mins = parseCnInteger(cnHCombo[3]);
      if (mins === null || mins < 0 || mins > 59) return null;
      extra = mins;
    }
    return hrs * 60 + extra;
  }

  const cnM = DURATION_CN_M_RE.exec(tok);
  if (cnM) {
    const mins = parseCnInteger(cnM[1]);
    return mins !== null && mins > 0 ? mins : null;
  }

  return null;
}

function parseSinglePriorityToken(tok: string): { matched: true; priority: Priority } | { matched: false } {
  if (PRIORITY_P1_RE.test(tok)) return { matched: true, priority: "P1" };
  if (PRIORITY_P2_RE.test(tok)) return { matched: true, priority: "P2" };
  if (PRIORITY_CLEAR_RE.test(tok)) return { matched: true, priority: "" };
  return { matched: false };
}

function formatYmd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function isValidYmd(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2199 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function shiftYmd(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return dateStr;
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return formatYmd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

function weekdayMon1(dateStr: string): number | null {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return null;
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return dow === 0 ? 7 : dow;
}

interface ParsedDateToken {
  token: string;
  targetDate: string | null;
  index: number;
  length: number;
}

function resolveMonthDay(month: number, day: number, todayDate?: string, defaultDate?: string): string | null | undefined {
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  if (!isValidYmd(2024, month, day)) return undefined;

  const refDate = todayDate ?? defaultDate;
  if (!refDate) return null;
  const refYear = Number(refDate.slice(0, 4));
  if (!Number.isFinite(refYear) || refYear < 1900) return null;

  for (let offset = 0; offset <= 4; offset++) {
    const year = refYear + offset;
    if (!isValidYmd(year, month, day)) continue;
    const candidate = formatYmd(year, month, day);
    if (!todayDate || candidate >= todayDate) {
      return candidate;
    }
  }
  return undefined;
}

function parseSingleDateToken(
  tok: string,
  todayDate?: string,
  defaultDate?: string,
): { matched: true; targetDate: string | null } | { matched: false } {
  if (Object.prototype.hasOwnProperty.call(RELATIVE_DATE_OFFSETS, tok)) {
    const offset = RELATIVE_DATE_OFFSETS[tok];
    return { matched: true, targetDate: todayDate ? shiftYmd(todayDate, offset) : null };
  }

  const wdMatch = WEEKDAY_TOKEN_RE.exec(tok);
  if (wdMatch) {
    const qualifier = wdMatch[1] ?? "";
    const targetDow = WEEKDAY_CHAR_MAP[wdMatch[2]];
    if (!targetDow) return { matched: false };
    if (!todayDate) return { matched: true, targetDate: null };
    const todayDow = weekdayMon1(todayDate);
    if (!todayDow) return { matched: true, targetDate: null };
    let delta: number;
    if (qualifier === "本" || qualifier === "这") {
      delta = targetDow - todayDow;
    } else if (qualifier === "下") {
      delta = targetDow - todayDow + 7;
    } else if (qualifier === "下下") {
      delta = targetDow - todayDow + 14;
    } else {
      delta = (targetDow - todayDow + 7) % 7;
    }
    return { matched: true, targetDate: shiftYmd(todayDate, delta) };
  }

  const fullMatch = FULL_DATE_SEP_RE.exec(tok) ?? FULL_DATE_CN_RE.exec(tok);
  if (fullMatch) {
    const y = Number(fullMatch[1]);
    const m = Number(fullMatch[2]);
    const d = Number(fullMatch[3]);
    if (!isValidYmd(y, m, d)) return { matched: false };
    return { matched: true, targetDate: formatYmd(y, m, d) };
  }

  const mdMatch = MONTH_DAY_CN_RE.exec(tok) ?? MONTH_DAY_SEP_RE.exec(tok);
  if (mdMatch) {
    const m = Number(mdMatch[1]);
    const d = Number(mdMatch[2]);
    const resolved = resolveMonthDay(m, d, todayDate, defaultDate);
    if (resolved === undefined) return { matched: false };
    return { matched: true, targetDate: resolved };
  }

  return { matched: false };
}

export function extractDateFromText(
  text: string,
  options?: QuickCaptureOptions,
): { datePrefix: string | null; targetDate: string | null; cleaned: string } {
  let found: ParsedDateToken | null = null;
  const tokenRe = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(text)) !== null) {
    const tok = m[0];
    if (tok.startsWith("#") || tok.startsWith("＃")) continue;
    const res = parseSingleDateToken(tok, options?.todayDate, options?.defaultDate);
    if (res.matched) {
      found = {
        token: tok,
        targetDate: res.targetDate,
        index: m.index,
        length: tok.length,
      };
      break;
    }
  }
  if (!found) {
    return { datePrefix: null, targetDate: null, cleaned: text };
  }
  const cleaned = normalizeWhitespace(`${text.slice(0, found.index)} ${text.slice(found.index + found.length)}`);
  return {
    datePrefix: found.token,
    targetDate: found.targetDate,
    cleaned,
  };
}

export function replaceQuickDatePrefix(rawText: string, token: string): string {
  const cleaned = rawText.endsWith("/") || rawText.endsWith("、") ? rawText.slice(0, -1).trimEnd() : rawText.trimStart();
  const rest = extractDateFromText(cleaned).cleaned;
  return rest ? `${token} ${rest}` : `${token} `;
}

export function toggleQuickDatePrefix(rawText: string, token: string): string {
  const cleaned = stripTrailingTrigger(rawText, false).trimStart();
  const extracted = extractDateFromText(cleaned);
  if (extracted.datePrefix === token) {
    return extracted.cleaned;
  }
  return replaceQuickDatePrefix(cleaned, token);
}

function splitTokens(text: string): string[] {
  return text.trim() ? text.trim().split(/\s+/) : [];
}

function formatDurationToken(mins: number): string {
  if (mins % 60 === 0) return `${mins / 60}h`;
  return `${mins}m`;
}

export function getActiveQuickDirectives(
  rawText: string,
  tags: Tag[],
): {
  datePrefix: string | null;
  timeToken: string | null;
  durationToken: string | null;
  isP1: boolean;
  isP2: boolean;
  isFlex: boolean;
  tagId: string;
} {
  const raw = rawText.trim();
  const { datePrefix, cleaned: withoutDate } = extractDateFromText(raw);
  const { tagId, cleaned: withoutTag } = extractTagFromText(withoutDate, tags);

  let timeToken: string | null = null;
  let durationToken: string | null = null;
  let priority: Priority = "";
  let isFlex = false;

  for (const tok of splitTokens(withoutTag)) {
    if (!timeToken) {
      const parsedTime = parseSingleTimeToken(tok);
      if (parsedTime) {
        timeToken = `${String(parsedTime.hour).padStart(2, "0")}:${String(parsedTime.minute).padStart(2, "0")}`;
        continue;
      }
    }
    if (!durationToken) {
      const dur = parseSingleDurationMinutes(tok);
      if (dur !== null) {
        durationToken = formatDurationToken(Math.round(dur));
        continue;
      }
    }
    const prio = parseSinglePriorityToken(tok);
    if (prio.matched) {
      if (prio.priority === "P1" || (!priority && prio.priority === "P2")) {
        priority = prio.priority;
      }
      continue;
    }
    if (FLEX_SINGLE_RE.test(tok)) {
      isFlex = true;
    }
  }

  return {
    datePrefix,
    timeToken,
    durationToken,
    isP1: priority === "P1",
    isP2: priority === "P2",
    isFlex,
    tagId,
  };
}

export function toggleQuickDirective(
  rawText: string,
  kind: QuickDirectiveKind,
  token: string,
  tags: Tag[],
): string {
  const cleanToken = token.trim();
  const base = stripTrailingTrigger(rawText, kind === "priority" || kind === "flex" || kind === "tag").trim();

  if (kind === "time") {
    const tokens = splitTokens(base);
    let current: string | null = null;
    const kept: string[] = [];
    for (const tok of tokens) {
      const parsed = parseSingleTimeToken(tok);
      if (parsed) {
        if (!current) {
          current = `${String(parsed.hour).padStart(2, "0")}:${String(parsed.minute).padStart(2, "0")}`;
        }
        continue;
      }
      kept.push(tok);
    }
    if (current === cleanToken) return kept.join(" ");
    const withoutFlex = kept.filter((tok) => !FLEX_SINGLE_RE.test(tok)).join(" ");
    return withoutFlex ? `${withoutFlex} ${cleanToken} ` : `${cleanToken} `;
  }

  if (kind === "duration") {
    const tokens = splitTokens(base);
    let currentMins: number | null = null;
    const kept: string[] = [];
    for (const tok of tokens) {
      const mins = parseSingleDurationMinutes(tok);
      if (mins !== null) {
        if (currentMins === null) currentMins = Math.round(mins);
        continue;
      }
      kept.push(tok);
    }
    const targetMins = parseSingleDurationMinutes(cleanToken);
    if (currentMins !== null && targetMins !== null && currentMins === Math.round(targetMins)) {
      return kept.join(" ");
    }
    const withoutFlex = kept.filter((tok) => !FLEX_SINGLE_RE.test(tok)).join(" ");
    return withoutFlex ? `${withoutFlex} ${cleanToken} ` : `${cleanToken} `;
  }

  if (kind === "priority") {
    const target = parseSinglePriorityToken(cleanToken);
    const tokens = splitTokens(base);
    let hasSame = false;
    const kept: string[] = [];
    for (const tok of tokens) {
      const parsed = parseSinglePriorityToken(tok);
      if (parsed.matched) {
        if (target.matched && parsed.priority === target.priority) hasSame = true;
        continue;
      }
      kept.push(tok);
    }
    if (hasSame) return kept.join(" ");
    const stripped = kept.join(" ");
    return stripped ? `${stripped} ${cleanToken} ` : `${cleanToken} `;
  }

  if (kind === "flex") {
    const tokens = splitTokens(base);
    const hasFlex = tokens.some((tok) => FLEX_SINGLE_RE.test(tok));
    const kept = tokens.filter((tok) => !FLEX_SINGLE_RE.test(tok));
    if (hasFlex) return kept.join(" ");
    const withoutTimeAndDur = kept
      .filter((tok) => !parseSingleTimeToken(tok) && parseSingleDurationMinutes(tok) === null)
      .join(" ");
    return withoutTimeAndDur ? `${withoutTimeAndDur} ${cleanToken} ` : `${cleanToken} `;
  }

  // tag: mutually exclusive single tag (matches #子标签 or #父标签/子标签)
  const existing = extractTagFromText(base, tags);
  const existingTag = existing.tagId ? tags.find((tg) => tg.id === existing.tagId) : null;
  const stripped = existing.cleaned;
  const targetName = cleanToken.replace(/^[#＃]/, "");
  const existingParent = existingTag ? getParentTag(tags, existingTag) : null;
  if (
    existingTag &&
    (existingTag.name === targetName ||
      (existingParent &&
        (`${existingParent.name}/${existingTag.name}` === targetName ||
          `${existingParent.name}／${existingTag.name}` === targetName)))
  ) {
    return stripped;
  }
  return stripped ? `${stripped} ${cleanToken} ` : `${cleanToken} `;
}

const HASH_BOUNDARY_RE_PREFIX = "(^|\\s|[\\u4e00-\\u9fff\\u3000-\\u303f\\uff00-\\uffef])";

function extractNamedHashEntity<T extends { id: string; name: string }>(
  text: string,
  items: T[],
): { id: string; name: string; matchedToken: string | null; cleaned: string } {
  let match: { index: number; token: string; id: string; name: string } | undefined;
  for (const item of items) {
    const escapedName = item.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const found = new RegExp(`${HASH_BOUNDARY_RE_PREFIX}([#＃]${escapedName})(?=\\s|$)`).exec(text);
    if (!found) continue;
    const index = found.index + found[1].length;
    const token = found[2];
    if (!match || index < match.index || (index === match.index && token.length > match.token.length)) {
      match = { index, token, id: item.id, name: item.name };
    }
  }
  if (!match) return { id: "", name: "", matchedToken: null, cleaned: text };
  const { index, token, id, name } = match;
  return {
    id,
    name,
    matchedToken: token,
    // Remove just the separator next to the token. Markdown whitespace elsewhere is meaningful.
    cleaned: text.slice(0, index).replace(/[ \t]$/, "") + text.slice(index + token.length),
  };
}

export function extractTagFromText(text: string, tags: Tag[]): { tagId: string; cleaned: string } {
  const candidates: { id: string; name: string }[] = [];
  for (const tg of tags) {
    candidates.push({ id: tg.id, name: tg.name });
    const parent = getParentTag(tags, tg);
    if (parent) {
      candidates.push({ id: tg.id, name: `${parent.name}/${tg.name}` });
      candidates.push({ id: tg.id, name: `${parent.name}／${tg.name}` });
    }
  }
  const res = extractNamedHashEntity(text, candidates);
  return { tagId: res.id, cleaned: res.matchedToken ? res.cleaned.replace(/\s{2,}/g, " ").trim() : text };
}

export function parseQuickCapture(
  rawInput: string,
  tags: Tag[],
  defaultDuration = 0,
  snapStep = 15,
  options?: QuickCaptureOptions,
): ParsedQuickCapture {
  const raw = rawInput.trim();
  const { datePrefix: explicitDatePrefix, targetDate: explicitTargetDate, cleaned: withoutDate } =
    extractDateFromText(raw, options);
  const { tagId, cleaned: withoutTag } = extractTagFromText(withoutDate, tags);

  const tokens = splitTokens(withoutTag);
  let parsedTime: ParsedTimeToken | null = null;
  let parsedDurationMins: number | null = null;
  let priority: Priority = "";
  let isFlex = false;
  const titleTokens: string[] = [];

  for (const tok of tokens) {
    const maybeTime = parseSingleTimeToken(tok);
    if (maybeTime) {
      if (!parsedTime) parsedTime = maybeTime;
      continue;
    }

    const maybeDur = parseSingleDurationMinutes(tok);
    if (maybeDur !== null) {
      if (parsedDurationMins === null) parsedDurationMins = maybeDur;
      continue;
    }

    const maybePrio = parseSinglePriorityToken(tok);
    if (maybePrio.matched) {
      if (maybePrio.priority === "P1") {
        priority = "P1";
      } else if (maybePrio.priority === "P2" && priority !== "P1") {
        priority = "P2";
      }
      continue;
    }

    if (FLEX_SINGLE_RE.test(tok)) {
      isFlex = true;
      continue;
    }

    titleTokens.push(tok);
  }

  const isAllDayDefault = defaultDuration === 0;
  let duration = defaultDuration > 0 ? defaultDuration : 60;
  if (parsedDurationMins !== null) {
    duration = Math.max(15, Math.min(24 * 60, Math.round(parsedDurationMins / snapStep) * snapStep));
  }

  const strippedTitle = titleTokens.join(" ").trim();
  const hasTitle = strippedTitle.length > 0;
  const title = hasTitle ? strippedTitle : "新建事项";

  let datePrefix = explicitDatePrefix;
  let targetDate = explicitDatePrefix
    ? explicitTargetDate
    : (options?.defaultDate ?? options?.todayDate ?? null);

  if (!explicitDatePrefix && parsedTime && parsedTime.impliedDateOffset !== null) {
    datePrefix = parsedTime.impliedDatePrefix;
    if (options?.todayDate) {
      targetDate = shiftYmd(options.todayDate, parsedTime.impliedDateOffset);
    }
  }

  let mode: ScheduleMode = "pool";
  let startMin = 17 * 60;
  if (parsedTime) {
    mode = "timeline";
    startMin = Math.min(24 * 60 - 15, parsedTime.hour * 60 + Math.round(parsedTime.minute / snapStep) * snapStep);
  } else if (datePrefix || isFlex || (isAllDayDefault && parsedDurationMins === null)) {
    mode = "flex";
  }

  return {
    title,
    hasTitle,
    mode,
    startMin,
    duration,
    priority,
    tagId,
    datePrefix,
    targetDate,
    hasExplicitTime: Boolean(parsedTime),
    hasExplicitDuration: parsedDurationMins !== null,
    isFlex,
  };
}

function extractFirstLineTitle(content: string): string {
  const firstLine = content
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) =>
      line
        .replace(/^#+\s*/, "")
        .replace(/^[-*]\s+\[[ xX]\]\s*/, "")
        .replace(/^[-*]\s+/, "")
        .replace(/^\d+\.\s+/, "")
        .replace(/^>\s*/, "")
        .trim(),
    )
    .find(Boolean);
  return firstLine || "未命名便签";
}

const NOTE_LEADING_RELATIVE_DATE_RE =
  /^(?:(?:[#>*\-]+\s+|\d+\.\s+))?(大后天|今天|今日|明天|明日|后天|今早|今晚|明早|明晚)/;
const NOTE_RELATIVE_OFFSETS: Record<string, number> = {
  今天: 0,
  今日: 0,
  今早: 0,
  今晚: 0,
  明天: 1,
  明日: 1,
  明早: 1,
  明晚: 1,
  后天: 2,
  大后天: 3,
};

function extractNoteDateFromText(
  text: string,
  options?: QuickCaptureOptions,
): { datePrefix: string | null; linkedDate: string | null } {
  const firstLine = text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean);
  if (!firstLine) return { datePrefix: null, linkedDate: null };

  const tokenized = extractDateFromText(firstLine, options);
  if (tokenized.datePrefix) {
    return { datePrefix: tokenized.datePrefix, linkedDate: tokenized.targetDate };
  }

  const leading = NOTE_LEADING_RELATIVE_DATE_RE.exec(firstLine);
  if (leading) {
    const token = leading[1];
    const offset = NOTE_RELATIVE_OFFSETS[token];
    const normalizedPrefix =
      token === "今早" || token === "今晚"
        ? "今天"
        : token === "明早" || token === "明晚"
          ? "明天"
          : token;
    return {
      datePrefix: normalizedPrefix,
      linkedDate: options?.todayDate ? shiftYmd(options.todayDate, offset) : null,
    };
  }

  return { datePrefix: null, linkedDate: null };
}

export function parseQuickNoteCapture(
  rawInput: string,
  noteGroups: NoteGroup[],
  options?: QuickCaptureOptions,
): ParsedQuickNoteCapture {
  const raw = rawInput.trim();
  const { id, name, matchedToken, cleaned } = extractNamedHashEntity(raw, noteGroups);
  const content = cleaned.trim();
  const hasContent = content.length > 0;
  const { datePrefix, linkedDate } = hasContent
    ? extractNoteDateFromText(content, options)
    : { datePrefix: null, linkedDate: null };
  return {
    content,
    displayTitle: hasContent ? extractFirstLineTitle(content) : "未命名便签",
    hasContent,
    groupId: id,
    groupName: name,
    matchedGroupToken: matchedToken,
    datePrefix,
    linkedDate,
  };
}

export interface QuickAutocompleteOptions {
  /** Whether a note group is already selected outside the raw text (e.g. TopQuickCapture picker). */
  hasGroup?: boolean;
}

export function getQuickCaptureAutocomplete(
  text: string,
  caret: number,
  mode: QuickCaptureMode,
  tags: Tag[],
  noteGroups: NoteGroup[],
  options?: QuickAutocompleteOptions,
): QuickAutocompleteMatch | null {
  const safeCaret = Math.max(0, Math.min(caret, text.length));
  const before = text.slice(0, safeCaret);
  const match = /(?:^|\s|[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef])([#＃])([^\s#＃]*)$/.exec(before);
  if (!match) return null;

  const triggerStart = safeCaret - match[1].length - match[2].length;
  const query = match[2].trim().toLowerCase();
  const outsideText = `${text.slice(0, triggerStart)} ${text.slice(safeCaret)}`;

  let candidates: QuickAutocompleteItem[] = [];
  if (mode === "task") {
    const outsideDate = extractDateFromText(outsideText);
    const outsideTag = extractTagFromText(outsideDate.cleaned, tags);
    const outsideTokens = splitTokens(outsideTag.cleaned);

    const hasTag = Boolean(outsideTag.tagId);
    const hasPriority = outsideTokens.some((tok) => parseSinglePriorityToken(tok).matched);
    const hasScheduleMode =
      Boolean(outsideDate.datePrefix) ||
      outsideTokens.some(
        (tok) =>
          FLEX_SINGLE_RE.test(tok) ||
          parseSingleTimeToken(tok) !== null ||
          parseSingleDurationMinutes(tok) !== null,
      );

    if (!hasPriority) {
      candidates.push(
        {
          id: "prio-p1",
          category: "priority",
          label: "P1 · 高优",
          hint: "高优 / 紧急",
          token: "#P1",
          badge: "P1",
          badgeTone: "p1",
          keywords: ["p1", "高优", "紧急", "重要", "高", "优先级", "prio"],
        },
        {
          id: "prio-p2",
          category: "priority",
          label: "P2 · 中优",
          hint: "中优",
          token: "#P2",
          badge: "P2",
          badgeTone: "p2",
          keywords: ["p2", "中优", "中", "优先级", "prio"],
        },
      );
    }
    if (!hasScheduleMode) {
      candidates.push({
        id: "mode-flex",
        category: "mode",
        label: "全天 · 不限时",
        hint: "不占时间轴",
        token: "#全天",
        badge: "全天",
        badgeTone: "accent",
        keywords: ["全天", "不限时", "flex", "allday"],
      });
    }
    if (!hasTag) {
      const orderedTags = orderTagsHierarchically(tags);
      candidates.push(
        ...orderedTags.map<QuickAutocompleteItem>((tg) => {
          const parent = getParentTag(tags, tg);
          const effectiveColor = parent ? parent.color : tg.color;
          return {
            id: `tag:${tg.id}`,
            category: "tag",
            label: parent ? `${parent.name} / ${tg.name}` : tg.name,
            hint: parent ? "二级标签" : "标签",
            token: `#${tg.name}`,
            dotColor: TAG_COLOR_CSS_MAP[effectiveColor] ?? TAG_COLOR_CSS_MAP.blue,
            keywords: parent
              ? [
                  tg.name.toLowerCase(),
                  parent.name.toLowerCase(),
                  `${parent.name}/${tg.name}`.toLowerCase(),
                  "标签",
                  "二级标签",
                  "tag",
                ]
              : [tg.name.toLowerCase(), "标签", "tag"],
          };
        }),
      );
    }
  } else {
    const outsideGroup = parseQuickNoteCapture(outsideText, noteGroups);
    const hasGroup = Boolean(options?.hasGroup || outsideGroup.groupId);
    if (!hasGroup) {
      candidates = noteGroups.map<QuickAutocompleteItem>((g) => ({
        id: `group:${g.id}`,
        category: "group",
        label: g.name,
        hint: "便签分组",
        token: `#${g.name}`,
        badge: "分组",
        badgeTone: "neutral",
        keywords: [g.name.toLowerCase(), "分组", "便签", "笔记本", "group"],
      }));
    }
  }

  if (candidates.length === 0) return null;

  const items = query
    ? candidates.filter(
        (item) =>
          item.label.toLowerCase().includes(query) ||
          item.token.toLowerCase().includes(query) ||
          item.keywords.some((k) => k.includes(query)),
      )
    : candidates;

  if (items.length === 0) return null;

  const rawQuery = match[2];
  const atTokenEnd = safeCaret === text.length || /\s/.test(text[safeCaret]);
  if (atTokenEnd && items.length === 1) {
    const only = items[0];
    const normalizedInput = `#${rawQuery}`;
    const alreadyExact =
      only.category === "priority"
        ? only.token.toLowerCase() === normalizedInput.toLowerCase()
        : only.token === normalizedInput;
    if (alreadyExact) return null;
  }

  return {
    triggerStart,
    triggerEnd: safeCaret,
    query,
    items,
  };
}

export function applyQuickAutocomplete(
  text: string,
  triggerStart: number,
  triggerEnd: number,
  item: QuickAutocompleteItem,
): { value: string; nextCaret: number } {
  const before = text.slice(0, triggerStart);
  const after = text.slice(triggerEnd);
  const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
  const needsSpace = after.length === 0 || !/^\s/.test(after);
  const insertion = `${needsLeadingSpace ? " " : ""}${item.token}${needsSpace ? " " : ""}`;
  return {
    value: `${before}${insertion}${after}`,
    nextCaret: before.length + insertion.length,
  };
}
