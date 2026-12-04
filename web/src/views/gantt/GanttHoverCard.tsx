import { Calendar, CheckCircle2, Clock3, UserRound } from "lucide-react";
import type { Item } from "@/api/items";
import { ITEM_STATUS_LABELS, ITEM_TYPE_META, getPriorityMeta } from "@/lib/itemUtils";
import { cn } from "@/lib/utils";

function formatShortDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

export function GanttHoverCard({
  item,
  x,
  y,
}: {
  item: Item;
  x: number;
  y: number;
}) {
  const typeMeta = ITEM_TYPE_META[item.type];
  const priorityMeta = getPriorityMeta(item.priority);

  return (
    <div
      style={{
        left: Math.min(x + 14, window.innerWidth - 296),
        top: Math.max(12, Math.min(y + 14, window.innerHeight - 210)),
      }}
      className="pointer-events-none fixed z-50 w-70 rounded-[var(--tv-radius-card)] border border-[var(--tv-border)] bg-[var(--tv-surface)]/95 p-3.5 shadow-[var(--tv-shadow-float)] backdrop-blur-md"
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium"
          style={{ backgroundColor: typeMeta.bgVar, color: typeMeta.fgVar }}
        >
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: typeMeta.dotVar }} />
          {typeMeta.label}
        </span>
        <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-medium", priorityMeta.className)}>
          {priorityMeta.label}
        </span>
      </div>

      <p className="mt-2 line-clamp-2 text-xs font-semibold leading-snug text-[var(--tv-text)]">
        {item.title}
      </p>

      <div className="mt-2.5 space-y-1.5 text-[11px] text-[var(--tv-text-muted)]">
        <div className="flex items-center gap-1.5">
          <Calendar className="h-3.5 w-3.5 shrink-0 text-[var(--tv-text-subtle)]" />
          <span>
            {item.type === "milestone"
              ? `节点日期：${formatShortDate(item.due_at ?? item.start_at)}`
              : `${formatShortDate(item.start_at ?? item.due_at)} → ${formatShortDate(item.due_at ?? item.start_at)}`}
          </span>
          <span className="ml-auto rounded bg-[var(--tv-surface-subtle)] px-1.5 py-0.5 text-[10px]">
            {ITEM_STATUS_LABELS[item.status]}
          </span>
        </div>

        {item.subtask_total > 0 && (
          <div className="flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--tv-text-subtle)]" />
            <span>
              子任务进度：{item.subtask_done}/{item.subtask_total}
            </span>
          </div>
        )}

        {item.progress > 0 && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px]">
              <span>完成进度</span>
              <span className="font-medium text-[var(--tv-text)]">{item.progress}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--tv-surface-subtle)]">
              <div
                className="h-full rounded-full transition-all"
                style={{ width: `${item.progress}%`, backgroundColor: typeMeta.dotVar }}
              />
            </div>
          </div>
        )}

        {item.waiting_for && (
          <div className="flex items-center gap-1.5 text-[var(--tv-type-followup-fg)]">
            <Clock3 className="h-3.5 w-3.5 shrink-0" />
            <span>等待对象：{item.waiting_for}</span>
          </div>
        )}

        {item.assignee && (
          <div className="flex items-center gap-1.5">
            <UserRound className="h-3.5 w-3.5 shrink-0 text-[var(--tv-text-subtle)]" />
            <span>负责人：{item.assignee.display_name}</span>
          </div>
        )}
      </div>
    </div>
  );
}
