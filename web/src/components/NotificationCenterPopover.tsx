import { Bell, CheckCircle2, Clock3, Settings2, Trash2, XCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  useDeleteReminderMutation,
  useReminderCenterQuery,
} from "@/api/reminders";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

function formatRemindTime(iso: string): string {
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

const TRIGGER_LABELS: Record<string, string> = {
  scheduled: "日程提醒",
  followup_nudge: "跟进催办",
  recurring: "周期提醒",
  collab_change: "协作动态",
};

export function NotificationCenterPopover({
  onSelectItem,
  onOpenChannelSettings,
}: {
  onSelectItem: (itemId: string) => void;
  onOpenChannelSettings: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"reminders" | "logs">("reminders");
  const containerRef = useRef<HTMLDivElement | null>(null);

  const centerQuery = useReminderCenterQuery(true);
  const deleteReminder = useDeleteReminderMutation();

  const reminders = centerQuery.data?.reminders ?? [];
  const logs = centerQuery.data?.delivery_logs ?? [];
  const pendingCount = reminders.filter((r) => r.status === "pending").length;

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onOutside);
    return () => window.removeEventListener("mousedown", onOutside);
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <Button
        variant="ghost"
        size="icon"
        onClick={() => setOpen((v) => !v)}
        aria-label="打开提醒中心"
        title="提醒中心与推送通道"
        className="relative"
      >
        <Bell className="h-4 w-4" />
        {pendingCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--tv-primary)] px-1 text-[10px] font-semibold text-white">
            {pendingCount > 9 ? "9+" : pendingCount}
          </span>
        )}
      </Button>

      {open && (
        <div
          role="dialog"
          aria-label="提醒中心"
          className="fixed top-15 right-3 z-40 w-[min(360px,calc(100vw-24px))] rounded-[var(--tv-radius-card)] border border-[var(--tv-border)] bg-[var(--tv-surface)] shadow-[var(--tv-shadow-float)] md:absolute md:top-11 md:right-0"
        >
          <div className="flex items-center justify-between border-b border-[var(--tv-border)] px-4 py-3">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-[var(--tv-primary)]" />
              <span className="text-sm font-semibold text-[var(--tv-text)]">提醒中心</span>
            </div>
            <Button
              size="sm"
              variant="subtle"
              className="h-7 px-2.5 text-xs"
              onClick={() => {
                setOpen(false);
                onOpenChannelSettings();
              }}
            >
              <Settings2 className="h-3.5 w-3.5" />
              推送通道
            </Button>
          </div>

          <div className="flex border-b border-[var(--tv-border)] px-3 pt-2">
            {(
              [
                { id: "reminders", label: `我的提醒 (${reminders.length})` },
                { id: "logs", label: `投递日志 (${logs.length})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={cn(
                  "cursor-pointer border-b-2 px-3 pb-2 text-xs font-medium transition-colors",
                  tab === t.id
                    ? "border-[var(--tv-primary)] text-[var(--tv-primary)]"
                    : "border-transparent text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]",
                )}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="max-h-88 overflow-y-auto p-3">
            {tab === "reminders" ? (
              reminders.length === 0 ? (
                <div className="py-8 text-center text-xs text-[var(--tv-text-subtle)]">
                  暂无提醒记录。可在任意事项详情抽屉中添加提醒。
                </div>
              ) : (
                <div className="space-y-2">
                  {reminders.map((rem) => (
                    <div
                      key={rem.id}
                      className="group flex items-start justify-between gap-2 rounded-xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-2.5 transition-colors hover:border-[var(--tv-primary)]/50"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          onSelectItem(rem.item_id);
                        }}
                        className="min-w-0 flex-1 cursor-pointer text-left"
                      >
                        <div className="flex items-center gap-1.5 text-[11px]">
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: rem.project_color }}
                          />
                          <span className="truncate font-semibold text-[var(--tv-text)]">
                            {rem.item_title}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-[var(--tv-text-muted)]">
                          <span className="inline-flex items-center gap-1">
                            <Clock3 className="h-3 w-3" />
                            {formatRemindTime(rem.remind_at)}
                          </span>
                          <span className="rounded bg-[var(--tv-surface-subtle)] px-1.5 py-0.5">
                            {TRIGGER_LABELS[rem.trigger_type] ?? rem.trigger_type}
                          </span>
                          <span
                            className={cn(
                              "rounded-full px-1.5 py-0.5 font-medium",
                              rem.status === "sent"
                                ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                                : rem.status === "failed"
                                  ? "bg-rose-500/12 text-rose-700 dark:text-rose-300"
                                  : "bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]",
                            )}
                          >
                            {rem.status === "pending"
                              ? "待触发"
                              : rem.status === "sent"
                                ? "已送达"
                                : rem.status === "failed"
                                  ? "发送失败"
                                  : rem.status}
                          </span>
                        </div>
                        {rem.message && (
                          <p className="mt-1 truncate text-[11px] text-[var(--tv-text-subtle)]">
                            {rem.message}
                          </p>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => deleteReminder.mutate({ reminderId: rem.id, itemId: rem.item_id })}
                        className="cursor-pointer rounded p-1 text-[var(--tv-text-subtle)] opacity-70 hover:bg-rose-500/10 hover:text-rose-600 hover:opacity-100"
                        title="删除提醒"
                        aria-label="删除提醒"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )
            ) : logs.length === 0 ? (
              <div className="py-8 text-center text-xs text-[var(--tv-text-subtle)]">
                暂无外推通道投递日志。
              </div>
            ) : (
              <div className="space-y-2">
                {logs.map((log) => (
                  <div
                    key={log.id}
                    className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-medium text-[var(--tv-text)]">
                        {log.status === "sent" ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 text-rose-500" />
                        )}
                        {log.channel_name || log.channel_type}
                      </span>
                      <span className="text-[10px] text-[var(--tv-text-subtle)]">
                        HTTP {log.http_status || "-"} · {formatRemindTime(log.delivered_at)}
                      </span>
                    </div>
                    {log.error_message && (
                      <p className="mt-1 line-clamp-2 text-[11px] text-rose-600 dark:text-rose-400">
                        {log.error_message}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
