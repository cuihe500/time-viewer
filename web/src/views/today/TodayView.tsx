import { Sun } from "lucide-react";
import { ViewPlaceholder } from "@/components/ViewPlaceholder";

export function TodayView() {
  return (
    <ViewPlaceholder
      icon={Sun}
      title="今日聚焦"
      subtitle="打开看板的第一眼，快速回答「今天要干嘛、马上有什么、谁还没回我」。"
      phase="Phase 1 · MVP"
      highlights={[
        "今日时间轴：按时间顺序列出今日会议与固定日程",
        "今日必做焦点任务：支持乐观更新一键打勾完成",
        "等待跟进提醒：高亮到期需要催办的 followup 事项",
        "共同项目动态卡片：轻量同步伴侣/好友的最新安排",
      ]}
    />
  );
}
