import type { Priority, ScheduleMode, Tag } from "../types/timeviewer";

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

export type QuickDirectiveKind = "time" | "duration" | "priority" | "flex" | "tag";

const WEEKDAY_TOKEN_RE = /^(本|这|下下|下)?(?:周|星期|礼拜)([一二三四五六日天1-7])$/;
const FULL_DATE_SEP_RE = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/;
const FULL_DATE_CN_RE = /^(\d{4})年(\d{1,2})月(\d{1,2})[日号]?$/;
const MONTH_DAY_CN_RE = /^(\d{1,2})月(\d{1,2})[日号]?$/;
const MONTH_DAY_SEP_RE = /^(\d{1,2})[/-](\d{1,2})$/;

const TIME_TOKEN_RE = /(?:^|\s)([01]?\d|2[0-3])[:：]([0-5]\d)(?=\s|$)/;
const TIME_TOKEN_GLOBAL_RE = /(?:^|\s)(?:[01]?\d|2[0-3])[:：][0-5]\d(?=\s|$)/g;
const DURATION_H_RE = /(?:^|\s)(\d+(?:\.\d+)?)\s*h(?=\s|$)/i;
const DURATION_M_RE = /(?:^|\s)(\d+)\s*m(?=\s|$)/i;
const DURATION_GLOBAL_RE = /(?:^|\s)(?:\d+(?:\.\d+)?\s*h|\d+\s*m)(?=\s|$)/gi;
const PRIORITY_GLOBAL_RE = /(?:^|\s)#P[123](?=\s|$)/gi;
const FLEX_TOKEN_RE = /(?:^|\s)#(?:全天|不限时)(?=\s|$)/;
const FLEX_GLOBAL_RE = /(?:^|\s)#(?:全天|不限时)(?=\s|$)/g;

function normalizeWhitespace(text: string): string {
  return text.replace(/\s{2,}/g, " ").trim();
}

function stripTrailingTrigger(rawText: string, stripHash: boolean): string {
  const trimmedEnd = rawText.trimEnd();
  if (trimmedEnd.endsWith("/")) return trimmedEnd.slice(0, -1).trimEnd();
  if (stripHash && /(?:^|\s)#$/.test(trimmedEnd)) return trimmedEnd.slice(0, -1).trimEnd();
  return trimmedEnd;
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
  // Reject impossible month/day combinations regardless of year (e.g. 2/30, 4/31).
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
    if (tok.startsWith("#")) continue;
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
  const cleaned = rawText.endsWith("/") ? rawText.slice(0, -1).trimEnd() : rawText.trimStart();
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

export function getActiveQuickDirectives(
  rawText: string,
  tags: Tag[],
): {
  datePrefix: string | null;
  timeToken: string | null;
  durationToken: string | null;
  isP1: boolean;
  isFlex: boolean;
  tagId: string;
} {
  const raw = rawText.trim();
  const { datePrefix, cleaned: withoutDate } = extractDateFromText(raw);
  const timeMatch = TIME_TOKEN_RE.exec(withoutDate);
  const timeToken = timeMatch ? `${timeMatch[1].padStart(2, "0")}:${timeMatch[2]}` : null;
  const durH = withoutDate.match(DURATION_H_RE);
  const durM = withoutDate.match(DURATION_M_RE);
  const durationToken = durH ? `${durH[1]}h`.toLowerCase() : durM ? `${durM[1]}m`.toLowerCase() : null;
  const isP1 = /(?:^|\s)#P1(?=\s|$)/i.test(withoutDate);
  const isFlex = FLEX_TOKEN_RE.test(withoutDate);
  const { tagId } = extractTagFromText(withoutDate, tags);
  return { datePrefix, timeToken, durationToken, isP1, isFlex, tagId };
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
    const timeMatch = TIME_TOKEN_RE.exec(base);
    const current = timeMatch ? `${timeMatch[1].padStart(2, "0")}:${timeMatch[2]}` : null;
    const stripped = normalizeWhitespace(base.replace(TIME_TOKEN_GLOBAL_RE, " "));
    if (current === cleanToken) return stripped;
    const withoutFlex = normalizeWhitespace(stripped.replace(FLEX_GLOBAL_RE, " "));
    return withoutFlex ? `${withoutFlex} ${cleanToken} ` : `${cleanToken} `;
  }

  if (kind === "duration") {
    const durH = base.match(DURATION_H_RE);
    const durM = base.match(DURATION_M_RE);
    const current = durH ? `${durH[1]}h`.toLowerCase() : durM ? `${durM[1]}m`.toLowerCase() : null;
    const stripped = normalizeWhitespace(base.replace(DURATION_GLOBAL_RE, " "));
    if (current === cleanToken.toLowerCase()) return stripped;
    const withoutFlex = normalizeWhitespace(stripped.replace(FLEX_GLOBAL_RE, " "));
    return withoutFlex ? `${withoutFlex} ${cleanToken} ` : `${cleanToken} `;
  }

  if (kind === "priority") {
    const isSame = new RegExp(`(?:^|\\s)${cleanToken.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=\\s|$)`, "i").test(base);
    const stripped = normalizeWhitespace(base.replace(PRIORITY_GLOBAL_RE, " "));
    if (isSame) return stripped;
    return stripped ? `${stripped} ${cleanToken} ` : `${cleanToken} `;
  }

  if (kind === "flex") {
    const isSame = FLEX_TOKEN_RE.test(base);
    const stripped = normalizeWhitespace(base.replace(FLEX_GLOBAL_RE, " "));
    if (isSame) return stripped;
    const withoutTimeAndDur = normalizeWhitespace(
      stripped.replace(TIME_TOKEN_GLOBAL_RE, " ").replace(DURATION_GLOBAL_RE, " "),
    );
    return withoutTimeAndDur ? `${withoutTimeAndDur} ${cleanToken} ` : `${cleanToken} `;
  }

  // tag: mutually exclusive single tag
  const existing = extractTagFromText(base, tags);
  const existingTag = existing.tagId ? tags.find((tg) => tg.id === existing.tagId) : null;
  const stripped = existing.cleaned;
  if (existingTag && `#${existingTag.name}` === cleanToken) {
    return stripped;
  }
  return stripped ? `${stripped} ${cleanToken} ` : `${cleanToken} `;
}

export function extractTagFromText(text: string, tags: Tag[]): { tagId: string; cleaned: string } {
  // Quick-entry tokens are whitespace-delimited, just like times and durations.
  let match: { index: number; token: string; id: string } | undefined;
  for (const tag of tags) {
    const token = `#${tag.name}`;
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const found = new RegExp(`(^|\\s)${escaped}(?=\\s|$)`).exec(text);
    if (!found) continue;
    const index = found.index + found[1].length;
    if (!match || index < match.index || (index === match.index && token.length > match.token.length)) {
      match = { index, token, id: tag.id };
    }
  }
  if (!match) return { tagId: "", cleaned: text };
  const { index, token, id } = match;
  return { tagId: id, cleaned: `${text.slice(0, index)}${text.slice(index + token.length)}`.replace(/\s{2,}/g, " ").trim() };
}

export function parseQuickCapture(
  rawInput: string,
  tags: Tag[],
  defaultDuration = 0,
  snapStep = 15,
  options?: QuickCaptureOptions,
): ParsedQuickCapture {
  const raw = rawInput.trim();
  const { datePrefix, targetDate: parsedDate, cleaned: withoutDate } = extractDateFromText(raw, options);

  const timeMatch = TIME_TOKEN_RE.exec(withoutDate);
  const durH = withoutDate.match(/(?:^|\s)(\d+(?:\.\d+)?)\s*h(?=\s|$)/i);
  const durM = withoutDate.match(/(?:^|\s)(\d+)\s*m(?=\s|$)/i);
  const isP1 = /#P1(?=\s|$)/i.test(withoutDate);
  const isP2 = !isP1 && /#P2(?=\s|$)/i.test(withoutDate);
  const isFlex = /#(?:全天|不限时)(?=\s|$)/.test(withoutDate);
  const { tagId, cleaned } = extractTagFromText(withoutDate, tags);

  const isAllDayDefault = defaultDuration === 0;
  let duration = defaultDuration > 0 ? defaultDuration : 60;
  if (durH) {
    duration = Math.max(15, Math.min(24 * 60, Math.round((parseFloat(durH[1]) * 60) / snapStep) * snapStep));
  } else if (durM) {
    duration = Math.max(15, Math.min(24 * 60, Math.round(parseInt(durM[1], 10) / snapStep) * snapStep));
  }

  const strippedTitle = cleaned
    .replace(TIME_TOKEN_GLOBAL_RE, " ")
    .replace(/(?:^|\s)\d+(?:\.\d+)?\s*h(?=\s|$)/gi, " ")
    .replace(/(?:^|\s)\d+\s*m(?=\s|$)/gi, " ")
    .replace(/#P[123](?=\s|$)/gi, " ")
    .replace(/#(?:全天|不限时)(?=\s|$)/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();

  const hasTitle = strippedTitle.length > 0;
  const title = hasTitle ? strippedTitle : "新建事项";

  let mode: ScheduleMode = "pool";
  let startMin = 17 * 60;
  if (timeMatch) {
    mode = "timeline";
    const h = parseInt(timeMatch[1], 10);
    const m = parseInt(timeMatch[2], 10);
    startMin = Math.min(24 * 60 - 15, h * 60 + Math.round(m / snapStep) * snapStep);
  } else if (datePrefix || isFlex || (isAllDayDefault && !durH && !durM)) {
    mode = "flex";
  }

  const targetDate = datePrefix
    ? parsedDate
    : (options?.defaultDate ?? options?.todayDate ?? null);

  return {
    title,
    hasTitle,
    mode,
    startMin,
    duration,
    priority: isP1 ? "P1" : isP2 ? "P2" : "",
    tagId,
    datePrefix,
    targetDate,
    hasExplicitTime: Boolean(timeMatch),
  };
}
