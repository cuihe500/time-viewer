import {
  Activity,
  Crosshair,
  GitBranch,
  Layers,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { GANTT_SCALES, type GanttGroupBy, type GanttZoom } from "@/lib/ganttUtils";
import { cn } from "@/lib/utils";

export function GanttToolbar({
  zoom,
  groupBy,
  showWorkload,
  showDependencies,
  dependencyCount,
  poolOpen,
  poolCount,
  onChangeZoom,
  onChangeGroupBy,
  onToggleWorkload,
  onToggleDependencies,
  onScrollToToday,
  onOpenCreate,
  onTogglePool,
}: {
  zoom: GanttZoom;
  groupBy: GanttGroupBy;
  showWorkload: boolean;
  showDependencies: boolean;
  dependencyCount: number;
  poolOpen: boolean;
  poolCount: number;
  onChangeZoom: (z: GanttZoom) => void;
  onChangeGroupBy: (g: GanttGroupBy) => void;
  onToggleWorkload: () => void;
  onToggleDependencies: () => void;
  onScrollToToday: () => void;
  onOpenCreate: () => void;
  onTogglePool: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center rounded-full border border-[var(--tv-border)] bg-[var(--tv-surface)] p-0.5 shadow-2xs">
          {(["day", "week", "month", "quarter"] as const).map((z) => (
            <button
              key={z}
              type="button"
              onClick={() => onChangeZoom(z)}
              className={cn(
                "cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition-colors",
                zoom === z
                  ? "bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]"
                  : "text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]",
              )}
            >
              {GANTT_SCALES[z].label}
            </button>
          ))}
        </div>

        <div className="inline-flex items-center rounded-full border border-[var(--tv-border)] bg-[var(--tv-surface)] p-0.5 shadow-2xs">
          <button
            type="button"
            onClick={() => onChangeGroupBy("project")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
              groupBy === "project"
                ? "bg-[var(--tv-surface-subtle)] text-[var(--tv-text)]"
                : "text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]",
            )}
          >
            <Layers className="h-3.5 w-3.5" />
            按项目
          </button>
          <button
            type="button"
            onClick={() => onChangeGroupBy("assignee")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
              groupBy === "assignee"
                ? "bg-[var(--tv-surface-subtle)] text-[var(--tv-text)]"
                : "text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]",
            )}
          >
            <Users className="h-3.5 w-3.5" />
            按负责人
          </button>
        </div>

        <Button
          size="sm"
          variant={showWorkload ? "primary" : "subtle"}
          onClick={onToggleWorkload}
          className="h-8 text-xs"
        >
          <Activity className="h-3.5 w-3.5" />
          忙闲热力
        </Button>

        <Button
          size="sm"
          variant={showDependencies ? "subtle" : "ghost"}
          onClick={onToggleDependencies}
          className="h-8 text-xs"
        >
          <GitBranch className="h-3.5 w-3.5" />
          依赖连线 ({dependencyCount})
        </Button>
      </div>

      <div className="flex items-center gap-2">
        <Button size="sm" variant="subtle" onClick={onScrollToToday} className="h-8 text-xs">
          <Crosshair className="h-3.5 w-3.5" />
          今天
        </Button>
        <Button size="sm" variant="subtle" onClick={onOpenCreate} className="h-8 text-xs">
          <Plus className="h-3.5 w-3.5" />
          新建
        </Button>
        <Button
          size="sm"
          variant={poolOpen ? "primary" : "subtle"}
          onClick={onTogglePool}
          className="h-8 text-xs"
        >
          {poolOpen ? <PanelRightClose className="h-3.5 w-3.5" /> : <PanelRightOpen className="h-3.5 w-3.5" />}
          待排期池 ({poolCount})
        </Button>
      </div>
    </div>
  );
}
