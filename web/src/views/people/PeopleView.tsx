import { Users } from "lucide-react";
import { ViewPlaceholder } from "@/components/ViewPlaceholder";

export function PeopleView() {
  return (
    <ViewPlaceholder
      icon={Users}
      title="人物跟进"
      subtitle="按关联人物聚合共同推进事项、我对 TA 的承诺、等 TA 回复的跟进项与历史备忘。"
      phase="Phase 2 · V1.0"
      highlights={[
        "自动从 AI 拆解中沉淀人物实体并支持别名归一化",
        "清晰区分：共同推进 / 我欠对方的承诺 / 我在等对方回复",
        "一键标记已回复或设置催办提醒",
        "关联注册协作者后自然打通共同项目负责人指派",
      ]}
    />
  );
}
