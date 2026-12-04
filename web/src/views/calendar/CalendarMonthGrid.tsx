import { useDroppable } from "@dnd-kit/core";
import type { MouseEvent as ReactMouseEvent } from "react";
import type { Item } from "@/api/items";
import { type CalendarDayCell, itemTouchesDay } from "@/lib/calendarUtils";
import { ITEM_TYPE_META } from "@/lib/itemUtils";
import { cn } from "@/lib/utils";

const WEEKDAY_HEADERS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

function formatPillTime(item: Item): string {
  if (item.time_precision !== "exact") return "";
  const iso = item.start_at ?? item.due_at;
  if (!iso) return "";
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function MonthDayCell({
  cell,
  dayItems,
  onSelectItem,
  onSelectDay,
  onHoverItem,
  onLeaveItem,
}: {
  cell: CalendarDayCell;
  dayItems: Item[];
  onSelectItem: (id: string) => void;
  onSelectDay: (day: Date) => void;
  onHoverItem: (item: Item, e: ReactMouseEvent) => void;
  onLeaveItem: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `cal-day:${cell.dateKey}`,
    data: { kind: "cal-day", dateKey: cell.dateKey },
  });

  const visible = dayItems.slice(0, 4);
  const overflow = dayItems.length - visible.length;

  return (
    <div
      ref={setNodeRef}
      data-cal-day={cell.dateKey}
      className={cn(
        "flex min-h-[116px] flex-col border-r border-b border-[var(--tv-border)]/70 p-1.5 transition-colors last:border-r-0",
        cell.isWeekend && "bg-[var(--tv-surface-subtle)]/30",
        !cell.isCurrentMonth && "bg-[var(--tv-bg)]/70 opacity-60",
        isOver && "bg-[var(--tv-primary-soft)]/50 ring-2 ring-inset ring-[var(--tv-primary)]/60",
      )}
    >
      <div className="mb-1 flex items-center justify-between px-1">
        <button
          type="button"
          onClick={() => onSelectDay(cell.date)}
          className={cn(
            "inline-flex h-6 min-w-6 cursor-pointer items-center justify-center rounded-full px-1.5 text-xs font-medium transition-colors hover:bg-[var(--tv-surface-hover)]",
            cell.isToday
              ? "bg-[var(--tv-primary)] font-semibold text-white hover:bg-[var(--tv-primary)]"
              : "text-[var(--tv-text)]",
          )}
          title="切换到该日时间块视图"
        >
          {cell.date.getDate()}
        </button>
        {dayItems.length > 0 && (
          <span className="text-[10px] text-[var(--tv-text-subtle)]">{dayItems.length}项</span>
        )}
      </div>

      <div className="space-y-1">
        {visible.map((item) => {
          const meta = ITEM_TYPE_META[item.type];
          const timeLabel = formatPillTime(item);
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectItem(item.id)}
              onMouseEnter={(e) => onHoverItem(item, e)}
              onMouseMove={(e) => onHoverItem(item, e)}
              onMouseLeave={onLeaveItem}
              style={{ backgroundColor: meta.bgVar, color: meta.fgVar }}
              className={cn(
                "flex w-full cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-left text-[11px] font-medium transition-opacity hover:opacity-85",
                item.status === "done" && "line-through opacity-55",
              )}
            >
              <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: meta.dotVar }} />
              {timeLabel && <span className="shrink-0 text-[10px] opacity-80">{timeLabel}</span>}
              <span className="truncate">{item.title}</span>
              {item.assignee && (
                <span
                  className="ml-auto flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full text-[8px] font-semibold text-white"
                  style={{ backgroundColor: item.assignee.avatar_color }}
                >
                  {item.assignee.display_name.slice(0, 1)}
                </span>
              )}
            </button>
          );
        })}

        {overflow > 0 && (
          <button
            type="button"
            onClick={() => onSelectDay(cell.date)}
            className="w-full cursor-pointer rounded px-1.5 py-0.5 text-left text-[10px] font-medium text-[var(--tv-primary)] hover:bg-[var(--tv-primary-soft)]/50"
          >
            + 还有 {overflow} 项...
          </button>
        )}
      </div>
    </div>
  );
}

export function CalendarMonthGrid({
  cells,
  items,
  onSelectItem,
  onSelectDay,
  onHoverItem,
  onLeaveItem,
}: {
  cells: CalendarDayCell[];
  items: Item[];
  onSelectItem: (id: string) => void;
  onSelectDay: (day: Date) => void;
  onHoverItem: (item: Item, e: ReactMouseEvent) => void;
  onLeaveItem: () => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[var(--tv-radius-card)] border border-[var(--tv-border)] bg-[var(--tv-surface)] shadow-[var(--tv-shadow-card)]">
      <div className="grid grid-cols-7 border-b border-[var(--tv-border)] bg-[var(--tv-surface-subtle)]/55">
        {WEEKDAY_HEADERS.map((label, idx) => (
          <div
            key={label}
            className={cn(
              "py-2 text-center text-xs font-semibold",
              idx >= 5 ? "text-[var(--tv-primary)]/80" : "text-[var(--tv-text-muted)]",
            )}
          >
            {label}
          </div>
        ))}
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-7 overflow-y-auto">
        {cells.map((cell) => {
          const dayItems = items.filter((it) => itemTouchesDay(it, cell.date));
          return (
            <MonthDayCell
              key={cell.dateKey}
              cell={cell}
              dayItems={dayItems}
              onSelectItem={onSelectItem}
              onSelectDay={onSelectDay}
              onHoverItem={onHoverItem}
              onLeaveItem={onLeaveItem}
            />
          );
        })}
      </div>
    </div>
  );
}
