import { useState } from "react";
import type { ItemDependency } from "@/api/items";
import {
  GANTT_ROW_HEIGHT,
  type GanttBarGeometry,
  type GanttRow,
  computeDependencyBezierPath,
} from "@/lib/ganttUtils";

export function GanttDependencyLayer({
  dependencies,
  rowByItemId,
  geometryByItemId,
  width,
  height,
  onDeleteDependency,
}: {
  dependencies: ItemDependency[];
  rowByItemId: Map<string, GanttRow>;
  geometryByItemId: Map<string, GanttBarGeometry>;
  width: number;
  height: number;
  onDeleteDependency: (dep: ItemDependency) => void;
}) {
  const [hoveredDepId, setHoveredDepId] = useState<string | null>(null);

  if (dependencies.length === 0 || height <= 0) return null;

  return (
    <svg
      width={width}
      height={height}
      className="pointer-events-none absolute top-0 left-0 z-15 overflow-visible"
      aria-label="前置依赖连线层"
    >
      <defs>
        <marker
          id="tv-dep-arrow"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--tv-primary)" opacity="0.85" />
        </marker>
        <marker
          id="tv-dep-arrow-hover"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#e11d48" />
        </marker>
      </defs>

      {dependencies.map((dep) => {
        const fromRow = rowByItemId.get(dep.from_item_id);
        const toRow = rowByItemId.get(dep.to_item_id);
        const fromGeo = geometryByItemId.get(dep.from_item_id);
        const toGeo = geometryByItemId.get(dep.to_item_id);
        if (!fromRow || !toRow || !fromGeo || !toGeo) return null;

        const fromX = fromGeo.isMilestone
          ? fromGeo.leftPx + fromGeo.widthPx / 2 + 12
          : fromGeo.leftPx + fromGeo.widthPx - 2;
        const fromY = fromRow.rowTopPx + GANTT_ROW_HEIGHT / 2;

        const toX = toGeo.isMilestone
          ? toGeo.leftPx + toGeo.widthPx / 2 - 13
          : toGeo.leftPx + 2;
        const toY = toRow.rowTopPx + GANTT_ROW_HEIGHT / 2;

        const d = computeDependencyBezierPath(fromX, fromY, toX, toY);
        const isHover = hoveredDepId === dep.id;

        return (
          <g key={dep.id} className="pointer-events-auto">
            {/* Invisible wide hit path for easy hover/click */}
            <path
              d={d}
              fill="none"
              stroke="transparent"
              strokeWidth={12}
              className="cursor-pointer"
              onMouseEnter={() => setHoveredDepId(dep.id)}
              onMouseLeave={() => setHoveredDepId(null)}
              onClick={(e) => {
                e.stopPropagation();
                onDeleteDependency(dep);
              }}
            >
              <title>{`依赖：${dep.from_item_title} → ${dep.to_item_title}（点击解除）`}</title>
            </path>
            <path
              d={d}
              fill="none"
              stroke={isHover ? "#e11d48" : "var(--tv-primary)"}
              strokeOpacity={isHover ? 0.95 : 0.65}
              strokeWidth={isHover ? 2.4 : 1.75}
              strokeDasharray={dep.relation === "finish_to_start" ? undefined : "4 3"}
              markerEnd={isHover ? "url(#tv-dep-arrow-hover)" : "url(#tv-dep-arrow)"}
              className="pointer-events-none transition-colors"
            />
          </g>
        );
      })}
    </svg>
  );
}
