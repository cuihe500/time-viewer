import { useDraggable, useDroppable } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { CheckSquare, Clock3, Plus, Star } from "lucide-react";
import { type FormEvent, useState } from "react";
import type { Item } from "@/api/items";
import { ItemCheckButton } from "@/components/ItemBadges";
import { ITEM_TYPE_META, getPriorityMeta } from "@/lib/itemUtils";
import type { KanbanColumnDef } from "@/lib/kanbanUtils";
import { cn } from "@/lib/utils";

function formatCompactTime(item: Item): string | null {
  if (item.time_precision === "fuzzy" && item.fuzzy_time_label) return item.fuzzy_time_label;
  const iso = item.due_at ?? item.start_at;
  if (!iso) return null;
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function KanbanCard({
  item,
  onSelect,
  onToggleDone,
  isOverlay = false,
}: {
  item: Item;
  onSelect: (id: string) => void;
  onToggleDone: (item: Item) => void;
  isOverlay?: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `kanban-item:${item.id}`,
    data: { kind: "kanban-item", item },
    disabled: isOverlay,
  });

  const typeMeta = ITEM_TYPE_META[item.type];
  const prioMeta = getPriorityMeta(item.priority);
  const timeLabel = formatCompactTime(item);

  const style = !isOverlay && transform ? { transform: CSS.Translate.toString(transform) } : undefined;

  return (
    <div
      ref={isOverlay ? undefined : setNodeRef}
      style={style}
      {...(isOverlay ? {} : listeners)}
      {...(isOverlay ? {} : attributes)}
      data-kanban-item-id={item.id}
      onClick={() => onSelect(item.id)}
      className={cn(
        "group cursor-grab rounded-[14px] border border-[var(--tv-border)] bg-[var(--tv-surface)] p-3 shadow-2xs transition-all hover:border-[var(--tv-primary)]/50 hover:shadow-sm active:cursor-grabbing",
        isDragging && "opacity-35",
        isOverlay && "rotate-1 shadow-xl ring-2 ring-[var(--tv-primary)]/40",
      )}
    >
      <div className="flex items-start gap-2">
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="mt-0.5"
        >
          <ItemCheckButton
            done={item.status === "done"}
            label={item.status === "done" ? "标记未完成" : "标记已完成"}
            onToggle={() => onToggleDone(item)}
          />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: typeMeta.dotVar }}
            />
            <p
              className={cn(
                "line-clamp-2 text-xs font-medium leading-snug text-[var(--tv-text)]",
                item.status === "done" && "line-through opacity-60",
              )}
            >
              {item.title}
            </p>
            {item.is_starred && <Star className="ml-auto h-3 w-3 shrink-0 fill-amber-400 text-amber-400" />}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
            <span className={cn("rounded-full px-1.5 py-0.5 font-medium", prioMeta.className)}>
              {prioMeta.shortLabel}
            </span>

            {timeLabel && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-[var(--tv-surface-subtle)] px-1.5 py-0.5 text-[var(--tv-text-muted)]">
                <Clock3 className="h-2.5 w-2.5" />
                {timeLabel}
              </span>
            )}

            {item.subtask_total > 0 && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-[var(--tv-surface-subtle)] px-1.5 py-0.5 text-[var(--tv-text-muted)]">
                <CheckSquare className="h-2.5 w-2.5" />
                {item.subtask_done}/{item.subtask_total}
              </span>
            )}

            {item.waiting_for && (
              <span className="rounded-full bg-[var(--tv-type-followup-bg)] px-1.5 py-0.5 text-[var(--tv-type-followup-fg)]">
                等 {item.waiting_for}
              </span>
            )}
          </div>

          <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-[var(--tv-text-subtle)]">
            <span className="inline-flex min-w-0 items-center gap-1">
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: item.project.color }}
              />
              <span className="truncate">{item.project.name}</span>
            </span>

            {item.assignee && (
              <span
                className="flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold text-white"
                style={{ backgroundColor: item.assignee.avatar_color }}
                title={item.assignee.display_name}
              >
                {item.assignee.display_name.slice(0, 1).toUpperCase()}
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function KanbanColumn({
  column,
  items,
  onSelectItem,
  onToggleDone,
  onQuickAdd,
}: {
  column: KanbanColumnDef;
  items: Item[];
  onSelectItem: (id: string) => void;
  onToggleDone: (item: Item) => void;
  onQuickAdd: (columnId: string, title: string) => Promise<void>;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `kanban-col:${column.id}`,
    data: { kind: "kanban-col", columnId: column.id },
  });

  const [adding, setAdding] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const title = draftTitle.trim();
    if (!title || saving) return;
    setSaving(true);
    try {
      await onQuickAdd(column.id, title);
      setDraftTitle("");
      setAdding(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      ref={setNodeRef}
      data-kanban-col={column.id}
      aria-label={`看板列：${column.label}`}
      className={cn(
        "flex h-full w-72 shrink-0 flex-col rounded-[var(--tv-radius-card)] border border-[var(--tv-border)] bg-[var(--tv-surface-subtle)]/45 p-2.5 transition-colors",
        isOver && "border-[var(--tv-primary)] bg-[var(--tv-primary-soft)]/35 ring-2 ring-[var(--tv-primary)]/30",
      )}
    >
      <div className="mb-2.5 flex items-center justify-between px-1.5">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: column.accentColor }} />
          <h3 className="text-xs font-semibold text-[var(--tv-text)]">{column.label}</h3>
        </div>
        <span className="rounded-full bg-[var(--tv-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--tv-text-muted)] shadow-2xs">
          {items.length}
        </span>
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5">
        {items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--tv-border)] px-3 py-6 text-center text-[11px] text-[var(--tv-text-subtle)]">
            拖拽卡片到此处
          </div>
        ) : (
          items.map((item) => (
            <KanbanCard
              key={item.id}
              item={item}
              onSelect={onSelectItem}
              onToggleDone={onToggleDone}
            />
          ))
        )}
      </div>

      <div className="mt-2 pt-1">
        {adding ? (
          <form onSubmit={handleSubmit} className="space-y-1.5 rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface)] p-2">
            <input
              type="text"
              autoFocus
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              placeholder={`添加到「${column.label}」...`}
              className="w-full bg-transparent text-xs outline-none"
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setAdding(false);
                  setDraftTitle("");
                }}
                className="cursor-pointer rounded-lg px-2 py-1 text-[11px] text-[var(--tv-text-muted)] hover:bg-[var(--tv-surface-subtle)]"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={!draftTitle.trim() || saving}
                className="cursor-pointer rounded-lg bg-[var(--tv-primary)] px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-50"
              >
                添加
              </button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="flex w-full cursor-pointer items-center justify-center gap-1 rounded-xl py-1.5 text-xs font-medium text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-surface)] hover:text-[var(--tv-text)]"
          >
            <Plus className="h-3.5 w-3.5" />
            快速添加
          </button>
        )}
      </div>
    </section>
  );
}
