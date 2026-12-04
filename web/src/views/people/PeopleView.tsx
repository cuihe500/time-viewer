import {
  ArrowUpRight,
  BellPlus,
  Bookmark,
  CheckCircle2,
  Clock3,
  Edit3,
  GitMerge,
  Handshake,
  Plus,
  Search,
  Trash2,
  Users,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { type Item, useUpdateItemMutation } from "@/api/items";
import {
  type Person,
  useDeletePersonMutation,
  usePeopleQuery,
  usePersonSummaryQuery,
} from "@/api/people";
import { type ProjectMember, useProjectsQuery } from "@/api/projects";
import { useCreateItemReminderMutation } from "@/api/reminders";
import { ItemCheckButton, ItemTypeBadge } from "@/components/ItemBadges";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/stores/appStore";
import { MergePersonModal, PersonFormModal } from "./PersonModals";

function formatBriefDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

export function PeopleView() {
  const setSelectedItemId = useAppStore((s) => s.setSelectedItemId);

  const peopleQuery = usePeopleQuery(true);
  const projectsQuery = useProjectsQuery(true);
  const updateItem = useUpdateItemMutation();
  const createReminder = useCreateItemReminderMutation();
  const deletePerson = useDeletePersonMutation();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [formModalState, setFormModalState] = useState<{ open: boolean; editing: Person | null }>({
    open: false,
    editing: null,
  });
  const [mergeOpen, setMergeOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const peopleList = peopleQuery.data ?? [];
  const filteredPeople = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return peopleList;
    return peopleList.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.relation.toLowerCase().includes(q) ||
        p.aliases.some((a) => a.toLowerCase().includes(q)),
    );
  }, [peopleList, search]);

  useEffect(() => {
    if (!selectedId && peopleList.length > 0) {
      setSelectedId(peopleList[0]!.id);
    } else if (selectedId && !peopleList.some((p) => p.id === selectedId)) {
      setSelectedId(peopleList[0]?.id ?? null);
    }
  }, [selectedId, peopleList]);

  const summaryQuery = usePersonSummaryQuery(selectedId);
  const summary = summaryQuery.data;

  // Unique collaborators from shared projects for linking system user
  const collaborators = useMemo(() => {
    const map = new Map<string, ProjectMember>();
    for (const p of projectsQuery.data ?? []) {
      if (!p.is_shared) continue;
      for (const m of p.members) {
        map.set(m.user_id, m);
      }
    }
    return Array.from(map.values());
  }, [projectsQuery.data]);

  const showNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((curr) => (curr === msg ? null : curr)), 3000);
  };

  const handleMarkReplied = (item: Item) => {
    updateItem.mutate(
      { itemId: item.id, payload: { status: "done" } },
      { onSuccess: () => showNotice(`已标记「${item.title}」为已回复/完成`) },
    );
  };

  const handleNudgeReminder = (item: Item) => {
    const remindAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    createReminder.mutate(
      {
        itemId: item.id,
        payload: {
          remind_at: remindAt,
          trigger_type: "followup_nudge",
          message: `记得催一下 ${summary?.person.name ?? item.waiting_for}`,
        },
      },
      { onSuccess: () => showNotice(`已为「${item.title}」创建 15 分钟后的催办提醒`) },
    );
  };

  const handleConvertMemoToTask = (item: Item) => {
    updateItem.mutate(
      { itemId: item.id, payload: { type: "task", status: "todo" } },
      { onSuccess: () => showNotice(`已将备忘「${item.title}」转为待办任务`) },
    );
  };

  const handleDeletePerson = (person: Person) => {
    deletePerson.mutate(person.id, {
      onSuccess: () => {
        showNotice(`已删除人物档案「${person.name}」`);
        setSelectedId(null);
      },
    });
  };

  return (
    <div className="flex h-full min-h-[540px] flex-col gap-3.5 md:flex-row">
      {/* Left People Roster */}
      <aside className="flex w-full shrink-0 flex-col rounded-[var(--tv-radius-card)] border border-[var(--tv-border)] bg-[var(--tv-surface)] shadow-[var(--tv-shadow-card)] md:w-76">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--tv-border)] px-4 py-3">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[var(--tv-primary)]" />
            <h2 className="text-sm font-semibold text-[var(--tv-text)]">人物与跟进</h2>
            <span className="rounded-full bg-[var(--tv-surface-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--tv-text-muted)]">
              {peopleList.length}
            </span>
          </div>
          <Button
            size="sm"
            variant="primary"
            className="h-7 px-2.5 text-xs"
            onClick={() => setFormModalState({ open: true, editing: null })}
          >
            <Plus className="h-3.5 w-3.5" />
            添加
          </Button>
        </div>

        <div className="border-b border-[var(--tv-border)]/70 p-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--tv-text-subtle)]" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索姓名、别名或关系..."
              className="w-full rounded-xl border border-[var(--tv-border)] bg-[var(--tv-bg)] py-1.5 pr-3 pl-8 text-xs outline-none focus:border-[var(--tv-primary)]"
            />
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2.5">
          {filteredPeople.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--tv-border)] p-6 text-center text-xs text-[var(--tv-text-subtle)]">
              暂无人物档案。点击「添加」或使用 AI 拆解等待跟进事项时自动沉淀。
            </div>
          ) : (
            filteredPeople.map((person) => {
              const active = person.id === selectedId;
              return (
                <button
                  key={person.id}
                  type="button"
                  onClick={() => setSelectedId(person.id)}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-all",
                    active
                      ? "border-[var(--tv-primary)]/40 bg-[var(--tv-primary-soft)]/55 shadow-2xs"
                      : "border-transparent hover:bg-[var(--tv-surface-subtle)]/70",
                  )}
                >
                  <span
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                    style={{ backgroundColor: person.avatar_color }}
                  >
                    {person.name.slice(0, 1).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-[var(--tv-text)]">
                        {person.name}
                      </span>
                      {person.relation && (
                        <span className="shrink-0 rounded-full bg-[var(--tv-surface)] px-1.5 py-0.5 text-[10px] text-[var(--tv-text-muted)]">
                          {person.relation}
                        </span>
                      )}
                    </div>
                    {person.aliases.length > 0 && (
                      <p className="mt-0.5 truncate text-[10px] text-[var(--tv-text-subtle)]">
                        别名：{person.aliases.join("、")}
                      </p>
                    )}
                  </div>
                  {person.waiting_count > 0 && (
                    <span className="shrink-0 rounded-full bg-[var(--tv-type-followup-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--tv-type-followup-fg)]">
                      等 {person.waiting_count}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* Right 4-Bucket Follow-up Aggregation Pane */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3.5 overflow-y-auto">
        {notice && (
          <div className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3.5 py-2 text-xs font-medium text-[var(--tv-text)] shadow-xs">
            {notice}
          </div>
        )}

        {!summary ? (
          <div className="tv-card flex flex-1 flex-col items-center justify-center gap-3 p-10 text-center">
            <Users className="h-10 w-10 text-[var(--tv-primary)]/60" />
            <p className="text-sm font-semibold text-[var(--tv-text)]">
              {peopleList.length === 0 ? "开始记录与你常打交道的人" : "选择左侧人物查看聚合跟进"}
            </p>
            <p className="max-w-md text-xs text-[var(--tv-text-muted)]">
              按「女友」「老王」「物业」等关联人物，自动聚合共同推进排期、我欠对方的承诺、我在等对方的回复以及顺手记下的备忘。
            </p>
            <Button
              size="sm"
              variant="primary"
              onClick={() => setFormModalState({ open: true, editing: null })}
            >
              <Plus className="h-3.5 w-3.5" /> 添加第一位人物
            </Button>
          </div>
        ) : (
          <>
            {/* Person Profile Header Card */}
            <div className="tv-card flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="flex items-center gap-3">
                <span
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-base font-semibold text-white shadow-xs"
                  style={{ backgroundColor: summary.person.avatar_color }}
                >
                  {summary.person.name.slice(0, 1).toUpperCase()}
                </span>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold text-[var(--tv-text)]">{summary.person.name}</h2>
                    {summary.person.relation && (
                      <span className="rounded-full bg-[var(--tv-primary-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--tv-primary)]">
                        {summary.person.relation}
                      </span>
                    )}
                    {summary.person.linked_display_name && (
                      <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                        已关联成员：{summary.person.linked_display_name}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--tv-text-muted)]">
                    {summary.person.aliases.length > 0
                      ? `别名：${summary.person.aliases.join("、")}`
                      : "未设置别名"}
                    {summary.person.notes ? ` · ${summary.person.notes}` : ""}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {peopleList.length > 1 && (
                  <Button size="sm" variant="subtle" className="h-8 text-xs" onClick={() => setMergeOpen(true)}>
                    <GitMerge className="h-3.5 w-3.5" />
                    合并别名
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="subtle"
                  className="h-8 text-xs"
                  onClick={() => setFormModalState({ open: true, editing: summary.person })}
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  编辑
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-8 px-2 text-rose-600 hover:bg-rose-500/10"
                  onClick={() => handleDeletePerson(summary.person)}
                  aria-label="删除人物"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>

            {/* 4 Structured Buckets Grid */}
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              {/* 1. Waiting From Them */}
              <section className="tv-card flex flex-col p-4">
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[var(--tv-type-followup-fg)]">
                    <Clock3 className="h-4 w-4" />
                    <span>我在等对方的事项</span>
                  </div>
                  <span className="rounded-full bg-[var(--tv-type-followup-bg)] px-2 py-0.5 text-xs font-semibold text-[var(--tv-type-followup-fg)]">
                    {summary.waiting_from_them.length}
                  </span>
                </div>
                {summary.waiting_from_them.length === 0 ? (
                  <p className="py-5 text-center text-xs text-[var(--tv-text-subtle)]">当前没有等待对方回复的事项</p>
                ) : (
                  <div className="space-y-2">
                    {summary.waiting_from_them.map((it) => (
                      <div key={it.id} className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3">
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedItemId(it.id)}
                            className={cn(
                              "cursor-pointer text-left text-xs font-semibold text-[var(--tv-text)] hover:text-[var(--tv-primary)]",
                              it.status === "done" && "line-through opacity-60",
                            )}
                          >
                            {it.title}
                          </button>
                          {it.due_at && (
                            <span className="shrink-0 text-[10px] text-[var(--tv-text-muted)]">
                              预期 {formatBriefDate(it.due_at)}
                            </span>
                          )}
                        </div>
                        {it.status !== "done" && (
                          <div className="mt-2.5 flex flex-wrap gap-1.5">
                            <Button size="sm" variant="subtle" className="h-7 px-2.5 text-[11px]" onClick={() => handleMarkReplied(it)}>
                              <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                              一键标记已回复
                            </Button>
                            <Button size="sm" variant="ghost" className="h-7 px-2.5 text-[11px]" onClick={() => handleNudgeReminder(it)}>
                              <BellPlus className="h-3 w-3 text-[var(--tv-primary)]" />
                              发起催办提醒
                            </Button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* 2. Promised To Them */}
              <section className="tv-card flex flex-col p-4">
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[var(--tv-type-task-fg)]">
                    <Handshake className="h-4 w-4" />
                    <span>我欠对方的承诺</span>
                  </div>
                  <span className="rounded-full bg-[var(--tv-type-task-bg)] px-2 py-0.5 text-xs font-semibold text-[var(--tv-type-task-fg)]">
                    {summary.promised_to_them.length}
                  </span>
                </div>
                {summary.promised_to_them.length === 0 ? (
                  <p className="py-5 text-center text-xs text-[var(--tv-text-subtle)]">暂无承诺待兑现事项</p>
                ) : (
                  <div className="space-y-2">
                    {summary.promised_to_them.map((it) => (
                      <div key={it.id} className="flex items-center gap-2.5 rounded-xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3">
                        <ItemCheckButton
                          done={it.status === "done"}
                          label="完成承诺"
                          onToggle={() =>
                            updateItem.mutate({ itemId: it.id, payload: { status: it.status === "done" ? "todo" : "done" } })
                          }
                        />
                        <button
                          type="button"
                          onClick={() => setSelectedItemId(it.id)}
                          className={cn(
                            "min-w-0 flex-1 cursor-pointer truncate text-left text-xs font-medium text-[var(--tv-text)] hover:text-[var(--tv-primary)]",
                            it.status === "done" && "line-through opacity-60",
                          )}
                        >
                          {it.title}
                        </button>
                        {it.due_at && (
                          <span className="shrink-0 text-[10px] text-[var(--tv-text-muted)]">
                            {formatBriefDate(it.due_at)}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* 3. Shared Items */}
              <section className="tv-card flex flex-col p-4">
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[var(--tv-type-event-fg)]">
                    <Users className="h-4 w-4" />
                    <span>共同推进的事项</span>
                  </div>
                  <span className="rounded-full bg-[var(--tv-type-event-bg)] px-2 py-0.5 text-xs font-semibold text-[var(--tv-type-event-fg)]">
                    {summary.shared_items.length}
                  </span>
                </div>
                {summary.shared_items.length === 0 ? (
                  <p className="py-5 text-center text-xs text-[var(--tv-text-subtle)]">暂无共同推进排期</p>
                ) : (
                  <div className="space-y-2">
                    {summary.shared_items.map((it) => (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => setSelectedItemId(it.id)}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3 text-left hover:border-[var(--tv-primary)]/50"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <ItemTypeBadge type={it.type} compact />
                          <span className="truncate text-xs font-medium text-[var(--tv-text)]">{it.title}</span>
                        </div>
                        <span className="shrink-0 text-[10px] text-[var(--tv-text-muted)]">
                          {it.project.name}
                          {it.due_at ? ` · ${formatBriefDate(it.due_at)}` : ""}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </section>

              {/* 4. Related Memos */}
              <section className="tv-card flex flex-col p-4">
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[var(--tv-type-memo-fg)]">
                    <Bookmark className="h-4 w-4" />
                    <span>相关历史备忘</span>
                  </div>
                  <span className="rounded-full bg-[var(--tv-type-memo-bg)] px-2 py-0.5 text-xs font-semibold text-[var(--tv-type-memo-fg)]">
                    {summary.related_memos.length}
                  </span>
                </div>
                {summary.related_memos.length === 0 ? (
                  <p className="py-5 text-center text-xs text-[var(--tv-text-subtle)]">暂无顺手记下的喜好或口头备忘</p>
                ) : (
                  <div className="space-y-2">
                    {summary.related_memos.map((it) => (
                      <div key={it.id} className="flex items-center justify-between gap-2 rounded-xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3">
                        <button
                          type="button"
                          onClick={() => setSelectedItemId(it.id)}
                          className="min-w-0 flex-1 cursor-pointer truncate text-left text-xs font-medium text-[var(--tv-text)] hover:text-[var(--tv-primary)]"
                        >
                          {it.title}
                        </button>
                        <Button
                          size="sm"
                          variant="subtle"
                          className="h-7 shrink-0 px-2 text-[11px]"
                          onClick={() => handleConvertMemoToTask(it)}
                        >
                          <ArrowUpRight className="h-3 w-3" />
                          转为任务
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </>
        )}
      </div>

      {formModalState.open && (
        <PersonFormModal
          editing={formModalState.editing}
          collaborators={collaborators}
          onClose={() => setFormModalState({ open: false, editing: null })}
          onSaved={(p) => setSelectedId(p.id)}
        />
      )}

      {mergeOpen && summary && (
        <MergePersonModal
          target={summary.person}
          candidates={peopleList.filter((p) => p.id !== summary.person.id)}
          onClose={() => setMergeOpen(false)}
          onMerged={(merged) => {
            setSelectedId(merged.id);
            showNotice(`已成功合并别名至「${merged.name}」`);
          }}
        />
      )}
    </div>
  );
}
