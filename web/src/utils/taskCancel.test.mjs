import assert from "node:assert/strict";
import test from "node:test";
import { getTaskCancelBlockReason, isRestartTaskExpired, planRestartTask } from "./taskCancel.ts";

function makeTask(overrides = {}) {
  return {
    id: "t1",
    title: "测试任务",
    note: "",
    mode: "flex",
    tagId: "work",
    priority: "",
    done: false,
    date: "2026-12-22",
    startMin: 600,
    duration: 60,
    dateStart: "2026-12-22",
    dateEnd: "2026-12-22",
    subtasks: [],
    cancelledAt: null,
    deletedAt: null,
    createdAt: "2026-12-20T09:00:00+08:00",
    updatedAt: "2026-12-20T09:00:00+08:00",
    ...overrides,
  };
}

test("getTaskCancelBlockReason merges done and scheduled subtask guards into one message", () => {
  assert.equal(getTaskCancelBlockReason(makeTask()), null);
  assert.equal(
    getTaskCancelBlockReason(makeTask({ done: true })),
    "已完成任务不可取消，请先取消勾选完成",
  );
  assert.equal(
    getTaskCancelBlockReason(makeTask(), "t1"),
    "该任务正在番茄专注中，请先结束或解绑当前专注后再取消",
  );
  assert.equal(
    getTaskCancelBlockReason(
      makeTask({
        subtasks: [{ id: "s1", text: "已完成子任务", done: true }],
      }),
    ),
    "请先取消子任务的完成状态",
  );
  assert.equal(
    getTaskCancelBlockReason(
      makeTask({
        subtasks: [
          {
            id: "s2",
            text: "已排期子任务",
            done: false,
            schedule: { date: "2026-12-22", startMin: 600, duration: 30 },
          },
        ],
      }),
    ),
    "请先取消子任务的时间安排",
  );
  assert.equal(
    getTaskCancelBlockReason(
      makeTask({
        subtasks: [
          { id: "s1", text: "已完成子任务", done: true },
          {
            id: "s2",
            text: "已排期子任务",
            done: false,
            schedule: { date: "2026-12-22", startMin: 600, duration: 30 },
          },
        ],
      }),
    ),
    "请先取消子任务的完成状态与时间安排",
  );
});

test("planRestartTask follows strategy A: expired moves to pool, today or future stays scheduled", () => {
  const pastTimeline = makeTask({ mode: "timeline", date: "2026-12-20", dateStart: "2026-12-20", dateEnd: "2026-12-20" });
  assert.equal(isRestartTaskExpired(pastTimeline, "2026-12-22"), true);
  assert.equal(planRestartTask(pastTimeline, "2026-12-22").mode, "pool");

  const pastFlex = makeTask({ mode: "flex", date: "2026-12-18", dateStart: "2026-12-18", dateEnd: "2026-12-21" });
  assert.equal(isRestartTaskExpired(pastFlex, "2026-12-22"), true);
  assert.equal(planRestartTask(pastFlex, "2026-12-22").mode, "pool");

  const todayTimeline = makeTask({ mode: "timeline", date: "2026-12-22", dateStart: "2026-12-22", dateEnd: "2026-12-22" });
  assert.equal(isRestartTaskExpired(todayTimeline, "2026-12-22"), false);
  assert.deepEqual(planRestartTask(todayTimeline, "2026-12-22"), {
    mode: "timeline",
    date: "2026-12-22",
    dateStart: "2026-12-22",
    dateEnd: "2026-12-22",
  });

  const spanningFlex = makeTask({ mode: "flex", date: "2026-12-20", dateStart: "2026-12-20", dateEnd: "2026-12-24" });
  assert.equal(isRestartTaskExpired(spanningFlex, "2026-12-22"), false);
  assert.deepEqual(planRestartTask(spanningFlex, "2026-12-22"), {
    mode: "flex",
    date: "2026-12-20",
    dateStart: "2026-12-20",
    dateEnd: "2026-12-24",
  });
});
