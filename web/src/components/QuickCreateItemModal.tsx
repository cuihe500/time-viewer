import { useState } from "react";
import { ApiError } from "@/api/client";
import {
  type Item,
  type ItemType,
  type TimePrecision,
  useCreateItemMutation,
} from "@/api/items";
import type { Project } from "@/api/projects";
import { ModalFrame } from "@/components/ModalFrame";
import { Button } from "@/components/ui/button";
import {
  ITEM_PRIORITIES,
  ITEM_TYPES,
  ITEM_TYPE_META,
  PRIORITY_META,
  TIME_PRECISION_LABELS,
  fromLocalDateTimeInputValue,
} from "@/lib/itemUtils";
import { cn } from "@/lib/utils";
import type { SpaceScope } from "@/stores/appStore";

export function QuickCreateItemModal({
  projects,
  spaceScope,
  onClose,
  onCreated,
}: {
  projects: Project[];
  spaceScope: SpaceScope;
  onClose: () => void;
  onCreated?: (item: Item) => void;
}) {
  const defaultProject =
    (spaceScope.kind !== "all" && spaceScope.projectId
      ? projects.find((p) => p.id === spaceScope.projectId)
      : undefined) ??
    (spaceScope.kind === "shared" ? projects.find((p) => p.is_shared) : undefined) ??
    projects.find((p) => p.is_default) ??
    projects[0];

  const [title, setTitle] = useState("");
  const [type, setType] = useState<ItemType>("task");
  const [projectId, setProjectId] = useState(defaultProject?.id ?? "");
  const [assigneeId, setAssigneeId] = useState("");
  const [priority, setPriority] = useState<number>(2);
  const [timePrecision, setTimePrecision] = useState<TimePrecision>("exact");
  const [startLocal, setStartLocal] = useState("");
  const [dueLocal, setDueLocal] = useState("");
  const [fuzzyLabel, setFuzzyLabel] = useState("");
  const [waitingFor, setWaitingFor] = useState("");
  const [tagsRaw, setTagsRaw] = useState("");
  const [isStarred, setIsStarred] = useState(false);
  const [error, setError] = useState("");

  const createMutation = useCreateItemMutation();
  const selectedProject = projects.find((p) => p.id === projectId);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    const trimmed = title.trim();
    if (!trimmed) {
      setError("请输入事项标题");
      return;
    }

    const startAt = timePrecision === "exact" || timePrecision === "date_only" ? fromLocalDateTimeInputValue(startLocal) : null;
    const dueAt = timePrecision === "exact" || timePrecision === "date_only" ? fromLocalDateTimeInputValue(dueLocal) : null;

    if (startAt && dueAt && new Date(startAt).getTime() > new Date(dueAt).getTime()) {
      setError("开始时间不能晚于截止时间");
      return;
    }

    const tags = tagsRaw
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    createMutation.mutate(
      {
        title: trimmed,
        type,
        project_id: projectId || null,
        assignee_id: assigneeId || null,
        priority,
        time_precision:
          (timePrecision === "exact" || timePrecision === "date_only") && !startAt && !dueAt
            ? "none"
            : timePrecision,
        fuzzy_time_label: timePrecision === "fuzzy" ? fuzzyLabel.trim() || "弹性排期" : "",
        start_at: startAt,
        due_at: dueAt,
        waiting_for: waitingFor.trim(),
        tags,
        is_starred: isStarred,
      },
      {
        onSuccess: (created) => {
          onCreated?.(created);
          onClose();
        },
        onError: (err) => {
          setError(err instanceof ApiError ? err.message : "创建事项失败，请重试");
        },
      },
    );
  };

  return (
    <ModalFrame title="新建事项" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* 类型选择胶囊 */}
        <div className="flex flex-wrap gap-1.5">
          {ITEM_TYPES.map((t) => {
            const meta = ITEM_TYPE_META[t];
            const active = type === t;
            return (
              <button
                key={t}
                type="button"
                onClick={() => setType(t)}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-all",
                  active
                    ? "border-transparent shadow-xs"
                    : "border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]",
                )}
                style={active ? { backgroundColor: meta.bgVar, color: meta.fgVar } : undefined}
              >
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: meta.dotVar }} />
                {meta.shortLabel}
              </button>
            );
          })}
        </div>

        <div>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="例如：周五前订好杭州酒店、等老王发接口文档..."
            maxLength={200}
            autoFocus
            className="h-10 w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3.5 text-sm text-[var(--tv-text)] placeholder:text-[var(--tv-text-subtle)] focus:border-[var(--tv-primary)] focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1 text-xs text-[var(--tv-text-muted)]">
            <span>归属空间 / 项目</span>
            <select
              value={projectId}
              onChange={(e) => {
                setProjectId(e.target.value);
                setAssigneeId("");
              }}
              className="h-9 w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 text-xs text-[var(--tv-text)] focus:border-[var(--tv-primary)] focus:outline-none"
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
              value={priority}
              onChange={(e) => setPriority(Number(e.target.value))}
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

        {selectedProject && selectedProject.members.length > 1 && (
          <label className="block space-y-1 text-xs text-[var(--tv-text-muted)]">
            <span>负责人</span>
            <select
              value={assigneeId}
              onChange={(e) => setAssigneeId(e.target.value)}
              className="h-9 w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 text-xs text-[var(--tv-text)] focus:border-[var(--tv-primary)] focus:outline-none"
            >
              <option value="">暂未指定</option>
              {selectedProject.members.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.display_name}（@{m.username}）
                </option>
              ))}
            </select>
          </label>
        )}

        {/* 时间排期模式 */}
        <div className="space-y-2 rounded-xl border border-[var(--tv-border)]/80 bg-[var(--tv-bg)]/50 p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(["exact", "fuzzy", "none"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setTimePrecision(mode)}
                className={cn(
                  "cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                  timePrecision === mode
                    ? "bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]"
                    : "text-[var(--tv-text-muted)] hover:bg-[var(--tv-surface-subtle)]",
                )}
              >
                {TIME_PRECISION_LABELS[mode]}
              </button>
            ))}
          </div>

          {timePrecision === "fuzzy" ? (
            <input
              type="text"
              value={fuzzyLabel}
              onChange={(e) => setFuzzyLabel(e.target.value)}
              placeholder="如：下周弹性、本月底抽空、有时间再说"
              maxLength={80}
              className="h-9 w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3 text-xs text-[var(--tv-text)] focus:border-[var(--tv-primary)] focus:outline-none"
            />
          ) : timePrecision === "exact" ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="space-y-1 text-[11px] text-[var(--tv-text-subtle)]">
                <span>开始时间（可选）</span>
                <input
                  type="datetime-local"
                  value={startLocal}
                  onChange={(e) => setStartLocal(e.target.value)}
                  className="h-8 w-full rounded-lg border border-[var(--tv-border)] bg-[var(--tv-surface)] px-2 text-xs text-[var(--tv-text)] focus:border-[var(--tv-primary)] focus:outline-none"
                />
              </label>
              <label className="space-y-1 text-[11px] text-[var(--tv-text-subtle)]">
                <span>截止 / 结束时间（可选）</span>
                <input
                  type="datetime-local"
                  value={dueLocal}
                  onChange={(e) => setDueLocal(e.target.value)}
                  className="h-8 w-full rounded-lg border border-[var(--tv-border)] bg-[var(--tv-surface)] px-2 text-xs text-[var(--tv-text)] focus:border-[var(--tv-primary)] focus:outline-none"
                />
              </label>
            </div>
          ) : (
            <p className="text-[11px] text-[var(--tv-text-subtle)]">
              不设具体时间，自动进入「待排期」，稍后可随时排期。
            </p>
          )}
        </div>

        {type === "followup" && (
          <label className="block space-y-1 text-xs text-[var(--tv-text-muted)]">
            <span>等待对象</span>
            <input
              type="text"
              value={waitingFor}
              onChange={(e) => setWaitingFor(e.target.value)}
              placeholder="例如：老王、物业、酒店前台"
              maxLength={80}
              className="h-9 w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3 text-xs text-[var(--tv-text)] focus:border-[var(--tv-primary)] focus:outline-none"
            />
          </label>
        )}

        <div className="flex items-center justify-between gap-3">
          <input
            type="text"
            value={tagsRaw}
            onChange={(e) => setTagsRaw(e.target.value)}
            placeholder="标签（空格或逗号分隔，如：出行 预订）"
            className="h-9 flex-1 rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3 text-xs text-[var(--tv-text)] placeholder:text-[var(--tv-text-subtle)] focus:border-[var(--tv-primary)] focus:outline-none"
          />
          <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-[var(--tv-text-muted)]">
            <input
              type="checkbox"
              checked={isStarred}
              onChange={(e) => setIsStarred(e.target.checked)}
              className="accent-[var(--tv-primary)]"
            />
            星标聚焦
          </label>
        </div>

        {error && <p className="text-xs text-rose-600">{error}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            取消
          </Button>
          <Button type="submit" size="sm" variant="primary" disabled={createMutation.isPending}>
            {createMutation.isPending ? "保存中..." : "创建事项"}
          </Button>
        </div>
      </form>
    </ModalFrame>
  );
}
