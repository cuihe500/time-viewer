import { CalendarClock, ChevronRight, Loader2, Search, Sparkles } from "lucide-react";
import { useState } from "react";
import { type NLQueryResponse, useAIQueryMutation } from "@/api/ai";
import { ApiError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { detectClientTimezone } from "@/lib/aiCaptureUtils";
import { ITEM_STATUS_LABELS, ITEM_TYPE_META, formatItemTimeBadge } from "@/lib/itemUtils";

const QUICK_QUESTIONS = [
  "目前还有哪些事在等别人回复？",
  "共享项目里有哪些共同安排？",
  "最近有哪些还没完成的待办事项？",
] as const;

export function NLQueryPanel({
  onSelectItem,
}: {
  onSelectItem?: (itemId: string) => void;
}) {
  const queryMutation = useAIQueryMutation();
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<NLQueryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runQuery = async (rawQuestion: string) => {
    const trimmed = rawQuestion.trim();
    if (!trimmed) {
      setError("请输入想查询的问题");
      return;
    }
    setError(null);
    try {
      const res = await queryMutation.mutateAsync({
        question: trimmed,
        timezone: detectClientTimezone(),
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "智能查询失败，请稍后重试");
    }
  };

  return (
    <div className="space-y-3.5">
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void runQuery(question);
            }
          }}
          placeholder="例如：这周我和顾明有哪些共同安排？ / 目前还有哪些事在等老王回复？"
          className="min-w-0 flex-1 rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3.5 py-2.5 text-sm outline-none focus:border-[var(--tv-primary)]"
          autoFocus
        />
        <Button
          type="button"
          size="sm"
          onClick={() => void runQuery(question)}
          disabled={queryMutation.isPending || !question.trim()}
          className="shrink-0"
        >
          {queryMutation.isPending ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              检索中...
            </>
          ) : (
            <>
              <Search className="h-3.5 w-3.5" />
              AI 提问
            </>
          )}
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] text-[var(--tv-text-subtle)]">试试问：</span>
        {QUICK_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => {
              setQuestion(q);
              void runQuery(q);
            }}
            className="cursor-pointer rounded-full border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 py-1 text-[11px] text-[var(--tv-text-muted)] transition-colors hover:border-[var(--tv-primary)] hover:text-[var(--tv-primary)]"
          >
            {q}
          </button>
        ))}
      </div>

      {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}

      {result && (
        <div className="space-y-3">
          <div className="rounded-2xl border border-[var(--tv-primary)]/25 bg-[var(--tv-primary-soft)]/35 p-3.5">
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--tv-primary)]">
                <Sparkles className="h-3.5 w-3.5" />
                AI 助理回答
              </span>
              <span className="rounded-full bg-[var(--tv-surface)] px-2 py-0.5 text-[10px] text-[var(--tv-text-subtle)]">
                {result.filter_summary}
              </span>
            </div>
            <p className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--tv-text)]">
              {result.answer}
            </p>
          </div>

          {result.items.length > 0 && (
            <div className="max-h-[34vh] space-y-2 overflow-y-auto pr-1">
              {result.items.map((it) => {
                const timeBadge = formatItemTimeBadge(it, new Date());
                return (
                  <button
                    key={it.id}
                    type="button"
                    onClick={() => onSelectItem?.(it.id)}
                    className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3.5 py-2.5 text-left transition-colors hover:border-[var(--tv-primary)]/60 hover:bg-[var(--tv-surface)]"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-[var(--tv-text)]">
                          {it.title}
                        </span>
                        <span className="rounded-full bg-[var(--tv-surface-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--tv-text-muted)]">
                          P{it.priority}
                        </span>
                        <span className="rounded-full bg-[var(--tv-surface-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--tv-text-muted)]">
                          {ITEM_TYPE_META[it.type].shortLabel} · {ITEM_STATUS_LABELS[it.status]}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--tv-text-subtle)]">
                        <span>{it.project.name}</span>
                        {timeBadge.label && (
                          <span className="inline-flex items-center gap-1">
                            <CalendarClock className="h-3 w-3" />
                            {timeBadge.label}
                          </span>
                        )}
                        {it.waiting_for && <span>等待：{it.waiting_for}</span>}
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-[var(--tv-text-subtle)]" />
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
