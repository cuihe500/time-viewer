import { Columns3 } from "lucide-react";
import { ViewPlaceholder } from "@/components/ViewPlaceholder";

export function KanbanView() {
  return (
    <ViewPlaceholder
      icon={Columns3}
      title="状态看板"
      subtitle="按推进阶段流转事项：待排期 / 待办 / 进行中 / 等待他人 / 已完成。"
      phase="Phase 2 · V1.0"
      highlights={[
        "5 列标准状态流转，跨列拖拽即时乐观更新",
        "L1 卡片极简扫视：类型色标、标题、时间标签与负责人头像",
        "支持切换按优先级或事项类型分组查看",
        "点击卡片右侧滑出 L3 详情抽屉，不打断当前画布",
      ]}
    />
  );
}
