import { CalendarDays } from "lucide-react";
import { ViewPlaceholder } from "@/components/ViewPlaceholder";

export function CalendarView() {
  return (
    <ViewPlaceholder
      icon={CalendarDays}
      title="日历视图"
      subtitle="月 / 周 / 日时间块（Time-blocking），清晰呈现单日小时级日程与约会安排。"
      phase="Phase 2 · V1.0"
      highlights={[
        "月 / 周 / 日三粒度快速切换",
        "清晰展示单日小时级会议、看牙、约饭等固定时间块",
        "支持从右侧待排期池直接拖拽落定到具体日期或时段",
        "与甘特图共享同一份 Item 数据与 TanStack Query 缓存",
      ]}
    />
  );
}
