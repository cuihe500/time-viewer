import { CalendarClock, Clock, Hourglass, MapPin, Users } from "lucide-react";
import type { Item } from "@/api/items";
import { ItemTimeBadge, ItemTypeBadge, UserAvatar } from "@/components/ItemBadges";
import { Button } from "@/components/ui/button";
import { formatTimeRange } from "@/lib/itemUtils";

export function TodaySideCards({
  timeline,
  followups,
  sharedRecent,
  showSharedCard,
  now,
  onSelectItem,
  onMarkFollowupDone,
}: {
  timeline: Item[];
  followups: Item[];
  sharedRecent: Item[];
  showSharedCard: boolean;
  now: Date;
  onSelectItem: (itemId: string) => void;
  onMarkFollowupDone: (e: React.MouseEvent, item: Item) => void;
}) {
  return (
    <div className="space-y-5 lg:col-span-5">
      {/* 今日时间轴（日程流） */}
      <section className="tv-card p-5">
        <div className="mb-3.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-[var(--tv-type-event-fg)]" />
            <h2 className="text-sm font-semibold text-[var(--tv-text)]">今日时间轴</h2>
          </div>
          <span className="text-xs text-[var(--tv-text-subtle)]">{timeline.length} 场</span>
        </div>

        {timeline.length === 0 ? (
          <p className="rounded-xl bg-[var(--tv-bg)]/70 px-3.5 py-4 text-xs text-[var(--tv-text-subtle)]">
            今天暂无固定时间点的日程或会议安排。
          </p>
        ) : (
          <ol className="space-y-2.5">
            {timeline.map((ev) => {
              const loc = typeof ev.ai_meta.location === "string" ? ev.ai_meta.location : "";
              return (
                <li
                  key={ev.id}
                  onClick={() => onSelectItem(ev.id)}
                  className="flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--tv-border)]/70 bg-[var(--tv-type-event-bg)]/45 p-3 transition-colors hover:border-[var(--tv-type-event-dot)]"
                >
                  <div className="w-20 shrink-0 pt-0.5 text-xs font-semibold text-[var(--tv-type-event-fg)]">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {formatTimeRange(ev.start_at, ev.due_at)}
                    </span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-[var(--tv-text)]">{ev.title}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--tv-text-muted)]">
                      <span>{ev.project.name}</span>
                      {loc && (
                        <span className="inline-flex items-center gap-0.5">
                          <MapPin className="h-3 w-3" />
                          {loc}
                        </span>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      {/* 等待跟进提醒 */}
      <section className="tv-card p-5">
        <div className="mb-3.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Hourglass className="h-4 w-4 text-[var(--tv-type-followup-fg)]" />
            <h2 className="text-sm font-semibold text-[var(--tv-text)]">等待跟进提醒</h2>
          </div>
          <span className="text-xs text-[var(--tv-text-subtle)]">{followups.length} 项</span>
        </div>

        {followups.length === 0 ? (
          <p className="rounded-xl bg-[var(--tv-bg)]/70 px-3.5 py-4 text-xs text-[var(--tv-text-subtle)]">
            目前没有正在等别人回复的事项。
          </p>
        ) : (
          <ul className="space-y-2">
            {followups.map((item) => (
              <li
                key={item.id}
                onClick={() => onSelectItem(item.id)}
                className="flex cursor-pointer items-center gap-3 rounded-xl border border-[var(--tv-border)]/70 bg-[var(--tv-type-followup-bg)]/45 px-3 py-2.5 transition-colors hover:border-[var(--tv-type-followup-dot)]"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-[var(--tv-text)]">{item.title}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
                    {item.waiting_for && (
                      <span className="rounded-full bg-[var(--tv-type-followup-bg)] px-2 py-0.5 font-medium text-[var(--tv-type-followup-fg)]">
                        等：{item.waiting_for}
                      </span>
                    )}
                    <ItemTimeBadge item={item} now={now} />
                  </div>
                </div>
                <Button size="sm" variant="subtle" onClick={(e) => onMarkFollowupDone(e, item)}>
                  已收到
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 共同项目动态卡片 */}
      {showSharedCard && (
        <section className="tv-card p-5">
          <div className="mb-3.5 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-[var(--tv-primary)]" />
              <h2 className="text-sm font-semibold text-[var(--tv-text)]">共同项目动态</h2>
            </div>
            <span className="text-xs text-[var(--tv-text-subtle)]">
              近期活跃 {sharedRecent.length}
            </span>
          </div>

          {sharedRecent.length === 0 ? (
            <p className="rounded-xl bg-[var(--tv-bg)]/70 px-3.5 py-4 text-xs text-[var(--tv-text-subtle)]">
              暂无共同项目进行中的事项，可以在左侧栏创建或加入伴侣/好友的共同项目。
            </p>
          ) : (
            <ul className="space-y-2">
              {sharedRecent.map((item) => {
                const actor = item.assignee ?? item.creator;
                return (
                  <li
                    key={item.id}
                    onClick={() => onSelectItem(item.id)}
                    className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--tv-border)]/70 bg-[var(--tv-bg)]/60 px-3 py-2 transition-colors hover:border-[var(--tv-primary)]/50"
                  >
                    <ItemTypeBadge type={item.type} compact />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-[var(--tv-text)]">{item.title}</p>
                      <p className="text-[11px] text-[var(--tv-text-subtle)]">{item.project.name}</p>
                    </div>
                    <UserAvatar displayName={actor.display_name} color={actor.avatar_color} size="xs" />
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
