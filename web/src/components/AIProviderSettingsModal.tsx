import { CheckCircle2, Cpu, Eye, Loader2, Mic, ShieldCheck, X, XCircle } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import {
  type AICapability,
  type AIProviderConfig,
  useAIProvidersQuery,
  useTestAIProviderMutation,
  useUpsertAIProviderMutation,
} from "@/api/ai";
import { ApiError } from "@/api/client";
import { Button } from "@/components/ui/button";
import {
  LLM_PROVIDER_PRESETS,
  STT_PROVIDER_PRESETS,
  VLM_PROVIDER_PRESETS,
  validateProviderForm,
} from "@/lib/aiCaptureUtils";
import { cn } from "@/lib/utils";

function sourceLabel(cfg: AIProviderConfig | undefined): string {
  if (!cfg || !cfg.configured) return "未配置";
  if (cfg.source === "server_default") return "已就绪 · 服务端默认";
  return "已就绪 · 个人配置";
}

export function AIProviderSettingsModal({ onClose }: { onClose: () => void }) {
  const providersQuery = useAIProvidersQuery(true);
  const upsertMutation = useUpsertAIProviderMutation();
  const testMutation = useTestAIProviderMutation();

  const [tab, setTab] = useState<AICapability>("llm");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [clearKey, setClearKey] = useState(false);
  const [language, setLanguage] = useState("zh");
  const [enabled, setEnabled] = useState(true);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const currentCfg =
    tab === "llm"
      ? providersQuery.data?.llm
      : tab === "vlm"
        ? providersQuery.data?.vlm
        : providersQuery.data?.stt;

  useEffect(() => {
    if (!currentCfg) return;
    setBaseUrl(currentCfg.base_url);
    setModel(currentCfg.model);
    setApiKey("");
    setClearKey(false);
    setLanguage(currentCfg.language || (tab === "stt" ? "zh" : ""));
    setEnabled(currentCfg.source === "none" ? true : currentCfg.enabled);
    setFeedback(null);
  }, [currentCfg, tab]);

  const presets =
    tab === "llm"
      ? LLM_PROVIDER_PRESETS
      : tab === "vlm"
        ? VLM_PROVIDER_PRESETS
        : STT_PROVIDER_PRESETS;
  const providerType = tab === "stt" ? "openai_whisper" : "openai_compatible";

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    const validationErr = validateProviderForm({ baseUrl, model });
    if (validationErr) {
      setFeedback({ ok: false, text: validationErr });
      return;
    }
    setFeedback(null);
    try {
      await upsertMutation.mutateAsync({
        capability: tab,
        payload: {
          provider_type: providerType,
          base_url: baseUrl.trim(),
          model: model.trim(),
          ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}),
          clear_api_key: clearKey,
          language: tab === "stt" ? language.trim() : "",
          enabled,
        },
      });
      setApiKey("");
      setClearKey(false);
      setFeedback({ ok: true, text: "配置已加密保存（API Key 经服务端 AES-256-GCM 加密）" });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof ApiError ? err.message : "保存配置失败" });
    }
  };

  const handleTest = async () => {
    const validationErr = validateProviderForm({ baseUrl, model });
    if (validationErr) {
      setFeedback({ ok: false, text: validationErr });
      return;
    }
    setFeedback(null);
    try {
      const res = await testMutation.mutateAsync({
        capability: tab,
        payload: {
          provider_type: providerType,
          base_url: baseUrl.trim(),
          model: model.trim(),
          ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}),
          ...(tab === "stt" && language.trim() ? { language: language.trim() } : {}),
        },
      });
      setFeedback({
        ok: res.ok,
        text: `${res.message}（${res.latency_ms}ms${res.model ? ` · ${res.model}` : ""}）`,
      });
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof ApiError ? err.message : "测试连接失败" });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="tv-card w-full max-w-xl p-6"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="可插拔 AI Provider 配置"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--tv-text)]">AI 模型与语音转写配置</h2>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-[var(--tv-text-muted)]">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              兼容 OpenAI 协议，支持云端或本地 Ollama / Faster-Whisper；密钥加密存库、脱敏展示。
            </p>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="关闭弹窗">
            <X className="h-4 w-4" />
          </Button>
        </div>

        {/* 能力切换 Tab */}
        <div className="mt-4 grid grid-cols-1 gap-2 rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-1 sm:grid-cols-3">
          {([
            { id: "llm", label: "大模型 LLM", icon: Cpu, cfg: providersQuery.data?.llm },
            { id: "vlm", label: "识图多模态 VLM", icon: Eye, cfg: providersQuery.data?.vlm },
            { id: "stt", label: "语音转写 STT", icon: Mic, cfg: providersQuery.data?.stt },
          ] as const).map(({ id, label, icon: Icon, cfg }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={cn(
                "flex cursor-pointer flex-col gap-1 rounded-xl px-3 py-2 text-left text-xs font-medium transition-colors",
                tab === id
                  ? "bg-[var(--tv-surface)] text-[var(--tv-text)] shadow-xs"
                  : "text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]",
              )}
            >
              <span className="inline-flex items-center gap-1.5">
                <Icon className="h-3.5 w-3.5 text-[var(--tv-primary)]" />
                {label}
              </span>
              <span
                className={cn(
                  "w-fit rounded-full px-2 py-0.5 text-[10px]",
                  cfg?.configured
                    ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                    : "bg-[var(--tv-surface-subtle)] text-[var(--tv-text-subtle)]",
                )}
              >
                {sourceLabel(cfg)}
              </span>
            </button>
          ))}
        </div>

        {tab === "vlm" && (
          <p className="mt-2.5 text-[11px] text-[var(--tv-text-subtle)]">
            用于识别聊天截图、车票/酒店订单与海报；若未单独配置，识图时将自动尝试复用 LLM 模型。
          </p>
        )}

        {/* 快捷模板 */}
        <div className="mt-4 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-[var(--tv-text-subtle)]">快速填充：</span>
          {presets.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                setBaseUrl(p.baseUrl);
                setModel(p.model);
                setFeedback(null);
              }}
              className="cursor-pointer rounded-full border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 py-0.5 text-[11px] text-[var(--tv-text-muted)] transition-colors hover:border-[var(--tv-primary)] hover:text-[var(--tv-primary)]"
            >
              {p.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSave} className="mt-4 space-y-3.5">
          <div>
            <label className="mb-1 block text-xs font-medium text-[var(--tv-text-muted)]">
              API Base URL（OpenAI 兼容地址）
            </label>
            <input
              type="url"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={tab === "llm" ? "https://api.openai.com/v1" : "https://api.groq.com/openai/v1"}
              className="w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3 py-2 text-xs outline-none focus:border-[var(--tv-primary)]"
              required
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-[var(--tv-text-muted)]">模型名称</label>
              <input
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder={
                  tab === "llm"
                    ? "gpt-4o-mini / gemini-2.5-flash"
                    : tab === "vlm"
                      ? "Qwen3-VL / gpt-4o-mini"
                      : "whisper-1"
                }
                className="w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3 py-2 text-xs outline-none focus:border-[var(--tv-primary)]"
                required
              />
            </div>

            {tab === "stt" ? (
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--tv-text-muted)]">
                  识别语言（可选）
                </label>
                <input
                  type="text"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  placeholder="zh（留空自动识别）"
                  className="w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3 py-2 text-xs outline-none focus:border-[var(--tv-primary)]"
                />
              </div>
            ) : (
              <div className="flex items-end pb-1.5">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--tv-text-muted)]">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                    className="h-4 w-4 accent-[var(--tv-primary)]"
                  />
                  启用该能力
                </label>
              </div>
            )}
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-xs font-medium text-[var(--tv-text-muted)]">
                API Key（本地 Ollama 等无需密钥可留空）
              </label>
              {currentCfg?.has_api_key && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--tv-text-subtle)]">
                  <input
                    type="checkbox"
                    checked={clearKey}
                    onChange={(e) => setClearKey(e.target.checked)}
                    className="accent-[var(--tv-primary)]"
                  />
                  清空已存密钥
                </label>
              )}
            </div>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => {
                setApiKey(e.target.value);
                if (e.target.value) setClearKey(false);
              }}
              disabled={clearKey}
              placeholder={
                currentCfg?.has_api_key
                  ? `已加密保存（${currentCfg.api_key_masked}），留空则保持不变`
                  : "sk-..."
              }
              autoComplete="off"
              className="w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3 py-2 text-xs outline-none focus:border-[var(--tv-primary)] disabled:opacity-50"
            />
          </div>

          {feedback && (
            <div
              className={cn(
                "flex items-center gap-2 rounded-xl px-3 py-2 text-xs",
                feedback.ok
                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                  : "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300",
              )}
            >
              {feedback.ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <XCircle className="h-4 w-4 shrink-0" />
              )}
              <span className="break-all">{feedback.text}</span>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-2">
            <Button
              type="button"
              variant="subtle"
              size="sm"
              onClick={handleTest}
              disabled={testMutation.isPending || upsertMutation.isPending}
            >
              {testMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              测试连接
            </Button>

            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={onClose}>
                关闭
              </Button>
              <Button type="submit" size="sm" disabled={upsertMutation.isPending}>
                {upsertMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                保存配置
              </Button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
