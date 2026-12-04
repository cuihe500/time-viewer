import { BarChart3, Flame, Loader2, Sparkles, X } from "lucide-react";
import { useState } from "react";
import {
  type ReviewAIInsightResponse,
  useReviewAIInsightMutation,
  useReviewSummaryQuery,
} from "@/api/phase3";
import { Button } from "@/components/ui/button";
import { detectClientTimezone } from "@/lib/aiCaptureUtils";
import { cn } from "@/lib/utils";

export function ReviewModal({ onClose }: { onClose: () => void }) {
  const [days, setDays] = useState<7 | 30>(7);
  const summaryQuery = useReviewSummaryQuery(days, true);
  const insightMutation = useReviewAIInsightMutation();
  const [aiResult, setAiResult] = useState<ReviewAIInsightResponse | null>(null);

  const summary = summaryQuery.data;
  const maxDaily = Math.max(1, ...(summary?.daily_bars.map((b) => b.completed_count) ?? [1]));

  const handleGenerateInsight = async () => {
    const res = await insightMutation.mutateAsync({
      days,
      timezone: detectClientTimezone(),
    });
    setAiResult(res);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="tv-card max-h-[90vh] w-full max-w-3xl overflow-y-auto p-6"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="个人轻复盘"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]">
              <BarChart3 className="h-4.5 w-4.5" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-[var(--tv-text)]">轻复盘与节奏洞察</h2>
              <p className="text-xs text-[var(--tv-text-muted)]">
                看见真实推进的每一步，低焦虑、无评判，只属于你的生活节奏总结。
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-full border border-[var(--tv-border)] bg-[var(--tv-bg)] p-0.5">
              {([7, 30] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => {
                    setDays(d);
                    setAiResult(null);
                  }}
                  className={cn(
                    "cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition-colors",
                    days === d
                      ? "bg-[var(--tv-surface)] text-[var(--tv-text)] shadow-xs"
                      : "text-[var(--tv-text-muted)]",
                  )}
                >
                  近 {d} 天
                </button>
              ))}
            </div>
            <Button variant="ghost" size="icon" onClick={onClose} aria-label="关闭轻复盘弹窗">
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {summaryQuery.isLoading || !summary ? (
          <div className="flex items-center justify-center gap-2 py-16 text-xs text-[var(--tv-text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin text-[var(--tv-primary)]" />
            正在整理你的节奏复盘...
          </div>
        ) : (
          <div className="mt-5 space-y-5">
            {/* 4 枚低焦虑 KPI 卡片 */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3.5">
                <p className="text-[11px] text-[var(--tv-text-subtle)]">推进完成率</p>
                <p className="mt-1 text-2xl font-bold text-[var(--tv-primary)]">
                  {summary.completion_rate}%
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--tv-text-muted)]">
                  活跃待办 {summary.active_count} · 待排期 {summary.unscheduled_count}
                </p>
              </div>
              <div className="rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3.5">
                <p className="text-[11px] text-[var(--tv-text-subtle)]">近 {days} 天已完成</p>
                <p className="mt-1 text-2xl font-bold text-emerald-600 dark:text-emerald-400">
                  {summary.completed_count}
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--tv-text-muted)]">
                  含 {summary.recurring_checkins} 次周期打卡
                </p>
              </div>
              <div className="rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3.5">
                <p className="text-[11px] text-[var(--tv-text-subtle)]">跟进闭环</p>
                <p className="mt-1 text-2xl font-bold text-[var(--tv-text)]">
                  {summary.followup_closed}/{summary.followup_total}
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--tv-text-muted)]">
                  已收到回复或完结
                </p>
              </div>
              <div className="rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3.5">
                <p className="text-[11px] text-[var(--tv-text-subtle)]">周期习惯连击</p>
                <p className="mt-1 flex items-center gap-1 text-2xl font-bold text-amber-600 dark:text-amber-400">
                  <Flame className="h-5 w-5" />
                  {summary.recurring_streak_days} 天
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--tv-text-muted)]">
                  稳步保持自己的节奏
                </p>
              </div>
            </div>

            {/* 每日完成节奏柱状图 */}
            <div className="rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-4">
              <div className="mb-3 flex items-center justify-between">
                <p className="text-xs font-semibold text-[var(--tv-text)]">
                  每日推进节奏（已完成 + 周期打卡）
                </p>
                <span className="text-[11px] text-[var(--tv-text-subtle)]">
                  峰值 {maxDaily} 项/天
                </span>
              </div>
              <div className="flex h-32 items-end gap-1.5">
                {summary.daily_bars.map((bar) => {
                  const pct = Math.max(8, Math.round((bar.completed_count / maxDaily) * 100));
                  return (
                    <div
                      key={bar.date}
                      className="flex min-w-0 flex-1 flex-col items-center justify-end gap-1"
                      title={`${bar.date}: 完成 ${bar.completed_count} 项`}
                    >
                      <span className="text-[10px] font-medium text-[var(--tv-text-muted)]">
                        {bar.completed_count > 0 ? bar.completed_count : ""}
                      </span>
                      <div className="flex h-20 w-full items-end justify-center">
                        <div
                          className={cn(
                            "w-full max-w-8 rounded-t-lg transition-all",
                            bar.completed_count > 0
                              ? "bg-[var(--tv-primary)]"
                              : "bg-[var(--tv-border)]/70",
                          )}
                          style={{ height: `${bar.completed_count > 0 ? pct : 10}%` }}
                        />
                      </div>
                      {days === 7 && (
                        <span className="truncate text-[10px] text-[var(--tv-text-subtle)]">
                          {bar.label}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 类型与项目分布 */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {[
                { title: "按事项类型分布", list: summary.by_type },
                { title: "按空间与项目分布", list: summary.by_project },
              ].map((block) => {
                const total = Math.max(1, block.list.reduce((acc, e) => acc + e.count, 0));
                return (
                  <div
                    key={block.title}
                    className="rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-4"
                  >
                    <p className="mb-2.5 text-xs font-semibold text-[var(--tv-text)]">{block.title}</p>
                    <div className="space-y-2">
                      {block.list.slice(0, 6).map((entry) => (
                        <div key={entry.key} className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="truncate text-[var(--tv-text)]">{entry.label}</span>
                            <span className="text-[var(--tv-text-muted)]">{entry.count} 项</span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-[var(--tv-surface-subtle)]">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${Math.max(6, Math.round((entry.count / total) * 100))}%`,
                                backgroundColor: entry.color || "var(--tv-primary)",
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* AI 暖心复盘洞察 */}
            <div className="rounded-2xl border border-[var(--tv-primary)]/30 bg-[var(--tv-primary-soft)]/35 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--tv-primary)]">
                  <Sparkles className="h-4 w-4" />
                  AI 暖心周期洞察
                  {aiResult?.model_used && (
                    <span className="rounded-full bg-[var(--tv-surface)] px-2 py-0.5 text-[10px] font-normal text-[var(--tv-text-subtle)]">
                      {aiResult.model_used}
                    </span>
                  )}
                </div>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void handleGenerateInsight()}
                  disabled={insightMutation.isPending}
                >
                  {insightMutation.isPending ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      生成复盘中...
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      生成 AI 暖心复盘
                    </>
                  )}
                </Button>
              </div>
              <p className="mt-2.5 whitespace-pre-wrap text-xs leading-relaxed text-[var(--tv-text)]">
                {aiResult
                  ? aiResult.insight
                  : "点击右上角按钮，让 AI 结合你近期的真实完成情况，生成一段温暖鼓励式的个人节奏复盘。"}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
