import test from "node:test";
import assert from "node:assert/strict";
import {
  extractDateFromText,
  extractTagFromText,
  getActiveQuickDirectives,
  parseQuickCapture,
  replaceQuickDatePrefix,
  toggleQuickDatePrefix,
  toggleQuickDirective,
} from "./quickCapture.ts";
import {
  DEFAULT_NEW_TASK_SHORTCUT,
  eventToNewTaskShortcut,
  isReservedShortcutChord,
  matchesNewTaskShortcut,
  normalizeNewTaskShortcut,
  shortcutsEqual,
  validateNewTaskShortcut,
} from "./newTaskShortcut.ts";
import {
  computeEdgeAutoScrollDelta,
  computeTimelineDragGeometry,
  findAvailableSlot,
  layoutOverlappingItems,
} from "./timelineLayout.ts";
import { layoutWeekMultiDayBars } from "./monthSpanLayout.ts";
import { filterPoolTasks } from "./poolFilter.ts";
import { buildMiniCalDotMap } from "./miniCalDots.ts";
import { formatTrashRetentionCountdown } from "./trashRetention.ts";
import { getMaxVisibleSubtasks, selectSubtaskWindow } from "./timelineSubtasks.ts";
import { formatUpcomingWhen, selectUpcomingTasks } from "./floatingUpcoming.ts";
import { buildFloatingOccurrenceRanges, mergeFloatingOccurrences } from "./floatingOccurrenceRanges.ts";
import {
  nextFloatingTheme,
  normalizeFloatingTheme,
  normalizeThemeMode,
  normalizeThemeStyle,
  THEME_STYLE_LABELS,
  nextThemeMode,
  resolveFloatingTheme,
  resolveThemeMode,
} from "./theme.ts";
import { DEFAULT_FLOATING_STATE, getTagColorLabel, parseSettingsMap } from "../types/timeviewer.ts";
import {
  findConflictingSubtaskSchedules,
  formatSubtaskCompletionMeta,
  subtaskCompletionLabel,
} from "./subtaskSchedule.ts";

const sampleTags = [
  { id: "work", name: "工作", color: "blue" },
  { id: "focus", name: "专注项目", color: "indigo" },
  { id: "study", name: "学习", color: "emerald" },
];

test("parseQuickCapture parses time, duration, priority and colored tag", () => {
  const res = parseQuickCapture("17:00 产品评审 45m #工作 #P1", sampleTags, 60, 15);
  assert.equal(res.title, "产品评审");
  assert.equal(res.mode, "timeline");
  assert.equal(res.startMin, 17 * 60);
  assert.equal(res.duration, 45);
  assert.equal(res.priority, "P1");
  assert.equal(res.tagId, "work");
});

test("parseQuickCapture defaults untimed tasks to pool and #不限时 to flex", () => {
  const pool = parseQuickCapture("阅读设计文档 1.5h #学习", sampleTags, 60, 15);
  assert.equal(pool.mode, "pool");
  assert.equal(pool.duration, 90);
  assert.equal(pool.tagId, "study");

  const flex = parseQuickCapture("整理季度材料 #不限时 #P2", sampleTags, 60, 15);
  assert.equal(flex.mode, "flex");
  assert.equal(flex.priority, "P2");
  assert.equal(flex.title, "整理季度材料");

  const allDayDefault = parseQuickCapture("整理周报 #工作", sampleTags, 0, 15);
  assert.equal(allDayDefault.mode, "flex");
  assert.equal(allDayDefault.duration, 60);
  assert.equal(allDayDefault.tagId, "work");

  const allDayTimed = parseQuickCapture("16:30 评审", sampleTags, 0, 15);
  assert.equal(allDayTimed.mode, "timeline");
  assert.equal(allDayTimed.startMin, 16 * 60 + 30);
  assert.equal(allDayTimed.duration, 60);

  const allDayExplicitDur = parseQuickCapture("阅读设计文档 45m", sampleTags, 0, 15);
  assert.equal(allDayExplicitDur.mode, "pool");
  assert.equal(allDayExplicitDur.duration, 45);
});

test("quick entry removes only a complete registered tag", () => {
  const short = { id: "work", name: "work", color: "blue" };
  const long = { id: "shop", name: "workshop", color: "rose" };
  assert.deepEqual(extractTagFromText("send #workshop", [short]), { tagId: "", cleaned: "send #workshop" });
  assert.deepEqual(extractTagFromText("send #workshop", [short, long]), { tagId: "shop", cleaned: "send" });
  assert.deepEqual(extractTagFromText("send issue#work", [short]), { tagId: "", cleaned: "send issue#work" });
  assert.deepEqual(extractTagFromText("send #C++", [{...short, name: "C++"}]), { tagId: "work", cleaned: "send" });
  assert.equal(parseQuickCapture("send #工作坊", sampleTags).title, "send #工作坊");
});

test("parseQuickCapture resolves leading relative dates from Beijing today independently of selectedDate", () => {
  const opts = { todayDate: "2026-12-10", defaultDate: "2026-12-15" };

  const tomorrowTimed = parseQuickCapture("明天 14:30 评审方案 45m #工作 #P2", sampleTags, 0, 15, opts);
  assert.equal(tomorrowTimed.datePrefix, "明天");
  assert.equal(tomorrowTimed.targetDate, "2026-12-11");
  assert.equal(tomorrowTimed.mode, "timeline");
  assert.equal(tomorrowTimed.startMin, 14 * 60 + 30);
  assert.equal(tomorrowTimed.duration, 45);
  assert.equal(tomorrowTimed.title, "评审方案");
  assert.equal(tomorrowTimed.tagId, "work");
  assert.equal(tomorrowTimed.priority, "P2");

  const dayAfterFlex = parseQuickCapture("后天 整理周报 30m", sampleTags, 60, 15, opts);
  assert.equal(dayAfterFlex.datePrefix, "后天");
  assert.equal(dayAfterFlex.targetDate, "2026-12-12");
  assert.equal(dayAfterFlex.mode, "flex");
  assert.equal(dayAfterFlex.title, "整理周报");

  const noPrefix = parseQuickCapture("16:00 代码评审", sampleTags, 0, 15, opts);
  assert.equal(noPrefix.datePrefix, null);
  assert.equal(noPrefix.targetDate, "2026-12-15");
  assert.equal(noPrefix.mode, "timeline");

  // Non-delimited leading words and invalid clock tokens remain part of the title
  const naturalSentence = parseQuickCapture("明天的项目复盘 25:99", sampleTags, 0, 15, opts);
  assert.equal(naturalSentence.datePrefix, null);
  assert.equal(naturalSentence.targetDate, "2026-12-15");
  assert.equal(naturalSentence.mode, "flex");
  assert.equal(naturalSentence.title, "明天的项目复盘 25:99");

  assert.equal(replaceQuickDatePrefix("今天 14:30 评审", "明天"), "明天 14:30 评审");
  assert.equal(replaceQuickDatePrefix("评审方案/", "后天"), "后天 评审方案");
});

test("quick-capture directive toggles replace sibling chips, toggle off active chips, and strip / or # triggers", () => {
  assert.equal(toggleQuickDatePrefix("今天 14:30 评审", "今天"), "14:30 评审");
  assert.equal(toggleQuickDatePrefix("今天 14:30 评审", "明天"), "明天 14:30 评审");
  assert.equal(toggleQuickDatePrefix("明天 ", "明天"), "");
  assert.equal(toggleQuickDatePrefix("评审方案 /", "后天"), "后天 评审方案");

  assert.equal(toggleQuickDirective("Dynamic time /", "time", "09:15", sampleTags).trim(), "Dynamic time 09:15");
  assert.equal(toggleQuickDirective("明天 09:15 评审", "time", "09:15", sampleTags), "明天 评审");
  assert.equal(toggleQuickDirective("明天 09:15 #全天 评审", "time", "10:30", sampleTags).trim(), "明天 评审 10:30");
  assert.equal(toggleQuickDirective("明天 10:30 45m 评审", "flex", "#全天", sampleTags).trim(), "明天 评审 #全天");
  assert.equal(toggleQuickDirective("明天 评审 #全天", "duration", "45m", sampleTags).trim(), "明天 评审 45m");
  assert.equal(toggleQuickDirective("明天 评审 #全天", "flex", "#全天", sampleTags), "明天 评审");

  assert.equal(toggleQuickDirective("评审 45m", "duration", "1h", sampleTags).trim(), "评审 1h");
  assert.equal(toggleQuickDirective("评审 1h", "duration", "1h", sampleTags), "评审");

  assert.equal(toggleQuickDirective("写周报 #", "priority", "#P1", sampleTags).trim(), "写周报 #P1");
  assert.equal(toggleQuickDirective("写周报 #P1", "priority", "#P1", sampleTags), "写周报");

  assert.equal(toggleQuickDirective("写周报 #", "tag", "#工作", sampleTags).trim(), "写周报 #工作");
  assert.equal(toggleQuickDirective("写周报 #工作", "tag", "#学习", sampleTags).trim(), "写周报 #学习");
  assert.equal(toggleQuickDirective("写周报 #学习", "tag", "#学习", sampleTags), "写周报");

  const active = getActiveQuickDirectives("明天 10:30 45m #P1 #工作 联调", sampleTags);
  assert.deepEqual(active, {
    datePrefix: "明天",
    timeToken: "10:30",
    durationToken: "45m",
    isP1: true,
    isP2: false,
    isFlex: false,
    tagId: "work",
  });
});

test("newTaskShortcut validates, normalizes, blocks reserved/floating conflicts, and matches keyboard events", () => {
  assert.equal(DEFAULT_NEW_TASK_SHORTCUT, "Ctrl+N");
  assert.equal(normalizeNewTaskShortcut(undefined), "Ctrl+N");
  assert.equal(normalizeNewTaskShortcut(""), "");
  assert.equal(normalizeNewTaskShortcut("shift+ctrl+n"), "Ctrl+Shift+N");
  assert.equal(normalizeNewTaskShortcut("Ctrl+S"), "Ctrl+N");

  assert.equal(validateNewTaskShortcut("Ctrl+Shift+N", "Ctrl+Alt+D").ok, true);
  assert.equal(validateNewTaskShortcut("Ctrl+Space", "Ctrl+Alt+D").ok, true);
  assert.equal(validateNewTaskShortcut("Alt+Enter", "Ctrl+Alt+D").ok, true);
  assert.equal(validateNewTaskShortcut("Ctrl+C", "Ctrl+Alt+D").ok, false);
  assert.equal(validateNewTaskShortcut("Ctrl+Z", "Ctrl+Alt+D").ok, false);
  assert.equal(validateNewTaskShortcut("Alt+F4", "Ctrl+Alt+D").ok, false);
  assert.equal(validateNewTaskShortcut("Alt+Tab", "Ctrl+Alt+D").ok, false);
  assert.equal(validateNewTaskShortcut("Shift+N", "Ctrl+Alt+D").ok, false);
  assert.equal(validateNewTaskShortcut("Ctrl+Alt+D", "Ctrl+Alt+D").ok, false);
  assert.equal(validateNewTaskShortcut("Shift+Alt+Space", "Alt+Shift+Space").ok, false);

  assert.equal(isReservedShortcutChord("Ctrl+C"), true);
  assert.equal(isReservedShortcutChord("alt+tab"), true);
  assert.equal(isReservedShortcutChord("Ctrl+Space"), false);
  assert.equal(shortcutsEqual("Shift+Ctrl+N", "Ctrl+Shift+N"), true);
  assert.equal(shortcutsEqual("alt+space", "Alt+Space"), true);

  const evt = { ctrlKey: true, altKey: false, shiftKey: true, metaKey: false, key: "N", code: "KeyN", location: 0 };
  assert.equal(eventToNewTaskShortcut(evt), "Ctrl+Shift+N");
  assert.equal(matchesNewTaskShortcut(evt, "Ctrl+Shift+N"), true);
  assert.equal(matchesNewTaskShortcut(evt, "Ctrl+N"), false);
  assert.equal(matchesNewTaskShortcut(evt, ""), false);

  const spaceEvt = { ctrlKey: true, altKey: false, shiftKey: false, metaKey: false, key: " ", code: "Space", location: 0 };
  assert.equal(eventToNewTaskShortcut(spaceEvt), "Ctrl+Space");
  assert.equal(matchesNewTaskShortcut(spaceEvt, "Ctrl+Space"), true);

  assert.equal(parseSettingsMap({}).newTaskShortcut, "Ctrl+N");
  assert.equal(parseSettingsMap({ "ui.shortcut.new_task": "Ctrl+Shift+N" }).newTaskShortcut, "Ctrl+Shift+N");
  assert.equal(parseSettingsMap({ "ui.shortcut.new_task": "" }).newTaskShortcut, "");
  assert.equal(parseSettingsMap({ "ui.shortcut.new_task": "Ctrl+Z" }).newTaskShortcut, "Ctrl+N");
});

test("layoutOverlappingItems groups connected clusters into equal columns", () => {
  const placed = layoutOverlappingItems([
    { id: "a", startMin: 600, duration: 90 }, // 10:00 - 11:30
    { id: "b", startMin: 630, duration: 60 }, // 10:30 - 11:30
    { id: "c", startMin: 720, duration: 60 }, // 12:00 - 13:00 (disjoint)
  ]);
  assert.deepEqual(placed.get("a"), { col: 0, totalCols: 2 });
  assert.deepEqual(placed.get("b"), { col: 1, totalCols: 2 });
  assert.deepEqual(placed.get("c"), { col: 0, totalCols: 1 });
});

test("layoutOverlappingItems prevents visual overlap for short back-to-back blocks", () => {
  // 11:45-12:00 (15m, visual 26px -> 12:11) touches 12:00-13:00 visually
  const backToBackShort = layoutOverlappingItems([
    { id: "change", startMin: 11 * 60 + 45, duration: 15 },
    { id: "gym", startMin: 12 * 60, duration: 60 },
  ]);
  assert.deepEqual(backToBackShort.get("change"), { col: 0, totalCols: 2 });
  assert.deepEqual(backToBackShort.get("gym"), { col: 1, totalCols: 2 });

  // 11:30-12:00 (30m) before 12:00-13:00 does NOT overlap visually -> both stay full width
  const backToBack30m = layoutOverlappingItems([
    { id: "m30", startMin: 11 * 60 + 30, duration: 30 },
    { id: "next", startMin: 12 * 60, duration: 60 },
  ]);
  assert.deepEqual(backToBack30m.get("m30"), { col: 0, totalCols: 1 });
  assert.deepEqual(backToBack30m.get("next"), { col: 0, totalCols: 1 });

  // 11:45-12:00 (15m) with 15m gap before 12:15-13:00 -> both stay full width
  const gappedShort = layoutOverlappingItems([
    { id: "short", startMin: 11 * 60 + 45, duration: 15 },
    { id: "later", startMin: 12 * 60 + 15, duration: 45 },
  ]);
  assert.deepEqual(gappedShort.get("short"), { col: 0, totalCols: 1 });
  assert.deepEqual(gappedShort.get("later"), { col: 0, totalCols: 1 });

  // Three consecutive 15m blocks alternate across 2 columns instead of expanding to 3
  const tripleShort = layoutOverlappingItems([
    { id: "s1", startMin: 11 * 60 + 45, duration: 15 },
    { id: "s2", startMin: 12 * 60, duration: 15 },
    { id: "s3", startMin: 12 * 60 + 15, duration: 15 },
  ]);
  assert.deepEqual(tripleShort.get("s1"), { col: 0, totalCols: 2 });
  assert.deepEqual(tripleShort.get("s2"), { col: 1, totalCols: 2 });
  assert.deepEqual(tripleShort.get("s3"), { col: 0, totalCols: 2 });
});

test("findAvailableSlot avoids occupied ranges and respects snapStep", () => {
  const slot = findAvailableSlot(
    [
      { startMin: 9 * 60 + 30, duration: 60 }, // 09:30 - 10:30
      { startMin: 10 * 60 + 30, duration: 30 }, // 10:30 - 11:00
    ],
    60,
    { preferredStartMin: 9 * 60 + 30, snapStep: 15 },
  );
  assert.equal(slot, 11 * 60);

  // Logical scheduling still allows 12:00 right after a 15-minute 11:45-12:00 task
  const rightAfterShort = findAvailableSlot(
    [{ startMin: 11 * 60 + 45, duration: 15 }],
    60,
    { preferredStartMin: 11 * 60 + 45, snapStep: 15 },
  );
  assert.equal(rightAfterShort, 12 * 60);
});

test("layoutWeekMultiDayBars packs overlapping multi-day flex tasks into continuous lanes and clips cross-week spans", () => {
  const mkFlex = (id, dateStart, dateEnd) => ({
    id,
    title: id,
    note: "",
    mode: "flex",
    tagId: "work",
    priority: "",
    done: false,
    date: dateStart,
    startMin: 960,
    duration: 60,
    dateStart,
    dateEnd,
    subtasks: [],
    deletedAt: null,
    createdAt: "",
    updatedAt: "",
  });

  // Week 2026-11-23 (Mon) .. 2026-11-29 (Sun)
  const layout = layoutWeekMultiDayBars(
    [
      mkFlex("single", "2026-11-26", "2026-11-26"), // ignored (1 day)
      mkFlex("f1", "2026-11-25", "2026-11-28"), // Wed..Sat (cols 3..6, span 4)
      mkFlex("f2", "2026-11-26", "2026-12-01"), // Thu..Tue next week (cols 4..7, continuesRight)
      mkFlex("f3", "2026-11-23", "2026-11-24"), // Mon..Tue (cols 1..2, shares lane 0 with f1!)
    ],
    "2026-11-23",
    "2026-11-29",
    2,
  );

  assert.equal(layout.visibleLaneCount, 2);
  const byId = new Map(layout.visibleSegments.map((s) => [s.task.id, s]));
  assert.equal(byId.has("single"), false);

  // f3 (cols 1..2) and f1 (cols 3..6) do not overlap so both fit in lane 0
  assert.deepEqual(
    { startCol: byId.get("f3").startCol, spanCols: byId.get("f3").spanCols, lane: byId.get("f3").lane },
    { startCol: 1, spanCols: 2, lane: 0 },
  );
  assert.deepEqual(
    { startCol: byId.get("f1").startCol, spanCols: byId.get("f1").spanCols, lane: byId.get("f1").lane },
    { startCol: 3, spanCols: 4, lane: 0 },
  );

  // f2 overlaps f1 -> placed in lane 1 and continuesRight
  assert.equal(byId.get("f2").startCol, 4);
  assert.equal(byId.get("f2").spanCols, 4);
  assert.equal(byId.get("f2").lane, 1);
  assert.equal(byId.get("f2").continuesLeft, false);
  assert.equal(byId.get("f2").continuesRight, true);
  assert.equal(byId.get("f2").totalDays, 6);

  // Next week clipping for f2 -> continuesLeft = true, cols 1..2
  const nextWeek = layoutWeekMultiDayBars([mkFlex("f2", "2026-11-26", "2026-12-01")], "2026-11-30", "2026-12-06", 2);
  assert.equal(nextWeek.visibleSegments.length, 1);
  assert.equal(nextWeek.visibleSegments[0].startCol, 1);
  assert.equal(nextWeek.visibleSegments[0].spanCols, 2);
  assert.equal(nextWeek.visibleSegments[0].continuesLeft, true);
  assert.equal(nextWeek.visibleSegments[0].continuesRight, false);
});

test("filterPoolTasks supports all, P1 and short (<=30m) filters with tag narrowing", () => {
  const mkTask = (id, overrides) => ({
    id,
    title: id,
    note: "",
    mode: "pool",
    tagId: "work",
    priority: "",
    done: false,
    date: "2026-11-26",
    startMin: 1020,
    duration: 60,
    dateStart: "2026-11-26",
    dateEnd: "2026-11-26",
    subtasks: [],
    deletedAt: null,
    createdAt: "",
    updatedAt: "",
    ...overrides,
  });

  const tasks = [
    mkTask("p-15", { duration: 15, tagId: "study" }),
    mkTask("p-30-p1", { duration: 30, priority: "P1", tagId: "work" }),
    mkTask("p-45", { duration: 45, priority: "P2", tagId: "work" }),
    mkTask("p-60-p1", { duration: 60, priority: "P1", tagId: "focus" }),
    mkTask("p-done", { duration: 15, done: true }),
    mkTask("flex-short", { mode: "flex", duration: 15 }),
  ];

  assert.deepEqual(
    filterPoolTasks(tasks, "all", "all").map((t) => t.id),
    ["p-15", "p-30-p1", "p-45", "p-60-p1"],
  );
  assert.deepEqual(
    filterPoolTasks(tasks, "P1", "all").map((t) => t.id),
    ["p-30-p1", "p-60-p1"],
  );
  assert.deepEqual(
    filterPoolTasks(tasks, "short", "all").map((t) => t.id),
    ["p-15", "p-30-p1"],
  );
  assert.deepEqual(
    filterPoolTasks(tasks, "short", "work").map((t) => t.id),
    ["p-30-p1"],
  );
});

test("buildMiniCalDotMap distinguishes timeline (blue) and flex/multi-day (amber) dots", () => {
  const mkTask = (id, overrides) => ({
    id,
    title: id,
    note: "",
    mode: "pool",
    tagId: "work",
    priority: "",
    done: false,
    date: "2026-11-26",
    startMin: 600,
    duration: 60,
    dateStart: "2026-11-26",
    dateEnd: "2026-11-26",
    subtasks: [],
    deletedAt: null,
    createdAt: "",
    updatedAt: "",
    ...overrides,
  });

  const mkOcc = (id, overrides) => ({
    id,
    ruleId: "r1",
    occurrenceDate: "2026-11-26",
    title: id,
    note: "",
    tagId: "work",
    priority: "",
    mode: "timeline",
    startMin: 570,
    duration: 30,
    done: false,
    skipped: false,
    ...overrides,
  });

  const dates = [
    "2026-11-23",
    "2026-11-24",
    "2026-11-25",
    "2026-11-26",
    "2026-11-27",
    "2026-11-28",
    "2026-11-29",
  ];

  const dots = buildMiniCalDotMap(
    dates,
    [
      mkTask("t1", { mode: "timeline", date: "2026-11-24" }),
      mkTask("f-multi", {
        mode: "flex",
        dateStart: "2026-11-24",
        dateEnd: "2026-11-26",
        subtasks: [
          {
            id: "s1",
            text: "scheduled child",
            done: false,
            schedule: { date: "2026-11-25", startMin: 600, duration: 60 },
          },
        ],
      }),
      mkTask("p1", { mode: "pool", date: "2026-11-29" }),
    ],
    [
      mkOcc("o-flex", { mode: "flex", occurrenceDate: "2026-11-27", startMin: null }),
      mkOcc("o-time", { mode: "timeline", occurrenceDate: "2026-11-28" }),
      mkOcc("o-skip", { mode: "flex", occurrenceDate: "2026-11-23", startMin: null, skipped: true }),
    ],
  );

  assert.equal(dots.get("2026-11-23"), undefined); // skipped occ ignored
  assert.equal(dots.get("2026-11-24"), "timeline"); // timeline wins over multi-day flex on same day
  assert.equal(dots.get("2026-11-25"), "timeline"); // scheduled subtask elevates flex day to timeline dot
  assert.equal(dots.get("2026-11-26"), "flex"); // end day of multi-day flex without scheduled subtask
  assert.equal(dots.get("2026-11-27"), "flex"); // flex recurring occurrence
  assert.equal(dots.get("2026-11-28"), "timeline"); // timeline recurring occurrence
  assert.equal(dots.get("2026-11-29"), undefined); // pool task does not show a dot
});

test("formatTrashRetentionCountdown formats days, warning threshold, hours, minutes and expiry", () => {
  const deletedAt = "2026-11-01T10:00:00+08:00";
  const baseMs = Date.parse(deletedAt);

  assert.deepEqual(formatTrashRetentionCountdown(deletedAt, baseMs + 1000), {
    label: "30 天后彻底删除",
    tone: "normal",
  });
  assert.deepEqual(formatTrashRetentionCountdown(deletedAt, baseMs + 27.5 * 86_400_000), {
    label: "3 天后彻底删除",
    tone: "warning",
  });
  assert.deepEqual(formatTrashRetentionCountdown(deletedAt, baseMs + 29.5 * 86_400_000), {
    label: "12 小时后彻底删除",
    tone: "danger",
  });
  assert.deepEqual(formatTrashRetentionCountdown(deletedAt, baseMs + (30 * 24 * 60 - 25) * 60_000), {
    label: "25 分钟后彻底删除",
    tone: "danger",
  });
  assert.deepEqual(formatTrashRetentionCountdown(deletedAt, baseMs + 30 * 86_400_000), {
    label: "即将自动彻底删除",
    tone: "danger",
  });
  assert.deepEqual(formatTrashRetentionCountdown("2026-11-01", Date.parse("2026-11-01T09:00:00+08:00")), {
    label: "30 天后彻底删除",
    tone: "normal",
  });
});

test("timelineSubtasks computes duration capacities and group-paging window with fixed step numbers", () => {
  assert.equal(getMaxVisibleSubtasks(30, true), 0);
  assert.equal(getMaxVisibleSubtasks(45, true), 1);
  assert.equal(getMaxVisibleSubtasks(45, false), 2);
  assert.equal(getMaxVisibleSubtasks(60, true), 2);
  assert.equal(getMaxVisibleSubtasks(75, true), 2);
  assert.equal(getMaxVisibleSubtasks(75, false), 3);
  assert.equal(getMaxVisibleSubtasks(90, true), 2);
  assert.equal(getMaxVisibleSubtasks(90, false), 3);
  assert.equal(getMaxVisibleSubtasks(120, true), 3);
  assert.equal(getMaxVisibleSubtasks(120, false), 4);

  const fourSteps = [
    { id: "s1", text: "第一步", done: true },
    { id: "s2", text: "第二步", done: false },
    { id: "s3", text: "第三步", done: false },
    { id: "s4", text: "第四步", done: false },
  ];

  // Batch 0 ([s1, s2]) stays in-place while s2 is still undone
  const w1 = selectSubtaskWindow(fourSteps, 2);
  assert.deepEqual(
    w1.visible.map((s) => [s.stepNum, s.id]),
    [
      [1, "s1"],
      [2, "s2"],
    ],
  );
  assert.equal(w1.batchStart, 0);
  assert.equal(w1.hiddenTotal, 2);
  assert.equal(w1.hiddenUndone, 2);
  assert.equal(w1.isAdvancing, false);

  // When s2 is also checked, pinning batchStart=0 holds [s1, s2] during grace period
  const batch0Done = fourSteps.map((s) => (s.id === "s2" ? { ...s, done: true } : s));
  const wGrace = selectSubtaskWindow(batch0Done, 2, 0);
  assert.deepEqual(
    wGrace.visible.map((s) => s.stepNum),
    [1, 2],
  );
  assert.equal(wGrace.isAdvancing, true);

  // After grace pin clears, window advances to [3, 4] keeping original step numbers
  const w2 = selectSubtaskWindow(batch0Done, 2);
  assert.deepEqual(
    w2.visible.map((s) => [s.stepNum, s.id]),
    [
      [3, "s3"],
      [4, "s4"],
    ],
  );
  assert.equal(w2.batchStart, 2);
  assert.equal(w2.hiddenTotal, 2);
  assert.equal(w2.hiddenUndone, 0);

  // When all 4 are done, displays the last batch [3, 4]
  const allDone = fourSteps.map((s) => ({ ...s, done: true }));
  const wDone = selectSubtaskWindow(allDone, 2);
  assert.deepEqual(
    wDone.visible.map((s) => s.stepNum),
    [3, 4],
  );
  assert.equal(wDone.hiddenUndone, 0);
});

test("selectUpcomingTasks filters future scheduled tasks after today and formats readable dates", () => {
  const mk = (overrides) => ({
    id: "t",
    title: "任务",
    note: "",
    mode: "timeline",
    tagId: "work",
    priority: "",
    done: false,
    date: "2026-11-30",
    startMin: 600,
    duration: 60,
    dateStart: "2026-11-30",
    dateEnd: "2026-11-30",
    subtasks: [],
    deletedAt: null,
    createdAt: "",
    updatedAt: "",
    ...overrides,
  });

  const sample = [
    mk({ id: "today", date: "2026-11-30", startMin: 600, title: "今日任务" }),
    mk({ id: "pool", mode: "pool", title: "待安排任务" }),
    mk({ id: "done-future", date: "2026-12-01", done: true, title: "已完成未来任务" }),
    mk({ id: "active-flex", mode: "flex", dateStart: "2026-11-30", dateEnd: "2026-12-03", title: "进行中多日任务" }),
    mk({ id: "later-flex", mode: "flex", dateStart: "2026-12-03", dateEnd: "2026-12-05", title: "跨日未来任务" }),
    mk({ id: "tmr-late", date: "2026-12-01", startMin: 900, title: "明天下午" }),
    mk({ id: "tmr-early", date: "2026-12-01", startMin: 570, priority: "P1", title: "明天上午" }),
    mk({ id: "tmr-flex", mode: "flex", dateStart: "2026-12-01", dateEnd: "2026-12-01", title: "明天全天" }),
    mk({ id: "day-after", date: "2026-12-02", startMin: 630, title: "后天会议" }),
    mk({ id: "next-year", date: "2027-01-05", startMin: 600, title: "跨年安排" }),
  ];

  const upcoming = selectUpcomingTasks(sample, "2026-11-30");
  assert.deepEqual(
    upcoming.map((item) => item.task.id),
    ["tmr-early", "tmr-late", "tmr-flex", "day-after", "later-flex", "next-year"],
  );
  assert.equal(formatUpcomingWhen(upcoming[0].task, "2026-11-30"), "明天 09:30");
  assert.equal(formatUpcomingWhen(upcoming[2].task, "2026-11-30"), "明天 全天");
  assert.equal(formatUpcomingWhen(upcoming[3].task, "2026-11-30"), "后天 10:30");
  assert.equal(formatUpcomingWhen(upcoming[4].task, "2026-11-30"), "12/3–12/5");
  assert.equal(formatUpcomingWhen(upcoming[5].task, "2026-11-30"), "2027/1/5 10:00");
});

test("buildFloatingOccurrenceRanges keeps far-month queries bounded and adds out-of-grid dates separately", () => {
  // Normal case: today & selectedDate both inside 42-day grid -> single query
  assert.deepEqual(
    buildFloatingOccurrenceRanges("2026-10-26", "2026-12-06", ["2026-11-30", "2026-11-30"]),
    [{ from: "2026-10-26", to: "2026-12-06" }],
  );

  // Far future month (>93 days away): split into 42-day grid + single-day today query (deduped with selectedDate)
  assert.deepEqual(
    buildFloatingOccurrenceRanges("2027-04-26", "2027-06-06", ["2026-11-30", "2026-11-30"]),
    [
      { from: "2027-04-26", to: "2027-06-06" },
      { from: "2026-11-30", to: "2026-11-30" },
    ],
  );

  // Far past month with distinct out-of-grid selectedDate -> 3 bounded queries
  assert.deepEqual(
    buildFloatingOccurrenceRanges("2025-12-29", "2026-02-08", ["2026-11-30", "2026-12-15"]),
    [
      { from: "2025-12-29", to: "2026-02-08" },
      { from: "2026-11-30", to: "2026-11-30" },
      { from: "2026-12-15", to: "2026-12-15" },
    ],
  );
});

test("mergeFloatingOccurrences deduplicates, drops skipped records, and sorts by date", () => {
  const mkOcc = (id, occurrenceDate, skipped = false) => ({
    id,
    ruleId: "r1",
    occurrenceDate,
    title: id,
    note: "",
    mode: "timeline",
    tagId: "work",
    priority: "",
    startMin: 540,
    duration: 30,
    done: false,
    skipped,
  });

  const merged = mergeFloatingOccurrences([
    [mkOcc("b", "2027-05-01"), mkOcc("skip", "2027-05-02", true)],
    [mkOcc("a", "2026-11-30"), mkOcc("b", "2027-05-01")],
  ]);

  assert.deepEqual(
    merged.map((o) => o.id),
    ["a", "b"],
  );
});

test("theme mode and floating theme normalization/resolution follow light, dark, system and follow_main", () => {
  assert.equal(normalizeThemeMode("dark"), "dark");
  assert.equal(normalizeThemeMode("system"), "system");
  assert.equal(normalizeThemeMode("light"), "light");
  assert.equal(normalizeThemeMode("unexpected"), "light");

  assert.equal(normalizeFloatingTheme("dark"), "dark");
  assert.equal(normalizeFloatingTheme("follow_main"), "follow_main");
  assert.equal(normalizeFloatingTheme("light"), "light");
  assert.equal(normalizeFloatingTheme("unknown"), "light");

  assert.equal(resolveThemeMode("light", true), "light");
  assert.equal(resolveThemeMode("dark", false), "dark");
  assert.equal(resolveThemeMode("system", true), "dark");
  assert.equal(resolveThemeMode("system", false), "light");

  assert.equal(resolveFloatingTheme("light", "dark"), "light");
  assert.equal(resolveFloatingTheme("dark", "light"), "dark");
  assert.equal(resolveFloatingTheme("follow_main", "dark"), "dark");
  assert.equal(resolveFloatingTheme("follow_main", "light"), "light");

  assert.equal(nextThemeMode("system"), "light");
  assert.equal(nextThemeMode("light"), "dark");
  assert.equal(nextThemeMode("dark"), "system");

  assert.equal(nextFloatingTheme("follow_main"), "light");
  assert.equal(nextFloatingTheme("light"), "dark");
  assert.equal(nextFloatingTheme("dark"), "follow_main");

  assert.equal(parseSettingsMap({}).themeMode, "light");
  assert.equal(parseSettingsMap({ "ui.theme_mode": "dark" }).themeMode, "dark");
  assert.equal(parseSettingsMap({ "ui.theme_mode": "system" }).themeMode, "system");
  assert.equal(parseSettingsMap({ "ui.theme_mode": "invalid" }).themeMode, "light");

  assert.equal(normalizeThemeStyle("skylight"), "skylight");
  assert.equal(normalizeThemeStyle("coral"), "coral");
  assert.equal(normalizeThemeStyle("terrazzo"), "terrazzo");
  assert.equal(normalizeThemeStyle("unknown"), "skylight");
  assert.equal(THEME_STYLE_LABELS.skylight, "Skylight 天光云母");
  assert.equal(THEME_STYLE_LABELS.coral, "Coral 温润棉纸");
  assert.equal(THEME_STYLE_LABELS.terrazzo, "Terrazzo 建筑暖纸");
  assert.equal(parseSettingsMap({}).themeStyle, "skylight");
  assert.equal(parseSettingsMap({ "ui.theme_style": "coral" }).themeStyle, "coral");
  assert.equal(parseSettingsMap({ "ui.theme_style": "terrazzo" }).themeStyle, "terrazzo");
  assert.equal(parseSettingsMap({ "ui.theme_style": "invalid" }).themeStyle, "skylight");

  assert.equal(parseSettingsMap({}).defaultDuration, 0);
  assert.equal(parseSettingsMap({ "ui.default_duration": "0" }).defaultDuration, 0);
  assert.equal(parseSettingsMap({ "ui.default_duration": "all_day" }).defaultDuration, 0);
  assert.equal(parseSettingsMap({ "ui.default_duration": "45" }).defaultDuration, 45);
  assert.equal(parseSettingsMap({ "ui.default_duration": "invalid" }).defaultDuration, 0);

  assert.equal(DEFAULT_FLOATING_STATE.visible, true);
  assert.equal(DEFAULT_FLOATING_STATE.launchOnStart, true);

  assert.equal(getTagColorLabel("blue", "light"), "蓝色");
  assert.equal(getTagColorLabel("blue", "light", true), "蓝色");
  assert.equal(getTagColorLabel("blue", "dark"), "蓝色");
  assert.equal(getTagColorLabel("indigo", "dark"), "靛紫");
  assert.equal(getTagColorLabel("emerald", "dark"), "翠绿");
  assert.equal(getTagColorLabel("amber", "dark"), "琥珀");
  assert.equal(getTagColorLabel("rose", "dark"), "玫红");
});

test("findConflictingSubtaskSchedules detects out-of-range, mode-change, and removed scheduled subtasks", () => {
  const orig = {
    id: "t1",
    title: "季度规划",
    note: "",
    mode: "flex",
    tagId: "",
    priority: "",
    done: false,
    date: "2026-10-01",
    startMin: 540,
    duration: 60,
    dateStart: "2026-10-01",
    dateEnd: "2026-10-03",
    subtasks: [
      { id: "s1", text: "一", done: false, schedule: { date: "2026-10-02", startMin: 600, duration: 30 } },
      { id: "s2", text: "二", done: false, schedule: { date: "2026-10-03", startMin: 660, duration: 30 } },
      { id: "s3", text: "三", done: false, schedule: null },
    ],
    deletedAt: null,
    createdAt: "",
    updatedAt: "",
  };
  assert.deepEqual(
    findConflictingSubtaskSchedules(orig, { ...orig, dateStart: "2026-10-03", dateEnd: "2026-10-03" }).map((s) => s.id),
    ["s1"],
  );
  assert.deepEqual(
    findConflictingSubtaskSchedules(orig, { ...orig, mode: "pool" }).map((s) => s.id),
    ["s1", "s2"],
  );
  assert.deepEqual(
    findConflictingSubtaskSchedules(orig, { ...orig, subtasks: [orig.subtasks[0], orig.subtasks[2]] }).map((s) => s.id),
    ["s2"],
  );
  assert.equal(subtaskCompletionLabel({ id: "s", text: "a", done: true, completedAt: null }), null);
});

test("formatSubtaskCompletionMeta formats same-day, cross-day, and cross-year timestamps cleanly", () => {
  const localIso = (y, m, d, hh, mm) => new Date(y, m - 1, d, hh, mm, 0, 0).toISOString();
  const sameDay = formatSubtaskCompletionMeta(
    { id: "s1", text: "a", done: true, completedAt: localIso(2026, 12, 14, 9, 5) },
    "2026-12-14",
  );
  assert.deepEqual(sameDay, { short: "09:05", full: "完成于 2026-12-14 09:05", sameDay: true });

  const diffDaySameYear = formatSubtaskCompletionMeta(
    { id: "s2", text: "b", done: true, completedAt: localIso(2026, 12, 13, 18, 42) },
    "2026-12-14",
  );
  assert.deepEqual(diffDaySameYear, { short: "12/13 18:42", full: "完成于 2026-12-13 18:42", sameDay: false });

  const diffYear = formatSubtaskCompletionMeta(
    { id: "s3", text: "c", done: true, completedAt: localIso(2025, 11, 2, 14, 20) },
    "2026-12-14",
  );
  assert.deepEqual(diffYear, { short: "2025/11/02 14:20", full: "完成于 2025-11-02 14:20", sameDay: false });

  assert.equal(formatSubtaskCompletionMeta({ id: "s4", text: "d", done: true, completedAt: null }, "2026-12-14"), null);
  assert.equal(formatSubtaskCompletionMeta({ id: "s5", text: "e", done: true, completedAt: "not-a-date" }, "2026-12-14"), null);
});

test("computeTimelineDragGeometry stays synced with scrollTop deltas and computes edge auto-scroll velocity", () => {
  // Bottom resize extended downward while timeline scrolled +120px with stationary pointer
  const base = { kind: "resize-bottom", startY: 500, startScrollTop: 400, origStart: 600, origDur: 60, moved: false };
  const dragged = computeTimelineDragGeometry(base, 530, 520, 15);
  assert.deepEqual(dragged, { curStart: 600, curDur: 210, moved: true });

  // Move gesture tracks combined pointer + scroll delta
  const moved = computeTimelineDragGeometry(
    { kind: "move", startY: 300, startScrollTop: 600, origStart: 720, origDur: 60, moved: true },
    315,
    645,
    15,
  );
  assert.deepEqual(moved, { curStart: 780, curDur: 60, moved: true });

  // Top resize tracks upward auto-scroll (negative scroll delta)
  const topResized = computeTimelineDragGeometry(
    { kind: "resize-top", startY: 160, startScrollTop: 500, origStart: 600, origDur: 60, moved: true },
    145,
    455,
    15,
  );
  assert.deepEqual(topResized, { curStart: 540, curDur: 120, moved: true });

  // Edge auto-scroll velocity: 0 in middle, positive near/past bottom, negative near/above top
  assert.equal(computeEdgeAutoScrollDelta(300, 100, 700, 56), 0);
  assert.ok(computeEdgeAutoScrollDelta(680, 100, 700, 56) > 0);
  assert.ok(computeEdgeAutoScrollDelta(730, 100, 700, 56) > computeEdgeAutoScrollDelta(660, 100, 700, 56));
  assert.ok(computeEdgeAutoScrollDelta(120, 100, 700, 56) < 0);
});

test("parseQuickCapture resolves weekdays (周几/本周/下周/星期/礼拜) and calendar dates anywhere in input", () => {
  // 2026-12-14 is Monday (Mon=1)
  const monOpts = { todayDate: "2026-12-14", defaultDate: "2026-12-14" };
  // 2026-12-17 is Thursday (Thu=4)
  const thuOpts = { todayDate: "2026-12-17", defaultDate: "2026-12-17" };

  // Bare weekday: upcoming (same day -> today; earlier weekday -> next week)
  const sameDayMon = parseQuickCapture("周一 10:00 晨会 #工作", sampleTags, 0, 15, monOpts);
  assert.equal(sameDayMon.datePrefix, "周一");
  assert.equal(sameDayMon.targetDate, "2026-12-14");
  assert.equal(sameDayMon.title, "晨会");
  assert.equal(sameDayMon.mode, "timeline");
  assert.equal(sameDayMon.startMin, 600);

  const upcomingTue = parseQuickCapture("周二 14:30 需求评审", sampleTags, 0, 15, thuOpts);
  assert.equal(upcomingTue.datePrefix, "周二");
  assert.equal(upcomingTue.targetDate, "2026-12-22");
  assert.equal(upcomingTue.title, "需求评审");

  // Qualified weekdays: 本周/这周/下周/下下周 + 星期/礼拜 + numeric
  assert.equal(parseQuickCapture("本周五 复盘", sampleTags, 0, 15, monOpts).targetDate, "2026-12-18");
  assert.equal(parseQuickCapture("这周日 休息", sampleTags, 0, 15, monOpts).targetDate, "2026-12-20");
  assert.equal(parseQuickCapture("下周一 09:30 周会", sampleTags, 0, 15, monOpts).targetDate, "2026-12-21");
  assert.equal(parseQuickCapture("下星期五 圣诞聚餐", sampleTags, 0, 15, monOpts).targetDate, "2026-12-25");
  assert.equal(parseQuickCapture("下礼拜天 出行", sampleTags, 0, 15, monOpts).targetDate, "2026-12-27");
  assert.equal(parseQuickCapture("下下周三 发布", sampleTags, 0, 15, monOpts).targetDate, "2026-12-30");
  assert.equal(parseQuickCapture("大后天 提交报告", sampleTags, 0, 15, monOpts).targetDate, "2026-12-17");

  // Explicit dates: M月D日 / M月D号 / M/D / M-D / YYYY-MM-DD / YYYY.MM.DD / YYYY年M月D日
  const cnMd = parseQuickCapture("提交年报 12月25日 16:00 1h #工作 #P1", sampleTags, 0, 15, monOpts);
  assert.equal(cnMd.datePrefix, "12月25日");
  assert.equal(cnMd.targetDate, "2026-12-25");
  assert.equal(cnMd.title, "提交年报");
  assert.equal(cnMd.startMin, 960);
  assert.equal(cnMd.duration, 60);
  assert.equal(cnMd.priority, "P1");
  assert.equal(cnMd.tagId, "work");

  assert.equal(parseQuickCapture("12月26号 整理材料", sampleTags, 0, 15, monOpts).targetDate, "2026-12-26");
  assert.equal(parseQuickCapture("12/28 项目收尾", sampleTags, 0, 15, monOpts).targetDate, "2026-12-28");
  assert.equal(parseQuickCapture("项目收尾 12-29", sampleTags, 0, 15, monOpts).targetDate, "2026-12-29");
  assert.equal(parseQuickCapture("2027-02-01 开工", sampleTags, 0, 15, monOpts).targetDate, "2027-02-01");
  assert.equal(parseQuickCapture("2027.03.15 审计", sampleTags, 0, 15, monOpts).targetDate, "2027-03-15");
  assert.equal(parseQuickCapture("2027年5月1日 放假", sampleTags, 0, 15, monOpts).targetDate, "2027-05-01");

  // Past month/day without year rolls over to next year
  const rollover = parseQuickCapture("1月5日 10:00 季度规划", sampleTags, 0, 15, monOpts);
  assert.equal(rollover.targetDate, "2027-01-05");
  assert.equal(rollover.title, "季度规划");

  // Invalid dates & non-delimited natural sentences & version numbers are left untouched
  const invalidFeb = parseQuickCapture("2月30日 检查清单", sampleTags, 0, 15, monOpts);
  assert.equal(invalidFeb.datePrefix, null);
  assert.equal(invalidFeb.title, "2月30日 检查清单");

  const nonLeap = parseQuickCapture("2026-02-29 无效日期", sampleTags, 0, 15, monOpts);
  assert.equal(nonLeap.datePrefix, null);
  assert.equal(nonLeap.title, "2026-02-29 无效日期");

  const prose = parseQuickCapture("周五的例会 修复 2.14 问题", sampleTags, 0, 15, monOpts);
  assert.equal(prose.datePrefix, null);
  assert.equal(prose.title, "周五的例会 修复 2.14 问题");

  // Inline date replacement / toggling
  assert.equal(replaceQuickDatePrefix("评审 下周五 14:30", "明天"), "明天 评审 14:30");
  assert.equal(toggleQuickDatePrefix("评审 下周一 10:00", "下周一"), "评审 10:00");
  assert.equal(extractDateFromText("写周报 下周五 #工作", monOpts).cleaned, "写周报 #工作");
});
