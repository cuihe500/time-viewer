import type { Item, ItemStatus, ItemType, UpdateItemRequest } from "@/api/items";
import { ITEM_STATUS_LABELS, ITEM_TYPES, ITEM_TYPE_META, PRIORITY_META } from "@/lib/itemUtils";

export type KanbanGroupBy = "status" | "priority" | "type";

export interface KanbanColumnDef {
  id: string;
  label: string;
  accentColor: string;
  subtitle?: string;
}

const STATUS_COLUMNS: readonly KanbanColumnDef[] = [
  { id: "unscheduled", label: ITEM_STATUS_LABELS.unscheduled, accentColor: "#d6b472" },
  { id: "todo", label: ITEM_STATUS_LABELS.todo, accentColor: "#e29b55" },
  { id: "in_progress", label: ITEM_STATUS_LABELS.in_progress, accentColor: "#6cb095" },
  { id: "waiting", label: ITEM_STATUS_LABELS.waiting, accentColor: "#9b88cf" },
  { id: "done", label: ITEM_STATUS_LABELS.done, accentColor: "#6fa6cc" },
];

const PRIORITY_COLUMNS: readonly KanbanColumnDef[] = [
  { id: "0", label: PRIORITY_META[0].label, accentColor: "#df7b70" },
  { id: "1", label: PRIORITY_META[1].label, accentColor: "#e29b55" },
  { id: "2", label: PRIORITY_META[2].label, accentColor: "#6cb095" },
  { id: "3", label: PRIORITY_META[3].label, accentColor: "#9c938a" },
];

export function getKanbanColumns(groupBy: KanbanGroupBy): readonly KanbanColumnDef[] {
  if (groupBy === "status") return STATUS_COLUMNS;
  if (groupBy === "priority") return PRIORITY_COLUMNS;
  return ITEM_TYPES.map((t) => ({
    id: t,
    label: ITEM_TYPE_META[t].label,
    accentColor: ITEM_TYPE_META[t].dotVar,
  }));
}

export function getItemColumnId(item: Item, groupBy: KanbanGroupBy): string | null {
  if (groupBy === "status") {
    if (item.status === "cancelled") return null;
    return item.status;
  }
  if (groupBy === "priority") {
    return String(item.priority);
  }
  return item.type;
}

export function groupItemsForKanban(
  items: Item[],
  groupBy: KanbanGroupBy,
): Map<string, Item[]> {
  const cols = getKanbanColumns(groupBy);
  const map = new Map<string, Item[]>();
  for (const col of cols) {
    map.set(col.id, []);
  }

  for (const item of items) {
    if (item.parent_id) continue;
    const colId = getItemColumnId(item, groupBy);
    if (!colId || !map.has(colId)) continue;
    map.get(colId)!.push(item);
  }

  for (const list of map.values()) {
    list.sort((a, b) => {
      if (a.is_starred !== b.is_starred) return a.is_starred ? -1 : 1;
      if (a.priority !== b.priority) return a.priority - b.priority;
      const da = a.due_at ? new Date(a.due_at).getTime() : Number.MAX_SAFE_INTEGER;
      const db = b.due_at ? new Date(b.due_at).getTime() : Number.MAX_SAFE_INTEGER;
      if (da !== db) return da - db;
      return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
    });
  }

  return map;
}

export function buildKanbanDropPatch(
  groupBy: KanbanGroupBy,
  targetColumnId: string,
): UpdateItemRequest | null {
  if (groupBy === "status") {
    return { status: targetColumnId as ItemStatus };
  }
  if (groupBy === "priority") {
    const p = Number(targetColumnId);
    if (Number.isNaN(p) || p < 0 || p > 3) return null;
    return { priority: p };
  }
  return { type: targetColumnId as ItemType };
}
