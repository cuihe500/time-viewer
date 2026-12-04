import {
  CalendarPlus,
  Check,
  Copy,
  Loader2,
  Send,
  Sparkles,
  SunMedium,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { ApiError } from "@/api/client";
import {
  type DailyBriefPreviewResponse,
  useCreateICalTokenMutation,
  useDailyBriefSettingsQuery,
  useICalTokensQuery,
  usePreviewDailyBriefMutation,
  useRevokeICalTokenMutation,
  useSendTestDailyBriefMutation,
  useUpdateDailyBriefSettingsMutation,
} from "@/api/phase3";
import type { Project } from "@/api/projects";
import { Button } from "@/components/ui/button";
import { detectClientTimezone } from "@/lib/aiCaptureUtils";
import { cn } from "@/lib/utils";

type TabId = "brief" | "ical";

export function DailyBriefAndICalModal({
  projects,
  initialTab = "brief",
  onClose,
}: {
  projects: Project[];
  initialTab?: TabId;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<TabId>(initialTab);

  // Brief state
  const briefSettingsQuery = useDailyBriefSettingsQuery(true);
  const saveBriefMutation = useUpdateDailyBriefSettingsMutation();
  const previewBriefMutation = usePreviewDailyBriefMutation();
  const sendTestMutation = useSendTestDailyBriefMutation();

  const [morningEnabled, setMorningEnabled] = useState(false);
  const [morningTime, setMorningTime] = useState("08:30");
  const [eveningEnabled, setEveningEnabled] = useState(false);
  const [eveningTime, setEveningTime] = useState("21:00");
  const [timezone, setTimezone] = useState(detectClientTimezone());
  const [useAI, setUseAI] = useState(true);
  const [briefPreview, setBriefPreview] = useState<DailyBriefPreviewResponse | null>(null);
  const [briefMsg, setBriefMsg] = useState<string | null>(null);

  useEffect(() => {
    const cfg = briefSettingsQuery.data;
    if (!cfg) return;
    setMorningEnabled(cfg.morning_enabled);
    setMorningTime(cfg.morning_time);
    setEveningEnabled(cfg.evening_enabled);
    setEveningTime(cfg.evening_time);
    setTimezone(cfg.timezone || detectClientTimezone());
    setUseAI(cfg.use_ai_summary);
  }, [briefSettingsQuery.data]);

  // iCal state
  const tokensQuery = useICalTokensQuery(true);
  const createTokenMutation = useCreateICalTokenMutation();
  const revokeTokenMutation = useRevokeICalTokenMutation();
  const [icalName, setIcalName] = useState("Apple / Google 日历订阅");
  const [icalScope, setIcalScope] = useState<"all" | "personal" | "shared">("all");
  const [icalProjectId, setIcalProjectId] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [icalError, setIcalError] = useState<string | null>(null);

  const handleSaveBrief = async () => {
    setBriefMsg(null);
    try {
      await saveBriefMutation.mutateAsync({
        morning_enabled: morningEnabled,
        morning_time: morningTime,
        evening_enabled: eveningEnabled,
        evening_time: eveningTime,
        timezone,
        use_ai_summary: useAI,
      });
      setBriefMsg("每日简报配置已保存");
    } catch (err) {
      setBriefMsg(err instanceof ApiError ? err.message : "保存失败");
    }
  };

  const handlePreviewBrief = async (period: "morning" | "evening") => {
    setBriefMsg(null);
    const res = await previewBriefMutation.mutateAsync({ period, timezone });
    setBriefPreview(res);
  };

  const handleSendTest = async () => {
    setBriefMsg(null);
    const res = await sendTestMutation.mutateAsync({ period: "morning", timezone });
    setBriefPreview(res.preview);
    setBriefMsg(
      res.attempted === 0
        ? "已生成简报预览（你尚未启用外部通知渠道，可在「多通道推送配置」中添加 Bark / 飞书 / 企微等）"
        : `已推送至 ${res.succeeded}/${res.attempted} 个通知渠道`,
    );
  };

  const handleCreateToken = async () => {
    setIcalError(null);
    try {
      await createTokenMutation.mutateAsync({
        name: icalName.trim() || "我的日历订阅",
        scope: icalScope,
        project_id: icalProjectId || null,
      });
      setIcalName("");
    } catch (err) {
      setIcalError(err instanceof ApiError ? err.message : "创建订阅链接失败");
    }
  };

  const handleCopyFeed = async (id: string, feedPath: string) => {
    const fullUrl = `${window.location.origin}${feedPath}`;
    await navigator.clipboard.writeText(fullUrl);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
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
        aria-label="每日简报与 iCal 日历订阅"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[var(--tv-text)]">每日早晚简报与日历订阅</h2>
            <p className="text-xs text-[var(--tv-text-muted)]">
              按个人时区定时接收 AI 温暖简报，或将排期以只读 ICS 同步至系统日历。
            </p>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="关闭弹窗">
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-1.5 rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-1">
          <button
            type="button"
            onClick={() => setTab("brief")}
            className={cn(
              "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-medium transition-colors",
              tab === "brief"
                ? "bg-[var(--tv-surface)] text-[var(--tv-text)] shadow-xs"
                : "text-[var(--tv-text-muted)]",
            )}
          >
            <SunMedium className="h-3.5 w-3.5 text-[var(--tv-primary)]" />
            AI 每日早晚简报
          </button>
          <button
            type="button"
            onClick={() => setTab("ical")}
            className={cn(
              "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-medium transition-colors",
              tab === "ical"
                ? "bg-[var(--tv-surface)] text-[var(--tv-text)] shadow-xs"
                : "text-[var(--tv-text-muted)]",
            )}
          >
            <CalendarPlus className="h-3.5 w-3.5 text-[var(--tv-primary)]" />
            iCal 只读日历订阅
          </button>
        </div>

        {tab === "brief" ? (
          <div className="mt-4 space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3.5">
                <label className="flex cursor-pointer items-center justify-between text-xs font-medium">
                  <span>开启早安简报</span>
                  <input
                    type="checkbox"
                    checked={morningEnabled}
                    onChange={(e) => setMorningEnabled(e.target.checked)}
                    className="h-4 w-4 accent-[var(--tv-primary)]"
                  />
                </label>
                <input
                  type="time"
                  value={morningTime}
                  onChange={(e) => setMorningTime(e.target.value)}
                  className="mt-2 w-full rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3 py-1.5 text-xs outline-none focus:border-[var(--tv-primary)]"
                />
              </div>

              <div className="rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3.5">
                <label className="flex cursor-pointer items-center justify-between text-xs font-medium">
                  <span>开启晚间轻复盘</span>
                  <input
                    type="checkbox"
                    checked={eveningEnabled}
                    onChange={(e) => setEveningEnabled(e.target.checked)}
                    className="h-4 w-4 accent-[var(--tv-primary)]"
                  />
                </label>
                <input
                  type="time"
                  value={eveningTime}
                  onChange={(e) => setEveningTime(e.target.value)}
                  className="mt-2 w-full rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3 py-1.5 text-xs outline-none focus:border-[var(--tv-primary)]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3.5 py-2.5 text-xs">
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={useAI}
                  onChange={(e) => setUseAI(e.target.checked)}
                  className="h-4 w-4 accent-[var(--tv-primary)]"
                />
                使用我的 LLM 生成温暖润色摘要（未配置时自动降级模板）
              </label>
              <Button size="sm" onClick={() => void handleSaveBrief()} disabled={saveBriefMutation.isPending}>
                {saveBriefMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                保存配置
              </Button>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="subtle"
                onClick={() => void handlePreviewBrief("morning")}
                disabled={previewBriefMutation.isPending}
              >
                {previewBriefMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                预览今日早报
              </Button>
              <Button
                type="button"
                size="sm"
                variant="subtle"
                onClick={() => void handlePreviewBrief("evening")}
                disabled={previewBriefMutation.isPending}
              >
                预览今日晚报
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => void handleSendTest()}
                disabled={sendTestMutation.isPending}
              >
                <Send className="h-3.5 w-3.5" />
                立即推送测试
              </Button>
            </div>

            {briefMsg && <p className="text-xs text-emerald-700 dark:text-emerald-300">{briefMsg}</p>}

            {briefPreview && (
              <div className="rounded-2xl border border-[var(--tv-primary)]/30 bg-[var(--tv-primary-soft)]/35 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--tv-text)]">{briefPreview.title}</span>
                  <span className="rounded-full bg-[var(--tv-surface)] px-2 py-0.5 text-[10px] text-[var(--tv-text-subtle)]">
                    {briefPreview.used_ai ? `AI · ${briefPreview.model_used}` : "内置暖心模板"}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                  <span className="rounded-full bg-[var(--tv-surface)] px-2 py-0.5 text-[var(--tv-text-muted)]">
                    今日聚焦 {briefPreview.stats.today_focus}
                  </span>
                  <span className="rounded-full bg-[var(--tv-surface)] px-2 py-0.5 text-[var(--tv-text-muted)]">
                    待跟进 {briefPreview.stats.waiting_followup}
                  </span>
                  <span className="rounded-full bg-[var(--tv-surface)] px-2 py-0.5 text-[var(--tv-text-muted)]">
                    今日已完成 {briefPreview.stats.completed_today}
                  </span>
                </div>
                <p className="mt-2.5 whitespace-pre-wrap text-xs leading-relaxed text-[var(--tv-text)]">
                  {briefPreview.body}
                </p>
              </div>
            )}
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="space-y-2.5 rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3.5">
              <p className="text-xs font-semibold text-[var(--tv-text)]">新建只读 ICS 订阅链接</p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input
                  type="text"
                  value={icalName}
                  onChange={(e) => setIcalName(e.target.value)}
                  placeholder="订阅名称（如 Apple 日历）"
                  className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3 py-1.5 text-xs outline-none focus:border-[var(--tv-primary)]"
                />
                <select
                  value={icalScope}
                  onChange={(e) => setIcalScope(e.target.value as "all" | "personal" | "shared")}
                  className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3 py-1.5 text-xs outline-none"
                >
                  <option value="all">全部空间</option>
                  <option value="personal">仅个人空间</option>
                  <option value="shared">仅共同项目</option>
                </select>
                <select
                  value={icalProjectId}
                  onChange={(e) => setIcalProjectId(e.target.value)}
                  className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3 py-1.5 text-xs outline-none"
                >
                  <option value="">不限具体项目</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--tv-text-subtle)]">
                  兼容 Apple 日历、Google Calendar 与 Outlook，支持随时一键撤销作废。
                </span>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void handleCreateToken()}
                  disabled={createTokenMutation.isPending}
                >
                  {createTokenMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  生成订阅链接
                </Button>
              </div>
              {icalError && <p className="text-xs text-rose-600">{icalError}</p>}
            </div>

            <div className="space-y-2">
              {(tokensQuery.data ?? []).length === 0 ? (
                <p className="py-4 text-center text-xs text-[var(--tv-text-subtle)]">
                  暂无生效中的 iCal 日历订阅链接
                </p>
              ) : (
                (tokensQuery.data ?? []).map((tok) => {
                  return (
                    <div
                      key={tok.id}
                      className="rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-semibold text-[var(--tv-text)]">{tok.name}</span>
                          <span className="ml-2 rounded-full bg-[var(--tv-surface)] px-2 py-0.5 text-[10px] text-[var(--tv-text-muted)]">
                            {tok.scope === "personal"
                              ? "个人空间"
                              : tok.scope === "shared"
                                ? "共同项目"
                                : "全部空间"}
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="subtle"
                            onClick={() => void handleCopyFeed(tok.id, tok.feed_path)}
                          >
                            {copiedId === tok.id ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                                已复制
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" />
                                复制链接
                              </>
                            )}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => revokeTokenMutation.mutate(tok.id)}
                            aria-label="撤销订阅"
                          >
                            <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                          </Button>
                        </div>
                      </div>
                      <code className="mt-1.5 block truncate rounded-lg bg-[var(--tv-surface)] px-2.5 py-1.5 font-mono text-[10px] text-[var(--tv-text-muted)]">
                        /api/v1/ical/{tok.token_prefix}.ics（点击「复制链接」获取完整只读订阅地址）
                      </code>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
