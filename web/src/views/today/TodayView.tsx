import { CheckCircle2, ChevronDown, ChevronRight, ListChecks, Plus, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { useMeQuery } from "@/api/auth";
import {
  type Item,
  scopeToQueryParams,
  useCreateItemMutation,
  useItemsQuery,
  useUpdateItemMutation,
} from "@/api/items";
import { useProjectsQuery } from "@/api/projects";
import {
  ItemCheckButton,
  ItemStarButton,
  ItemTimeBadge,
  PriorityBadge,
  UserAvatar,
} from "@/components/ItemBadges";
import { Button } from "@/components/ui/button";
import {
  ITEM_TYPE_META,
  formatChineseTodayHeading,
  formatGreeting,
  partitionTodayItems,
} from "@/lib/itemUtils";
import { cn } from "@/lib/utils";
import { formatSpaceScopeLabel, useAppStore } from "@/stores/appStore";
import { TodaySideCards } from "./TodaySideCards";

export function TodayView() {
  const spaceScope = useAppStore((s) => s.spaceScope);
  const setSelectedItemId = useAppStore((s) => s.setSelectedItemId);
  const setQuickCreateOpen = useAppStore((s) => s.setQuickCreateOpen);
  const setAICaptureOpen = useAppStore((s) => s.setAICaptureOpen);
  const setActiveView = useAppStore((s) => s.setActiveView);

  const meQuery = useMeQuery();
  const projectsQuery = useProjectsQuery(true);
  const projects = projectsQuery.data ?? [];

  const queryParams = useMemo(() => scopeToQueryParams(spaceScope), [spaceScope]);
  const itemsQuery = useItemsQuery(queryParams);
  const updateMutation = useUpdateItemMutation();
  const createMutation = useCreateItemMutation();

  const [quickTitle, setQuickTitle] = useState("");
  const [completedOpen, setCompletedOpen] = useState(false);

  const now = new Date();
  const activeProject =
    spaceScope.kind !== "all" && spaceScope.projectId
      ? projects.find((p) => p.id === spaceScope.projectId)
      : undefined;
  const scopeLabel = formatSpaceScopeLabel(spaceScope, activeProject?.name);

  const partitions = useMemo(
    () => partitionTodayItems(itemsQuery.data ?? [], now),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [itemsQuery.data],
  );

  const defaultProjectId =
    activeProject?.id ??
    (spaceScope.kind === "shared" ? projects.find((p) => p.is_shared)?.id : undefined) ??
    projects.find((p) => p.is_default)?.id ??
    null;

  const handleQuickAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = quickTitle.trim();
    if (!trimmed) return;
    const todayEvening = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 18, 0, 0, 0);
    createMutation.mutate(
      {
        title: trimmed,
        type: "task",
        status: "todo",
        project_id: defaultProjectId,
        time_precision: "exact",
        due_at: todayEvening.toISOString(),
      },
      { onSuccess: () => setQuickTitle("") },
    );
  };

  const toggleDone = (e: React.MouseEvent, item: Item) => {
    e.stopPropagation();
    updateMutation.mutate({
      itemId: item.id,
      payload: { status: item.status === "done" ? "todo" : "done" },
    });
  };

  const toggleStar = (e: React.MouseEvent, item: Item) => {
    e.stopPropagation();
    updateMutation.mutate({
      itemId: item.id,
      payload: { is_starred: !item.is_starred },
    });
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* 顶部问候与极速录入 */}
      <section className="tv-card p-5 md:p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--tv-text-muted)]">
              <span>{formatChineseTodayHeading(now)}</span>
              <span>·</span>
              <span className="rounded-full bg-[var(--tv-surface-subtle)] px-2.5 py-0.5 font-medium text-[var(--tv-text)]">
                {scopeLabel}
              </span>
            </div>
            <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-[var(--tv-text)]">
              {formatGreeting(now)}，{meQuery.data?.display_name ?? "朋友"}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-full bg-[var(--tv-primary-soft)] px-3 py-1 font-medium text-[var(--tv-primary)]">
              今日聚焦 {partitions.focus.length}
            </span>
            <span className="rounded-full bg-[var(--tv-type-followup-bg)] px-3 py-1 font-medium text-[var(--tv-type-followup-fg)]">
              待跟进 {partitions.followups.length}
            </span>
            <span className="rounded-full bg-[var(--tv-type-event-bg)] px-3 py-1 font-medium text-[var(--tv-type-event-fg)]">
              今日已完成 {partitions.completedToday.length}
            </span>
            {partitions.unscheduledCount > 0 && (
              <button
                type="button"
                onClick={() => setActiveView("list")}
                className="cursor-pointer rounded-full bg-[var(--tv-surface-subtle)] px-3 py-1 text-[var(--tv-text-muted)] transition-colors hover:text-[var(--tv-text)]"
              >
                待排期 {partitions.unscheduledCount} →
              </button>
            )}
          </div>
        </div>

        <form onSubmit={handleQuickAdd} className="mt-5 flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Sparkles className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--tv-primary)]" />
            <input
              type="text"
              value={quickTitle}
              onChange={(e) => setQuickTitle(e.target.value)}
              placeholder="记一条今日待办，回车直接落入当前空间..."
              maxLength={200}
              className="h-10 w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] pr-4 pl-10 text-sm text-[var(--tv-text)] placeholder:text-[var(--tv-text-subtle)] focus:border-[var(--tv-primary)] focus:outline-none"
            />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button type="submit" variant="primary" disabled={!quickTitle.trim() || createMutation.isPending}>
              <Plus className="h-4 w-4" />
              快速记下
            </Button>
            <Button type="button" variant="subtle" onClick={() => setAICaptureOpen(true)}>
              <Sparkles className="h-3.5 w-3.5 text-[var(--tv-primary)]" />
              AI 拆解
            </Button>
            <Button type="button" variant="outline" onClick={() => setQuickCreateOpen(true)}>
              完整新建
            </Button>
          </div>
        </form>
      </section>

      {itemsQuery.isLoading ? (
        <div className="tv-card p-10 text-center text-sm text-[var(--tv-text-muted)]">
          正在为你整理今日聚焦...
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* 左列：今日必做焦点任务 + 今日已完成 */}
          <div className="space-y-5 lg:col-span-7">
            <section className="tv-card p-5">
              <div className="mb-4 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ListChecks className="h-4 w-4 text-[var(--tv-primary)]" />
                  <h2 className="text-sm font-semibold text-[var(--tv-text)]">今日必做</h2>
                  <span className="text-xs text-[var(--tv-text-subtle)]">
                    逾期、今日排期与星标焦点
                  </span>
                </div>
                <span className="text-xs font-medium text-[var(--tv-text-muted)]">
                  {partitions.focus.length} 项
                </span>
              </div>

              {partitions.focus.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[var(--tv-border)] bg-[var(--tv-bg)]/50 px-5 py-8 text-center">
                  <p className="text-sm font-medium text-[var(--tv-text)]">今天手头很清爽</p>
                  <p className="mt-1 text-xs text-[var(--tv-text-muted)]">
                    在上方直接输入回车记一条，或前往多维清单挑选待排期事项标星。
                  </p>
                </div>
              ) : (
                <ul className="space-y-2">
                  {partitions.focus.map((item) => {
                    const typeMeta = ITEM_TYPE_META[item.type];
                    return (
                      <li
                        key={item.id}
                        onClick={() => setSelectedItemId(item.id)}
                        className="group flex cursor-pointer items-center gap-3 rounded-2xl border border-[var(--tv-border)]/80 bg-[var(--tv-bg)]/50 px-3.5 py-3 transition-all hover:border-[var(--tv-primary)]/50 hover:bg-[var(--tv-surface)] hover:shadow-xs"
                      >
                        <ItemCheckButton
                          done={item.status === "done"}
                          label={`完成 ${item.title}`}
                          onToggle={(e) => toggleDone(e, item)}
                        />
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: typeMeta.dotVar }}
                          title={typeMeta.label}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium text-[var(--tv-text)]">
                              {item.title}
                            </span>
                            {item.subtask_total > 0 && (
                              <span className="shrink-0 rounded-md bg-[var(--tv-surface-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--tv-text-muted)]">
                                {item.subtask_done}/{item.subtask_total}
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[var(--tv-text-subtle)]">
                            <span className="inline-flex items-center gap-1">
                              <span
                                className="h-1.5 w-1.5 rounded-full"
                                style={{ backgroundColor: item.project.color }}
                              />
                              {item.project.name}
                            </span>
                            {item.priority <= 1 && <PriorityBadge priority={item.priority} />}
                            {item.waiting_for && (
                              <span className="text-[var(--tv-type-followup-fg)]">等：{item.waiting_for}</span>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <ItemTimeBadge item={item} now={now} />
                          {item.assignee && (
                            <UserAvatar
                              displayName={item.assignee.display_name}
                              color={item.assignee.avatar_color}
                              size="xs"
                            />
                          )}
                          <ItemStarButton
                            starred={item.is_starred}
                            onToggle={(e) => toggleStar(e, item)}
                            className={cn(!item.is_starred && "opacity-0 group-hover:opacity-100")}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {partitions.completedToday.length > 0 && (
              <section className="tv-card px-5 py-3.5">
                <button
                  type="button"
                  onClick={() => setCompletedOpen((v) => !v)}
                  className="flex w-full cursor-pointer items-center justify-between text-xs font-medium text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]"
                >
                  <span className="inline-flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                    今日已完成（{partitions.completedToday.length}）
                  </span>
                  {completedOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </button>
                {completedOpen && (
                  <ul className="mt-3 space-y-1.5 border-t border-[var(--tv-border)]/70 pt-3">
                    {partitions.completedToday.map((item) => (
                      <li
                        key={item.id}
                        onClick={() => setSelectedItemId(item.id)}
                        className="flex cursor-pointer items-center gap-2.5 rounded-xl px-2 py-1.5 text-sm text-[var(--tv-text-subtle)] hover:bg-[var(--tv-surface-subtle)]"
                      >
                        <ItemCheckButton
                          done
                          label={`撤销完成 ${item.title}`}
                          onToggle={(e) => toggleDone(e, item)}
                        />
                        <span className="flex-1 truncate line-through">{item.title}</span>
                        <span className="text-[11px]">{item.project.name}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </div>

          <TodaySideCards
            timeline={partitions.timeline}
            followups={partitions.followups}
            sharedRecent={partitions.sharedRecent}
            showSharedCard={spaceScope.kind !== "personal"}
            now={now}
            onSelectItem={setSelectedItemId}
            onMarkFollowupDone={toggleDone}
          />
        </div>
      )}
    </div>
  );
}
