import { CalendarCheck2, CheckCircle2, Loader2, Repeat } from "lucide-react";
import { useEffect, useState } from "react";
import { ApiError } from "@/api/client";
import type { ItemDetail, UpdateItemRequest } from "@/api/items";
import {
  type RRulePreviewResponse,
  useCompleteOccurrenceMutation,
  usePreviewRRuleMutation,
} from "@/api/phase3";
import { Button } from "@/components/ui/button";
import { detectClientTimezone } from "@/lib/aiCaptureUtils";
import { cn } from "@/lib/utils";

const RRULE_PRESETS = [
  { label: "不重复", value: "" },
  { label: "每天", value: "FREQ=DAILY" },
  { label: "每个工作日", value: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" },
  { label: "每周五", value: "FREQ=WEEKLY;BYDAY=FR" },
  { label: "每月 1 日", value: "FREQ=MONTHLY;BYMONTHDAY=1" },
] as const;

export function ItemRecurrenceSection({
  item,
  onPatch,
}: {
  item: ItemDetail;
  onPatch: (patch: UpdateItemRequest) => void;
}) {
  const previewMutation = usePreviewRRuleMutation();
  const completeMutation = useCompleteOccurrenceMutation();

  const [draftRule, setDraftRule] = useState(item.rrule);
  const [preview, setPreview] = useState<RRulePreviewResponse | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setDraftRule(item.rrule);
    setPreview(null);
    setFeedback(null);
  }, [item.id, item.rrule]);

  const runPreviewAndSave = async (ruleValue: string, saveToItem: boolean) => {
    const trimmed = ruleValue.trim();
    setFeedback(null);
    if (!trimmed) {
      setPreview(null);
      if (saveToItem) {
        onPatch({ rrule: "" });
        setFeedback({ ok: true, text: "已清除周期重复规则" });
      }
      return;
    }
    try {
      const res = await previewMutation.mutateAsync({
        rrule: trimmed,
        dtstart: item.start_at ?? item.due_at ?? new Date().toISOString(),
        count: 5,
        timezone: detectClientTimezone(),
      });
      setPreview(res);
      if (saveToItem) {
        onPatch({
          rrule: res.normalized_rrule,
          ...(item.type !== "recurring" ? { type: "recurring" } : {}),
        });
        setFeedback({ ok: true, text: `已保存周期规则：${res.human_label}` });
      }
    } catch (err) {
      setPreview(null);
      setFeedback({ ok: false, text: err instanceof ApiError ? err.message : "重复规则语法有误" });
    }
  };

  const handleCompleteOccurrence = async () => {
    setFeedback(null);
    try {
      const res = await completeMutation.mutateAsync(item.id);
      const nextStr = res.next_due_at
        ? new Date(res.next_due_at).toLocaleString("zh-CN", {
            month: "numeric",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          })
        : "下一周期";
      setFeedback({
        ok: true,
        text: `已完成本次打卡！已自动推进至 ${nextStr} 并安排下次提醒`,
      });
    } catch (err) {
      setFeedback({
        ok: false,
        text: err instanceof ApiError ? err.message : "推进周期失败",
      });
    }
  };

  return (
    <section className="space-y-3 rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--tv-text)]">
          <Repeat className="h-3.5 w-3.5 text-[var(--tv-primary)]" />
          周期重复规则（RRULE）
        </div>
        {item.rrule && (
          <Button
            type="button"
            size="sm"
            variant="primary"
            onClick={() => void handleCompleteOccurrence()}
            disabled={completeMutation.isPending}
          >
            {completeMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CalendarCheck2 className="h-3.5 w-3.5" />
            )}
            完成本次并推进下一次
          </Button>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {RRULE_PRESETS.map((preset) => {
          const active = draftRule.trim().toUpperCase() === preset.value;
          return (
            <button
              key={preset.label}
              type="button"
              onClick={() => {
                setDraftRule(preset.value);
                void runPreviewAndSave(preset.value, true);
              }}
              className={cn(
                "cursor-pointer rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
                active
                  ? "border-[var(--tv-primary)] bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]"
                  : "border-[var(--tv-border)] bg-[var(--tv-surface)] text-[var(--tv-text-muted)] hover:border-[var(--tv-primary)]/60",
              )}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      <div className="flex gap-2">
        <input
          type="text"
          value={draftRule}
          onChange={(e) => setDraftRule(e.target.value)}
          placeholder="自定义 RFC 5545，如 FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE"
          className="min-w-0 flex-1 rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3 py-1.5 font-mono text-[11px] outline-none focus:border-[var(--tv-primary)]"
        />
        <Button
          type="button"
          size="sm"
          variant="subtle"
          disabled={previewMutation.isPending}
          onClick={() => void runPreviewAndSave(draftRule, true)}
        >
          {previewMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          预览并保存
        </Button>
      </div>

      {preview && preview.occurrences.length > 0 && (
        <div className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface)] p-2.5 text-[11px]">
          <p className="font-medium text-[var(--tv-text)]">
            规则解析：{preview.human_label} · 未来 {preview.occurrences.length} 次排期
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {preview.occurrences.map((iso) => (
              <span
                key={iso}
                className="rounded-full bg-[var(--tv-bg)] px-2 py-0.5 text-[10px] text-[var(--tv-text-muted)]"
              >
                {new Date(iso).toLocaleString("zh-CN", {
                  month: "numeric",
                  day: "numeric",
                  weekday: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
            ))}
          </div>
        </div>
      )}

      {feedback && (
        <p
          className={cn(
            "flex items-center gap-1.5 text-xs",
            feedback.ok ? "text-emerald-700 dark:text-emerald-300" : "text-rose-600 dark:text-rose-400",
          )}
        >
          {feedback.ok && <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
          <span>{feedback.text}</span>
        </p>
      )}
    </section>
  );
}
