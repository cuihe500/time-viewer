import { ArrowRight, GitBranch } from "lucide-react";
import type { CascadeItemChange } from "@/api/items";
import { ModalFrame } from "@/components/ModalFrame";
import { Button } from "@/components/ui/button";

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function GanttCascadeModal({
  movedTitle,
  cascaded,
  submitting,
  onConfirmCascade,
  onMoveSingleOnly,
  onCancel,
}: {
  movedTitle: string;
  cascaded: CascadeItemChange[];
  submitting: boolean;
  onConfirmCascade: () => void;
  onMoveSingleOnly: () => void;
  onCancel: () => void;
}) {
  return (
    <ModalFrame title="检测到后置依赖冲突，是否联动顺延？" onClose={onCancel}>
      <div className="space-y-4">
        <p className="text-xs leading-relaxed text-[var(--tv-text-muted)]">
          调整「{movedTitle}」的排期将影响以下 {cascaded.length} 个后置事项：
        </p>
        <div className="max-h-56 space-y-2 overflow-y-auto rounded-xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3">
          {cascaded.map((ch) => {
            const days = Math.max(1, Math.round(ch.shift_seconds / 86400));
            return (
              <div
                key={ch.item_id}
                className="flex items-center justify-between gap-2 rounded-lg bg-[var(--tv-surface)] px-3 py-2 text-xs shadow-2xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <GitBranch className="h-3.5 w-3.5 shrink-0 text-[var(--tv-primary)]" />
                  <span className="truncate font-medium text-[var(--tv-text)]">{ch.title}</span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5 text-[11px] text-[var(--tv-text-muted)]">
                  <span>{fmtDate(ch.old_start_at ?? ch.old_due_at)}</span>
                  <ArrowRight className="h-3 w-3 text-[var(--tv-primary)]" />
                  <span className="font-semibold text-[var(--tv-primary)]">
                    {fmtDate(ch.new_start_at ?? ch.new_due_at)}
                  </span>
                  <span className="rounded bg-[var(--tv-primary-soft)] px-1 py-0.5 text-[10px] text-[var(--tv-primary)]">
                    +{days}天
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onCancel} disabled={submitting}>
            取消
          </Button>
          <Button variant="subtle" size="sm" onClick={onMoveSingleOnly} disabled={submitting}>
            仅移动当前项
          </Button>
          <Button variant="primary" size="sm" onClick={onConfirmCascade} disabled={submitting}>
            {submitting ? "正在顺延..." : "联动顺延全部"}
          </Button>
        </div>
      </div>
    </ModalFrame>
  );
}
