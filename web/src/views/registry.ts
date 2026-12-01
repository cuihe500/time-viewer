import {
  CalendarDays,
  Columns3,
  GanttChart,
  ListChecks,
  type LucideIcon,
  Sun,
  Users,
} from "lucide-react";
import type { ComponentType } from "react";
import type { ViewId } from "@/stores/appStore";
import { CalendarView } from "./calendar/CalendarView";
import { GanttView } from "./gantt/GanttView";
import { KanbanView } from "./kanban/KanbanView";
import { ListView } from "./list/ListView";
import { PeopleView } from "./people/PeopleView";
import { TodayView } from "./today/TodayView";

export interface ViewDefinition {
  id: ViewId;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
  component: ComponentType;
}

export const VIEW_REGISTRY: readonly ViewDefinition[] = [
  { id: "today", label: "今日聚焦", shortLabel: "今日", icon: Sun, component: TodayView },
  { id: "gantt", label: "甘特时间轴", shortLabel: "时间轴", icon: GanttChart, component: GanttView },
  { id: "calendar", label: "日历视图", shortLabel: "日历", icon: CalendarDays, component: CalendarView },
  { id: "kanban", label: "状态看板", shortLabel: "看板", icon: Columns3, component: KanbanView },
  { id: "list", label: "多维清单", shortLabel: "清单", icon: ListChecks, component: ListView },
  { id: "people", label: "人物跟进", shortLabel: "人物", icon: Users, component: PeopleView },
];

export function getViewDefinition(id: ViewId): ViewDefinition {
  const found = VIEW_REGISTRY.find((view) => view.id === id);
  return found ?? VIEW_REGISTRY[0]!;
}
