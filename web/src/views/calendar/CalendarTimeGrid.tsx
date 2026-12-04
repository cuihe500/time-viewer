import { useDroppable } from "@dnd-kit/core";
import { type MouseEvent as ReactMouseEvent, useEffect, useRef } from "react";
import type { Item } from "@/api/items";
import { type CalendarDayCell, partitionDayItems } from "@/lib/calendarUtils";
import { ITEM_TYPE_META } from "@/lib/itemUtils";
import { cn } from "@/lib/utils";

const HOUR_HEIGHT = 56;
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const WEEKDAY_SHORT = ["日", "一", "二", "三", "四", "五", "六"];

function formatMinLabel(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function AllDayDropCell({
  cell,
  allDayItems,
  onSelectItem,
  onHoverItem,
  onLeaveItem,
}: {
  cell: CalendarDayCell;
  allDayItems: Item[];
  onSelectItem: (id: string) => void;
  onHoverItem: (item: Item, e: ReactMouseEvent) => void;
  onLeaveItem: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `cal-day:${cell.dateKey}`,
    data: { kind: "cal-day", dateKey: cell.dateKey },
  });

  return (
    <div
      ref={setNodeRef}
      className={cn(
        "min-h-9 space-y-1 border-r border-[var(--tv-border)]/70 p-1 last:border-r-0",
        isOver && "bg-[var(--tv-primary-soft)]/50",
      )}
    >
      {allDayItems.map((it) => {
        const meta = ITEM_TYPE_META[it.type];
        return (
          <button
            key={it.id}
            type="button"
            onClick={() => onSelectItem(it.id)}
            onMouseEnter={(e) => onHoverItem(it, e)}
            onMouseMove={(e) => onHoverItem(it, e)}
            onMouseLeave={onLeaveItem}
            style={{ backgroundColor: meta.bgVar, color: meta.fgVar }}
            className="flex w-full cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-left text-[11px] font-medium hover:opacity-85"
          >
            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: meta.dotVar }} />
            <span className="truncate">{it.title}</span>
          </button>
        );
      })}
    </div>
  );
}

function HourDropSlot({ dateKey, hour }: { dateKey: string; hour: number }) {
  const { setNodeRef, isOver } = useDroppable({
    id: `cal-slot:${dateKey}:${hour}`,
    data: { kind: "cal-slot", dateKey, hour },
  });

  return (
    <div
      ref={setNodeRef}
      data-cal-slot={`${dateKey}:${hour}`}
      style={{ height: HOUR_HEIGHT }}
      className={cn(
        "border-b border-[var(--tv-border)]/45 transition-colors",
        isOver && "bg-[var(--tv-primary-soft)]/60 ring-1 ring-inset ring-[var(--tv-primary)]/50",
      )}
    />
  );
}

export function CalendarTimeGrid({
  days,
  items,
  onSelectItem,
  onHoverItem,
  onLeaveItem,
}: {
  days: CalendarDayCell[];
  items: Item[];
  onSelectItem: (id: string) => void;
  onHoverItem: (item: Item, e: ReactMouseEvent) => void;
  onLeaveItem: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 8 * HOUR_HEIGHT - 16;
    }
  }, [days.length]);

  const now = new Date();
  const nowTopPx = ((now.getHours() * 60 + now.getMinutes()) / 60) * HOUR_HEIGHT;

  const partitioned = days.map((cell) => ({
    cell,
    ...partitionDayItems(items, cell.date),
  }));

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[var(--tv-radius-card)] border border-[var(--tv-border)] bg-[var(--tv-surface)] shadow-[var(--tv-shadow-card)]">
      {/* Header row with day titles */}
      <div className="flex border-b border-[var(--tv-border)] bg-[var(--tv-surface-subtle)]/55">
        <div className="w-16 shrink-0 border-r border-[var(--tv-border)] py-2 text-center text-[11px] font-medium text-[var(--tv-text-subtle)]">
          全天
        </div>
        <div className="grid flex-1" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
          {days.map((cell) => (
            <div
              key={cell.dateKey}
              className={cn(
                "flex flex-col items-center border-r border-[var(--tv-border)]/70 py-2 last:border-r-0",
                cell.isToday && "bg-[var(--tv-primary-soft)]/45",
              )}
            >
              <span className="text-[11px] text-[var(--tv-text-muted)]">
                周{WEEKDAY_SHORT[cell.date.getDay()]}
              </span>
              <span
                className={cn(
                  "mt-0.5 flex h-7 w-7 items-center justify-center rounded-full text-sm font-semibold",
                  cell.isToday
                    ? "bg-[var(--tv-primary)] text-white"
                    : "text-[var(--tv-text)]",
                )}
              >
                {cell.date.getDate()}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* All-day items band */}
      <div className="flex border-b border-[var(--tv-border)] bg-[var(--tv-bg)]/45">
        <div className="flex w-16 shrink-0 items-center justify-center border-r border-[var(--tv-border)] text-[10px] text-[var(--tv-text-subtle)]">
          跨天/全天
        </div>
        <div className="grid flex-1" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
          {partitioned.map(({ cell, allDayItems }) => (
            <AllDayDropCell
              key={cell.dateKey}
              cell={cell}
              allDayItems={allDayItems}
              onSelectItem={onSelectItem}
              onHoverItem={onHoverItem}
              onLeaveItem={onLeaveItem}
            />
          ))}
        </div>
      </div>

      {/* Scrollable 24-hour time-blocking grid */}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        <div className="relative flex" style={{ height: 24 * HOUR_HEIGHT }}>
          {/* Time axis gutter */}
          <div className="w-16 shrink-0 border-r border-[var(--tv-border)] bg-[var(--tv-surface)]">
            {HOURS.map((h) => (
              <div
                key={h}
                style={{ height: HOUR_HEIGHT }}
                className="pr-2 pt-1 text-right text-[10px] font-medium text-[var(--tv-text-subtle)]"
              >
                {String(h).padStart(2, "0")}:00
              </div>
            ))}
          </div>

          {/* Day columns */}
          <div
            className="relative grid flex-1"
            style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
          >
            {partitioned.map(({ cell, timedBlocks }) => (
              <div
                key={cell.dateKey}
                className={cn(
                  "relative border-r border-[var(--tv-border)]/70 last:border-r-0",
                  cell.isWeekend && "bg-[var(--tv-surface-subtle)]/20",
                )}
              >
                {HOURS.map((h) => (
                  <HourDropSlot key={h} dateKey={cell.dateKey} hour={h} />
                ))}

                {/* Current time indicator on today's column */}
                {cell.isToday && (
                  <div
                    style={{ top: nowTopPx }}
                    className="pointer-events-none absolute inset-x-0 z-20 flex items-center"
                  >
                    <span className="-ml-1 h-2 w-2 rounded-full bg-[var(--tv-type-milestone-dot)]" />
                    <span className="h-0.5 flex-1 bg-[var(--tv-type-milestone-dot)]" />
                  </div>
                )}

                {/* Positioned timed event blocks */}
                {timedBlocks.map((block) => {
                  const meta = ITEM_TYPE_META[block.item.type];
                  const top = (block.startMin / 60) * HOUR_HEIGHT;
                  const height = Math.max(24, ((block.endMin - block.startMin) / 60) * HOUR_HEIGHT - 2);
                  const widthPct = 100 / block.totalColumns;
                  const leftPct = block.column * widthPct;

                  return (
                    <button
                      key={block.item.id}
                      type="button"
                      onClick={() => onSelectItem(block.item.id)}
                      onMouseEnter={(e) => onHoverItem(block.item, e)}
                      onMouseMove={(e) => onHoverItem(block.item, e)}
                      onMouseLeave={onLeaveItem}
                      style={{
                        top,
                        height,
                        left: `calc(${leftPct}% + 3px)`,
                        width: `calc(${widthPct}% - 6px)`,
                        backgroundColor: meta.bgVar,
                        borderLeftColor: meta.dotVar,
                        color: meta.fgVar,
                      }}
                      className={cn(
                        "absolute z-10 flex cursor-pointer flex-col overflow-hidden rounded-lg border-l-3 px-2 py-1 text-left shadow-2xs transition-shadow hover:shadow-md",
                        block.item.status === "done" && "line-through opacity-60",
                      )}
                    >
                      <span className="text-[10px] font-medium opacity-80">
                        {formatMinLabel(block.startMin)} – {formatMinLabel(block.endMin)}
                      </span>
                      <span className="truncate text-xs font-semibold leading-snug">
                        {block.item.title}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
