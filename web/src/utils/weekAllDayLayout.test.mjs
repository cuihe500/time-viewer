import test from "node:test";
import assert from "node:assert/strict";
import {
  buildWeekDatesPure as buildWeekDates,
  formatWeekHeadingPure as formatWeekHeadingCn,
  isoWeekNumberPure as isoWeekNumber,
  layoutWeekAllDayBars,
  sortDayAllDayEntries,
} from "./weekAllDayLayout.ts";

function makeFlexTask(id, dateStart, dateEnd = dateStart, extra = {}) {
  return {
    id,
    title: id,
    note: "",
    mode: "flex",
    tagId: "",
    priority: "",
    done: false,
    date: dateStart,
    startMin: 540,
    duration: 60,
    dateStart,
    dateEnd,
    subtasks: [],
    cancelledAt: null,
    deletedAt: null,
    createdAt: "2026-12-20T00:00:00Z",
    updatedAt: "2026-12-20T00:00:00Z",
    ...extra,
  };
}

function makeFlexOcc(id, occurrenceDate, extra = {}) {
  return {
    id,
    ruleId: `rule-${id}`,
    occurrenceDate,
    title: id,
    note: "",
    mode: "flex",
    tagId: "",
    priority: "",
    startMin: null,
    duration: 60,
    done: false,
    skipped: false,
    subtasks: [],
    ...extra,
  };
}

test("buildWeekDates, isoWeekNumber, and formatWeekHeadingCn handle same-month, cross-month, and cross-year weeks", () => {
  const sameMonth = buildWeekDates("2026-12-23");
  assert.equal(sameMonth.length, 7);
  assert.equal(sameMonth[0], "2026-12-21");
  assert.equal(sameMonth[6], "2026-12-27");
  assert.equal(isoWeekNumber("2026-12-21"), 52);
  assert.equal(formatWeekHeadingCn(sameMonth), "2026年12月21日 – 27日");

  const crossYear = buildWeekDates("2026-12-31");
  assert.equal(crossYear[0], "2026-12-28");
  assert.equal(crossYear[6], "2027-01-03");
  assert.equal(formatWeekHeadingCn(crossYear), "2026年12月28日 – 2027年1月3日");

  const crossMonth = buildWeekDates("2026-11-30");
  assert.equal(crossMonth[0], "2026-11-30");
  assert.equal(crossMonth[6], "2026-12-06");
  assert.equal(formatWeekHeadingCn(crossMonth), "2026年11月30日 – 12月6日");
});

test("layoutWeekAllDayBars prioritizes multi-day spans, detects cross-week continuations, and packs non-overlapping lanes", () => {
  const weekStart = "2026-12-21";
  const weekEnd = "2026-12-27";
  const tasks = [
    makeFlexTask("cross-week", "2026-12-19", "2026-12-29"),
    makeFlexTask("mon-fri", "2026-12-21", "2026-12-25"),
    makeFlexTask("sat-sun", "2026-12-26", "2026-12-27"),
    makeFlexTask("wed-single", "2026-12-23", "2026-12-23"),
    makeFlexTask("deleted-task", "2026-12-23", "2026-12-23", { deletedAt: "2026-12-23T01:00:00Z" }),
  ];
  const occs = [
    makeFlexOcc("occ-wed", "2026-12-23"),
    makeFlexOcc("occ-skipped", "2026-12-23", { skipped: true }),
  ];

  const expanded = layoutWeekAllDayBars(tasks, occs, weekStart, weekEnd, null);
  assert.equal(expanded.hasOverflow, false);
  assert.equal(expanded.visibleSegments.length, 5);

  const crossSeg = expanded.visibleSegments.find((s) => s.entry.id === "cross-week");
  assert.equal(crossSeg.startCol, 1);
  assert.equal(crossSeg.spanCols, 7);
  assert.equal(crossSeg.continuesLeft, true);
  assert.equal(crossSeg.continuesRight, true);
  assert.equal(crossSeg.totalDays, 11);

  const monFri = expanded.visibleSegments.find((s) => s.entry.id === "mon-fri");
  const satSun = expanded.visibleSegments.find((s) => s.entry.id === "sat-sun");
  // sat-sun (cols 6..7) should pack into the same lane as mon-fri (cols 1..5)
  assert.equal(monFri.lane, satSun.lane);

  // Collapsed to 2 lanes: wed-single and occ-wed overflow on Wednesday (col index 2)
  const collapsed = layoutWeekAllDayBars(tasks, occs, weekStart, weekEnd, 2);
  assert.equal(collapsed.visibleLanes, 2);
  assert.equal(collapsed.hasOverflow, true);
  assert.equal(collapsed.hiddenCountByCol[2], 2);
  assert.equal(collapsed.hiddenCountByCol[0], 0);
});

test("sortDayAllDayEntries places unfinished items before completed ones while keeping relative order", () => {
  const ordered = sortDayAllDayEntries([
    { kind: "task", id: "t-done-1", task: makeFlexTask("t-done-1", "2026-12-23", "2026-12-23", { done: true }) },
    { kind: "task", id: "t-todo-1", task: makeFlexTask("t-todo-1", "2026-12-23", "2026-12-23", { done: false }) },
    { kind: "task", id: "t-done-2", task: makeFlexTask("t-done-2", "2026-12-23", "2026-12-23", { done: true }) },
    { kind: "occ", id: "o-todo-1", occ: makeFlexOcc("o-todo-1", "2026-12-23", { done: false }) },
    { kind: "occ", id: "o-done-1", occ: makeFlexOcc("o-done-1", "2026-12-23", { done: true }) },
    { kind: "task", id: "t-todo-2", task: makeFlexTask("t-todo-2", "2026-12-23", "2026-12-23", { done: false }) },
  ]);
  assert.deepEqual(
    ordered.map((e) => e.id),
    ["t-todo-1", "o-todo-1", "t-todo-2", "t-done-1", "t-done-2", "o-done-1"],
  );
});

test("layoutWeekAllDayBars places completed items below unfinished items so collapsed lanes prioritize active work", () => {
  const weekStart = "2026-12-21";
  const weekEnd = "2026-12-27";
  const tasks = [
    makeFlexTask("done-span", "2026-12-21", "2026-12-25", { done: true }),
    makeFlexTask("done-wed", "2026-12-23", "2026-12-23", { done: true }),
    makeFlexTask("todo-wed-1", "2026-12-23", "2026-12-23", { done: false }),
    makeFlexTask("todo-wed-2", "2026-12-23", "2026-12-23", { done: false }),
    makeFlexTask("todo-wed-3", "2026-12-23", "2026-12-23", { done: false }),
    // A done-only task on Sunday should still pack into lane 0 without leaving a blank top row on Sunday
    makeFlexTask("done-sun-only", "2026-12-27", "2026-12-27", { done: true }),
  ];

  const collapsed = layoutWeekAllDayBars(tasks, [], weekStart, weekEnd, 3);
  const visibleIds = collapsed.visibleSegments.map((s) => s.entry.id);
  assert.ok(visibleIds.includes("todo-wed-1") && visibleIds.includes("todo-wed-2") && visibleIds.includes("todo-wed-3"));
  assert.ok(!visibleIds.includes("done-span") && !visibleIds.includes("done-wed"));
  assert.equal(collapsed.hiddenCountByCol[2], 2);
  assert.equal(collapsed.visibleSegments.find((s) => s.entry.id === "done-sun-only")?.lane, 0);

  const expanded = layoutWeekAllDayBars(tasks, [], weekStart, weekEnd, null);
  const wedTodoMaxLane = Math.max(
    ...expanded.visibleSegments.filter((s) => s.entry.id.startsWith("todo-wed-")).map((s) => s.lane),
  );
  const doneSpanLane = expanded.visibleSegments.find((s) => s.entry.id === "done-span").lane;
  const doneWedLane = expanded.visibleSegments.find((s) => s.entry.id === "done-wed").lane;
  assert.ok(doneSpanLane > wedTodoMaxLane && doneWedLane > wedTodoMaxLane);
});
