import { Calendar, CheckCircle2, FolderInput, Trash2, X } from "lucide-react";
import { useState } from "react";
import { useBatchItemsMutation } from "@/api/items";
import type { Project } from "@/api/projects";
import { Button } from "@/components/ui/button";
import { type QuickReschedulePreset, computeQuickReschedule } from "@/lib/itemUtils";

export function ListBatchBar({
  selectedIds,
  projects,
  onClearSelection,
}: {
  selectedIds: string[];
  projects: Project[];
  onClearSelection: () => void;
}) {
  const batchMutation = useBatchItemsMutation();
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (selectedIds.length === 0) {
    return null;
  }

  const runBatchUpdate = (patch: Parameters<typeof batchMutation.mutate>[0]["patch"]) => {
    batchMutation.mutate(
      { item_ids: selectedIds, action: "update", patch },
      { onSuccess: () => onClearSelection() },
    );
  };

  const handleQuickReschedule = (preset: string) => {
    if (!preset) return;
    runBatchUpdate(computeQuickReschedule(preset as QuickReschedulePreset, new Date()));
  };

  const handleMoveProject = (projectId: string) => {
    if (!projectId) return;
    runBatchUpdate({ project_id: projectId });
  };

  const handleBatchDelete = () => {
    batchMutation.mutate(
      { item_ids: selectedIds, action: "delete" },
      {
        onSuccess: () => {
          setConfirmDelete(false);
          onClearSelection();
        },
      },
    );
  };

  return (
    <div className="tv-card flex flex-wrap items-center justify-between gap-3 border-[var(--tv-primary)]/40 bg-[var(--tv-primary-soft)]/55 px-4 py-2.5">
      <div className="flex items-center gap-2.5 text-xs font-medium text-[var(--tv-text)]">
        <span className="rounded-full bg-[var(--tv-primary)] px-2.5 py-0.5 text-white">
          已选 {selectedIds.length} 项
        </span>
        <button
          type="button"
          onClick={onClearSelection}
          className="inline-flex cursor-pointer items-center gap-1 text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]"
        >
          <X className="h-3.5 w-3.5" />
          取消
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={batchMutation.isPending}
          onClick={() => runBatchUpdate({ status: "done" })}
        >
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
          标为完成
        </Button>

        <div className="relative inline-flex items-center">
          <Calendar className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
          <select
            aria-label="批量改期"
            value=""
            disabled={batchMutation.isPending}
            onChange={(e) => handleQuickReschedule(e.target.value)}
            className="h-8 cursor-pointer rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-surface)] pr-2.5 pl-8 text-xs text-[var(--tv-text)] focus:border-[var(--tv-primary)] focus:outline-none"
          >
            <option value="" disabled>
              批量改期...
            </option>
            <option value="today">今天 18:00</option>
            <option value="tomorrow">明天 18:00</option>
            <option value="next_week_fuzzy">下周弹性（模糊）</option>
            <option value="unschedule">移回待排期</option>
          </select>
        </div>

        <div className="relative inline-flex items-center">
          <FolderInput className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
          <select
            aria-label="批量移动到项目"
            value=""
            disabled={batchMutation.isPending}
            onChange={(e) => handleMoveProject(e.target.value)}
            className="h-8 cursor-pointer rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-surface)] pr-2.5 pl-8 text-xs text-[var(--tv-text)] focus:border-[var(--tv-primary)] focus:outline-none"
          >
            <option value="" disabled>
              移动到项目...
            </option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.is_shared ? "👥 " : "🔒 "}
                {p.name}
              </option>
            ))}
          </select>
        </div>

        {confirmDelete ? (
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant="danger"
              disabled={batchMutation.isPending}
              onClick={handleBatchDelete}
            >
              确认删除 ({selectedIds.length})
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>
              取消
            </Button>
          </div>
        ) : (
          <Button
            size="sm"
            variant="outline"
            disabled={batchMutation.isPending}
            onClick={() => setConfirmDelete(true)}
            className="text-rose-600 hover:text-rose-700"
          >
            <Trash2 className="h-3.5 w-3.5" />
            删除
          </Button>
        )}
      </div>
    </div>
  );
}
