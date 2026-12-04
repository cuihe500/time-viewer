import { describe, expect, it } from "vitest";
import type { Item } from "@/api/items";
import type { Project } from "@/api/projects";
import {
  addLocalDays,
  buildDropSchedule,
  buildMonthHeaders,
  buildSwimlanes,
  buildTimelineWindow,
  computeBarGeometry,
  computeDependencyBezierPath,
  computeDragRescheduleDates,
  computeMemberWorkload,
  dateToX,
  diffLocalDays,
  getItemSpan,
  isUnscheduledPoolItem,
  xToDate,
} from "./ganttUtils";

function makeItem(overrides: Partial<Item> = {}): Item {
  return {
    id: overrides.id ?? "item-1",
    project_id: overrides.project_id ?? "proj-personal",
    parent_id: overrides.parent_id ?? null,
    capture_id: null,
    creator_id: "user-alice",
    assignee_id: overrides.assignee_id ?? "user-alice",
    type: overrides.type ?? "task",
    status: overrides.status ?? "todo",
    priority: overrides.priority ?? 2,
    title: overrides.title ?? "测试任务",
    description: "",
    time_precision: overrides.time_precision ?? "date_only",
    fuzzy_time_label: overrides.fuzzy_time_label ?? "",
    start_at: overrides.start_at !== undefined ? overrides.start_at : "2026-12-05T09:00:00.000Z",
    due_at: overrides.due_at !== undefined ? overrides.due_at : "2026-12-07T18:00:00.000Z",
    completed_at: null,
    progress: overrides.progress ?? 0,
    is_starred: false,
    waiting_for: "",
    rrule: "",
    tags: [],
    ai_meta: {},
    sort_order: 0,
    project: overrides.project ?? {
      id: overrides.project_id ?? "proj-personal",
      name: "个人日常",
      color: "#c97b4b",
      is_shared: false,
    },
    creator: {
      user_id: "user-alice",
      username: "alice",
      display_name: "林浅",
      avatar_color: "#c97b4b",
    },
    assignee:
      overrides.assignee !== undefined
        ? overrides.assignee
        : {
            user_id: "user-alice",
            username: "alice",
            display_name: "林浅",
            avatar_color: "#c97b4b",
          },
    subtask_total: 0,
    subtask_done: 0,
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-01T00:00:00.000Z",
  };
}

describe("ganttUtils — date/pixel mapping across scales and boundaries", () => {
  it("maps dates to pixel X and back across month and leap-year boundaries", () => {
    const start = new Date(2024, 1, 27); // 2024-02-27 (leap year)
    const mar2 = new Date(2024, 2, 2); // 2024-03-02 -> 4 days later (28, 29, 1, 2)
    expect(diffLocalDays(start, mar2)).toBe(4);
    expect(dateToX(mar2, start, 36)).toBe(144);
    expect(diffLocalDays(start, xToDate(150, start, 36))).toBe(4);
    expect(addLocalDays(start, 4).getDate()).toBe(2);
    expect(addLocalDays(start, 4).getMonth()).toBe(2);
  });

  it("builds consistent timeline windows for all 4 zoom scales", () => {
    const anchor = new Date(2026, 11, 4);
    const dayW = buildTimelineWindow("day", anchor);
    const weekW = buildTimelineWindow("week", anchor);
    const monthW = buildTimelineWindow("month", anchor);
    const quarterW = buildTimelineWindow("quarter", anchor);

    expect(dayW.pxPerDay).toBeGreaterThan(weekW.pxPerDay);
    expect(weekW.pxPerDay).toBeGreaterThan(monthW.pxPerDay);
    expect(monthW.pxPerDay).toBeGreaterThan(quarterW.pxPerDay);
    expect(quarterW.totalDays).toBeGreaterThan(monthW.totalDays);
    expect(dateToX(anchor, weekW.windowStart, weekW.pxPerDay)).toBe(weekW.todayOffsetDays * weekW.pxPerDay);
  });

  it("groups month headers cleanly across year boundaries", () => {
    const start = new Date(2026, 11, 28); // Dec 28, 2026
    const headers = buildMonthHeaders(start, 10);
    expect(headers).toEqual([
      { key: "2026-12", label: "2026年12月", startDayIndex: 0, dayCount: 4 },
      { key: "2027-01", label: "2027年1月", startDayIndex: 4, dayCount: 6 },
    ]);
  });
});

describe("ganttUtils — bar geometry, drag move, and edge resize", () => {
  it("clamps left/right resize to minimum 1 day duration and shifts move accurately", () => {
    const windowStart = new Date(2026, 11, 1);
    const item = makeItem({
      start_at: new Date(2026, 11, 5, 9, 0).toISOString(),
      due_at: new Date(2026, 11, 7, 18, 0).toISOString(),
    });
    const span = getItemSpan(item)!;
    expect(span.durationDays).toBe(3);

    const moved = computeBarGeometry(span, windowStart, 30, 2, "move");
    expect(moved.startOffsetDays).toBe(6);
    expect(moved.durationDays).toBe(3);

    const shrunkRight = computeBarGeometry(span, windowStart, 30, -10, "resize-right");
    expect(shrunkRight.durationDays).toBe(1);

    const shrunkLeft = computeBarGeometry(span, windowStart, 30, 10, "resize-left");
    expect(shrunkLeft.startOffsetDays).toBe(6); // 4 + (3-1)
    expect(shrunkLeft.durationDays).toBe(1);
  });

  it("computes rescheduled ISO timestamps preserving start <= due", () => {
    const item = makeItem({
      start_at: new Date(2026, 11, 5, 9, 0).toISOString(),
      due_at: new Date(2026, 11, 7, 18, 0).toISOString(),
    });
    const moved = computeDragRescheduleDates(item, 3, "move");
    expect(new Date(moved.start_at!).getDate()).toBe(8);
    expect(new Date(moved.due_at!).getDate()).toBe(10);

    const clamped = computeDragRescheduleDates(item, -5, "resize-right");
    expect(new Date(clamped.due_at!).getTime()).toBeGreaterThanOrEqual(new Date(clamped.start_at!).getTime());
    expect(new Date(clamped.due_at!).getDate()).toBe(5);
  });

  it("builds valid date_only schedule when dropping an unscheduled pool item", () => {
    const target = new Date(2026, 11, 12);
    const drop = buildDropSchedule(target, 2);
    expect(drop.time_precision).toBe("date_only");
    expect(new Date(drop.start_at).getDate()).toBe(12);
    expect(new Date(drop.due_at).getDate()).toBe(13);
  });
});

describe("ganttUtils — pool classification, swimlanes, bezier paths, and workload", () => {
  it("classifies unscheduled/fuzzy items into pool and excludes done items", () => {
    const fuzzy = makeItem({
      status: "unscheduled",
      time_precision: "fuzzy",
      start_at: null,
      due_at: null,
    });
    const doneUnsched = makeItem({ status: "done", start_at: null, due_at: null });
    const scheduled = makeItem();

    expect(isUnscheduledPoolItem(fuzzy)).toBe(true);
    expect(isUnscheduledPoolItem(doneUnsched)).toBe(false);
    expect(isUnscheduledPoolItem(scheduled)).toBe(false);
  });

  it("builds swimlanes by project and assignee with expandable subtasks and exact Y coordinates", () => {
    const projects: Project[] = [
      {
        id: "proj-personal",
        name: "个人日常",
        color: "#c97b4b",
        icon: "folder",
        is_shared: false,
        is_default: true,
        owner_id: "user-alice",
        invite_code: null,
        my_role: "owner",
        members: [],
        created_at: "",
        updated_at: "",
      },
      {
        id: "proj-trip",
        name: "杭州旅行",
        color: "#6cb095",
        icon: "folder",
        is_shared: true,
        is_default: false,
        owner_id: "user-alice",
        invite_code: "ABC",
        my_role: "owner",
        members: [],
        created_at: "",
        updated_at: "",
      },
    ];

    const parent = makeItem({ id: "p1", project_id: "proj-trip", project: { id: "proj-trip", name: "杭州旅行", color: "#6cb095", is_shared: true } });
    const child = makeItem({ id: "c1", parent_id: "p1", project_id: "proj-trip", project: { id: "proj-trip", name: "杭州旅行", color: "#6cb095", is_shared: true } });

    const collapsed = buildSwimlanes([parent, child], projects, "project", new Set());
    expect(collapsed.rowByItemId.has("p1")).toBe(true);
    expect(collapsed.rowByItemId.has("c1")).toBe(false);

    const expanded = buildSwimlanes([parent, child], projects, "project", new Set(["p1"]));
    expect(expanded.rowByItemId.has("c1")).toBe(true);
    expect(expanded.rowByItemId.get("c1")!.rowTopPx).toBeGreaterThan(expanded.rowByItemId.get("p1")!.rowTopPx);
  });

  it("computes forward and wrap-around Bezier SVG dependency paths", () => {
    const forward = computeDependencyBezierPath(100, 40, 200, 84);
    expect(forward.startsWith("M 100 40 C")).toBe(true);
    const wrap = computeDependencyBezierPath(200, 40, 150, 84);
    expect(wrap.startsWith("M 200 40 L")).toBe(true);
  });

  it("aggregates daily member workload heatmap counts accurately", () => {
    const windowStart = new Date(2026, 11, 4);
    const items = [
      makeItem({
        id: "w1",
        start_at: new Date(2026, 11, 5, 9, 0).toISOString(),
        due_at: new Date(2026, 11, 6, 18, 0).toISOString(),
      }),
      makeItem({
        id: "w2",
        start_at: new Date(2026, 11, 6, 9, 0).toISOString(),
        due_at: new Date(2026, 11, 6, 18, 0).toISOString(),
      }),
    ];
    const rows = computeMemberWorkload(items, windowStart, 5);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.dailyCounts).toEqual([0, 1, 2, 0, 0]);
  });
});
