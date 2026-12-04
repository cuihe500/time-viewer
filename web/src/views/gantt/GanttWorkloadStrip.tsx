import type { MemberWorkloadRow } from "@/lib/ganttUtils";
import { cn } from "@/lib/utils";

function heatCellClass(count: number): string {
  if (count <= 0) return "bg-transparent text-transparent";
  if (count === 1) return "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300";
  if (count === 2) return "bg-emerald-500/30 text-emerald-900 dark:text-emerald-200";
  if (count === 3) return "bg-amber-500/30 text-amber-900 dark:text-amber-200";
  return "bg-rose-500/35 text-rose-900 dark:text-rose-200 font-semibold";
}

export function GanttWorkloadStrip({
  rows,
  pxPerDay,
  totalWidth,
  leftColWidth,
}: {
  rows: MemberWorkloadRow[];
  pxPerDay: number;
  totalWidth: number;
  leftColWidth: number;
}) {
  if (rows.length === 0) return null;

  return (
    <div className="border-b border-[var(--tv-border)] bg-[var(--tv-surface-subtle)]/40">
      {rows.map((member) => (
        <div
          key={member.userId}
          className="flex h-7 items-center border-b border-[var(--tv-border)]/50 last:border-b-0"
        >
          <div
            style={{ width: leftColWidth }}
            className="sticky left-0 z-10 flex h-full shrink-0 items-center gap-2 border-r border-[var(--tv-border)] bg-[var(--tv-surface)]/95 px-3 text-[11px] font-medium text-[var(--tv-text-muted)] backdrop-blur-xs"
          >
            <span
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold text-white"
              style={{ backgroundColor: member.avatarColor }}
            >
              {member.displayName.slice(0, 1).toUpperCase()}
            </span>
            <span className="truncate">{member.displayName}</span>
            <span className="ml-auto text-[10px] text-[var(--tv-text-subtle)]">忙闲</span>
          </div>

          <div className="relative flex h-full" style={{ width: totalWidth }}>
            {member.dailyCounts.map((count, idx) => (
              <div
                key={idx}
                style={{ width: pxPerDay }}
                title={`${member.displayName}：当日 ${count} 项进行中`}
                className="flex h-full shrink-0 items-center justify-center border-r border-[var(--tv-border)]/30 p-0.5"
              >
                <span
                  className={cn(
                    "flex h-full w-full items-center justify-center rounded-xs text-[10px]",
                    heatCellClass(count),
                  )}
                >
                  {count > 0 && pxPerDay >= 16 ? count : ""}
                </span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
