import { DndContext, type DragEndEvent, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { ChevronLeft, ChevronRight, PanelRightClose, PanelRightOpen, Plus } from "lucide-react";
import { type MouseEvent as ReactMouseEvent, useMemo, useState } from "react";
import {
  type Item,
  scopeToQueryParams,
  useItemsQuery,
  useRescheduleItemMutation,
} from "@/api/items";
import { UnscheduledPoolPanel } from "@/components/UnscheduledPoolPanel";
import { Button } from "@/components/ui/button";
import {
  type CalendarMode,
  buildDayCellSchedule,
  buildHourSlotSchedule,
  buildMonthGrid,
  buildWeekDays,
  formatCalendarTitle,
  formatLocalDateKey,
  parseLocalDateKey,
  shiftCalendarAnchor,
} from "@/lib/calendarUtils";
import { isUnscheduledPoolItem } from "@/lib/ganttUtils";
import { startOfLocalDay } from "@/lib/itemUtils";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/stores/appStore";
import { GanttHoverCard } from "@/views/gantt/GanttHoverCard";
import { CalendarMonthGrid } from "./CalendarMonthGrid";
import { CalendarTimeGrid } from "./CalendarTimeGrid";

const MODE_LABELS: Record<CalendarMode, string> = {
  month: "月视图",
  week: "周视图",
  day: "日时间块",
};

export function CalendarView() {
  const spaceScope = useAppStore((s) => s.spaceScope);
  const setSelectedItemId = useAppStore((s) => s.setSelectedItemId);
  const setQuickCreateOpen = useAppStore((s) => s.setQuickCreateOpen);

  const [mode, setMode] = useState<CalendarMode>("month");
  const [anchor, setAnchor] = useState<Date>(() => startOfLocalDay(new Date()));
  const [poolOpen, setPoolOpen] = useState(true);
  const [hoverInfo, setHoverInfo] = useState<{ item: Item; x: number; y: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const scopeParams = useMemo(() => scopeToQueryParams(spaceScope), [spaceScope]);
  const itemsQuery = useItemsQuery({ ...scopeParams, include_subtasks: false });
  const rescheduleMutation = useRescheduleItemMutation();

  const items = itemsQuery.data ?? [];
  const poolItems = useMemo(() => items.filter(isUnscheduledPoolItem), [items]);
  const monthCells = useMemo(() => buildMonthGrid(anchor), [anchor]);
  const weekDays = useMemo(() => buildWeekDays(anchor), [anchor]);
  const singleDayCells = useMemo(() => {
    const todayKey = formatLocalDateKey(new Date());
    const key = formatLocalDateKey(anchor);
    const dow = anchor.getDay();
    return [
      {
        date: anchor,
        dateKey: key,
        isCurrentMonth: true,
        isToday: key === todayKey,
        isWeekend: dow === 0 || dow === 6,
      },
    ];
  }, [anchor]);

  const showNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((curr) => (curr === msg ? null : curr)), 3000);
  };

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const handleDragEnd = (event: DragEndEvent) => {
    const activeData = event.active.data.current as { kind?: string; item?: Item } | undefined;
    const overData = event.over?.data.current as
      | { kind?: "cal-day" | "cal-slot"; dateKey?: string; hour?: number }
      | undefined;

    if (activeData?.kind !== "pool-item" || !activeData.item || !overData?.dateKey) return;
    const targetDay = parseLocalDateKey(overData.dateKey);

    if (overData.kind === "cal-slot" && typeof overData.hour === "number") {
      const sched = buildHourSlotSchedule(targetDay, overData.hour);
      rescheduleMutation.mutate(
        { itemId: activeData.item.id, payload: { ...sched, cascade_dependents: false, dry_run: false } },
        {
          onSuccess: () =>
            showNotice(
              `已将「${activeData.item!.title}」排入 ${overData.dateKey} ${String(overData.hour).padStart(2, "0")}:00`,
            ),
        },
      );
      return;
    }

    const sched = buildDayCellSchedule(targetDay);
    rescheduleMutation.mutate(
      { itemId: activeData.item.id, payload: { ...sched, cascade_dependents: false, dry_run: false } },
      { onSuccess: () => showNotice(`已将「${activeData.item!.title}」排入 ${overData.dateKey}`) },
    );
  };

  const handleQuickScheduleToday = (item: Item) => {
    const today = startOfLocalDay(new Date());
    const sched = mode === "month" ? buildDayCellSchedule(today) : buildHourSlotSchedule(today, 10);
    rescheduleMutation.mutate(
      { itemId: item.id, payload: { ...sched, cascade_dependents: false, dry_run: false } },
      { onSuccess: () => showNotice(`已将「${item.title}」排入今天`) },
    );
  };

  return (
    <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
      <div className="flex h-full min-h-[540px] flex-col gap-3.5">
        {/* Calendar toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="inline-flex items-center rounded-full border border-[var(--tv-border)] bg-[var(--tv-surface)] p-0.5 shadow-2xs">
              {(["month", "week", "day"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={cn(
                    "cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition-colors",
                    mode === m
                      ? "bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]"
                      : "text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]",
                  )}
                >
                  {MODE_LABELS[m]}
                </button>
              ))}
            </div>

            <div className="inline-flex items-center gap-1 rounded-full border border-[var(--tv-border)] bg-[var(--tv-surface)] px-1.5 py-0.5">
              <button
                type="button"
                onClick={() => setAnchor((a) => shiftCalendarAnchor(a, mode, -1))}
                className="cursor-pointer rounded-full p-1 text-[var(--tv-text-muted)] hover:bg-[var(--tv-surface-subtle)] hover:text-[var(--tv-text)]"
                aria-label="上一周期"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setAnchor(startOfLocalDay(new Date()))}
                className="cursor-pointer rounded-full px-2.5 py-0.5 text-xs font-medium text-[var(--tv-text)] hover:bg-[var(--tv-surface-subtle)]"
              >
                今天
              </button>
              <button
                type="button"
                onClick={() => setAnchor((a) => shiftCalendarAnchor(a, mode, 1))}
                className="cursor-pointer rounded-full p-1 text-[var(--tv-text-muted)] hover:bg-[var(--tv-surface-subtle)] hover:text-[var(--tv-text)]"
                aria-label="下一周期"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            <h2 className="text-sm font-semibold text-[var(--tv-text)]">
              {formatCalendarTitle(anchor, mode)}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <Button size="sm" variant="subtle" onClick={() => setQuickCreateOpen(true)} className="h-8 text-xs">
              <Plus className="h-3.5 w-3.5" />
              新建日程
            </Button>
            <Button
              size="sm"
              variant={poolOpen ? "primary" : "subtle"}
              onClick={() => setPoolOpen((v) => !v)}
              className="h-8 text-xs"
            >
              {poolOpen ? <PanelRightClose className="h-3.5 w-3.5" /> : <PanelRightOpen className="h-3.5 w-3.5" />}
              待排期池 ({poolItems.length})
            </Button>
          </div>
        </div>

        {notice && (
          <div className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3.5 py-2 text-xs font-medium text-[var(--tv-text)] shadow-xs">
            {notice}
          </div>
        )}

        <div className="flex min-h-0 flex-1 gap-4">
          {itemsQuery.isLoading ? (
            <div className="tv-card flex flex-1 items-center justify-center text-sm text-[var(--tv-text-muted)]">
              正在加载日历视图...
            </div>
          ) : mode === "month" ? (
            <CalendarMonthGrid
              cells={monthCells}
              items={items}
              onSelectItem={setSelectedItemId}
              onSelectDay={(d) => {
                setAnchor(d);
                setMode("day");
              }}
              onHoverItem={(item: Item, e: ReactMouseEvent) => setHoverInfo({ item, x: e.clientX, y: e.clientY })}
              onLeaveItem={() => setHoverInfo(null)}
            />
          ) : (
            <CalendarTimeGrid
              days={mode === "week" ? weekDays : singleDayCells}
              items={items}
              onSelectItem={setSelectedItemId}
              onHoverItem={(item: Item, e: ReactMouseEvent) => setHoverInfo({ item, x: e.clientX, y: e.clientY })}
              onLeaveItem={() => setHoverInfo(null)}
            />
          )}

          <UnscheduledPoolPanel
            items={poolItems}
            open={poolOpen}
            onClose={() => setPoolOpen(false)}
            onSelectItem={setSelectedItemId}
            onQuickScheduleToday={handleQuickScheduleToday}
            hint={
              mode === "month"
                ? "拖拽卡片到任意日期单元格落定全天排期"
                : "拖拽卡片到全天栏或具体小时块落定精确日程"
            }
          />
        </div>

        {hoverInfo && <GanttHoverCard item={hoverInfo.item} x={hoverInfo.x} y={hoverInfo.y} />}
      </div>
    </DndContext>
  );
}
