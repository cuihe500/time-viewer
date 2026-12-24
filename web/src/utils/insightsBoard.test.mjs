import assert from "node:assert/strict";
import test from "node:test";
import { buildFocusReview, focusDuration, indexFocusStats } from "./focusStats.ts";
import {
  buildCurveBuckets,
  buildInsightsExportFilename,
  buildInsightsExportText,
  buildInsightsTitlesText,
  buildSlotMatrix,
  buildTagBreakdown,
  buildUpcomingLoadCards,
  collectBoardItems,
  collectReviewSubtasks,
  collectScheduledSubtasks,
  computeReviewKpis,
  computeUpcomingKpis,
  expandItemDatesInRange,
  filterBoardItems,
  fmtLoadDurationLong,
  fmtLoadDurationShort,
  getReviewBounds,
  getUpcomingBounds,
  nextPendingCardStatusFilter,
  resolveListDensity,
} from "./insightsBoard.ts";

const TAGS = [
  { id: "work", name: "工作", color: "blue" },
  { id: "focus", name: "专注项目", color: "indigo" },
];

function makeTask(overrides) {
  return {
    id: "t1",
    title: "测试任务",
    note: "",
    mode: "timeline",
    tagId: "work",
    priority: "",
    done: false,
    date: "2026-12-07",
    startMin: 10 * 60,
    duration: 60,
    dateStart: "2026-12-07",
    dateEnd: "2026-12-07",
    subtasks: [],
    deletedAt: null,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

test("focus counts roll each child into its own parent without changing the child's totals", () => {
  const child = { taskId: "a", subtaskId: "step", count: 2, seconds: 3007, todayCount: 1, todaySeconds: 1507 };
  const lookup = indexFocusStats([child, { ...child, subtaskId: null }, { ...child, taskId: "b" }]);
  assert.deepEqual(lookup("a"), { taskId: "a", subtaskId: null, count: 4, seconds: 6014, todayCount: 2, todaySeconds: 3014 });
  assert.equal(lookup("a", "step").count, 2);
  assert.equal(lookup("b").count, 2);
  assert.equal(lookup("none"), undefined);
  assert.equal(focusDuration(6014), "1 小时 40 分钟 14 秒");
  assert.equal(focusDuration(0), "0 分钟");
});

test("focus review groups once by completion day, heatmaps Shanghai starts and preserves snapshots", () => {
  const base = { date: "2026-12-07", startedAt: "2026-12-06T15:55:00Z", actualSeconds: 1502, taskId: "t1" };
  const sessions = [
    base, { ...base, subtaskId: "s", taskTitleSnapshot: "子任务" }, { ...base, taskId: null },
    { ...base, taskId: "removed", taskTitleSnapshot: "已删除的任务" },
    { ...base, taskId: "occ1" }, { ...base, taskId: "occ2" },
  ];
  const occurrences = ["occ1", "occ2"].map((id, index) => ({
    id, ruleId: "same-rule", occurrenceDate: `2026-12-0${6 + index}`, title: "重复事项", tagId: "",
  }));
  const result = buildFocusReview(sessions, "2026-12-06", "2026-12-07", [makeTask({mode:"pool"})], occurrences, TAGS);
  assert.equal(result.seconds, 9012);
  assert.deepEqual(result.days.map(d => d.count), [0, 6]);
  assert.equal(result.slots[6 * 24 + 23], 6);
  assert.equal(result.tasks.length, 5);
  assert.equal(result.tasks[0].title, "测试任务");
  assert.equal(result.tasks[0].seconds, 3004);
  assert.ok(result.tasks.some(g => g.title === "重复事项（2026-12-07）"));
  assert.ok(result.tasks.some(g => g.title === "已删除的任务"));
  assert.deepEqual(Object.fromEntries(result.tags.map(g => [g.title, g.sessions.length])),
    { "工作": 2, "无标签": 2, "标签未知": 1, "自由专注": 1 });
});

test("getReviewBounds aligns current month previous period to elapsed days and caps effectiveTo at today", () => {
  const monthBounds = getReviewBounds("2026-12-07", "month", 0);
  assert.equal(monthBounds.from, "2026-12-01");
  assert.equal(monthBounds.to, "2026-12-31");
  assert.equal(monthBounds.effectiveTo, "2026-12-07");
  assert.equal(monthBounds.prevFrom, "2026-11-01");
  assert.equal(monthBounds.prevTo, "2026-11-07");

  const weekBounds = getReviewBounds("2026-12-07", "week", 0);
  assert.equal(weekBounds.from, "2026-12-07");
  assert.equal(weekBounds.to, "2026-12-13");
  assert.equal(weekBounds.effectiveTo, "2026-12-07");

  // Future tasks after todayDate are excluded from review collection & completion rate
  const tasks = [
    makeTask({ id: "done-today", date: "2026-12-07", done: true }),
    makeTask({ id: "future-tmrw", date: "2026-12-08", done: false }),
  ];
  const reviewItems = collectBoardItems(tasks, [], monthBounds.from, monthBounds.effectiveTo);
  assert.equal(reviewItems.length, 1);
  const reviewKpis = computeReviewKpis(reviewItems, [], [], 0, "2026-12-07");
  assert.equal(reviewKpis.rate, 100);

  const yearBounds = getReviewBounds("2026-12-07", "year", 0);
  assert.equal(yearBounds.from, "2026-01-01");
  assert.equal(yearBounds.to, "2026-12-31");
  assert.equal(yearBounds.effectiveTo, "2026-12-07");
  assert.equal(yearBounds.prevFrom, "2025-01-01");
});

test("subtasks do not inflate main task count while scheduled subtasks appear in slot matrix & upcoming", () => {
  const flexParent = makeTask({
    id: "flex-1",
    title: "跨日项目",
    mode: "flex",
    tagId: "",
    priority: "P1",
    date: "2026-12-07",
    dateStart: "2026-12-07",
    dateEnd: "2026-12-10",
    subtasks: [
      { id: "s1", text: "子任务A", done: true, schedule: { date: "2026-12-08", startMin: 14 * 60, duration: 60 } },
      { id: "s2", text: "子任务B", done: false, schedule: { date: "2026-12-09", startMin: 15 * 60, duration: 60 } },
    ],
  });
  const poolTask = makeTask({ id: "pool-1", mode: "pool", done: false });
  const items = collectBoardItems([flexParent, poolTask], [], "2026-12-07", "2026-12-13");
  assert.equal(items.length, 1);
  assert.equal(items[0].subtasksTotal, 2);
  assert.equal(items[0].subtasksDone, 1);

  const subBlocks = collectScheduledSubtasks([flexParent, poolTask], "2026-12-07", "2026-12-13", {
    tag: "all",
    prio: "all",
    type: "all",
  });
  assert.equal(subBlocks.length, 2);

  // Slot matrix excludes all-day flex parent (startMin=null) and includes its 2 scheduled subtasks
  const matrix = buildSlotMatrix(items, subBlocks);
  // 2026-12-08 is Tuesday (wd=2) 14:00
  assert.equal(matrix.cells.get("2-14").count, 1);
  assert.equal(matrix.cells.get("2-14").subCount, 1);

  const kpis = computeReviewKpis(items, [], [], 1, "2026-12-07");
  assert.equal(kpis.total, 1);
  assert.equal(kpis.subtasksTotal, 2);
  assert.equal(kpis.subtasksDone, 1);
  assert.equal(kpis.poolBacklog, 1);
});

test("untagged tasks aggregate cleanly into slate breakdown and support filtering", () => {
  const tasks = [
    makeTask({ id: "t-work", tagId: "work", done: true, date: "2026-12-07" }),
    makeTask({ id: "t-none", tagId: "", done: false, date: "2026-12-07" }),
  ];
  const items = collectBoardItems(tasks, [], "2026-12-01", "2026-12-07");
  const breakdown = buildTagBreakdown(items, TAGS);
  const untagged = breakdown.find((r) => r.untagged);
  assert.ok(untagged);
  assert.equal(untagged.count, 1);
  assert.equal(untagged.pct, 50);

  const onlyUntagged = filterBoardItems(
    items,
    { boardMode: "review", tag: "", prio: "all", type: "all", status: "all" },
    "2026-12-07",
  );
  assert.equal(onlyUntagged.length, 1);
  assert.equal(onlyUntagged[0].entityId, "t-none");

  const buckets = buildCurveBuckets(items, "week", getReviewBounds("2026-12-07", "week", 0), TAGS);
  assert.equal(buckets.length, 7);
  assert.equal(buckets[0].byTag[""], 1);
  assert.equal(buckets[0].byTag.work, 1);
});

test("upcoming horizon switches between daily cards (7/14d) and weekly cards (30/90d)", () => {
  const tasks = Array.from({ length: 6 }, (_, i) =>
    makeTask({
      id: `u-${i}`,
      date: "2026-12-08",
      startMin: (9 + i) * 60,
      duration: 60,
      priority: i === 0 ? "P1" : "",
    }),
  );
  const b7 = getUpcomingBounds("2026-12-07", 7, 0);
  const items7 = collectBoardItems(tasks, [], b7.from, b7.to);
  const load7 = buildUpcomingLoadCards(items7, [], 7, b7, "2026-12-07");
  assert.equal(load7.isDaily, true);
  assert.equal(load7.cards.length, 7);
  assert.equal(load7.cards[1].busy, true);
  assert.equal(load7.cards[1].scheduledMinutes, 360);
  assert.equal(load7.cards[1].hasConflict, false);
  assert.equal(load7.cards[1].busyReason, "已排 6h");

  const upKpis = computeUpcomingKpis(items7, [], b7, 3);
  assert.equal(upKpis.pendingTotal, 6);
  assert.equal(upKpis.p1Count, 1);
  assert.equal(upKpis.busyDays, 1);
  assert.equal(upKpis.conflictDays, 0);
  assert.equal(upKpis.peakDate, "2026-12-08");
  assert.equal(upKpis.peakScheduledMinutes, 360);

  const b90 = getUpcomingBounds("2026-12-07", 90, 0);
  const load90 = buildUpcomingLoadCards(items7, [], 90, b90, "2026-12-07");
  assert.equal(load90.isDaily, false);
  assert.ok(load90.cards.length >= 13);
});

test("dual-criteria upcoming load avoids false busy on 5 short items or multi-day spans and catches long blocks, subtasks, and conflicts", () => {
  const tasks = [
    // Dec 7: 5 short non-overlapping 30m tasks (2.5h total) -> NOT busy
    ...Array.from({ length: 5 }, (_, i) =>
      makeTask({
        id: `short-${i}`,
        date: "2026-12-07",
        startMin: 9 * 60 + i * 30,
        duration: 30,
      }),
    ),
    // Dec 8: 2 deep-work blocks of 3.5h each (7h total, back-to-back) -> BUSY by duration, no conflict
    makeTask({ id: "deep-1", date: "2026-12-08", startMin: 9 * 60, duration: 210 }),
    makeTask({ id: "deep-2", date: "2026-12-08", startMin: 12 * 60 + 30, duration: 210 }),
    // Dec 9: 2 overlapping blocks (10:00-11:30 & 11:00-12:00) -> BUSY by conflict
    makeTask({ id: "conf-1", date: "2026-12-09", startMin: 10 * 60, duration: 90 }),
    makeTask({ id: "conf-2", date: "2026-12-09", startMin: 11 * 60, duration: 60 }),
    // Dec 10: 3 multi-day flex tasks spanning Dec 10..12 + 3 single-day all-day tasks on Dec 10 -> 6 covering, 3 direct -> NOT busy
    makeTask({ id: "span-1", mode: "flex", date: "2026-12-10", dateStart: "2026-12-10", dateEnd: "2026-12-12" }),
    makeTask({ id: "span-2", mode: "flex", date: "2026-12-10", dateStart: "2026-12-10", dateEnd: "2026-12-12" }),
    makeTask({
      id: "span-3",
      mode: "flex",
      date: "2026-12-10",
      dateStart: "2026-12-10",
      dateEnd: "2026-12-12",
      // 4 scheduled subtasks x 90m on Dec 11 -> Dec 11 hits 6h and becomes busy!
      subtasks: Array.from({ length: 4 }, (_, i) => ({
        id: `sub-${i}`,
        text: `子块${i}`,
        done: false,
        schedule: { date: "2026-12-11", startMin: 9 * 60 + i * 90, duration: 90 },
      })),
    }),
    makeTask({ id: "day10-a", mode: "flex", date: "2026-12-10", dateStart: "2026-12-10", dateEnd: "2026-12-10" }),
    makeTask({ id: "day10-b", mode: "flex", date: "2026-12-10", dateStart: "2026-12-10", dateEnd: "2026-12-10" }),
    // Single-day flex task with 2 scheduled subtasks on Dec 10 should count its 2 subtasks, not 1+2=3
    makeTask({
      id: "day10-c",
      mode: "flex",
      date: "2026-12-10",
      dateStart: "2026-12-10",
      dateEnd: "2026-12-10",
      subtasks: [
        { id: "d10-s1", text: "上午子任务", done: false, schedule: { date: "2026-12-10", startMin: 9 * 60, duration: 45 } },
        { id: "d10-s2", text: "下午子任务", done: false, schedule: { date: "2026-12-10", startMin: 14 * 60, duration: 45 } },
      ],
    }),
    // Done parent with an undone scheduled subtask on Dec 10 should NOT inflate upcoming load
    makeTask({
      id: "done-parent",
      mode: "flex",
      done: true,
      date: "2026-12-10",
      dateStart: "2026-12-10",
      dateEnd: "2026-12-10",
      subtasks: [
        { id: "ghost-sub", text: "已完成父任务下的子任务", done: false, schedule: { date: "2026-12-10", startMin: 16 * 60, duration: 180 } },
      ],
    }),
    // Dec 12: 8 single-day all-day tasks (no times) -> BUSY by directCount >= 8
    ...Array.from({ length: 8 }, (_, i) =>
      makeTask({
        id: `allday12-${i}`,
        mode: "flex",
        date: "2026-12-12",
        dateStart: "2026-12-12",
        dateEnd: "2026-12-12",
      }),
    ),
  ];

  const b7 = getUpcomingBounds("2026-12-07", 7, 0);
  const items = collectBoardItems(tasks, [], b7.from, b7.to);
  const subs = collectScheduledSubtasks(tasks, b7.from, b7.to, { tag: "all", prio: "all", type: "all" });
  const load = buildUpcomingLoadCards(items, subs, 7, b7, "2026-12-07");

  const d07 = load.dayLoadMap.get("2026-12-07");
  assert.equal(d07.directCount, 5);
  assert.equal(d07.scheduledMinutes, 150);
  assert.equal(d07.hasConflict, false);
  assert.equal(d07.busy, false);

  const d08 = load.dayLoadMap.get("2026-12-08");
  assert.equal(d08.directCount, 2);
  assert.equal(d08.scheduledMinutes, 420);
  assert.equal(d08.hasConflict, false);
  assert.equal(d08.busy, true);
  assert.equal(d08.busyReason, "已排 7h");

  const d09 = load.dayLoadMap.get("2026-12-09");
  assert.equal(d09.hasConflict, true);
  assert.equal(d09.busy, true);
  assert.equal(d09.busyReason, "时段冲突");

  const d10 = load.dayLoadMap.get("2026-12-10");
  assert.equal(d10.count, 6);
  assert.equal(d10.spanningCount, 3);
  assert.equal(d10.subCount, 2);
  assert.equal(d10.directCount, 4); // day10-a, day10-b + 2 subtasks of day10-c
  assert.equal(d10.scheduledMinutes, 90); // done-parent's 180m subtask excluded
  assert.equal(d10.busy, false);

  const d11 = load.dayLoadMap.get("2026-12-11");
  assert.equal(d11.spanningCount, 3);
  assert.equal(d11.subCount, 4);
  assert.equal(d11.directCount, 4);
  assert.equal(d11.scheduledMinutes, 360);
  assert.equal(d11.busy, true);
  assert.equal(d11.busyReason, "已排 6h");

  const d12 = load.dayLoadMap.get("2026-12-12");
  assert.equal(d12.spanningCount, 3);
  assert.equal(d12.directCount, 8);
  assert.equal(d12.scheduledMinutes, 0);
  assert.equal(d12.busy, true);
  assert.equal(d12.busyReason, "落地 8 项");

  const kpis = computeUpcomingKpis(items, subs, b7, 0);
  assert.equal(kpis.busyDays, 4); // Dec 8, 9, 11, 12
  assert.equal(kpis.conflictDays, 1); // Dec 9
  assert.equal(kpis.peakDate, "2026-12-08"); // 7h (loadRatio 420/360 = 1.167) beats 6h & 8 items
  assert.equal(kpis.peakScheduledMinutes, 420);

  // Duration formatting checks
  assert.equal(fmtLoadDurationShort(45), "45m");
  assert.equal(fmtLoadDurationShort(360), "6h");
  assert.equal(fmtLoadDurationShort(390), "6.5h");
  assert.equal(fmtLoadDurationLong(0), "无定时排期");
  assert.equal(fmtLoadDurationLong(75), "1 小时 15 分钟");
});

test("weekly upcoming buckets scale thresholds for partial edge weeks and surface busy days", () => {
  // 2026-12-07 is Monday; 30-day window ends 2027-01-05 (Tuesday -> last bucket has only 2 days: Jan 4 & Jan 5)
  const b30 = getUpcomingBounds("2026-12-07", 30, 0);
  const tasks = [
    // Week 1 (Dec 7..13): 2 busy days (Dec 8 & Dec 9 each 6h) -> week busy even though total hours 12h < 30h
    makeTask({ id: "w1-a", date: "2026-12-08", startMin: 9 * 60, duration: 360 }),
    makeTask({ id: "w1-b", date: "2026-12-09", startMin: 9 * 60, duration: 360 }),
    // Last partial 2-day week (Jan 4..5): 1 busy day on Jan 4 (6h) -> partial 2-day week triggers busy
    makeTask({ id: "w5-a", date: "2027-01-04", startMin: 9 * 60, duration: 360 }),
  ];
  const items = collectBoardItems(tasks, [], b30.from, b30.to);
  const load30 = buildUpcomingLoadCards(items, [], 30, b30, "2026-12-07");
  assert.equal(load30.isDaily, false);
  const week1 = load30.cards[0];
  assert.equal(week1.busy, true);
  assert.equal(week1.busyDays, 2);
  assert.equal(week1.busyReason, "含 2 天高负荷");

  const lastWeek = load30.cards[load30.cards.length - 1];
  assert.equal(lastWeek.spanDays, 2);
  assert.equal(lastWeek.busy, true);
  assert.equal(lastWeek.scheduledMinutes, 360);
});

test("multi-day flex tasks cover every date in their span and review subtasks map by completedAt or schedule", () => {
  const flex = makeTask({
    id: "flex-opt",
    title: "Time Viewer优化记录",
    mode: "flex",
    date: "2026-12-01",
    dateStart: "2026-12-01",
    dateEnd: "2026-12-07",
    done: false,
    subtasks: [
      { id: "s-done", text: "优化热力图", done: true, completedAt: "2026-12-05T06:30:00Z", schedule: null },
      { id: "s-sched", text: "补齐测试", done: false, completedAt: null, schedule: { date: "2026-12-06", startMin: 15 * 60, duration: 45 } },
    ],
  });

  const items = collectBoardItems([flex], [], "2026-12-01", "2026-12-07");
  assert.equal(items.length, 1);

  // Covers Dec 1 through Dec 7 (7 days)
  const covered = expandItemDatesInRange(items[0], "2026-12-01", "2026-12-07");
  assert.equal(covered.length, 7);
  assert.equal(covered[0], "2026-12-01");
  assert.equal(covered[6], "2026-12-07");

  // Focusing Dec 4 still matches the multi-day flex task
  const dec4 = filterBoardItems(
    items,
    { boardMode: "review", tag: "all", prio: "all", type: "all", status: "all", focus: { kind: "date", value: "2026-12-04", label: "12月4日" } },
    "2026-12-07",
    true,
  );
  assert.equal(dec4.length, 1);

  // Curve buckets include the flex task on every covered day
  const buckets = buildCurveBuckets(items, "week", getReviewBounds("2026-12-04", "week", 0), TAGS);
  const dec4Bucket = buckets.find((b) => b.key === "2026-12-04");
  assert.equal(dec4Bucket.planned, 1);

  // Review subtasks place completed subtask on Shanghai date (2026-12-05) and scheduled on 2026-12-06
  const revSubs = collectReviewSubtasks([flex], "2026-12-01", "2026-12-07", {
    tag: "all",
    prio: "all",
    type: "all",
    status: "all",
  });
  assert.equal(revSubs.length, 2);
  assert.equal(revSubs.find((s) => s.subtaskId === "s-done").date, "2026-12-05");
  assert.equal(revSubs.find((s) => s.subtaskId === "s-done").activityKind, "completed");
  assert.equal(revSubs.find((s) => s.subtaskId === "s-sched").date, "2026-12-06");
  assert.equal(revSubs.find((s) => s.subtaskId === "s-sched").activityKind, "scheduled");
});

test("buildSlotMatrix expands beyond 08h-22h for early/late timed tasks and reports excluded all-day count", () => {
  const tasks = [
    makeTask({ id: "early", date: "2026-12-07", startMin: 6 * 60 + 30, duration: 60, priority: "P1", done: true }),
    makeTask({ id: "late", date: "2026-12-07", startMin: 23 * 60, duration: 45, priority: "P1", done: false }),
    makeTask({
      id: "allday-1",
      mode: "flex",
      date: "2026-12-07",
      dateStart: "2026-12-07",
      dateEnd: "2026-12-07",
      priority: "P1",
      done: true,
    }),
    makeTask({
      id: "allday-2",
      mode: "flex",
      date: "2026-12-06",
      dateStart: "2026-12-06",
      dateEnd: "2026-12-07",
      priority: "P1",
      done: true,
    }),
  ];
  const items = collectBoardItems(tasks, [], "2026-12-01", "2026-12-07");
  const matrix = buildSlotMatrix(items, []);
  assert.equal(matrix.hours[0], 6);
  assert.equal(matrix.hours[matrix.hours.length - 1], 23);
  assert.equal(matrix.timedMainCount, 2);
  assert.equal(matrix.timedSubCount, 0);
  assert.equal(matrix.timedCount, 2);
  assert.equal(matrix.excludedAllDayCount, 2);
  // 2026-12-07 is Monday (wd=1)
  assert.equal(matrix.cells.get("1-6").count, 1);
  assert.equal(matrix.cells.get("1-7").count, 1);
  assert.equal(matrix.cells.get("1-23").count, 1);
});

test("nextPendingCardStatusFilter chooses overdue when overdue exists, undone when zero overdue, and clears on second click", () => {
  assert.equal(nextPendingCardStatusFilter("all", 2), "overdue");
  assert.equal(nextPendingCardStatusFilter("overdue", 2), "all");
  assert.equal(nextPendingCardStatusFilter("all", 0), "undone");
  assert.equal(nextPendingCardStatusFilter("undone", 0), "all");
  assert.equal(nextPendingCardStatusFilter("done", 0), "undone");
  assert.equal(nextPendingCardStatusFilter("done", 1), "overdue");
});

test("resolveListDensity tightens progressively as visible row count grows", () => {
  assert.equal(resolveListDensity(0), "compact");
  assert.equal(resolveListDensity(8), "compact");
  assert.equal(resolveListDensity(9), "tight");
  assert.equal(resolveListDensity(18), "tight");
  assert.equal(resolveListDensity(19), "dense");
  assert.equal(resolveListDensity(50), "dense");
});

test("buildInsightsExportText formats clean chronological markdown without tag clutter or duplicate subtasks", () => {
  const tasks = [
    makeTask({
      id: "multi",
      title: "季度架构升级",
      mode: "flex",
      tagId: "focus",
      priority: "P1",
      date: "2026-12-01",
      dateStart: "2026-12-01",
      dateEnd: "2026-12-07",
      done: false,
      subtasks: [
        { id: "ms1", text: "完成压测脚本", done: true, completedAt: "2026-12-02T03:00:00Z", schedule: null },
      ],
    }),
    makeTask({
      id: "d2",
      title: "接口联调",
      date: "2026-12-03",
      startMin: 14 * 60,
      duration: 90,
      tagId: "work",
      done: true,
    }),
    makeTask({
      id: "d1",
      title: "需求评审",
      date: "2026-12-02",
      startMin: 9 * 60 + 30,
      duration: 60,
      tagId: "work",
      priority: "P2",
      done: true,
    }),
  ];
  const items = collectBoardItems(tasks, [], "2026-12-01", "2026-12-07");
  const subBlocks = collectReviewSubtasks(tasks, "2026-12-01", "2026-12-07", {
    tag: "all",
    prio: "all",
    type: "all",
    status: "all",
  });
  const md = buildInsightsExportText({
    mode: "review",
    from: "2026-12-01",
    to: "2026-12-07",
    filterSummary: ["标签：工作"],
    mainItems: items,
    subBlocks,
    tagNameById: new Map(TAGS.map((t) => [t.id, t.name])),
  });

  assert.ok(md.includes("# 工作复盘 · 2026-12-01 至 2026-12-07\n\n> 共 3 项任务（已完成 2 / 未完成 1）｜筛选：标签：工作"));
  // Multi-day flex task and its subtask appear once under cross-day section (no daily duplication)
  assert.equal(md.split("季度架构升级").length - 1, 1);
  assert.equal(md.split("完成压测脚本").length - 1, 1);
  assert.ok(md.includes("## 跨日任务\n\n- [ ] `12-01 ~ 12-07` 季度架构升级\n  - [x] 完成压测脚本（12-02）"));
  // Chronological order & clean inline-code time without #tag or [P1]/[P2] clutter
  assert.ok(md.indexOf("## 2026-12-02") < md.indexOf("## 2026-12-03"));
  assert.ok(md.includes("- [x] `09:30–10:30` 需求评审"));
  assert.ok(md.includes("- [x] `14:00–15:30` 接口联调"));
  assert.ok(!md.includes("#工作"));
  assert.ok(!md.includes("#专注项目"));
  assert.ok(!md.includes("[P1]"));
  assert.ok(!md.includes("[P2]"));

  assert.equal(buildInsightsExportFilename("review", "2026-12-01", "2026-12-07"), "time-viewer-review-2026-12-01_2026-12-07.md");
  assert.equal(buildInsightsExportFilename("upcoming", "2026-12-07", "2026-12-07"), "time-viewer-upcoming-2026-12-07.md");
});

test("buildInsightsTitlesText includes compact dates and time ranges without tag noise", () => {
  const tasks = [
    makeTask({
      id: "multi",
      title: "季度架构升级",
      mode: "flex",
      tagId: "focus",
      priority: "P1",
      date: "2026-12-01",
      dateStart: "2026-12-01",
      dateEnd: "2026-12-07",
      subtasks: [
        { id: "ms1", text: "完成压测脚本", done: true, completedAt: "2026-12-02T03:00:00Z", schedule: null },
      ],
    }),
    makeTask({
      id: "d2",
      title: "接口联调",
      date: "2026-12-03",
      startMin: 14 * 60,
      duration: 90,
      done: true,
    }),
    makeTask({
      id: "d1",
      title: "需求评审",
      date: "2026-12-02",
      startMin: 9 * 60 + 30,
      duration: 60,
      done: true,
    }),
  ];
  const occs = [
    {
      id: "occ-1",
      ruleId: "r-1",
      occurrenceDate: "2026-12-02",
      title: "晨间站会",
      note: "",
      tagId: "work",
      priority: "",
      mode: "timeline",
      startMin: 9 * 60,
      duration: 30,
      done: true,
      skipped: false,
    },
    {
      id: "occ-2",
      ruleId: "r-1",
      occurrenceDate: "2026-12-03",
      title: "晨间站会",
      note: "",
      tagId: "work",
      priority: "",
      mode: "timeline",
      startMin: 9 * 60,
      duration: 30,
      done: true,
      skipped: false,
    },
  ];
  const items = collectBoardItems(tasks, occs, "2026-12-01", "2026-12-07");
  const subBlocks = collectReviewSubtasks(tasks, "2026-12-01", "2026-12-07", {
    tag: "all",
    prio: "all",
    type: "all",
    status: "all",
  });
  const res = buildInsightsTitlesText({ mainItems: items, subBlocks });
  assert.equal(res.count, 6);
  assert.equal(
    res.text,
    [
      "12-01~12-07 季度架构升级",
      "12-02 09:00-09:30 晨间站会",
      "12-02 09:30-10:30 需求评审",
      "12-02 完成压测脚本",
      "12-03 09:00-09:30 晨间站会",
      "12-03 14:00-15:30 接口联调",
    ].join("\n"),
  );

  // Cross-year range automatically includes YYYY
  const crossYearItems = collectBoardItems(
    [
      makeTask({ id: "y1", title: "年终盘点", date: "2026-12-31", startMin: 16 * 60, duration: 60 }),
      makeTask({ id: "y2", title: "新年规划", date: "2027-01-02", mode: "flex", dateStart: "2027-01-02", dateEnd: "2027-01-02" }),
    ],
    [],
    "2026-12-30",
    "2027-01-05",
  );
  const crossRes = buildInsightsTitlesText({ mainItems: crossYearItems, subBlocks: [] });
  assert.equal(crossRes.text, "2026-12-31 16:00-17:00 年终盘点\n2027-01-02 新年规划");
});
