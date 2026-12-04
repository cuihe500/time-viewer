import { useDroppable } from "@dnd-kit/core";
import { ChevronDown, ChevronRight, Users } from "lucide-react";
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, RefObject } from "react";
import type { Item, ItemDependency } from "@/api/items";
import {
  type DragMode,
  GANTT_LANE_HEADER_HEIGHT,
  GANTT_ROW_HEIGHT,
  type GanttBarGeometry,
  type GanttRow,
  type GanttSwimlane,
  type GanttTimelineWindow,
  type GanttZoom,
  type MemberWorkloadRow,
  addLocalDays,
  buildMonthHeaders,
} from "@/lib/ganttUtils";
import { ITEM_TYPE_META } from "@/lib/itemUtils";
import { cn } from "@/lib/utils";
import { GanttBar } from "./GanttBar";
import { GanttDependencyLayer } from "./GanttDependencyLayer";
import { GanttWorkloadStrip } from "./GanttWorkloadStrip";

const LEFT_COL_WIDTH = 224;
const WEEKDAY_NAMES = ["日", "一", "二", "三", "四", "五", "六"];

export function GanttTimelineGrid({
  scrollRef,
  dropZoneElRef,
  zoom,
  timeline,
  swimlanes,
  rowByItemId,
  geometryByItemId,
  totalHeightPx,
  dependencies,
  showDependencies,
  showWorkload,
  workloadRows,
  draggingItemId,
  linkSourceId,
  onToggleExpand,
  onStartDrag,
  onClickItem,
  onStartLink,
  onDeleteDependency,
  onHoverItem,
  onLeaveItem,
}: {
  scrollRef: RefObject<HTMLDivElement | null>;
  dropZoneElRef: RefObject<HTMLDivElement | null>;
  zoom: GanttZoom;
  timeline: GanttTimelineWindow;
  swimlanes: GanttSwimlane[];
  rowByItemId: Map<string, GanttRow>;
  geometryByItemId: Map<string, GanttBarGeometry>;
  totalHeightPx: number;
  dependencies: ItemDependency[];
  showDependencies: boolean;
  showWorkload: boolean;
  workloadRows: MemberWorkloadRow[];
  draggingItemId: string | null;
  linkSourceId: string | null;
  onToggleExpand: (parentId: string) => void;
  onStartDrag: (e: ReactPointerEvent, item: Item, mode: DragMode) => void;
  onClickItem: (item: Item) => void;
  onStartLink: (item: Item) => void;
  onDeleteDependency: (dep: ItemDependency) => void;
  onHoverItem: (item: Item, e: ReactMouseEvent) => void;
  onLeaveItem: () => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: "gantt-timeline-dropzone" });

  const monthHeaders = buildMonthHeaders(timeline.windowStart, timeline.totalDays);
  const days = Array.from({ length: timeline.totalDays }, (_, i) => addLocalDays(timeline.windowStart, i));
  const todayX = timeline.todayOffsetDays * timeline.pxPerDay + timeline.pxPerDay / 2;

  return (
    <div
      ref={scrollRef}
      className="relative min-h-0 flex-1 overflow-auto rounded-[var(--tv-radius-card)] border border-[var(--tv-border)] bg-[var(--tv-surface)] shadow-[var(--tv-shadow-card)]"
    >
      <div style={{ minWidth: LEFT_COL_WIDTH + timeline.totalWidth }}>
        {/* Sticky timeline header */}
        <div className="sticky top-0 z-30 flex border-b border-[var(--tv-border)] bg-[var(--tv-surface)]/95 backdrop-blur-md">
          <div
            style={{ width: LEFT_COL_WIDTH }}
            className="sticky left-0 z-30 flex shrink-0 items-center justify-between border-r border-[var(--tv-border)] bg-[var(--tv-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--tv-text-muted)]"
          >
            <span>泳道 / 事项</span>
            <span className="text-[10px] font-normal text-[var(--tv-text-subtle)]">
              {rowByItemId.size} 项
            </span>
          </div>

          <div style={{ width: timeline.totalWidth }} className="relative">
            {/* Month banner row */}
            <div className="flex h-6 border-b border-[var(--tv-border)]/70">
              {monthHeaders.map((m) => (
                <div
                  key={m.key}
                  style={{ width: m.dayCount * timeline.pxPerDay }}
                  className="shrink-0 truncate border-r border-[var(--tv-border)]/60 px-2 text-[11px] leading-6 font-medium text-[var(--tv-text-muted)]"
                >
                  {m.label}
                </div>
              ))}
            </div>

            {/* Day / tick row */}
            <div className="flex h-7">
              {days.map((d, idx) => {
                const isToday = idx === timeline.todayOffsetDays;
                const isWeekend = d.getDay() === 0 || d.getDay() === 6;
                const showDayNumber =
                  zoom === "day" ||
                  zoom === "week" ||
                  (zoom === "month" && (d.getDate() === 1 || d.getDay() === 1)) ||
                  (zoom === "quarter" && d.getDate() === 1);

                return (
                  <div
                    key={idx}
                    style={{ width: timeline.pxPerDay }}
                    className={cn(
                      "flex shrink-0 items-center justify-center border-r border-[var(--tv-border)]/40 text-[10px]",
                      isWeekend && "bg-[var(--tv-surface-subtle)]/50",
                      isToday
                        ? "bg-[var(--tv-type-milestone-bg)] font-bold text-[var(--tv-type-milestone-fg)]"
                        : "text-[var(--tv-text-muted)]",
                    )}
                  >
                    {zoom === "day" ? (
                      <span>
                        {d.getDate()} 周{WEEKDAY_NAMES[d.getDay()]}
                      </span>
                    ) : showDayNumber ? (
                      <span>{zoom === "quarter" ? `${d.getMonth() + 1}/1` : d.getDate()}</span>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Optional Member Workload Heatmap */}
        {showWorkload && (
          <GanttWorkloadStrip
            rows={workloadRows}
            pxPerDay={timeline.pxPerDay}
            totalWidth={timeline.totalWidth}
            leftColWidth={LEFT_COL_WIDTH}
          />
        )}

        {/* Main swimlane rows + timeline droppable canvas */}
        <div className="relative flex">
          {/* Left sticky label column */}
          <div
            style={{ width: LEFT_COL_WIDTH }}
            className="sticky left-0 z-20 shrink-0 border-r border-[var(--tv-border)] bg-[var(--tv-surface)]"
          >
            {swimlanes.map((lane) => (
              <div key={lane.id}>
                <div
                  style={{ height: GANTT_LANE_HEADER_HEIGHT }}
                  className="flex items-center gap-2 border-b border-[var(--tv-border)] bg-[var(--tv-surface-subtle)]/65 px-3 text-xs font-semibold text-[var(--tv-text)]"
                >
                  {lane.avatarLabel ? (
                    <span
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-white"
                      style={{ backgroundColor: lane.color }}
                    >
                      {lane.avatarLabel}
                    </span>
                  ) : (
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: lane.color }}
                    />
                  )}
                  <span className="truncate">{lane.title}</span>
                  {lane.isShared && (
                    <Users className="h-3 w-3 shrink-0 text-[var(--tv-text-subtle)]" />
                  )}
                  <span className="ml-auto text-[10px] font-normal text-[var(--tv-text-subtle)]">
                    {lane.rows.length}
                  </span>
                </div>

                {lane.rows.map((row) => {
                  const typeMeta = ITEM_TYPE_META[row.item.type];
                  return (
                    <div
                      key={row.item.id}
                      style={{ height: GANTT_ROW_HEIGHT }}
                      className={cn(
                        "flex items-center gap-1.5 border-b border-[var(--tv-border)]/50 px-3 text-xs hover:bg-[var(--tv-surface-subtle)]/40",
                        row.depth === 1 && "pl-7 bg-[var(--tv-bg)]/40",
                      )}
                    >
                      {row.hasChildren ? (
                        <button
                          type="button"
                          onClick={() => onToggleExpand(row.item.id)}
                          className="cursor-pointer rounded p-0.5 text-[var(--tv-text-muted)] hover:bg-[var(--tv-surface-hover)]"
                          aria-label={row.isExpanded ? "收起子任务" : "展开子任务"}
                        >
                          {row.isExpanded ? (
                            <ChevronDown className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" />
                          )}
                        </button>
                      ) : (
                        <span
                          className="ml-1 h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: typeMeta.dotVar }}
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => onClickItem(row.item)}
                        className={cn(
                          "min-w-0 flex-1 cursor-pointer truncate text-left font-medium text-[var(--tv-text)] hover:text-[var(--tv-primary)]",
                          row.item.status === "done" && "line-through opacity-60",
                        )}
                      >
                        {row.item.title}
                      </button>
                      {row.item.subtask_total > 0 && (
                        <span className="shrink-0 rounded bg-[var(--tv-surface-subtle)] px-1 text-[10px] text-[var(--tv-text-subtle)]">
                          {row.item.subtask_done}/{row.item.subtask_total}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>

          {/* Right scrollable timeline canvas & dropzone */}
          <div
            ref={(el) => {
              setNodeRef(el);
              dropZoneElRef.current = el;
            }}
            style={{ width: timeline.totalWidth, minHeight: Math.max(280, totalHeightPx) }}
            className={cn(
              "relative transition-colors",
              isOver && "bg-[var(--tv-primary-soft)]/30 ring-2 ring-inset ring-[var(--tv-primary)]/50",
            )}
          >
            {/* Vertical day grid & weekend columns */}
            <div className="pointer-events-none absolute inset-0 flex">
              {days.map((d, idx) => {
                const isWeekend = d.getDay() === 0 || d.getDay() === 6;
                return (
                  <div
                    key={idx}
                    style={{ width: timeline.pxPerDay }}
                    className={cn(
                      "h-full shrink-0 border-r border-[var(--tv-border)]/35",
                      isWeekend && "bg-[var(--tv-surface-subtle)]/35",
                    )}
                  />
                );
              })}
            </div>

            {/* Warm coral-red Today indicator line */}
            <div
              style={{ left: todayX }}
              className="pointer-events-none absolute inset-y-0 z-15 w-0.5 bg-[var(--tv-type-milestone-dot)]"
            />

            {/* Swimlane horizontal dividers & interactive Gantt bars */}
            {swimlanes.map((lane) => (
              <div key={lane.id}>
                <div
                  style={{ height: GANTT_LANE_HEADER_HEIGHT }}
                  className="border-b border-[var(--tv-border)] bg-[var(--tv-surface-subtle)]/35"
                />
                {lane.rows.map((row) => {
                  const geo = geometryByItemId.get(row.item.id);
                  return (
                    <div
                      key={row.item.id}
                      style={{ height: GANTT_ROW_HEIGHT }}
                      className="relative border-b border-[var(--tv-border)]/45"
                    >
                      {geo && (
                        <GanttBar
                          item={row.item}
                          geometry={geo}
                          isDragging={draggingItemId === row.item.id}
                          isLinkSource={linkSourceId === row.item.id}
                          isLinkTargetMode={linkSourceId !== null && linkSourceId !== row.item.id}
                          onStartDrag={onStartDrag}
                          onClick={onClickItem}
                          onStartLink={onStartLink}
                          onHover={onHoverItem}
                          onLeave={onLeaveItem}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            ))}

            {/* SVG Bezier Dependency Overlay */}
            {showDependencies && (
              <GanttDependencyLayer
                dependencies={dependencies}
                rowByItemId={rowByItemId}
                geometryByItemId={geometryByItemId}
                width={timeline.totalWidth}
                height={totalHeightPx}
                onDeleteDependency={onDeleteDependency}
              />
            )}

            {/* Drop hint overlay when dragging from Unscheduled Pool */}
            {isOver && (
              <div className="pointer-events-none sticky bottom-3 left-4 z-30 inline-flex rounded-full bg-[var(--tv-primary)] px-3 py-1 text-xs font-medium text-white shadow-md">
                松手即可落定排期到对应日期
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
