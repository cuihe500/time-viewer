import assert from "node:assert/strict";
import test from "node:test";
import {
  applyParentDoneToRecurringSubtasks,
  applyParentDoneToSubtasks,
  computeChangedSubtaskDoneIds,
  mergeReorderedSubtaskSubset,
  partitionHistoricalSubtasks,
} from "./subtaskSchedule.ts";

function sampleTask(done = false, subtasks = []) {
  return {
    id: "t-1",
    title: "主任务",
    note: "",
    mode: "flex",
    tagId: "work",
    priority: "P1",
    done,
    date: "2026-12-23",
    startMin: 600,
    duration: 60,
    dateStart: "2026-12-23",
    dateEnd: "2026-12-24",
    subtasks,
    cancelledAt: null,
    deletedAt: null,
    createdAt: "2026-12-23T08:00:00+08:00",
    updatedAt: "2026-12-23T08:00:00+08:00",
  };
}

test("applyParentDoneToSubtasks completes undone subtasks and restores only auto-completed ones", () => {
  const initial = [
    { id: "s1", text: "已完成", done: true, completedAt: "2026-12-23T09:00:00+08:00", autoCompletedByParent: false },
    { id: "s2", text: "未完成A", done: false, completedAt: null, autoCompletedByParent: false },
    { id: "s3", text: "未完成B", done: false, completedAt: null, autoCompletedByParent: false },
  ];

  const completed = applyParentDoneToSubtasks(initial, true, "2026-12-23T10:00:00+08:00");
  assert.deepEqual(completed, [
    { id: "s1", text: "已完成", done: true, completedAt: "2026-12-23T09:00:00+08:00", autoCompletedByParent: false },
    { id: "s2", text: "未完成A", done: true, completedAt: "2026-12-23T10:00:00+08:00", autoCompletedByParent: true },
    { id: "s3", text: "未完成B", done: true, completedAt: "2026-12-23T10:00:00+08:00", autoCompletedByParent: true },
  ]);

  const restored = applyParentDoneToSubtasks(completed, false);
  assert.deepEqual(restored, [
    { id: "s1", text: "已完成", done: true, completedAt: "2026-12-23T09:00:00+08:00", autoCompletedByParent: false },
    { id: "s2", text: "未完成A", done: false, completedAt: null, autoCompletedByParent: false },
    { id: "s3", text: "未完成B", done: false, completedAt: null, autoCompletedByParent: false },
  ]);
});

test("applyParentDoneToRecurringSubtasks mirrors auto-complete and restore semantics", () => {
  const initial = [
    { id: "rs1", text: "提前完成", done: true, completedAt: "2026-12-23T08:30:00+08:00", autoCompletedByParent: false },
    { id: "rs2", text: "待完成", done: false, completedAt: null, autoCompletedByParent: false },
  ];
  const doneSubs = applyParentDoneToRecurringSubtasks(initial, true, "2026-12-23T11:00:00+08:00");
  assert.equal(doneSubs[0].autoCompletedByParent, false);
  assert.equal(doneSubs[0].completedAt, "2026-12-23T08:30:00+08:00");
  assert.equal(doneSubs[1].done, true);
  assert.equal(doneSubs[1].autoCompletedByParent, true);

  const restored = applyParentDoneToRecurringSubtasks(doneSubs, false);
  assert.equal(restored[0].done, true);
  assert.equal(restored[0].completedAt, "2026-12-23T08:30:00+08:00");
  assert.equal(restored[1].done, false);
  assert.equal(restored[1].completedAt, null);
  assert.equal(restored[1].autoCompletedByParent, false);
});

test("computeChangedSubtaskDoneIds distinguishes parent cascade from explicit drawer subtask overrides", () => {
  const origUndone = sampleTask(false, [
    { id: "s1", text: "已完成", done: true, completedAt: "t1", autoCompletedByParent: false },
    { id: "s2", text: "未完成", done: false, completedAt: null, autoCompletedByParent: false },
  ]);

  // Checking parent alone in drawer -> no manual subtask done edits
  const onlyParentChecked = {
    ...origUndone,
    done: true,
    subtasks: applyParentDoneToSubtasks(origUndone.subtasks, true),
  };
  assert.deepEqual(computeChangedSubtaskDoneIds(origUndone, onlyParentChecked), []);

  // Checking parent AND manually unchecking s2 in drawer -> s2 must be flagged as explicitly changed
  const checkedThenUncheckedSub = {
    ...onlyParentChecked,
    subtasks: onlyParentChecked.subtasks.map((s) =>
      s.id === "s2" ? { ...s, done: false, autoCompletedByParent: false } : s,
    ),
  };
  assert.deepEqual(computeChangedSubtaskDoneIds(origUndone, checkedThenUncheckedSub), ["s2"]);

  // Checking s2 manually first, then checking parent -> s2 has autoCompletedByParent=false so flagged explicit
  const manualThenParent = {
    ...origUndone,
    done: true,
    subtasks: [
      origUndone.subtasks[0],
      { ...origUndone.subtasks[1], done: true, autoCompletedByParent: false },
    ],
  };
  assert.deepEqual(computeChangedSubtaskDoneIds(origUndone, manualThenParent), ["s2"]);

  // Starting from completed task with auto-completed s2: unchecking parent alone -> []
  const origDone = sampleTask(true, [
    { id: "s1", text: "已完成", done: true, completedAt: "t1", autoCompletedByParent: false },
    { id: "s2", text: "自动完成", done: true, completedAt: "t2", autoCompletedByParent: true },
  ]);
  const onlyParentUnchecked = {
    ...origDone,
    done: false,
    subtasks: applyParentDoneToSubtasks(origDone.subtasks, false),
  };
  assert.deepEqual(computeChangedSubtaskDoneIds(origDone, onlyParentUnchecked), []);

  // Unchecking parent AND manually keeping s2 checked -> s2 flagged explicit
  const uncheckedParentKeepSub = {
    ...onlyParentUnchecked,
    subtasks: onlyParentUnchecked.subtasks.map((s) =>
      s.id === "s2" ? { ...s, done: true, autoCompletedByParent: false } : s,
    ),
  };
  assert.deepEqual(computeChangedSubtaskDoneIds(origDone, uncheckedParentKeepSub), ["s2"]);
});

test("partitionHistoricalSubtasks folds 3+ historical/legacy done items while keeping undone, today-done, and unsaved checks active", () => {
  const today = "2026-12-23";
  const items = [
    { id: "h1", text: "旧已完成1", done: true, completedAt: null },
    { id: "h2", text: "昨日完成", done: true, completedAt: "2026-12-22T18:30:00+08:00" },
    { id: "h3", text: "月初完成", done: true, completedAt: "2026-12-05T09:00:00+08:00" },
    { id: "today-done", text: "今日已完成", done: true, completedAt: "2026-12-23T10:15:00+08:00" },
    { id: "fresh-draft", text: "本次刚勾选", done: true, completedAt: null },
    { id: "todo-1", text: "待处理A", done: false, completedAt: null },
    { id: "todo-2", text: "待处理B", done: false, completedAt: null },
  ];
  const persistedDone = new Set(["h1", "h2", "h3", "today-done"]);

  const res = partitionHistoricalSubtasks(items, today, { persistedDoneIds: persistedDone });
  assert.equal(res.shouldGroupHistorical, true);
  assert.deepEqual(res.historical.map((s) => s.id), ["h1", "h2", "h3"]);
  assert.deepEqual(res.active.map((s) => s.id), ["today-done", "fresh-draft", "todo-1", "todo-2"]);

  // Fewer than threshold (2 historical) stays ungrouped to keep tiny checklists clean
  const small = partitionHistoricalSubtasks(items.slice(1), today, { persistedDoneIds: persistedDone });
  assert.equal(small.shouldGroupHistorical, false);
  assert.equal(small.historical.length, 0);
  assert.equal(small.active.length, 6);

  // Small checklists (< 6 total) stay ungrouped even with 3+ historical items (e.g. 3/3 or 3/5)
  const threeDoneOnly = items.slice(0, 3);
  assert.equal(partitionHistoricalSubtasks(threeDoneOnly, today).shouldGroupHistorical, false);
  assert.equal(partitionHistoricalSubtasks(threeDoneOnly, today, { allowFoldAll: true }).shouldGroupHistorical, false);
  const fiveMixed = [...items.slice(0, 3), items[5], items[6]];
  assert.equal(partitionHistoricalSubtasks(fiveMixed, today).shouldGroupHistorical, false);

  // 6+ all-historical subtasks stay directly visible in click-to-expand views (default allowFoldAll=false),
  // but collapse cleanly inside the always-open detail drawer (allowFoldAll=true)
  const sixAllHistorical = Array.from({ length: 6 }, (_, i) => ({
    id: `hist-${i}`,
    text: `历史项 ${i + 1}`,
    done: true,
    completedAt: "2026-12-20T10:00:00+08:00",
  }));
  assert.equal(partitionHistoricalSubtasks(sixAllHistorical, today).shouldGroupHistorical, false);
  const drawerAllHistorical = partitionHistoricalSubtasks(sixAllHistorical, today, { allowFoldAll: true });
  assert.equal(drawerAllHistorical.shouldGroupHistorical, true);
  assert.equal(drawerAllHistorical.active.length, 0);
  assert.equal(drawerAllHistorical.historical.length, 6);
});

test("mergeReorderedSubtaskSubset preserves collapsed historical slots when reordering active subtasks", () => {
  const full = [
    { id: "h1" },
    { id: "a1" },
    { id: "h2" },
    { id: "a2" },
    { id: "h3" },
    { id: "a3" },
  ];
  const merged = mergeReorderedSubtaskSubset(full, [{ id: "a3" }, { id: "a1" }, { id: "a2" }]);
  assert.deepEqual(merged.map((s) => s.id), ["h1", "a3", "h2", "a1", "h3", "a2"]);
});
