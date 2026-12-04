import { Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import {
  type UpdateItemRequest,
  useDeleteItemMutation,
  useItemDetailQuery,
  useUpdateItemMutation,
} from "@/api/items";
import type { Project } from "@/api/projects";
import { ItemCheckButton, ItemStarButton, ItemTypeBadge } from "@/components/ItemBadges";
import { ItemCommentsSection } from "@/components/ItemCommentsSection";
import { ItemDependenciesSection } from "@/components/ItemDependenciesSection";
import { ItemDetailFields } from "@/components/ItemDetailFields";
import { ItemPeopleSection } from "@/components/ItemPeopleSection";
import { ItemRecurrenceSection } from "@/components/ItemRecurrenceSection";
import { ItemRemindersSection } from "@/components/ItemRemindersSection";
import { ItemSourceCaptureSection } from "@/components/ItemSourceCaptureSection";
import { ItemSubtasksSection } from "@/components/ItemSubtasksSection";
import { Button } from "@/components/ui/button";

export function ItemDetailDrawer({
  itemId,
  projects,
  currentUserId,
  onSelectItem,
  onClose,
}: {
  itemId: string;
  projects: Project[];
  currentUserId: string;
  onSelectItem?: (itemId: string) => void;
  onClose: () => void;
}) {
  const detailQuery = useItemDetailQuery(itemId);
  const updateMutation = useUpdateItemMutation();
  const deleteMutation = useDeleteItemMutation();
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setConfirmDelete(false);
  }, [itemId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const item = detailQuery.data;
  const project = projects.find((p) => p.id === item?.project_id);
  const isProjectOwner = project?.my_role === "owner";

  const handlePatch = (payload: UpdateItemRequest) => {
    updateMutation.mutate({ itemId, payload });
  };

  const handleDelete = () => {
    if (!item) return;
    deleteMutation.mutate(
      { itemId: item.id, parentId: item.parent_id },
      { onSuccess: () => onClose() },
    );
  };

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-black/25 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="事项详情抽屉"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-xl flex-col border-l border-[var(--tv-border)] bg-[var(--tv-surface)] shadow-2xl"
      >
        {/* 顶栏操作条 */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--tv-border)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            {item && (
              <>
                <ItemCheckButton
                  done={item.status === "done"}
                  label={item.status === "done" ? "标记为未完成" : "标记为已完成"}
                  onToggle={() =>
                    handlePatch({ status: item.status === "done" ? "todo" : "done" })
                  }
                />
                <ItemTypeBadge type={item.type} />
                <ItemStarButton
                  starred={item.is_starred}
                  onToggle={() => handlePatch({ is_starred: !item.is_starred })}
                />
              </>
            )}
          </div>

          <div className="flex items-center gap-1">
            {item && !confirmDelete && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setConfirmDelete(true)}
                aria-label="删除事项"
                title="删除事项"
              >
                <Trash2 className="h-4 w-4 text-[var(--tv-text-muted)] hover:text-rose-600" />
              </Button>
            )}
            <Button variant="ghost" size="icon" onClick={onClose} aria-label="关闭详情抽屉">
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* 删除二次确认横幅（明确提示级联子任务数量） */}
        {item && confirmDelete && (
          <div className="flex items-center justify-between gap-3 border-b border-rose-200 bg-rose-50/80 px-5 py-2.5 text-xs text-rose-800 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-200">
            <span>
              {item.subtasks.length > 0
                ? `删除此事项将一并删除其 ${item.subtasks.length} 个子任务与全部备注，确认删除？`
                : "确认永久删除该事项及其备注？"}
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>
                取消
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={handleDelete}
                disabled={deleteMutation.isPending}
              >
                确认删除
              </Button>
            </div>
          </div>
        )}

        {/* 主体可滚动详情区 */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          {detailQuery.isLoading ? (
            <div className="space-y-3 py-8 text-center text-sm text-[var(--tv-text-muted)]">
              正在加载事项详情...
            </div>
          ) : detailQuery.isError || !item ? (
            <div className="space-y-3 py-8 text-center text-sm text-[var(--tv-text-muted)]">
              <p>无法加载事项详情，可能已被删除或无权访问。</p>
              <Button variant="subtle" size="sm" onClick={onClose}>
                关闭抽屉
              </Button>
            </div>
          ) : (
            <div className="space-y-6 pb-8">
              <ItemDetailFields item={item} projects={projects} onPatch={handlePatch} />

              {!item.parent_id && (
                <ItemSubtasksSection
                  parentId={item.id}
                  projectId={item.project_id}
                  subtasks={item.subtasks}
                />
              )}

              <ItemPeopleSection itemId={item.id} peopleLinks={item.people ?? []} />

              <ItemRemindersSection item={item} />

              <ItemRecurrenceSection item={item} onPatch={handlePatch} />

              <ItemDependenciesSection
                itemId={item.id}
                dependenciesIn={item.dependencies_in}
                dependenciesOut={item.dependencies_out}
                onSelectItem={onSelectItem}
              />

              <ItemSourceCaptureSection
                captureId={item.capture_id}
                sourceCapture={item.source_capture}
              />

              <ItemCommentsSection
                itemId={item.id}
                comments={item.comments}
                currentUserId={currentUserId}
                isProjectOwner={isProjectOwner}
                aiMeta={item.ai_meta}
              />
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
