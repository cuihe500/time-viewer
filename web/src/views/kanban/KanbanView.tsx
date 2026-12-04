import {
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { Columns3, Flag, Plus, Search, Tag, UserCheck } from "lucide-react";
import { useMemo, useState } from "react";
import {
  type CreateItemRequest,
  type Item,
  type ItemStatus,
  type ItemType,
  scopeToQueryParams,
  useCreateItemMutation,
  useItemsQuery,
  useUpdateItemMutation,
} from "@/api/items";
import { Button } from "@/components/ui/button";
import {
  type KanbanGroupBy,
  buildKanbanDropPatch,
  getItemColumnId,
  getKanbanColumns,
  groupItemsForKanban,
} from "@/lib/kanbanUtils";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/stores/appStore";
import { KanbanCard, KanbanColumn } from "./KanbanColumn";

export function KanbanView() {
  const spaceScope = useAppStore((s) => s.spaceScope);
  const setSelectedItemId = useAppStore((s) => s.setSelectedItemId);
  const setQuickCreateOpen = useAppStore((s) => s.setQuickCreateOpen);

  const [groupBy, setGroupBy] = useState<KanbanGroupBy>("status");
  const [onlyMine, setOnlyMine] = useState(false);
  const [search, setSearch] = useState("");
  const [activeItem, setActiveItem] = useState<Item | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const scopeParams = useMemo(() => scopeToQueryParams(spaceScope), [spaceScope]);
  const itemsQuery = useItemsQuery({
    ...scopeParams,
    ...(onlyMine ? { assignee_id: "me" } : {}),
    ...(search.trim() ? { q: search.trim() } : {}),
    include_subtasks: false,
  });

  const updateMutation = useUpdateItemMutation();
  const createMutation = useCreateItemMutation();

  const items = itemsQuery.data ?? [];
  const columns = useMemo(() => getKanbanColumns(groupBy), [groupBy]);
  const grouped = useMemo(() => groupItemsForKanban(items, groupBy), [items, groupBy]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const showNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((curr) => (curr === msg ? null : curr)), 2600);
  };

  const handleDragStart = (event: DragStartEvent) => {
    const data = event.active.data.current as { kind?: string; item?: Item } | undefined;
    if (data?.kind === "kanban-item" && data.item) {
      setActiveItem(data.item);
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveItem(null);
    const activeData = event.active.data.current as { kind?: string; item?: Item } | undefined;
    const overData = event.over?.data.current as { kind?: string; columnId?: string } | undefined;
    if (activeData?.kind !== "kanban-item" || !activeData.item || overData?.kind !== "kanban-col" || !overData.columnId) {
      return;
    }

    const currentCol = getItemColumnId(activeData.item, groupBy);
    if (currentCol === overData.columnId) return;

    const patch = buildKanbanDropPatch(groupBy, overData.columnId);
    if (!patch) return;

    const targetCol = columns.find((c) => c.id === overData.columnId);
    updateMutation.mutate(
      { itemId: activeData.item.id, payload: patch },
      {
        onSuccess: () =>
          showNotice(`已将「${activeData.item!.title}」移动至「${targetCol?.label ?? overData.columnId}」`),
      },
    );
  };

  const handleQuickAdd = async (columnId: string, title: string) => {
    const payload: CreateItemRequest = {
      title,
      ...(spaceScope.kind !== "all" && spaceScope.projectId ? { project_id: spaceScope.projectId } : {}),
    };
    if (groupBy === "status") {
      payload.status = columnId as ItemStatus;
    } else if (groupBy === "priority") {
      payload.priority = Number(columnId);
    } else {
      payload.type = columnId as ItemType;
    }
    await createMutation.mutateAsync(payload);
  };

  return (
    <DndContext sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
      <div className="flex h-full min-h-[540px] flex-col gap-3.5">
        {/* Kanban toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center rounded-full border border-[var(--tv-border)] bg-[var(--tv-surface)] p-0.5 shadow-2xs">
              {(
                [
                  { id: "status", label: "按状态", icon: Columns3 },
                  { id: "priority", label: "按优先级", icon: Flag },
                  { id: "type", label: "按类型", icon: Tag },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setGroupBy(id)}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition-colors",
                    groupBy === id
                      ? "bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]"
                      : "text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]",
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--tv-text-subtle)]" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="筛选看板卡片..."
                className="h-8 w-44 rounded-full border border-[var(--tv-border)] bg-[var(--tv-surface)] pr-3 pl-8 text-xs outline-none focus:border-[var(--tv-primary)]"
              />
            </div>

            <Button
              size="sm"
              variant={onlyMine ? "primary" : "subtle"}
              onClick={() => setOnlyMine((v) => !v)}
              className="h-8 text-xs"
            >
              <UserCheck className="h-3.5 w-3.5" />
              仅看我的
            </Button>
          </div>

          <Button size="sm" variant="primary" onClick={() => setQuickCreateOpen(true)} className="h-8 text-xs">
            <Plus className="h-3.5 w-3.5" />
            新建事项
          </Button>
        </div>

        {notice && (
          <div className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3.5 py-2 text-xs font-medium text-[var(--tv-text)] shadow-xs">
            {notice}
          </div>
        )}

        {/* Horizontally scrollable Kanban board */}
        {itemsQuery.isLoading ? (
          <div className="tv-card flex flex-1 items-center justify-center text-sm text-[var(--tv-text-muted)]">
            正在加载状态看板...
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 gap-3.5 overflow-x-auto pb-2">
            {columns.map((col) => (
              <KanbanColumn
                key={col.id}
                column={col}
                items={grouped.get(col.id) ?? []}
                onSelectItem={setSelectedItemId}
                onToggleDone={(item) =>
                  updateMutation.mutate({
                    itemId: item.id,
                    payload: { status: item.status === "done" ? "todo" : "done" },
                  })
                }
                onQuickAdd={handleQuickAdd}
              />
            ))}
          </div>
        )}
      </div>

      <DragOverlay>
        {activeItem ? (
          <div className="w-68">
            <KanbanCard
              item={activeItem}
              onSelect={() => {}}
              onToggleDone={() => {}}
              isOverlay
            />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
