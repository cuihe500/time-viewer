import { Link2 } from "lucide-react";
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import type { Item } from "@/api/items";
import { type DragMode, type GanttBarGeometry } from "@/lib/ganttUtils";
import { ITEM_TYPE_META } from "@/lib/itemUtils";
import { cn } from "@/lib/utils";

export function GanttBar({
  item,
  geometry,
  isDragging,
  isLinkSource,
  isLinkTargetMode,
  onStartDrag,
  onClick,
  onStartLink,
  onHover,
  onLeave,
}: {
  item: Item;
  geometry: GanttBarGeometry;
  isDragging: boolean;
  isLinkSource: boolean;
  isLinkTargetMode: boolean;
  onStartDrag: (e: ReactPointerEvent, item: Item, mode: DragMode) => void;
  onClick: (item: Item) => void;
  onStartLink: (item: Item) => void;
  onHover: (item: Item, e: ReactMouseEvent) => void;
  onLeave: () => void;
}) {
  const typeMeta = ITEM_TYPE_META[item.type];
  const isDone = item.status === "done";

  if (geometry.isMilestone) {
    const centerLeft = geometry.leftPx + geometry.widthPx / 2;
    return (
      <div
        style={{ left: centerLeft - 11 }}
        className="group absolute top-1/2 z-10 flex -translate-y-1/2 items-center"
        onMouseEnter={(e) => onHover(item, e)}
        onMouseMove={(e) => onHover(item, e)}
        onMouseLeave={onLeave}
      >
        <button
          type="button"
          onPointerDown={(e) => onStartDrag(e, item, "move")}
          onClick={(e) => {
            e.stopPropagation();
            onClick(item);
          }}
          data-gantt-item-id={item.id}
          className={cn(
            "relative flex h-[22px] w-[22px] cursor-grab items-center justify-center rounded-[5px] border-2 shadow-xs transition-transform active:cursor-grabbing",
            isDragging && "scale-110 ring-2 ring-[var(--tv-primary)]",
            isLinkSource && "ring-2 ring-[var(--tv-primary)] ring-offset-2",
            isLinkTargetMode && "cursor-crosshair hover:scale-125",
            isDone && "opacity-60",
          )}
          style={{
            transform: "rotate(45deg)",
            backgroundColor: typeMeta.dotVar,
            borderColor: "var(--tv-surface)",
          }}
          aria-label={`里程碑：${item.title}`}
        />
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onClick(item);
          }}
          className={cn(
            "ml-2.5 cursor-pointer whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium shadow-2xs transition-colors",
            isDone && "line-through opacity-60",
          )}
          style={{
            backgroundColor: typeMeta.bgVar,
            color: typeMeta.fgVar,
          }}
        >
          ◆ {item.title}
        </button>
      </div>
    );
  }

  return (
    <div
      style={{
        left: geometry.leftPx + 2,
        width: Math.max(28, geometry.widthPx - 4),
        backgroundColor: typeMeta.bgVar,
        borderColor: isLinkSource ? "var(--tv-primary)" : typeMeta.dotVar,
      }}
      data-gantt-item-id={item.id}
      onPointerDown={(e) => onStartDrag(e, item, "move")}
      onClick={(e) => {
        e.stopPropagation();
        onClick(item);
      }}
      onMouseEnter={(e) => onHover(item, e)}
      onMouseMove={(e) => onHover(item, e)}
      onMouseLeave={onLeave}
      className={cn(
        "group absolute top-1/2 z-10 flex h-8 -translate-y-1/2 cursor-grab select-none items-center overflow-hidden rounded-[10px] border px-2 shadow-2xs transition-shadow active:cursor-grabbing",
        isDragging && "z-20 shadow-md ring-2 ring-[var(--tv-primary)]/50",
        isLinkSource && "ring-2 ring-[var(--tv-primary)]",
        isLinkTargetMode && "cursor-crosshair hover:ring-2 hover:ring-[var(--tv-primary)]",
        isDone && "opacity-60",
      )}
    >
      {/* Subtle progress fill */}
      {item.progress > 0 && (
        <div
          className="pointer-events-none absolute inset-y-0 left-0 opacity-20"
          style={{
            width: `${Math.min(100, item.progress)}%`,
            backgroundColor: typeMeta.dotVar,
          }}
        />
      )}

      {/* Left resize edge handle */}
      {!isLinkTargetMode && (
        <div
          onPointerDown={(e) => {
            e.stopPropagation();
            onStartDrag(e, item, "resize-left");
          }}
          className="absolute inset-y-0 left-0 w-2 cursor-ew-resize opacity-0 transition-opacity hover:bg-black/10 group-hover:opacity-100"
          title="拖动左边缘调整开始日期"
        />
      )}

      {/* L1 minimal signal: dot + title + assignee avatar */}
      <div className="relative z-10 flex min-w-0 flex-1 items-center gap-1.5">
        {item.assignee ? (
          <span
            className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold text-white shadow-2xs"
            style={{ backgroundColor: item.assignee.avatar_color }}
            title={item.assignee.display_name}
          >
            {item.assignee.display_name.slice(0, 1).toUpperCase()}
          </span>
        ) : (
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: typeMeta.dotVar }}
          />
        )}
        <span
          className={cn("truncate text-[11px] font-medium", isDone && "line-through")}
          style={{ color: typeMeta.fgVar }}
        >
          {item.title}
        </span>
      </div>

      {/* Quick link dependency button on hover */}
      {!isLinkTargetMode && geometry.widthPx >= 64 && (
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onStartLink(item);
          }}
          className="relative z-10 ml-1 hidden shrink-0 cursor-pointer rounded p-0.5 opacity-0 transition-opacity hover:bg-black/10 group-hover:inline-flex group-hover:opacity-100"
          style={{ color: typeMeta.fgVar }}
          title="作为前置任务连接到其他事项"
          aria-label={`为 ${item.title} 添加后置依赖`}
        >
          <Link2 className="h-3 w-3" />
        </button>
      )}

      {/* Right resize edge handle */}
      {!isLinkTargetMode && (
        <div
          onPointerDown={(e) => {
            e.stopPropagation();
            onStartDrag(e, item, "resize-right");
          }}
          className="absolute inset-y-0 right-0 w-2 cursor-ew-resize opacity-0 transition-opacity hover:bg-black/10 group-hover:opacity-100"
          title="拖动右边缘调整截止日期"
        />
      )}
    </div>
  );
}
