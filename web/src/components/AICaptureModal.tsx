import {
  ImagePlus,
  Loader2,
  MessageSquareText,
  Mic,
  Search,
  Settings2,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  type Capture,
  type ConfirmUpdateCaptureRequest,
  useAIProvidersQuery,
  useCapturesQuery,
  useConfirmCaptureMutation,
  useConfirmUpdateCaptureMutation,
  useCreateImageCaptureMutation,
  useCreateTextCaptureMutation,
  useCreateUpdateCaptureMutation,
  useCreateVoiceCaptureMutation,
  useDiscardCaptureMutation,
} from "@/api/ai";
import { ApiError } from "@/api/client";
import type { Project } from "@/api/projects";
import { CapturePreviewCard } from "@/components/CapturePreviewCard";
import { ImageCapturePanel } from "@/components/ImageCapturePanel";
import { NLQueryPanel } from "@/components/NLQueryPanel";
import { UpdatePreviewCard } from "@/components/UpdatePreviewCard";
import { VoiceCapturePanel } from "@/components/VoiceCapturePanel";
import { Button } from "@/components/ui/button";
import {
  type PreviewDraftItem,
  buildConfirmPayload,
  detectClientTimezone,
  getCaptureImageUrl,
  previewToDrafts,
} from "@/lib/aiCaptureUtils";
import { cn } from "@/lib/utils";

type CaptureMode = "text" | "image" | "voice" | "update" | "query";

const MODE_TABS = [
  { id: "text", label: "文本拆解", icon: MessageSquareText },
  { id: "image", label: "截图识图", icon: ImagePlus },
  { id: "voice", label: "语音速记", icon: Mic },
  { id: "update", label: "自然语言修改", icon: Wand2 },
  { id: "query", label: "智能问答", icon: Search },
] as const;

export function AICaptureModal({
  projects,
  onClose,
  onOpenSettings,
  onSwitchToManual,
  onSelectItem,
}: {
  projects: Project[];
  onClose: () => void;
  onOpenSettings: () => void;
  onSwitchToManual: () => void;
  onSelectItem?: (itemId: string) => void;
}) {
  const providersQuery = useAIProvidersQuery(true);
  const recentCapturesQuery = useCapturesQuery(5, true);
  const textMutation = useCreateTextCaptureMutation();
  const imageMutation = useCreateImageCaptureMutation();
  const voiceMutation = useCreateVoiceCaptureMutation();
  const updateCaptureMutation = useCreateUpdateCaptureMutation();
  const confirmMutation = useConfirmCaptureMutation();
  const confirmUpdateMutation = useConfirmUpdateCaptureMutation();
  const discardMutation = useDiscardCaptureMutation();

  const [mode, setMode] = useState<CaptureMode>("text");
  const [textInput, setTextInput] = useState("");
  const [updateInput, setUpdateInput] = useState("");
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
  const vlmConfigured = providersQuery.data?.vlm.configured ?? false;
  const sttConfigured = providersQuery.data?.stt.configured ?? false;
  const pendingPreviews = (recentCapturesQuery.data ?? []).filter(
    (c) => c.status === "preview" && (c.preview || c.update_preview),
  );

  const openPreview = (capture: Capture) => {
    setActiveCapture(capture);
    setDrafts(capture.intent === "update" ? [] : previewToDrafts(capture.preview));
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
      const cap = await textMutation.mutateAsync({ text: trimmed, timezone: detectClientTimezone() });
      openPreview(cap);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "AI 拆解失败，请稍后重试");
    }
  };

  const handleAnalyzeImage = async (payload: { file: File; hint: string }) => {
    setError(null);
    try {
      const cap = await imageMutation.mutateAsync({
        image: payload.file,
        filename: payload.file.name,
        hint: payload.hint,
        timezone: detectClientTimezone(),
      });
      openPreview(cap);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "截图识别与拆解失败");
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

  const handleAnalyzeUpdate = async () => {
    const trimmed = updateInput.trim();
    if (!trimmed) {
      setError("请先输入自然语言修改指令");
      return;
    }
    setError(null);
    try {
      const cap = await updateCaptureMutation.mutateAsync({
        text: trimmed,
        timezone: detectClientTimezone(),
      });
      openPreview(cap);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "生成修改补丁预览失败");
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

  const handleConfirmUpdate = async (payload: ConfirmUpdateCaptureRequest) => {
    if (!activeCapture) return;
    setError(null);
    try {
      await confirmUpdateMutation.mutateAsync({ captureId: activeCapture.id, payload });
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "应用修改补丁失败");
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
        className="tv-card max-h-[90vh] w-full max-w-2xl overflow-y-auto p-6"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="AI 智能捕获与改查"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-[var(--tv-text)]">AI 智能速记与助理</h2>
              <p className="text-[11px] text-[var(--tv-text-muted)]">
                支持文本、截图识图、语音拆解、自然语言 Diff 修改与问答查询，写入前必经确认。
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
            activeCapture.intent === "update" && activeCapture.update_preview ? (
              <UpdatePreviewCard
                capture={activeCapture}
                submitting={confirmUpdateMutation.isPending}
                discarding={discardMutation.isPending}
                error={error}
                onConfirm={(payload) => void handleConfirmUpdate(payload)}
                onDiscard={() => void handleDiscard()}
              />
            ) : (
              <div className="space-y-3">
                {activeCapture.has_image && (
                  <div className="flex items-center gap-3 rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-2.5">
                    <img
                      src={getCaptureImageUrl(activeCapture.id)}
                      alt="识图原图"
                      className="h-16 w-24 shrink-0 rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface)] object-contain"
                    />
                    <div className="min-w-0 text-xs text-[var(--tv-text-muted)]">
                      <p className="font-medium text-[var(--tv-text)]">已关联原始截图（仅本人可见）</p>
                      <p className="text-[11px] text-[var(--tv-text-subtle)]">
                        确认入库后，可在事项详情抽屉的溯源区随时查看原图。
                      </p>
                    </div>
                  </div>
                )}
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
              </div>
            )
          ) : (
            <div className="space-y-4">
              {!llmConfigured && !providersQuery.isLoading && mode !== "image" && (
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
                  <span>尚未配置大模型（LLM），配置任意 OpenAI 兼容模型即可开启智能拆解与改查。</span>
                  <Button size="sm" variant="subtle" onClick={onOpenSettings}>
                    立即配置
                  </Button>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-0.5">
                  {MODE_TABS.map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setMode(id);
                        setError(null);
                      }}
                      className={cn(
                        "inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium transition-colors",
                        mode === id
                          ? "bg-[var(--tv-surface)] text-[var(--tv-text)] shadow-xs"
                          : "text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]",
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={onSwitchToManual}
                  className="cursor-pointer text-xs text-[var(--tv-text-muted)] underline-offset-4 hover:text-[var(--tv-primary)] hover:underline"
                >
                  改为手动新建
                </button>
              </div>

              {mode === "text" && (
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
                    placeholder="直接输入口语或粘贴微信/飞书聊天记录，例如：&#10;“杭州旅行周五前我订高铁和酒店，顾明整理攻略；另外下周抽空去洗牙，还要等老王发新版接口文档。”"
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
              )}

              {mode === "image" && (
                <ImageCapturePanel
                  visionReady={vlmConfigured || llmConfigured || providersQuery.isLoading}
                  isSubmitting={imageMutation.isPending}
                  onOpenSettings={onOpenSettings}
                  onSubmitImage={(payload) => void handleAnalyzeImage(payload)}
                  onError={setError}
                />
              )}

              {mode === "voice" && (
                <VoiceCapturePanel
                  sttConfigured={sttConfigured || providersQuery.isLoading}
                  isSubmitting={voiceMutation.isPending}
                  onOpenSettings={onOpenSettings}
                  onSubmitVoice={(payload) => void handleAnalyzeVoice(payload)}
                  onError={setError}
                />
              )}

              {mode === "update" && (
                <div className="space-y-3">
                  <textarea
                    rows={4}
                    value={updateInput}
                    onChange={(e) => setUpdateInput(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                        e.preventDefault();
                        void handleAnalyzeUpdate();
                      }
                    }}
                    placeholder="用自然语言说明要修改哪条事项，例如：&#10;“把「需求评审会」推迟到明天下午两点，优先级改为 P0” 或 “把「预订西湖民宿」标为已完成”"
                    className="w-full rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3.5 text-sm leading-relaxed outline-none focus:border-[var(--tv-primary)]"
                    autoFocus
                  />
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-[var(--tv-text-subtle)]">
                      先展示前后对比 Diff 预览卡片，经你勾选确认后才会修改 · ⌘+Enter 提交
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleAnalyzeUpdate}
                      disabled={updateCaptureMutation.isPending || !updateInput.trim()}
                    >
                      {updateCaptureMutation.isPending ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          生成 Diff 中...
                        </>
                      ) : (
                        <>
                          <Wand2 className="h-3.5 w-3.5" />
                          生成修改预览
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              )}

              {mode === "query" && <NLQueryPanel onSelectItem={onSelectItem} />}

              {error && mode !== "query" && (
                <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>
              )}

              {pendingPreviews.length > 0 && mode !== "query" && (
                <div className="border-t border-[var(--tv-border)] pt-3">
                  <p className="mb-2 text-[11px] font-medium text-[var(--tv-text-subtle)]">
                    未确认的近期预览（点击继续确认）
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {pendingPreviews.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => openPreview(c)}
                        className="max-w-full cursor-pointer truncate rounded-full border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3 py-1 text-xs text-[var(--tv-text-muted)] hover:border-[var(--tv-primary)] hover:text-[var(--tv-text)]"
                      >
                        {c.intent === "update"
                          ? "🪄 "
                          : c.input_type === "image"
                            ? "🖼️ "
                            : c.input_type === "voice"
                              ? "🎙️ "
                              : "✨ "}
                        {c.update_preview?.summary || c.preview?.summary || c.raw_text || c.transcript_text}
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
