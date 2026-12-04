import { ArrowRight, Check, Loader2, ShieldAlert, Trash2, Wand2 } from "lucide-react";
import { useState } from "react";
import type { Capture, ConfirmUpdateCaptureRequest, UpdatePatchItem } from "@/api/ai";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function UpdatePreviewCard({
  capture,
  submitting,
  discarding,
  error,
  onConfirm,
  onDiscard,
}: {
  capture: Capture;
  submitting: boolean;
  discarding: boolean;
  error: string | null;
  onConfirm: (payload: ConfirmUpdateCaptureRequest) => void;
  onDiscard: () => void;
}) {
  const preview = capture.update_preview;
  const patches: UpdatePatchItem[] = preview?.patches ?? [];
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(patches.map((p) => p.item_id)),
  );

  const toggle = (itemId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  };

  const selectedPatches = patches.filter((p) => selectedIds.has(p.item_id));

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2">
            <Wand2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--tv-primary)]" />
            <div>
              <p className="text-xs font-semibold text-[var(--tv-text)]">
                {preview?.summary || "AI 已生成修改补丁预览"}
              </p>
              <p className="mt-0.5 text-[11px] text-[var(--tv-text-muted)]">
                原始指令：「{capture.raw_text}」
              </p>
            </div>
          </div>
          {capture.model_used && (
            <span className="shrink-0 rounded-full bg-[var(--tv-surface)] px-2 py-0.5 text-[10px] text-[var(--tv-text-subtle)]">
              {capture.model_used}
            </span>
          )}
        </div>
      </div>

      {patches.length === 0 ? (
        <div className="flex items-center gap-2.5 rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-4 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>未能定位到需要变更的事项，可放弃后补充更准确的事项标题重试。</span>
        </div>
      ) : (
        <div className="max-h-[46vh] space-y-2.5 overflow-y-auto pr-1">
          {patches.map((patch) => {
            const checked = selectedIds.has(patch.item_id);
            return (
              <div
                key={patch.item_id}
                className={cn(
                  "rounded-2xl border p-3.5 transition-colors",
                  checked
                    ? "border-[var(--tv-primary)]/45 bg-[var(--tv-surface)]"
                    : "border-[var(--tv-border)] bg-[var(--tv-bg)] opacity-60",
                )}
              >
                <div className="flex items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggle(patch.item_id)}
                    className="mt-0.5 h-4 w-4 cursor-pointer accent-[var(--tv-primary)]"
                    aria-label={`选择修改 ${patch.item_title}`}
                  />
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[var(--tv-text)]">
                        {patch.item_title}
                      </span>
                      <span className="rounded-full bg-[var(--tv-surface-subtle)] px-2 py-0.5 text-[10px] text-[var(--tv-text-muted)]">
                        {patch.project_name}
                      </span>
                    </div>
                    <p className="text-[11px] text-[var(--tv-text-muted)]">{patch.reason}</p>

                    <div className="space-y-1.5 rounded-xl bg-[var(--tv-bg)] p-2.5">
                      {patch.diffs.map((d) => (
                        <div
                          key={`${patch.item_id}-${d.field}`}
                          className="flex flex-wrap items-center gap-2 text-xs"
                        >
                          <span className="w-16 shrink-0 font-medium text-[var(--tv-text-subtle)]">
                            {d.label}
                          </span>
                          <span className="rounded-md bg-[var(--tv-surface-subtle)] px-2 py-0.5 text-[var(--tv-text-muted)] line-through">
                            {d.before}
                          </span>
                          <ArrowRight className="h-3 w-3 text-[var(--tv-text-subtle)]" />
                          <span className="rounded-md bg-[var(--tv-primary-soft)] px-2 py-0.5 font-medium text-[var(--tv-primary)]">
                            {d.after}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}

      <div className="flex items-center justify-between gap-2 border-t border-[var(--tv-border)] pt-3">
        <Button type="button" variant="ghost" size="sm" onClick={onDiscard} disabled={discarding || submitting}>
          {discarding ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
          放弃修改
        </Button>

        <Button
          type="button"
          size="sm"
          disabled={selectedPatches.length === 0 || submitting}
          onClick={() =>
            onConfirm({
              patches: selectedPatches.map((p) => ({
                item_id: p.item_id,
                changes: p.changes,
              })),
            })
          }
        >
          {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
          确认应用 {selectedPatches.length} 项修改
        </Button>
      </div>
    </div>
  );
}
