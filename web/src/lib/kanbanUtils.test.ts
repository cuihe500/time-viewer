import { describe, expect, it } from "vitest";
import type { Item } from "@/api/items";
import { buildKanbanDropPatch, getKanbanColumns, groupItemsForKanban } from "./kanbanUtils";

function makeKanbanItem(overrides: Partial<Item> = {}): Item {
  return {
    id: overrides.id ?? "k-1",
    project_id: "proj-1",
    parent_id: overrides.parent_id ?? null,
    capture_id: null,
    creator_id: "u-1",
    assignee_id: null,
    type: overrides.type ?? "task",
    status: overrides.status ?? "todo",
    priority: overrides.priority ?? 2,
    title: overrides.title ?? "看板事项",
    description: "",
    time_precision: "none",
    fuzzy_time_label: "",
    start_at: null,
    due_at: overrides.due_at ?? null,
    completed_at: null,
    progress: 0,
    is_starred: overrides.is_starred ?? false,
    waiting_for: "",
    rrule: "",
    tags: [],
    ai_meta: {},
    sort_order: 0,
    project: { id: "proj-1", name: "个人日常", color: "#c97b4b", is_shared: false },
    creator: { user_id: "u-1", username: "a", display_name: "林浅", avatar_color: "#c97b4b" },
    assignee: null,
    subtask_total: 0,
    subtask_done: 0,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  };
}

describe("kanbanUtils", () => {
  it("provides 5 status columns, 4 priority columns, and 6 type columns", () => {
    expect(getKanbanColumns("status").map((c) => c.id)).toEqual([
      "unscheduled",
      "todo",
      "in_progress",
      "waiting",
      "done",
    ]);
    expect(getKanbanColumns("priority")).toHaveLength(4);
    expect(getKanbanColumns("type")).toHaveLength(6);
  });

  it("groups items cleanly, excludes cancelled in status view, and orders starred/priority first", () => {
    const items = [
      makeKanbanItem({ id: "low", status: "todo", priority: 3 }),
      makeKanbanItem({ id: "starred", status: "todo", priority: 2, is_starred: true }),
      makeKanbanItem({ id: "urgent", status: "todo", priority: 0 }),
      makeKanbanItem({ id: "cancelled", status: "cancelled" }),
      makeKanbanItem({ id: "subtask", parent_id: "urgent", status: "todo" }),
    ];

    const byStatus = groupItemsForKanban(items, "status");
    expect(byStatus.get("todo")!.map((i) => i.id)).toEqual(["starred", "urgent", "low"]);

    const byPriority = groupItemsForKanban(items, "priority");
    expect(byPriority.get("0")!.map((i) => i.id)).toEqual(["urgent"]);
    expect(byPriority.get("3")!.map((i) => i.id)).toEqual(["low"]);
  });

  it("produces correct optimistic UpdateItemRequest patches across all 3 group modes", () => {
    expect(buildKanbanDropPatch("status", "in_progress")).toEqual({ status: "in_progress" });
    expect(buildKanbanDropPatch("priority", "1")).toEqual({ priority: 1 });
    expect(buildKanbanDropPatch("type", "followup")).toEqual({ type: "followup" });
    expect(buildKanbanDropPatch("priority", "99")).toBeNull();
  });
});
