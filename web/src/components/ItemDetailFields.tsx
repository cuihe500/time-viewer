import { useEffect, useState } from "react";
import type { ItemDetail, ItemStatus, ItemType, UpdateItemRequest } from "@/api/items";
import type { Project } from "@/api/projects";
import { ItemDetailScheduleAndTags } from "@/components/ItemDetailScheduleAndTags";
import {
  ITEM_PRIORITIES,
  ITEM_STATUSES,
  ITEM_STATUS_LABELS,
  ITEM_TYPES,
  ITEM_TYPE_META,
  PRIORITY_META,
} from "@/lib/itemUtils";

export function ItemDetailFields({
  item,
  projects,
  onPatch,
}: {
  item: ItemDetail;
  projects: Project[];
  onPatch: (payload: UpdateItemRequest) => void;
}) {
  const [title, setTitle] = useState(item.title);
  const [description, setDescription] = useState(item.description);
  const [waitingFor, setWaitingFor] = useState(item.waiting_for);

  useEffect(() => {
    setTitle(item.title);
    setDescription(item.description);
    setWaitingFor(item.waiting_for);
  }, [item.id, item.title, item.description, item.waiting_for]);

  const activeProject = projects.find((p) => p.id === item.project_id);

  const commitTitle = () => {
    const trimmed = title.trim();
    if (!trimmed) {
      setTitle(item.title);
      return;
    }
    if (trimmed !== item.title) {
      onPatch({ title: trimmed });
    }
  };

  return (
    <div className="space-y-4">
      <input
        type="text"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={commitTitle}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        maxLength={200}
        className="w-full rounded-xl border border-transparent bg-transparent px-1 py-1 text-lg font-semibold text-[var(--tv-text)] transition-colors hover:border-[var(--tv-border)] focus:border-[var(--tv-primary)] focus:bg-[var(--tv-bg)] focus:outline-none"
      />

      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1 text-xs text-[var(--tv-text-muted)]">
          <span>事项类型</span>
          <select
            value={item.type}
            onChange={(e) => onPatch({ type: e.target.value as ItemType })}
            className="h-9 w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 text-xs text-[var(--tv-text)] focus:border-[var(--tv-primary)] focus:outline-none"
          >
            {ITEM_TYPES.map((t) => (
              <option key={t} value={t}>
                {ITEM_TYPE_META[t].label}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1 text-xs text-[var(--tv-text-muted)]">
          <span>当前状态</span>
          <select
            value={item.status}
            onChange={(e) => onPatch({ status: e.target.value as ItemStatus })}
            className="h-9 w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 text-xs text-[var(--tv-text)] focus:border-[var(--tv-primary)] focus:outline-none"
          >
            {ITEM_STATUSES.map((s) => (
              <option key={s} value={s}>
                {ITEM_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1 text-xs text-[var(--tv-text-muted)]">
          <span>归属空间 / 项目</span>
          <select
            value={item.project_id}
            disabled={Boolean(item.parent_id)}
            onChange={(e) => onPatch({ project_id: e.target.value })}
            className="h-9 w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 text-xs text-[var(--tv-text)] focus:border-[var(--tv-primary)] focus:outline-none disabled:opacity-60"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.is_shared ? "👥 " : "🔒 "}
                {p.name}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1 text-xs text-[var(--tv-text-muted)]">
          <span>优先级</span>
          <select
            value={item.priority}
            onChange={(e) => onPatch({ priority: Number(e.target.value) })}
            className="h-9 w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 text-xs text-[var(--tv-text)] focus:border-[var(--tv-primary)] focus:outline-none"
          >
            {ITEM_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_META[p].label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1 text-xs text-[var(--tv-text-muted)]">
          <span>负责人</span>
          <select
            value={item.assignee_id ?? ""}
            onChange={(e) => onPatch({ assignee_id: e.target.value || null })}
            className="h-9 w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 text-xs text-[var(--tv-text)] focus:border-[var(--tv-primary)] focus:outline-none"
          >
            <option value="">暂未指定</option>
            {(activeProject?.members ?? []).map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {m.display_name}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1 text-xs text-[var(--tv-text-muted)]">
          <span>等待对象 / 相关人</span>
          <input
            type="text"
            value={waitingFor}
            onChange={(e) => setWaitingFor(e.target.value)}
            onBlur={() => {
              if (waitingFor.trim() !== item.waiting_for) {
                onPatch({ waiting_for: waitingFor.trim() });
              }
            }}
            placeholder="如：老王、酒店前台"
            maxLength={80}
            className="h-9 w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 text-xs text-[var(--tv-text)] placeholder:text-[var(--tv-text-subtle)] focus:border-[var(--tv-primary)] focus:outline-none"
          />
        </label>
      </div>

      <ItemDetailScheduleAndTags item={item} onPatch={onPatch} />

      <label className="block space-y-1 text-xs text-[var(--tv-text-muted)]">
        <span>详情说明</span>
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          onBlur={() => {
            if (description !== item.description) {
              onPatch({ description });
            }
          }}
          rows={3}
          placeholder="记录关键背景、约束或约定细节..."
          className="w-full resize-y rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3 text-xs leading-relaxed text-[var(--tv-text)] placeholder:text-[var(--tv-text-subtle)] focus:border-[var(--tv-primary)] focus:outline-none"
        />
      </label>
    </div>
  );
}
