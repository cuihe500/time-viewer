import { describe, expect, it } from "vitest";
import type { Item } from "@/api/items";
import {
  computeQuickReschedule,
  formatItemTimeBadge,
  isItemOverdue,
  partitionTodayItems,
} from "./itemUtils";

function makeItem(overrides: Partial<Item> = {}): Item {
  return {
    id: overrides.id ?? "item-1",
    project_id: overrides.project_id ?? "proj-1",
    parent_id: null,
    capture_id: null,
    creator_id: "user-1",
    assignee_id: null,
    type: "task",
    status: "todo",
    priority: 2,
    title: "测试事项",
    description: "",
    time_precision: "none",
    fuzzy_time_label: "",
    start_at: null,
    due_at: null,
    completed_at: null,
    progress: 0,
    is_starred: false,
    waiting_for: "",
    rrule: "",
    tags: [],
    ai_meta: {},
    sort_order: 0,
    project: {
      id: overrides.project_id ?? "proj-1",
      name: "个人日常",
      color: "#c97b4b",
      is_shared: false,
    },
    creator: {
      user_id: "user-1",
      username: "alice",
      display_name: "爱丽丝",
      avatar_color: "#c97b4b",
    },
    assignee: null,
    subtask_total: 0,
    subtask_done: 0,
    created_at: "2026-12-02T01:00:00.000Z",
    updated_at: "2026-12-02T02:00:00.000Z",
    ...overrides,
  };
}

describe("itemUtils", () => {
  const now = new Date(2026, 11, 2, 11, 30, 0); // 2026-12-02 11:30 local time

  it("formats fuzzy, overdue, today, and tomorrow time badges accurately", () => {
    const fuzzy = makeItem({ time_precision: "fuzzy", fuzzy_time_label: "下周弹性" });
    expect(formatItemTimeBadge(fuzzy, now)).toEqual({ label: "下周弹性", tone: "fuzzy" });

    const yesterday = new Date(2026, 11, 1, 18, 0, 0).toISOString();
    const overdueItem = makeItem({ time_precision: "exact", due_at: yesterday });
    expect(isItemOverdue(overdueItem, now)).toBe(true);
    expect(formatItemTimeBadge(overdueItem, now)).toEqual({ label: "已逾期 1 天", tone: "overdue" });

    const todayLater = new Date(2026, 11, 2, 15, 0, 0).toISOString();
    const todayItem = makeItem({ time_precision: "exact", due_at: todayLater });
    expect(isItemOverdue(todayItem, now)).toBe(false);
    expect(formatItemTimeBadge(todayItem, now)).toEqual({ label: "今天 15:00", tone: "today" });

    const tomorrow = new Date(2026, 11, 3, 9, 0, 0).toISOString();
    const tomorrowItem = makeItem({ time_precision: "date_only", due_at: tomorrow });
    expect(formatItemTimeBadge(tomorrowItem, now)).toEqual({ label: "明天", tone: "normal" });
  });

  it("partitions today items into timeline, focus, followups, sharedRecent, and completedToday", () => {
    const eventToday = makeItem({
      id: "ev-1",
      type: "event",
      time_precision: "exact",
      start_at: new Date(2026, 11, 2, 15, 0, 0).toISOString(),
      due_at: new Date(2026, 11, 2, 16, 0, 0).toISOString(),
      title: "下午对齐接口",
    });

    const overdueTask = makeItem({
      id: "t-overdue",
      type: "task",
      time_precision: "exact",
      due_at: new Date(2026, 11, 1, 18, 0, 0).toISOString(),
      priority: 2,
      title: "逾期任务",
    });

    const starredTask = makeItem({
      id: "t-star",
      type: "task",
      is_starred: true,
      priority: 1,
      title: "星标焦点任务",
      project: { id: "p-shared", name: "杭州旅行", color: "#6cb095", is_shared: true },
    });

    const followup = makeItem({
      id: "f-1",
      type: "followup",
      status: "waiting",
      waiting_for: "老王",
      title: "等接口文档",
    });

    const doneToday = makeItem({
      id: "d-1",
      status: "done",
      completed_at: new Date(2026, 11, 2, 9, 0, 0).toISOString(),
      title: "已完成的事项",
    });

    const parts = partitionTodayItems([starredTask, eventToday, overdueTask, followup, doneToday], now);

    expect(parts.timeline.map((i) => i.id)).toEqual(["ev-1"]);
    expect(parts.focus.map((i) => i.id)).toEqual(["t-overdue", "t-star"]);
    expect(parts.followups.map((i) => i.id)).toEqual(["f-1"]);
    expect(parts.sharedRecent.map((i) => i.id)).toEqual(["t-star"]);
    expect(parts.completedToday.map((i) => i.id)).toEqual(["d-1"]);
  });

  it("computes quick reschedule patches cleanly", () => {
    const fuzzyPatch = computeQuickReschedule("next_week_fuzzy", now);
    expect(fuzzyPatch).toEqual({
      time_precision: "fuzzy",
      fuzzy_time_label: "下周弹性",
      start_at: null,
      due_at: null,
      status: "unscheduled",
    });

    const todayPatch = computeQuickReschedule("today", now);
    expect(todayPatch.time_precision).toBe("exact");
    expect(todayPatch.status).toBe("todo");
    expect(todayPatch.due_at).toBeTruthy();
  });
});
