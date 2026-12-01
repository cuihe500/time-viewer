import { ListChecks } from "lucide-react";
import { ViewPlaceholder } from "@/components/ViewPlaceholder";

export function ListView() {
  return (
    <ViewPlaceholder
      icon={ListChecks}
      title="多维清单"
      subtitle="高效的多条件筛选、排序与批量整理视图，适合集中清理待排期与历史事项。"
      phase="Phase 1 · MVP"
      highlights={[
        "按类型、项目、负责人、人物、优先级与模糊时间组合筛选",
        "支持多选批量改期、归档或移动到共同项目",
        "保留原始语音转写与聊天文本溯源入口",
        "与其余 5 大视图实时联动，零重复数据模型",
      ]}
    />
  );
}
