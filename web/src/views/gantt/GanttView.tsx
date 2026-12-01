import { GanttChart } from "lucide-react";
import { ViewPlaceholder } from "@/components/ViewPlaceholder";

export function GanttView() {
  return (
    <ViewPlaceholder
      icon={GanttChart}
      title="甘特时间轴"
      subtitle="全局排期与双人协同核心视图，支持空间泳道、待排期池拖拽落定与依赖可视化。"
      phase="Phase 1 · 核心视图"
      highlights={[
        "泳道分组：默认按个人日常与共同项目分泳道，可切换负责人视角",
        "右侧可折叠待排期池：模糊时间条目拖拽到日期行即自动落定",
        "多粒度缩放：日 / 周 / 月 / 季度平滑切换，红线标注今日",
        "层级与依赖：支持父子任务展开、里程碑节点与 SVG 依赖连线",
      ]}
    />
  );
}
