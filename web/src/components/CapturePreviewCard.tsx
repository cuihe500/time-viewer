import { AlertTriangle, Check, Clock, Shield, Sparkles, Users } from "lucide-react";
import type { Capture } from "@/api/ai";
import type { ItemType, TimePrecision } from "@/api/items";
import type { Project } from "@/api/projects";
import { Button } from "@/components/ui/button";
import {
  type PreviewDraftItem,
  getCaptureAudioUrl,
} from "@/lib/aiCaptureUtils";
import { ITEM_TYPES, ITEM_TYPE_META, TIME_PRECISION_LABELS } from "@/lib/itemUtils";
import { cn } from "@/lib/utils";

const TIME_PRECISIONS: readonly TimePrecision[] = ["exact", "date_only", "fuzzy", "none"];

export function CapturePreviewCard({
  capture,
  drafts,
  projects,
  submitting,
  discarding,
  error,
  onUpdateDraft,
  onConfirm,
  onDiscard,
}: {
  capture: Capture;
  drafts: PreviewDraftItem[];
  projects: Project[];
  submitting: boolean;
  discarding: boolean;
  error: string | null;
  onUpdateDraft: (index: number, patch: Partial<PreviewDraftItem>) => void;
  onConfirm: () => void;
  onDiscard: () => void;
}) {
  const selectedCount = drafts.filter((d) => d.selected && d.title.trim()).length;

  return (
    <div className="space-y-4">
      {/* AI 摘要与语音转写溯源 */}
      <div className="rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-primary-soft)]/50 p-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--tv-primary)]">
          <Sparkles className="h-3.5 w-3.5" />
          <span>{capture.preview?.summary || "AI 拆解预览已生成"}</span>
          {capture.model_used && (
            <span className="ml-auto rounded-full bg-[var(--tv-surface)] px-2 py-0.5 text-[10px] font-normal text-[var(--tv-text-subtle)]">
              {capture.model_used}
            </span>
          )}
        </div>

        {capture.input_type === "voice" && (
          <div className="mt-2.5 space-y-2 rounded-xl bg-[var(--tv-surface)]/80 p-2.5 text-xs">
            {capture.transcript_text && (
              <p className="text-[var(--tv-text-muted)]">
                <span className="font-medium text-[var(--tv-text)]">语音转写：</span>
                {capture.transcript_text}
              </p>
            )}
            {capture.has_audio && (
              <audio controls preload="none" src={getCaptureAudioUrl(capture.id)} className="h-8 w-full" />
            )}
          </div>
        )}
      </div>

      {/* 可勾选、可微调的拆解条目列表 */}
      <div className="max-h-[48vh] space-y-3 overflow-y-auto pr-1">
        {drafts.map((draft, idx) => {
          const project = projects.find((p) => p.id === draft.projectId);
          const isShared = project?.is_shared ?? false;

          return (
            <div
              key={draft.tempId}
              className={cn(
                "rounded-2xl border p-3.5 transition-all",
                draft.selected
                  ? "border-[var(--tv-border)] bg-[var(--tv-surface)]"
                  : "border-dashed border-[var(--tv-border)] bg-[var(--tv-bg)] opacity-55",
              )}
            >
              {/* 首行：勾选框 + 标题 + 类型 */}
              <div className="flex items-start gap-2.5">
                <button
                  type="button"
                  onClick={() => onUpdateDraft(idx, { selected: !draft.selected })}
                  aria-label={draft.selected ? "取消勾选该事项" : "勾选该事项"}
                  className={cn(
                    "mt-1 flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-md border transition-colors",
                    draft.selected
                      ? "border-[var(--tv-primary)] bg-[var(--tv-primary)] text-white"
                      : "border-[var(--tv-border-strong)] bg-[var(--tv-bg)]",
                  )}
                >
                  {draft.selected && <Check className="h-3.5 w-3.5" />}
                </button>

                <input
                  type="text"
                  value={draft.title}
                  onChange={(e) => onUpdateDraft(idx, { title: e.target.value })}
                  placeholder="事项标题"
                  className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 text-sm font-medium text-[var(--tv-text)] outline-none focus:border-[var(--tv-border)] focus:bg-[var(--tv-bg)]"
                />

                <select
                  value={draft.type}
                  onChange={(e) => onUpdateDraft(idx, { type: e.target.value as ItemType })}
                  className="rounded-lg border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 py-1 text-xs outline-none focus:border-[var(--tv-primary)]"
                >
                  {ITEM_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {ITEM_TYPE_META[t].label}
                    </option>
                  ))}
                </select>
              </div>

              {/* 空间路由胶囊 + 降级警告 */}
              <div className="mt-2.5 flex flex-wrap items-center gap-2 pl-7">
                <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 py-1 text-xs">
                  {isShared ? (
                    <Users className="h-3 w-3 text-amber-600" />
                  ) : (
                    <Shield className="h-3 w-3 text-emerald-600" />
                  )}
                  <select
                    value={draft.projectId}
                    onChange={(e) => onUpdateDraft(idx, { projectId: e.target.value, assigneeId: null })}
                    className="bg-transparent text-xs font-medium outline-none"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.is_shared ? `共同 · ${p.name}` : `个人 · ${p.name}`}
                      </option>
                    ))}
                  </select>
                </div>

                {isShared && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
                    将归入共同项目
                  </span>
                )}

                {draft.projectDowngraded && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] text-rose-700 dark:bg-rose-950/50 dark:text-rose-200">
                    <AlertTriangle className="h-3 w-3" />
                    已自动保护降级回个人空间
                  </span>
                )}

                <select
                  value={draft.priority}
                  onChange={(e) => onUpdateDraft(idx, { priority: Number(e.target.value) })}
                  className="rounded-full border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 py-1 text-xs outline-none"
                >
                  <option value={0}>P0 紧急</option>
                  <option value={1}>P1 高</option>
                  <option value={2}>P2 中</option>
                  <option value={3}>P3 低</option>
                </select>
              </div>

              {/* 时间与等待对象 */}
              <div className="mt-2.5 grid grid-cols-1 gap-2 pl-7 sm:grid-cols-2">
                <div className="flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--tv-text-subtle)]" />
                  <select
                    value={draft.timePrecision}
                    onChange={(e) =>
                      onUpdateDraft(idx, { timePrecision: e.target.value as TimePrecision })
                    }
                    className="rounded-lg border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 py-1 text-xs outline-none"
                  >
                    {TIME_PRECISIONS.map((tp) => (
                      <option key={tp} value={tp}>
                        {TIME_PRECISION_LABELS[tp]}
                      </option>
                    ))}
                  </select>

                  {draft.timePrecision === "fuzzy" ? (
                    <input
                      type="text"
                      value={draft.fuzzyTimeLabel}
                      onChange={(e) => onUpdateDraft(idx, { fuzzyTimeLabel: e.target.value })}
                      placeholder="如：下周弹性"
                      className="min-w-0 flex-1 rounded-lg border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 py-1 text-xs outline-none focus:border-[var(--tv-primary)]"
                    />
                  ) : draft.timePrecision !== "none" ? (
                    <input
                      type="datetime-local"
                      value={draft.dueAtInput}
                      onChange={(e) => onUpdateDraft(idx, { dueAtInput: e.target.value })}
                      className="min-w-0 flex-1 rounded-lg border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 py-1 text-xs outline-none focus:border-[var(--tv-primary)]"
                    />
                  ) : (
                    <span className="text-[11px] text-[var(--tv-text-subtle)]">入库后进入待排期池</span>
                  )}
                </div>

                {draft.type === "followup" && (
                  <input
                    type="text"
                    value={draft.waitingFor}
                    onChange={(e) => onUpdateDraft(idx, { waitingFor: e.target.value })}
                    placeholder="等待对象（如：老王）"
                    className="rounded-lg border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 py-1 text-xs outline-none focus:border-[var(--tv-primary)]"
                  />
                )}
              </div>

              {/* 子任务与标签编辑 */}
              {(draft.subtasksText.trim() || draft.tagsText.trim()) && (
                <div className="mt-2.5 grid grid-cols-1 gap-2 pl-7 sm:grid-cols-2">
                  <div>
                    <label className="mb-0.5 block text-[10px] text-[var(--tv-text-subtle)]">
                      子步骤（每行一条）
                    </label>
                    <textarea
                      rows={Math.min(4, Math.max(2, draft.subtasksText.split("\n").length))}
                      value={draft.subtasksText}
                      onChange={(e) => onUpdateDraft(idx, { subtasksText: e.target.value })}
                      placeholder="每行一个子任务"
                      className="w-full rounded-lg border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--tv-primary)]"
                    />
                  </div>
                  <div>
                    <label className="mb-0.5 block text-[10px] text-[var(--tv-text-subtle)]">
                      标签（逗号分隔）
                    </label>
                    <input
                      type="text"
                      value={draft.tagsText}
                      onChange={(e) => onUpdateDraft(idx, { tagsText: e.target.value })}
                      placeholder="工作, 出行"
                      className="w-full rounded-lg border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 py-1.5 text-xs outline-none focus:border-[var(--tv-primary)]"
                    />
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}

      <div className="flex items-center justify-between gap-2 border-t border-[var(--tv-border)] pt-3">
        <Button type="button" variant="ghost" size="sm" onClick={onDiscard} disabled={discarding || submitting}>
          放弃预览
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={onConfirm}
          disabled={submitting || selectedCount === 0}
        >
          {submitting ? "正在入库..." : `确认入库（${selectedCount} 条）`}
        </Button>
      </div>
    </div>
  );
}
