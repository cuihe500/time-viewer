import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  type Item,
  useCreateItemMutation,
  useDeleteItemMutation,
  useUpdateItemMutation,
} from "@/api/items";
import { ItemCheckButton } from "@/components/ItemBadges";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function ItemSubtasksSection({
  parentId,
  projectId,
  subtasks,
}: {
  parentId: string;
  projectId: string;
  subtasks: Item[];
}) {
  const [newTitle, setNewTitle] = useState("");
  const createMutation = useCreateItemMutation();
  const updateMutation = useUpdateItemMutation();
  const deleteMutation = useDeleteItemMutation();

  const total = subtasks.length;
  const doneCount = subtasks.filter((s) => s.status === "done").length;
  const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title) return;
    createMutation.mutate(
      {
        parent_id: parentId,
        project_id: projectId,
        type: "task",
        status: "todo",
        title,
      },
      {
        onSuccess: () => setNewTitle(""),
      },
    );
  };

  return (
    <section className="space-y-3 border-t border-[var(--tv-border)] pt-5">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold tracking-wide text-[var(--tv-text-muted)]">
          子任务清单
        </h3>
        {total > 0 && (
          <span className="text-xs text-[var(--tv-text-subtle)]">
            {doneCount}/{total}（{pct}%）
          </span>
        )}
      </div>

      {total > 0 && (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--tv-surface-subtle)]">
          <div
            className="h-full rounded-full bg-[var(--tv-primary)] transition-all duration-300"
            style={{ width: `${pct}%` }}
          />
        </div>
      )}

      {subtasks.length > 0 && (
        <ul className="space-y-1.5">
          {subtasks.map((sub) => {
            const isDone = sub.status === "done";
            return (
              <li
                key={sub.id}
                className="group flex items-center gap-2.5 rounded-xl border border-[var(--tv-border)]/70 bg-[var(--tv-bg)]/60 px-3 py-2"
              >
                <ItemCheckButton
                  done={isDone}
                  label={isDone ? "取消完成子任务" : "完成子任务"}
                  onToggle={() =>
                    updateMutation.mutate({
                      itemId: sub.id,
                      payload: { status: isDone ? "todo" : "done" },
                    })
                  }
                />
                <span
                  className={cn(
                    "min-w-0 flex-1 text-sm",
                    isDone ? "text-[var(--tv-text-subtle)] line-through" : "text-[var(--tv-text)]",
                  )}
                >
                  {sub.title}
                </span>
                <button
                  type="button"
                  onClick={() => deleteMutation.mutate({ itemId: sub.id, parentId })}
                  className="cursor-pointer rounded-md p-1 text-[var(--tv-text-subtle)] opacity-0 transition-opacity group-hover:opacity-100 hover:bg-[var(--tv-surface-subtle)] hover:text-rose-600"
                  aria-label={`删除子任务 ${sub.title}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <form onSubmit={handleAdd} className="flex items-center gap-2">
        <input
          type="text"
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          placeholder="添加一个子步骤，回车创建..."
          maxLength={200}
          className="h-9 flex-1 rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3 text-sm text-[var(--tv-text)] placeholder:text-[var(--tv-text-subtle)] focus:border-[var(--tv-primary)] focus:outline-none"
        />
        <Button type="submit" size="sm" variant="subtle" disabled={!newTitle.trim() || createMutation.isPending}>
          <Plus className="h-3.5 w-3.5" />
          添加
        </Button>
      </form>
    </section>
  );
}
