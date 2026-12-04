import { BarChart3, BellRing, CalendarPlus, Check, Copy, Cpu, KeyRound, LogOut, Plus, ShieldCheck, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import {
  type User,
  useCreateSystemInviteMutation,
  useLogoutMutation,
  useSystemInvitesQuery,
} from "@/api/auth";
import { ApiError } from "@/api/client";
import { Button } from "@/components/ui/button";

export function UserMenuModal({
  user,
  onClose,
  onOpenAISettings,
  onOpenNotificationSettings,
  onOpenBriefAndICal,
  onOpenReview,
}: {
  user: User;
  onClose: () => void;
  onOpenAISettings: () => void;
  onOpenNotificationSettings?: () => void;
  onOpenBriefAndICal?: () => void;
  onOpenReview?: () => void;
}) {
  const isAdmin = user.role === "admin";
  const invitesQuery = useSystemInvitesQuery(isAdmin);
  const createInviteMutation = useCreateSystemInviteMutation();
  const logoutMutation = useLogoutMutation();

  const [note, setNote] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleCreateInvite = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await createInviteMutation.mutateAsync({
        note: note.trim(),
        expires_in_hours: 168,
      });
      setNote("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "生成邀请码失败");
    }
  };

  const handleCopy = async (id: string, code: string) => {
    await navigator.clipboard.writeText(code);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleLogout = async () => {
    await logoutMutation.mutateAsync();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="tv-card w-full max-w-lg p-6"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="账号与邀请管理"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span
              className="flex h-10 w-10 items-center justify-center rounded-full text-sm font-semibold text-white"
              style={{ backgroundColor: user.avatar_color }}
            >
              {user.display_name.slice(0, 1).toUpperCase()}
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold">{user.display_name}</h2>
                {isAdmin && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[var(--tv-primary-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--tv-primary)]">
                    <ShieldCheck className="h-3 w-3" />
                    管理员
                  </span>
                )}
              </div>
              <p className="text-xs text-[var(--tv-text-muted)]">@{user.username}</p>
            </div>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="关闭弹窗">
            <X className="h-4 w-4" />
          </Button>
        </div>

        {/* 可插拔 AI Provider 设置入口 */}
        <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3.5">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--tv-text)]">
              <Cpu className="h-3.5 w-3.5 text-[var(--tv-primary)]" />
              AI 模型与语音转写配置
            </div>
            <p className="mt-0.5 text-[11px] text-[var(--tv-text-muted)]">
              独立配置 LLM 与 Whisper STT，密钥经 AES-GCM 加密保存
            </p>
          </div>
          <Button type="button" variant="subtle" size="sm" onClick={onOpenAISettings}>
            去配置
          </Button>
        </div>

        {onOpenNotificationSettings && (
          <div className="mt-2.5 flex items-center justify-between gap-3 rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--tv-text)]">
                <BellRing className="h-3.5 w-3.5 text-[var(--tv-primary)]" />
                提醒与多通道推送配置
              </div>
              <p className="mt-0.5 text-[11px] text-[var(--tv-text-muted)]">
                接入 Bark / 企微 / 飞书 / 钉钉 / Server酱 / PushPlus / 自定义 Webhook
              </p>
            </div>
            <Button type="button" variant="subtle" size="sm" onClick={onOpenNotificationSettings}>
              去配置
            </Button>
          </div>
        )}

        {onOpenBriefAndICal && (
          <div className="mt-2.5 flex items-center justify-between gap-3 rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--tv-text)]">
                <CalendarPlus className="h-3.5 w-3.5 text-[var(--tv-primary)]" />
                每日早晚简报与 iCal 日历订阅
              </div>
              <p className="mt-0.5 text-[11px] text-[var(--tv-text-muted)]">
                定时推送 AI 每日简报，或生成只读 .ics 链接同步至 Apple / Google 日历
              </p>
            </div>
            <Button type="button" variant="subtle" size="sm" onClick={onOpenBriefAndICal}>
              打开
            </Button>
          </div>
        )}

        {onOpenReview && (
          <div className="mt-2.5 flex items-center justify-between gap-3 rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--tv-text)]">
                <BarChart3 className="h-3.5 w-3.5 text-[var(--tv-primary)]" />
                个人轻复盘与 AI 洞察
              </div>
              <p className="mt-0.5 text-[11px] text-[var(--tv-text-muted)]">
                查看近 7 / 30 天推进节奏、周期连击与温暖 AI 复盘建议
              </p>
            </div>
            <Button type="button" variant="subtle" size="sm" onClick={onOpenReview}>
              查看
            </Button>
          </div>
        )}

        {isAdmin && (
          <div className="mt-5 rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--tv-text)]">
              <KeyRound className="h-3.5 w-3.5 text-[var(--tv-primary)]" />
              一次性系统注册邀请码（7 天有效）
            </div>
            <p className="mt-1 text-xs text-[var(--tv-text-muted)]">
              发给伴侣或好友，对方凭邀请码注册后即可加入你的共同项目。
            </p>

            <form onSubmit={handleCreateInvite} className="mt-3 flex gap-2">
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="备注（可选，例如：给小美）"
                className="min-w-0 flex-1 rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3 py-1.5 text-xs outline-none focus:border-[var(--tv-primary)]"
                maxLength={80}
              />
              <Button type="submit" size="sm" disabled={createInviteMutation.isPending}>
                <Plus className="h-3.5 w-3.5" />
                生成邀请码
              </Button>
            </form>

            {error && <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">{error}</p>}

            <div className="mt-3 max-h-48 space-y-2 overflow-y-auto">
              {invitesQuery.isLoading && (
                <p className="py-2 text-xs text-[var(--tv-text-muted)]">加载邀请码...</p>
              )}
              {invitesQuery.data?.invites.length === 0 && (
                <p className="py-2 text-xs text-[var(--tv-text-subtle)]">暂无邀请码记录</p>
              )}
              {invitesQuery.data?.invites.map((invite) => {
                const isUsed = Boolean(invite.used_at);
                const isExpired = !isUsed && new Date(invite.expires_at).getTime() <= Date.now();
                return (
                  <div
                    key={invite.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <code className="font-mono font-medium">{invite.code}</code>
                        <span
                          className={
                            isUsed
                              ? "rounded-full bg-[var(--tv-surface-subtle)] px-2 py-0.5 text-[10px] text-[var(--tv-text-subtle)]"
                              : isExpired
                                ? "rounded-full bg-rose-100 px-2 py-0.5 text-[10px] text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                                : "rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                          }
                        >
                          {isUsed
                            ? `已被 ${invite.used_by_display_name ?? invite.used_by_username ?? "成员"} 使用`
                            : isExpired
                              ? "已过期"
                              : "可用"}
                        </span>
                      </div>
                      {invite.note && (
                        <p className="mt-0.5 truncate text-[11px] text-[var(--tv-text-muted)]">{invite.note}</p>
                      )}
                    </div>
                    {!isUsed && !isExpired && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => handleCopy(invite.id, invite.code)}
                      >
                        {copiedId === invite.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="mt-5 flex items-center justify-between border-t border-[var(--tv-border)] pt-4">
          <Button
            type="button"
            variant="ghost"
            className="text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
            onClick={handleLogout}
            disabled={logoutMutation.isPending}
          >
            <LogOut className="h-4 w-4" />
            退出登录
          </Button>
          <Button type="button" variant="outline" onClick={onClose}>
            关闭
          </Button>
        </div>
      </div>
    </div>
  );
}
