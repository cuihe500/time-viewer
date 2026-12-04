import { BellRing, CheckCircle2, Plus, Send, Shield, Trash2, XCircle } from "lucide-react";
import { type FormEvent, useState } from "react";
import { ApiError } from "@/api/client";
import {
  type NotificationChannelConfigInput,
  type NotificationChannelType,
  useCreateNotificationChannelMutation,
  useDeleteNotificationChannelMutation,
  useNotificationChannelsQuery,
  useTestNotificationChannelMutation,
  useUpdateNotificationChannelMutation,
} from "@/api/reminders";
import { ModalFrame } from "@/components/ModalFrame";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const CHANNEL_TYPES: ReadonlyArray<{
  id: NotificationChannelType;
  label: string;
  desc: string;
}> = [
  { id: "bark", label: "Bark (iOS)", desc: "iOS 极速原生态推送" },
  { id: "wecom", label: "企业微信", desc: "群机器人 Webhook" },
  { id: "feishu", label: "飞书机器人", desc: "支持 HMAC 签名校验" },
  { id: "dingtalk", label: "钉钉机器人", desc: "支持加签 Secret" },
  { id: "serverchan", label: "Server酱", desc: "微信服务号推送" },
  { id: "pushplus", label: "PushPlus", desc: "微信 Markdown 推送" },
  { id: "webhook", label: "自定义 Webhook", desc: "对接 ntfy / Gotify / Home Assistant" },
];

export function NotificationChannelsModal({ onClose }: { onClose: () => void }) {
  const channelsQuery = useNotificationChannelsQuery(true);
  const createChannel = useCreateNotificationChannelMutation();
  const updateChannel = useUpdateNotificationChannelMutation();
  const deleteChannel = useDeleteNotificationChannelMutation();
  const testChannel = useTestNotificationChannelMutation();

  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState("");
  const [channelType, setChannelType] = useState<NotificationChannelType>("bark");
  const [url, setUrl] = useState("");
  const [deviceKey, setDeviceKey] = useState("");
  const [group, setGroup] = useState("time-viewer");
  const [token, setToken] = useState("");
  const [secret, setSecret] = useState("");
  const [bodyTemplate, setBodyTemplate] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [testFeedback, setTestFeedback] = useState<Record<string, { ok: boolean; msg: string }>>({});

  const resetForm = () => {
    setName("");
    setUrl("");
    setDeviceKey("");
    setGroup("time-viewer");
    setToken("");
    setSecret("");
    setBodyTemplate("");
    setFormError(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const config: NotificationChannelConfigInput = {
      ...(url.trim() ? { url: url.trim() } : {}),
      ...(deviceKey.trim() ? { device_key: deviceKey.trim() } : {}),
      ...(group.trim() ? { group: group.trim() } : {}),
      ...(token.trim() ? { token: token.trim() } : {}),
      ...(secret.trim() ? { secret: secret.trim() } : {}),
      ...(bodyTemplate.trim() ? { body_template: bodyTemplate.trim() } : {}),
    };

    try {
      await createChannel.mutateAsync({
        name: name.trim(),
        channel_type: channelType,
        enabled: true,
        config,
      });
      resetForm();
      setShowAdd(false);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : "保存通道失败，请检查必填项");
    }
  };

  const handleTest = async (id: string) => {
    setTestFeedback((prev) => ({ ...prev, [id]: { ok: true, msg: "正在发送测试推送..." } }));
    try {
      const res = await testChannel.mutateAsync(id);
      setTestFeedback((prev) => ({
        ...prev,
        [id]: {
          ok: res.ok,
          msg: res.ok ? `${res.message}（${res.latency_ms}ms）` : `发送失败：${res.message}`,
        },
      }));
    } catch (err) {
      setTestFeedback((prev) => ({
        ...prev,
        [id]: { ok: false, msg: err instanceof Error ? err.message : "测试请求失败" },
      }));
    }
  };

  const channels = channelsQuery.data ?? [];

  return (
    <ModalFrame title="提醒与多通道推送配置" onClose={onClose}>
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-3 rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface-subtle)]/50 p-3 text-xs text-[var(--tv-text-muted)]">
          <div className="flex items-start gap-2">
            <Shield className="mt-0.5 h-4 w-4 shrink-0 text-[var(--tv-primary)]" />
            <span>
              支持组合多个推送通道并发触达，所有 Webhook URL、Token 与加签密钥均经服务端{" "}
              <strong className="text-[var(--tv-text)]">AES-256-GCM</strong> 加密入库并脱敏展示。
            </span>
          </div>
          {!showAdd && (
            <Button size="sm" variant="primary" className="shrink-0" onClick={() => setShowAdd(true)}>
              <Plus className="h-3.5 w-3.5" />
              添加通道
            </Button>
          )}
        </div>

        {showAdd && (
          <form
            onSubmit={handleSubmit}
            className="space-y-3 rounded-2xl border border-[var(--tv-primary)]/40 bg-[var(--tv-bg)] p-4"
          >
            <div className="flex flex-wrap gap-1.5">
              {CHANNEL_TYPES.map((ct) => (
                <button
                  key={ct.id}
                  type="button"
                  onClick={() => setChannelType(ct.id)}
                  className={cn(
                    "cursor-pointer rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                    channelType === ct.id
                      ? "border-[var(--tv-primary)] bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]"
                      : "border-[var(--tv-border)] bg-[var(--tv-surface)] text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]",
                  )}
                >
                  {ct.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="通道名称（例如：我的 iPhone Bark）"
                className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3 py-2 text-xs outline-none focus:border-[var(--tv-primary)]"
              />

              {channelType === "bark" && (
                <input
                  type="text"
                  value={deviceKey}
                  onChange={(e) => setDeviceKey(e.target.value)}
                  placeholder="Bark Device Key（或下方填自建 URL）"
                  className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3 py-2 text-xs outline-none focus:border-[var(--tv-primary)]"
                />
              )}

              {(channelType === "serverchan" || channelType === "pushplus") && (
                <input
                  type="password"
                  required
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder={channelType === "serverchan" ? "Server酱 SendKey" : "PushPlus Token"}
                  className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3 py-2 text-xs outline-none focus:border-[var(--tv-primary)]"
                />
              )}

              {(channelType === "wecom" ||
                channelType === "feishu" ||
                channelType === "dingtalk" ||
                channelType === "webhook" ||
                channelType === "bark") && (
                <input
                  type="url"
                  required={channelType !== "bark"}
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder={
                    channelType === "bark"
                      ? "自定义 Bark 服务地址（留空默认官方）"
                      : "Webhook URL（https://...）"
                  }
                  className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3 py-2 text-xs outline-none focus:border-[var(--tv-primary)] sm:col-span-2"
                />
              )}

              {channelType === "bark" && (
                <input
                  type="text"
                  value={group}
                  onChange={(e) => setGroup(e.target.value)}
                  placeholder="通知分组（默认 time-viewer）"
                  className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3 py-2 text-xs outline-none focus:border-[var(--tv-primary)]"
                />
              )}

              {(channelType === "feishu" || channelType === "dingtalk") && (
                <input
                  type="password"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  placeholder="加签 Secret（可选，建议开启安全签名）"
                  className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3 py-2 text-xs outline-none focus:border-[var(--tv-primary)] sm:col-span-2"
                />
              )}

              {channelType === "webhook" && (
                <textarea
                  rows={2}
                  value={bodyTemplate}
                  onChange={(e) => setBodyTemplate(e.target.value)}
                  placeholder='自定义 JSON 模板（可选，支持 {{title}} {{body}} {{project_name}}）'
                  className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3 py-2 font-mono text-[11px] outline-none focus:border-[var(--tv-primary)] sm:col-span-2"
                />
              )}
            </div>

            {formError && <p className="text-xs text-rose-600 dark:text-rose-400">{formError}</p>}

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  resetForm();
                  setShowAdd(false);
                }}
              >
                取消
              </Button>
              <Button type="submit" variant="primary" size="sm" disabled={createChannel.isPending}>
                {createChannel.isPending ? "正在保存..." : "保存推送通道"}
              </Button>
            </div>
          </form>
        )}

        {/* Saved channels list */}
        <div className="max-h-72 space-y-2.5 overflow-y-auto">
          {channelsQuery.isLoading ? (
            <p className="py-4 text-center text-xs text-[var(--tv-text-muted)]">正在加载推送通道...</p>
          ) : channels.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--tv-border)] p-6 text-center text-xs text-[var(--tv-text-subtle)]">
              <BellRing className="mx-auto mb-2 h-6 w-6 text-[var(--tv-primary)]/60" />
              尚未配置外部推送通道。点击右上角「添加通道」接入 Bark、企微、飞书、钉钉或 Webhook。
            </div>
          ) : (
            channels.map((ch) => {
              const typeMeta = CHANNEL_TYPES.find((t) => t.id === ch.channel_type);
              const fb = testFeedback[ch.id];
              return (
                <div
                  key={ch.id}
                  className="rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-surface)] p-3.5 shadow-2xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-semibold text-[var(--tv-text)]">
                          {ch.name}
                        </span>
                        <span className="rounded-full bg-[var(--tv-primary-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--tv-primary)]">
                          {typeMeta?.label ?? ch.channel_type}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-[var(--tv-text-subtle)]">
                        {ch.target_masked}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="subtle"
                        className="h-7 px-2 text-xs"
                        onClick={() => handleTest(ch.id)}
                        disabled={testChannel.isPending}
                      >
                        <Send className="h-3 w-3" />
                        测试发送
                      </Button>
                      <button
                        type="button"
                        onClick={() =>
                          updateChannel.mutate({
                            channelId: ch.id,
                            payload: { enabled: !ch.enabled },
                          })
                        }
                        className={cn(
                          "cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors",
                          ch.enabled
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "bg-[var(--tv-surface-subtle)] text-[var(--tv-text-subtle)]",
                        )}
                      >
                        {ch.enabled ? "已启用" : "已停用"}
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteChannel.mutate(ch.id)}
                        className="cursor-pointer rounded-lg p-1 text-[var(--tv-text-subtle)] hover:bg-rose-500/10 hover:text-rose-600"
                        aria-label={`删除通道 ${ch.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {fb && (
                    <div
                      className={cn(
                        "mt-2 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px]",
                        fb.ok
                          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          : "bg-rose-500/10 text-rose-700 dark:text-rose-300",
                      )}
                    >
                      {fb.ok ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : <XCircle className="h-3.5 w-3.5 shrink-0" />}
                      <span className="truncate">{fb.msg}</span>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </ModalFrame>
  );
}
