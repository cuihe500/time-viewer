import { Bell, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import type { Item } from "@/api/items";
import {
  type ReminderTriggerType,
  useCreateItemReminderMutation,
  useDeleteReminderMutation,
  useItemRemindersQuery,
} from "@/api/reminders";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

function toLocalDateTimeInputValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function ItemRemindersSection({ item }: { item: Item }) {
  const remindersQuery = useItemRemindersQuery(item.id);
  const createReminder = useCreateItemReminderMutation();
  const deleteReminder = useDeleteReminderMutation();

  const [adding, setAdding] = useState(false);
  const [customTime, setCustomTime] = useState(() =>
    toLocalDateTimeInputValue(new Date(Date.now() + 60 * 60 * 1000)),
  );
  const [triggerType, setTriggerType] = useState<ReminderTriggerType>(
    item.type === "followup" ? "followup_nudge" : "scheduled",
  );
  const [message, setMessage] = useState("");

  const anchorISO = item.start_at ?? item.due_at;

  const handleQuickPreset = (offsetMinutes: number, label: string) => {
    const base = anchorISO ? new Date(anchorISO) : new Date();
    const target = new Date(base.getTime() + offsetMinutes * 60 * 1000);
    createReminder.mutate({
      itemId: item.id,
      payload: {
        remind_at: target.toISOString(),
        trigger_type: item.type === "followup" ? "followup_nudge" : "scheduled",
        message: label,
      },
    });
  };

  const handleCreateCustom = () => {
    if (!customTime) return;
    const parsed = new Date(customTime);
    if (Number.isNaN(parsed.getTime())) return;
    createReminder.mutate(
      {
        itemId: item.id,
        payload: {
          remind_at: parsed.toISOString(),
          trigger_type: triggerType,
          message: message.trim(),
        },
      },
      {
        onSuccess: () => {
          setMessage("");
          setAdding(false);
        },
      },
    );
  };

  const reminders = remindersQuery.data ?? [];

  return (
    <section className="space-y-3 border-t border-[var(--tv-border)] pt-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--tv-text)]">
          <Bell className="h-3.5 w-3.5 text-[var(--tv-primary)]" />
          <span>主动提醒</span>
          <span className="rounded-full bg-[var(--tv-surface-subtle)] px-1.5 py-0.5 text-[10px] font-normal text-[var(--tv-text-muted)]">
            {reminders.length}
          </span>
        </div>
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setAdding((v) => !v)}>
          <Plus className="h-3.5 w-3.5" />
          添加提醒
        </Button>
      </div>

      {/* Quick preset chips */}
      <div className="flex flex-wrap gap-1.5">
        {anchorISO ? (
          <>
            <button
              type="button"
              onClick={() => handleQuickPreset(-15, "开始/截止前 15 分钟提醒")}
              className="cursor-pointer rounded-full border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 py-1 text-[11px] text-[var(--tv-text-muted)] hover:border-[var(--tv-primary)] hover:text-[var(--tv-primary)]"
            >
              + 提前 15 分钟
            </button>
            <button
              type="button"
              onClick={() => handleQuickPreset(-60, "开始/截止前 1 小时提醒")}
              className="cursor-pointer rounded-full border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 py-1 text-[11px] text-[var(--tv-text-muted)] hover:border-[var(--tv-primary)] hover:text-[var(--tv-primary)]"
            >
              + 提前 1 小时
            </button>
            <button
              type="button"
              onClick={() => handleQuickPreset(-1440, "开始/截止前 1 天提醒")}
              className="cursor-pointer rounded-full border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 py-1 text-[11px] text-[var(--tv-text-muted)] hover:border-[var(--tv-primary)] hover:text-[var(--tv-primary)]"
            >
              + 提前 1 天
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => handleQuickPreset(60, "1 小时后提醒")}
            className="cursor-pointer rounded-full border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 py-1 text-[11px] text-[var(--tv-text-muted)] hover:border-[var(--tv-primary)] hover:text-[var(--tv-primary)]"
          >
            + 1 小时后提醒
          </button>
        )}
      </div>

      {adding && (
        <div className="space-y-2.5 rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface-subtle)]/50 p-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="datetime-local"
              value={customTime}
              onChange={(e) => setCustomTime(e.target.value)}
              className="rounded-lg border border-[var(--tv-border)] bg-[var(--tv-surface)] px-2.5 py-1.5 text-xs"
              aria-label="自定义提醒时间"
            />
            <select
              value={triggerType}
              onChange={(e) => setTriggerType(e.target.value as ReminderTriggerType)}
              className="rounded-lg border border-[var(--tv-border)] bg-[var(--tv-surface)] px-2.5 py-1.5 text-xs"
              aria-label="提醒类型"
            >
              <option value="scheduled">日程 / 待办提醒</option>
              <option value="followup_nudge">等待跟进催办</option>
            </select>
          </div>
          <input
            type="text"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="提醒备注（可选，例如：记得确认回执）"
            maxLength={300}
            className="w-full rounded-lg border border-[var(--tv-border)] bg-[var(--tv-surface)] px-2.5 py-1.5 text-xs"
          />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>
              取消
            </Button>
            <Button size="sm" variant="primary" onClick={handleCreateCustom} disabled={createReminder.isPending}>
              保存提醒
            </Button>
          </div>
        </div>
      )}

      {reminders.length > 0 && (
        <div className="space-y-1.5">
          {reminders.map((rem) => {
            const dt = new Date(rem.remind_at);
            return (
              <div
                key={rem.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-[var(--tv-text)]">
                      {dt.toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                    </span>
                    <span
                      className={cn(
                        "rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                        rem.status === "sent"
                          ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                          : rem.status === "failed"
                            ? "bg-rose-500/12 text-rose-700 dark:text-rose-300"
                            : "bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]",
                      )}
                    >
                      {rem.status === "pending" ? "待触发" : rem.status === "sent" ? "已送达" : "发送失败"}
                    </span>
                  </div>
                  {rem.message && <p className="mt-0.5 truncate text-[11px] text-[var(--tv-text-muted)]">{rem.message}</p>}
                </div>
                <button
                  type="button"
                  onClick={() => deleteReminder.mutate({ reminderId: rem.id, itemId: item.id })}
                  className="cursor-pointer rounded p-1 text-[var(--tv-text-subtle)] hover:bg-rose-500/10 hover:text-rose-600"
                  aria-label="删除事项提醒"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
