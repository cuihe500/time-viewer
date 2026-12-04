import { useDraggable } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { CalendarPlus, ChevronRight, Clock3, GripVertical, Sparkles } from "lucide-react";
import type { Item } from "@/api/items";
import { ITEM_TYPE_META, getPriorityMeta } from "@/lib/itemUtils";
import { cn } from "@/lib/utils";

function PoolItemCard({
  item,
  onSelect,
  onQuickScheduleToday,
}: {
  item: Item;
  onSelect: (id: string) => void;
  onQuickScheduleToday?: (item: Item) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `pool-item:${item.id}`,
    data: { kind: "pool-item", item },
  });
  const typeMeta = ITEM_TYPE_META[item.type];
  const priorityMeta = getPriorityMeta(item.priority);

  const style = transform
    ? { transform: CSS.Translate.toString(transform) }
    : undefined;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "group relative rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-surface)] p-2.5 shadow-2xs transition-all hover:border-[var(--tv-primary)]/60",
        isDragging && "z-50 opacity-85 shadow-lg ring-2 ring-[var(--tv-primary)]/40",
      )}
    >
      <div className="flex items-start gap-2">
        <button
          type="button"
          {...listeners}
          {...attributes}
          className="mt-0.5 cursor-grab touch-none rounded p-0.5 text-[var(--tv-text-subtle)] hover:bg-[var(--tv-surface-subtle)] hover:text-[var(--tv-text)] active:cursor-grabbing"
          aria-label={`拖拽排期：${item.title}`}
          title="拖到左侧时间轴或日历落定日期"
        >
          <GripVertical className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => onSelect(item.id)}
          className="min-w-0 flex-1 cursor-pointer text-left"
        >
          <div className="flex items-center gap-1.5">
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: typeMeta.dotVar }}
            />
            <span className="truncate text-xs font-medium text-[var(--tv-text)]">
              {item.title}
            </span>
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--tv-primary-soft)] px-2 py-0.5 font-medium text-[var(--tv-primary)]">
              <Clock3 className="h-2.5 w-2.5" />
              {item.fuzzy_time_label || "待排期"}
            </span>
            <span className={cn("rounded-full px-1.5 py-0.5 font-medium", priorityMeta.className)}>
              {priorityMeta.shortLabel}
            </span>
            <span className="inline-flex items-center gap-1 truncate text-[var(--tv-text-subtle)]">
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: item.project.color }}
              />
              <span className="truncate max-w-20">{item.project.name}</span>
            </span>
          </div>
        </button>

        {onQuickScheduleToday && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onQuickScheduleToday(item);
            }}
            className="shrink-0 cursor-pointer rounded-md p-1 text-[var(--tv-text-subtle)] opacity-0 transition-opacity group-hover:opacity-100 hover:bg-[var(--tv-primary-soft)] hover:text-[var(--tv-primary)]"
            title="快速排到今天"
            aria-label={`快速排到今天：${item.title}`}
          >
            <CalendarPlus className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

export function UnscheduledPoolPanel({
  items,
  open,
  onClose,
  onSelectItem,
  onQuickScheduleToday,
  hint = "拖拽卡片到左侧时间轴任意日期即可落定排期",
}: {
  items: Item[];
  open: boolean;
  onClose: () => void;
  onSelectItem: (id: string) => void;
  onQuickScheduleToday?: (item: Item) => void;
  hint?: string;
}) {
  if (!open) return null;

  return (
    <aside
      aria-label="待排期池"
      className="flex w-72 shrink-0 flex-col rounded-[var(--tv-radius-card)] border border-[var(--tv-border)] bg-[var(--tv-surface)]/80 shadow-[var(--tv-shadow-card)]"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--tv-border)] px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Sparkles className="h-3.5 w-3.5 text-[var(--tv-primary)]" />
          <h3 className="text-xs font-semibold text-[var(--tv-text)]">待排期池</h3>
          <span className="rounded-full bg-[var(--tv-surface-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--tv-text-muted)]">
            {items.length}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="cursor-pointer rounded-lg p-1 text-[var(--tv-text-muted)] hover:bg-[var(--tv-surface-subtle)] hover:text-[var(--tv-text)]"
          title="收起待排期池"
          aria-label="收起待排期池"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      <p className="border-b border-[var(--tv-border)]/70 bg-[var(--tv-surface-subtle)]/40 px-3.5 py-2 text-[11px] leading-relaxed text-[var(--tv-text-muted)]">
        {hint}
      </p>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--tv-border)] px-3 py-6 text-center text-xs text-[var(--tv-text-subtle)]">
            当前没有待排期或模糊时间事项，所有任务均已落定排期。
          </div>
        ) : (
          items.map((item) => (
            <PoolItemCard
              key={item.id}
              item={item}
              onSelect={onSelectItem}
              onQuickScheduleToday={onQuickScheduleToday}
            />
          ))
        )}
      </div>
    </aside>
  );
}
