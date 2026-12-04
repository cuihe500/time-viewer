import { describe, expect, it } from "vitest";
import type { Item } from "@/api/items";
import {
  buildDayCellSchedule,
  buildHourSlotSchedule,
  buildMonthGrid,
  buildWeekDays,
  formatLocalDateKey,
  partitionDayItems,
  shiftCalendarAnchor,
} from "./calendarUtils";

function makeCalItem(overrides: Partial<Item> = {}): Item {
  return {
    id: overrides.id ?? "c-1",
    project_id: "proj-1",
    parent_id: overrides.parent_id ?? null,
    capture_id: null,
    creator_id: "u-1",
    assignee_id: "u-1",
    type: overrides.type ?? "event",
    status: overrides.status ?? "todo",
    priority: overrides.priority ?? 2,
    title: overrides.title ?? "日程",
    description: "",
    time_precision: overrides.time_precision ?? "exact",
    fuzzy_time_label: "",
    start_at: overrides.start_at ?? null,
    due_at: overrides.due_at ?? null,
    completed_at: null,
    progress: 0,
    is_starred: false,
    waiting_for: "",
    rrule: "",
    tags: [],
    ai_meta: {},
    sort_order: 0,
    project: { id: "proj-1", name: "个人日常", color: "#c97b4b", is_shared: false },
    creator: { user_id: "u-1", username: "a", display_name: "林浅", avatar_color: "#c97b4b" },
    assignee: { user_id: "u-1", username: "a", display_name: "林浅", avatar_color: "#c97b4b" },
    subtask_total: 0,
    subtask_done: 0,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  };
}

describe("calendarUtils", () => {
  it("builds Monday-aligned month grid and 7-day week accurately", () => {
    const dec2026 = new Date(2026, 11, 4); // Fri Dec 4, 2026
    const grid = buildMonthGrid(dec2026, dec2026);
    expect(grid.length === 35 || grid.length === 42).toBe(true);
    expect(grid[0]!.date.getDay()).toBe(1); // Monday
    expect(grid.find((c) => c.isToday)?.dateKey).toBe("2026-12-04");

    const week = buildWeekDays(dec2026, dec2026);
    expect(week).toHaveLength(7);
    expect(week[0]!.dateKey).toBe("2026-11-30"); // Mon
    expect(week[6]!.dateKey).toBe("2026-12-06"); // Sun
  });

  it("partitions all-day vs overlapping exact timed events into side-by-side columns", () => {
    const day = new Date(2026, 11, 4);
    const items = [
      makeCalItem({
        id: "allday",
        type: "task",
        time_precision: "date_only",
        start_at: new Date(2026, 11, 4, 9, 0).toISOString(),
        due_at: new Date(2026, 11, 4, 18, 0).toISOString(),
      }),
      makeCalItem({
        id: "m1",
        time_precision: "exact",
        start_at: new Date(2026, 11, 4, 10, 0).toISOString(),
        due_at: new Date(2026, 11, 4, 11, 30).toISOString(),
      }),
      makeCalItem({
        id: "m2",
        time_precision: "exact",
        start_at: new Date(2026, 11, 4, 10, 30).toISOString(),
        due_at: new Date(2026, 11, 4, 12, 0).toISOString(),
      }),
      makeCalItem({
        id: "m3",
        time_precision: "exact",
        start_at: new Date(2026, 11, 4, 15, 0).toISOString(),
        due_at: new Date(2026, 11, 4, 16, 0).toISOString(),
      }),
    ];

    const { allDayItems, timedBlocks } = partitionDayItems(items, day);
    expect(allDayItems.map((i) => i.id)).toEqual(["allday"]);
    expect(timedBlocks).toHaveLength(3);
    const b1 = timedBlocks.find((b) => b.item.id === "m1")!;
    const b2 = timedBlocks.find((b) => b.item.id === "m2")!;
    const b3 = timedBlocks.find((b) => b.item.id === "m3")!;
    expect(b1.totalColumns).toBe(2);
    expect(b2.totalColumns).toBe(2);
    expect(b1.column).not.toBe(b2.column);
    expect(b3.totalColumns).toBe(1);
    expect(b3.column).toBe(0);
  });

  it("creates exact 1h slot schedule and date_only day cell schedule", () => {
    const day = new Date(2026, 11, 5);
    const slot = buildHourSlotSchedule(day, 14);
    expect(slot.time_precision).toBe("exact");
    expect(new Date(slot.start_at).getHours()).toBe(14);
    expect(new Date(slot.due_at).getHours()).toBe(15);

    const cell = buildDayCellSchedule(day);
    expect(cell.time_precision).toBe("date_only");
    expect(formatLocalDateKey(new Date(cell.start_at))).toBe("2026-12-05");
  });

  it("shifts calendar anchors across months, weeks, and days cleanly", () => {
    const d = new Date(2026, 11, 4);
    expect(formatLocalDateKey(shiftCalendarAnchor(d, "day", 1))).toBe("2026-12-05");
    expect(formatLocalDateKey(shiftCalendarAnchor(d, "week", 1))).toBe("2026-12-11");
    expect(formatLocalDateKey(shiftCalendarAnchor(d, "month", 1))).toBe("2027-01-01");
  });
});
