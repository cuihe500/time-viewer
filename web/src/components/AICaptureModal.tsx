import {
  Loader2,
  MessageSquareText,
  Mic,
  Settings2,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  type Capture,
  useAIProvidersQuery,
  useCapturesQuery,
  useConfirmCaptureMutation,
  useCreateTextCaptureMutation,
  useCreateVoiceCaptureMutation,
  useDiscardCaptureMutation,
} from "@/api/ai";
import { ApiError } from "@/api/client";
import type { Project } from "@/api/projects";
import { CapturePreviewCard } from "@/components/CapturePreviewCard";
import { VoiceCapturePanel } from "@/components/VoiceCapturePanel";
import { Button } from "@/components/ui/button";
import {
  type PreviewDraftItem,
  buildConfirmPayload,
  detectClientTimezone,
  previewToDrafts,
} from "@/lib/aiCaptureUtils";
import { cn } from "@/lib/utils";

type CaptureMode = "text" | "voice";

export function AICaptureModal({
  projects,
  onClose,
  onOpenSettings,
  onSwitchToManual,
}: {
  projects: Project[];
  onClose: () => void;
  onOpenSettings: () => void;
  onSwitchToManual: () => void;
}) {
  const providersQuery = useAIProvidersQuery(true);
  const recentCapturesQuery = useCapturesQuery(5, true);
  const textMutation = useCreateTextCaptureMutation();
  const voiceMutation = useCreateVoiceCaptureMutation();
  const confirmMutation = useConfirmCaptureMutation();
  const discardMutation = useDiscardCaptureMutation();

  const [mode, setMode] = useState<CaptureMode>("text");
  const [textInput, setTextInput] = useState("");
  const [activeCapture, setActiveCapture] = useState<Capture | null>(null);
  const [drafts, setDrafts] = useState<PreviewDraftItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const llmConfigured = providersQuery.data?.llm.configured ?? false;
  const sttConfigured = providersQuery.data?.stt.configured ?? false;
  const pendingPreviews = (recentCapturesQuery.data ?? []).filter(
    (c) => c.status === "preview" && c.preview,
  );

  const openPreview = (capture: Capture) => {
    setActiveCapture(capture);
    setDrafts(previewToDrafts(capture.preview));
    setError(null);
  };

  const handleAnalyzeText = async () => {
    const trimmed = textInput.trim();
    if (!trimmed) {
      setError("请先输入或粘贴一段话 / 聊天记录");
      return;
    }
    setError(null);
    try {
      const cap = await textMutation.mutateAsync({
        text: trimmed,
        timezone: detectClientTimezone(),
      });
      openPreview(cap);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "AI 拆解失败，请稍后重试");
    }
  };

  const handleAnalyzeVoice = async (payload: { blob: Blob; filename: string; hint: string }) => {
    setError(null);
    try {
      const cap = await voiceMutation.mutateAsync({
        audio: payload.blob,
        filename: payload.filename,
        hint: payload.hint,
        timezone: detectClientTimezone(),
      });
      openPreview(cap);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "语音转写与拆解失败");
    }
  };

  const handleConfirm = async () => {
    if (!activeCapture) return;
    const payload = buildConfirmPayload(drafts);
    if (payload.items.length === 0) {
      setError("请至少勾选 1 条标题非空的事项");
      return;
    }
    setError(null);
    try {
      await confirmMutation.mutateAsync({ captureId: activeCapture.id, payload });
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "确认入库失败");
    }
  };

  const handleDiscard = async () => {
    if (!activeCapture) return;
    try {
      await discardMutation.mutateAsync(activeCapture.id);
      setActiveCapture(null);
      setDrafts([]);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "放弃预览失败");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="tv-card w-full max-w-2xl p-6"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="AI 智能捕获与拆解"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-[var(--tv-text)]">AI 智能速记与拆解</h2>
              <p className="text-[11px] text-[var(--tv-text-muted)]">
                先生成结构化预览卡片，经你确认后再入库，绝不静默误改。
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <Button variant="ghost" size="sm" onClick={onOpenSettings}>
              <Settings2 className="h-3.5 w-3.5" />
              模型配置
            </Button>
            <Button variant="ghost" size="icon" onClick={onClose} aria-label="关闭弹窗">
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="mt-4">
          {activeCapture ? (
            <CapturePreviewCard
              capture={activeCapture}
              drafts={drafts}
              projects={projects}
              submitting={confirmMutation.isPending}
              discarding={discardMutation.isPending}
              error={error}
              onUpdateDraft={(index, patch) =>
                setDrafts((prev) => prev.map((d, i) => (i === index ? { ...d, ...patch } : d)))
              }
              onConfirm={handleConfirm}
              onDiscard={handleDiscard}
            />
          ) : (
            <div className="space-y-4">
              {!llmConfigured && !providersQuery.isLoading && (
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
                  <span>尚未配置大模型（LLM），配置任意 OpenAI 兼容模型即可开启智能拆解。</span>
                  <Button size="sm" variant="subtle" onClick={onOpenSettings}>
                    立即配置
                  </Button>
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex rounded-full border border-[var(--tv-border)] bg-[var(--tv-bg)] p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setMode("text");
                      setError(null);
                    }}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors",
                      mode === "text"
                        ? "bg-[var(--tv-surface)] text-[var(--tv-text)] shadow-xs"
                        : "text-[var(--tv-text-muted)]",
                    )}
                  >
                    <MessageSquareText className="h-3.5 w-3.5" />
                    文本 / 聊天记录
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode("voice");
                      setError(null);
                    }}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors",
                      mode === "voice"
                        ? "bg-[var(--tv-surface)] text-[var(--tv-text)] shadow-xs"
                        : "text-[var(--tv-text-muted)]",
                    )}
                  >
                    <Mic className="h-3.5 w-3.5" />
                    语音速记
                  </button>
                </div>

                <button
                  type="button"
                  onClick={onSwitchToManual}
                  className="cursor-pointer text-xs text-[var(--tv-text-muted)] underline-offset-4 hover:text-[var(--tv-primary)] hover:underline"
                >
                  改为手动新建单条
                </button>
              </div>

              {mode === "text" ? (
                <div className="space-y-3">
                  <textarea
                    rows={5}
                    value={textInput}
                    onChange={(e) => setTextInput(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                        e.preventDefault();
                        void handleAnalyzeText();
                      }
                    }}
                    placeholder="直接输入口语或粘贴微信/飞书聊天记录，例如：&#10;“杭州旅行周五前我订高铁和酒店，小美整理攻略；另外下周抽空去洗牙，还要等老王发新版接口文档。”"
                    className="w-full rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3.5 text-sm leading-relaxed outline-none focus:border-[var(--tv-primary)]"
                    autoFocus
                  />
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-[var(--tv-text-subtle)]">
                      支持批量拆解、子步骤、模糊时间与共同项目自动识别 · ⌘+Enter 提交
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleAnalyzeText}
                      disabled={textMutation.isPending || !textInput.trim()}
                    >
                      {textMutation.isPending ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          AI 拆解中...
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-3.5 w-3.5" />
                          生成拆解预览
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              ) : (
                <VoiceCapturePanel
                  sttConfigured={sttConfigured || providersQuery.isLoading}
                  isSubmitting={voiceMutation.isPending}
                  onOpenSettings={onOpenSettings}
                  onSubmitVoice={(payload) => void handleAnalyzeVoice(payload)}
                  onError={setError}
                />
              )}

              {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}

              {pendingPreviews.length > 0 && (
                <div className="border-t border-[var(--tv-border)] pt-3">
                  <p className="mb-2 text-[11px] font-medium text-[var(--tv-text-subtle)]">
                    未确认的近期拆解预览（点击继续确认）
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {pendingPreviews.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => openPreview(c)}
                        className="max-w-full cursor-pointer truncate rounded-full border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3 py-1 text-xs text-[var(--tv-text-muted)] hover:border-[var(--tv-primary)] hover:text-[var(--tv-text)]"
                      >
                        {c.input_type === "voice" ? "🎙️ " : "✨ "}
                        {c.preview?.summary || c.raw_text || c.transcript_text}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
