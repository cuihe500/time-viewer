import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import {
  type Item,
  type ItemsQueryParams,
  scopeToQueryParams,
  useItemsQuery,
  useUpdateItemMutation,
} from "@/api/items";
import { useProjectsQuery } from "@/api/projects";
import {
  ItemCheckButton,
  ItemStarButton,
  ItemTimeBadge,
  ItemTypeBadge,
  PriorityBadge,
  UserAvatar,
} from "@/components/ItemBadges";
import { Button } from "@/components/ui/button";
import { ITEM_STATUS_LABELS } from "@/lib/itemUtils";
import { cn } from "@/lib/utils";
import { formatSpaceScopeLabel, useAppStore } from "@/stores/appStore";
import { ListBatchBar } from "./ListBatchBar";
import { ListFilterBar, type ListFilterState } from "./ListFilterBar";

const INITIAL_FILTERS: ListFilterState = {
  searchText: "",
  typeFilter: "",
  statusFilter: "",
  priorityFilter: "",
  assigneeFilter: "",
  fuzzyOnly: false,
  starredOnly: false,
  sortBy: "updated_at",
  sortOrder: "desc",
};

export function ListView() {
  const spaceScope = useAppStore((s) => s.spaceScope);
  const setSelectedItemId = useAppStore((s) => s.setSelectedItemId);
  const setQuickCreateOpen = useAppStore((s) => s.setQuickCreateOpen);

  const projectsQuery = useProjectsQuery(true);
  const projects = projectsQuery.data ?? [];

  const [filters, setFilters] = useState<ListFilterState>(INITIAL_FILTERS);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const queryParams = useMemo<ItemsQueryParams>(() => {
    const base = scopeToQueryParams(spaceScope);
    return {
      ...base,
      ...(filters.typeFilter ? { type: [filters.typeFilter] } : {}),
      ...(filters.statusFilter ? { status: [filters.statusFilter] } : {}),
      ...(filters.priorityFilter !== "" ? { priority: Number(filters.priorityFilter) } : {}),
      ...(filters.assigneeFilter ? { assignee_id: filters.assigneeFilter } : {}),
      ...(filters.fuzzyOnly ? { time_precision: "fuzzy" } : {}),
      ...(filters.starredOnly ? { starred: true } : {}),
      ...(filters.searchText.trim() ? { q: filters.searchText.trim() } : {}),
      sort_by: filters.sortBy,
      sort_order: filters.sortOrder,
    };
  }, [spaceScope, filters]);

  const itemsQuery = useItemsQuery(queryParams);
  const items = itemsQuery.data ?? [];
  const updateMutation = useUpdateItemMutation();

  const visibleIds = useMemo(() => new Set(items.map((i) => i.id)), [items]);
  const activeSelectedIds = useMemo(
    () => selectedIds.filter((id) => visibleIds.has(id)),
    [selectedIds, visibleIds],
  );
  const allSelected = items.length > 0 && activeSelectedIds.length === items.length;

  const hasFilters = Boolean(
    filters.searchText.trim() ||
      filters.typeFilter ||
      filters.statusFilter ||
      filters.priorityFilter !== "" ||
      filters.assigneeFilter ||
      filters.fuzzyOnly ||
      filters.starredOnly,
  );

  const toggleSelectAll = () => {
    setSelectedIds(allSelected ? [] : items.map((i) => i.id));
  };

  const toggleSelectOne = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleDone = (e: React.MouseEvent, item: Item) => {
    e.stopPropagation();
    updateMutation.mutate({
      itemId: item.id,
      payload: { status: item.status === "done" ? "todo" : "done" },
    });
  };

  const toggleStar = (e: React.MouseEvent, item: Item) => {
    e.stopPropagation();
    updateMutation.mutate({
      itemId: item.id,
      payload: { is_starred: !item.is_starred },
    });
  };

  const activeProject =
    spaceScope.kind !== "all" && spaceScope.projectId
      ? projects.find((p) => p.id === spaceScope.projectId)
      : undefined;
  const scopeLabel = formatSpaceScopeLabel(spaceScope, activeProject?.name);
  const now = new Date();

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight text-[var(--tv-text)]">多维清单</h1>
            <span className="rounded-full bg-[var(--tv-surface-subtle)] px-2.5 py-0.5 text-xs text-[var(--tv-text-muted)]">
              {scopeLabel} · {items.length} 条
            </span>
          </div>
          <p className="mt-0.5 text-xs text-[var(--tv-text-muted)]">
            按类型、状态、优先级、负责人与模糊时间组合整理，支持多选批量改期与跨项目移动。
          </p>
        </div>

        <Button variant="primary" size="sm" onClick={() => setQuickCreateOpen(true)}>
          <Plus className="h-4 w-4" />
          新建事项
        </Button>
      </div>

      <ListFilterBar
        state={filters}
        hasFilters={hasFilters}
        onChange={(patch) => setFilters((prev) => ({ ...prev, ...patch }))}
        onReset={() => setFilters((prev) => ({ ...INITIAL_FILTERS, sortBy: prev.sortBy, sortOrder: prev.sortOrder }))}
      />

      <ListBatchBar
        selectedIds={activeSelectedIds}
        projects={projects}
        onClearSelection={() => setSelectedIds([])}
      />

      <section className="tv-card overflow-hidden">
        <div className="flex items-center gap-3 border-b border-[var(--tv-border)] bg-[var(--tv-surface-subtle)]/50 px-4 py-2.5 text-xs font-medium text-[var(--tv-text-muted)]">
          <input
            type="checkbox"
            checked={allSelected}
            onChange={toggleSelectAll}
            aria-label="全选当前列表事项"
            className="h-4 w-4 cursor-pointer accent-[var(--tv-primary)]"
          />
          <span className="flex-1">事项与标签</span>
          <span className="hidden w-24 md:inline">状态</span>
          <span className="hidden w-32 sm:inline">时间 / 排期</span>
          <span className="hidden w-28 lg:inline">空间 / 项目</span>
          <span className="hidden w-16 text-right md:inline">负责</span>
        </div>

        {itemsQuery.isLoading ? (
          <div className="p-10 text-center text-sm text-[var(--tv-text-muted)]">正在加载清单...</div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-[var(--tv-text)]">
              {hasFilters ? "没有符合当前筛选条件的事项" : "当前空间还没有事项"}
            </p>
            <p className="mt-1 text-xs text-[var(--tv-text-muted)]">
              {hasFilters ? "试试放宽筛选条件，或重置筛选查看全部。" : "点击右上角「新建事项」开始你的轻盈规划。"}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-[var(--tv-border)]/70">
            {items.map((item) => {
              const checked = activeSelectedIds.includes(item.id);
              const isDone = item.status === "done";
              return (
                <li
                  key={item.id}
                  onClick={() => setSelectedItemId(item.id)}
                  className={cn(
                    "group flex cursor-pointer items-center gap-3 px-4 py-3 transition-colors hover:bg-[var(--tv-bg)]/80",
                    checked && "bg-[var(--tv-primary-soft)]/35",
                  )}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onClick={(e) => toggleSelectOne(e, item.id)}
                    onChange={() => {}}
                    aria-label={`选择 ${item.title}`}
                    className="h-4 w-4 shrink-0 cursor-pointer accent-[var(--tv-primary)]"
                  />

                  <ItemCheckButton
                    done={isDone}
                    label={isDone ? `取消完成 ${item.title}` : `完成 ${item.title}`}
                    onToggle={(e) => toggleDone(e, item)}
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <ItemTypeBadge type={item.type} compact />
                      <span
                        className={cn(
                          "truncate text-sm font-medium",
                          isDone ? "text-[var(--tv-text-subtle)] line-through" : "text-[var(--tv-text)]",
                        )}
                      >
                        {item.title}
                      </span>
                      <PriorityBadge priority={item.priority} />
                      {item.subtask_total > 0 && (
                        <span className="rounded-md bg-[var(--tv-surface-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--tv-text-muted)]">
                          {item.subtask_done}/{item.subtask_total}
                        </span>
                      )}
                    </div>

                    {(item.waiting_for || item.tags.length > 0) && (
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--tv-text-subtle)]">
                        {item.waiting_for && (
                          <span className="text-[var(--tv-type-followup-fg)]">等：{item.waiting_for}</span>
                        )}
                        {item.tags.slice(0, 4).map((tag) => (
                          <span
                            key={tag}
                            className="rounded-full bg-[var(--tv-surface-subtle)] px-2 py-0.5 text-[10px] text-[var(--tv-text-muted)]"
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <span className="hidden w-24 shrink-0 text-xs text-[var(--tv-text-muted)] md:inline">
                    {ITEM_STATUS_LABELS[item.status]}
                  </span>

                  <div className="hidden w-32 shrink-0 sm:block">
                    <ItemTimeBadge item={item} now={now} />
                  </div>

                  <div className="hidden w-28 shrink-0 items-center gap-1.5 truncate text-xs text-[var(--tv-text-muted)] lg:flex">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: item.project.color }}
                    />
                    <span className="truncate">{item.project.name}</span>
                  </div>

                  <div className="flex w-16 shrink-0 items-center justify-end gap-1">
                    {item.assignee && (
                      <UserAvatar
                        displayName={item.assignee.display_name}
                        color={item.assignee.avatar_color}
                        size="xs"
                      />
                    )}
                    <ItemStarButton
                      starred={item.is_starred}
                      onToggle={(e) => toggleStar(e, item)}
                      className={cn(!item.is_starred && "opacity-0 group-hover:opacity-100")}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
