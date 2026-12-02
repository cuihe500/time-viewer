import { ArrowUpDown, RotateCcw, Search, Sparkles, Star } from "lucide-react";
import type { ItemStatus, ItemType, ItemsQueryParams } from "@/api/items";
import {
  ITEM_PRIORITIES,
  ITEM_STATUSES,
  ITEM_STATUS_LABELS,
  ITEM_TYPES,
  ITEM_TYPE_META,
  PRIORITY_META,
} from "@/lib/itemUtils";
import { cn } from "@/lib/utils";

export type ListSortBy = NonNullable<ItemsQueryParams["sort_by"]>;

export interface ListFilterState {
  searchText: string;
  typeFilter: ItemType | "";
  statusFilter: ItemStatus | "";
  priorityFilter: string;
  assigneeFilter: string;
  fuzzyOnly: boolean;
  starredOnly: boolean;
  sortBy: ListSortBy;
  sortOrder: "asc" | "desc";
}

export function ListFilterBar({
  state,
  hasFilters,
  onChange,
  onReset,
}: {
  state: ListFilterState;
  hasFilters: boolean;
  onChange: (patch: Partial<ListFilterState>) => void;
  onReset: () => void;
}) {
  return (
    <section className="tv-card space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative min-w-52 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--tv-text-subtle)]" />
          <input
            type="text"
            value={state.searchText}
            onChange={(e) => onChange({ searchText: e.target.value })}
            placeholder="搜索标题、描述、等待对象或模糊时间..."
            className="h-9 w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] pr-3 pl-9 text-xs text-[var(--tv-text)] placeholder:text-[var(--tv-text-subtle)] focus:border-[var(--tv-primary)] focus:outline-none"
          />
        </div>

        <select
          aria-label="按类型筛选"
          value={state.typeFilter}
          onChange={(e) => onChange({ typeFilter: e.target.value as ItemType | "" })}
          className="h-9 rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 text-xs text-[var(--tv-text)] focus:border-[var(--tv-primary)] focus:outline-none"
        >
          <option value="">全部类型</option>
          {ITEM_TYPES.map((t) => (
            <option key={t} value={t}>
              {ITEM_TYPE_META[t].label}
            </option>
          ))}
        </select>

        <select
          aria-label="按状态筛选"
          value={state.statusFilter}
          onChange={(e) => onChange({ statusFilter: e.target.value as ItemStatus | "" })}
          className="h-9 rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 text-xs text-[var(--tv-text)] focus:border-[var(--tv-primary)] focus:outline-none"
        >
          <option value="">全部状态</option>
          {ITEM_STATUSES.map((st) => (
            <option key={st} value={st}>
              {ITEM_STATUS_LABELS[st]}
            </option>
          ))}
        </select>

        <select
          aria-label="按优先级筛选"
          value={state.priorityFilter}
          onChange={(e) => onChange({ priorityFilter: e.target.value })}
          className="h-9 rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 text-xs text-[var(--tv-text)] focus:border-[var(--tv-primary)] focus:outline-none"
        >
          <option value="">全部优先级</option>
          {ITEM_PRIORITIES.map((p) => (
            <option key={p} value={String(p)}>
              {PRIORITY_META[p].label}
            </option>
          ))}
        </select>

        <select
          aria-label="按负责人筛选"
          value={state.assigneeFilter}
          onChange={(e) => onChange({ assigneeFilter: e.target.value })}
          className="h-9 rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 text-xs text-[var(--tv-text)] focus:border-[var(--tv-primary)] focus:outline-none"
        >
          <option value="">全部负责人</option>
          <option value="me">指派给我</option>
          <option value="unassigned">未指派</option>
        </select>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--tv-border)]/70 pt-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onChange({ fuzzyOnly: !state.fuzzyOnly })}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
              state.fuzzyOnly
                ? "border-[var(--tv-primary)] bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]"
                : "border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]",
            )}
          >
            <Sparkles className="h-3 w-3" />
            仅模糊时间
          </button>
          <button
            type="button"
            onClick={() => onChange({ starredOnly: !state.starredOnly })}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
              state.starredOnly
                ? "border-amber-400 bg-amber-500/12 text-amber-700 dark:text-amber-300"
                : "border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]",
            )}
          >
            <Star className="h-3 w-3" />
            仅星标
          </button>
          {hasFilters && (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-xs text-[var(--tv-text-muted)] hover:bg-[var(--tv-surface-subtle)] hover:text-[var(--tv-text)]"
            >
              <RotateCcw className="h-3 w-3" />
              重置筛选
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 text-xs">
          <span className="text-[var(--tv-text-subtle)]">排序</span>
          <select
            aria-label="排序字段"
            value={state.sortBy}
            onChange={(e) => onChange({ sortBy: e.target.value as ListSortBy })}
            className="h-7 rounded-lg border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 text-xs text-[var(--tv-text)] focus:border-[var(--tv-primary)] focus:outline-none"
          >
            <option value="updated_at">最近更新</option>
            <option value="due_at">截止时间</option>
            <option value="start_at">开始时间</option>
            <option value="priority">优先级</option>
            <option value="created_at">创建时间</option>
          </select>
          <button
            type="button"
            onClick={() => onChange({ sortOrder: state.sortOrder === "asc" ? "desc" : "asc" })}
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 text-xs text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]"
            title="切换升降序"
          >
            <ArrowUpDown className="h-3 w-3" />
            {state.sortOrder === "asc" ? "升序" : "降序"}
          </button>
        </div>
      </div>
    </section>
  );
}
