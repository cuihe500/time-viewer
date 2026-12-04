import { Bell, BellOff, Check, Copy, RefreshCw, Trash2, UserMinus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { ApiError } from "@/api/client";
import {
  type Project,
  useDeleteProjectMutation,
  useRemoveProjectMemberMutation,
  useRotateProjectInviteMutation,
  useUpdateProjectMutation,
} from "@/api/projects";
import { useSetProjectMuteMutation } from "@/api/reminders";
import { ModalFrame, PROJECT_COLORS } from "@/components/ModalFrame";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function ProjectDetailModal({
  project,
  currentUserId,
  onClose,
  onDeletedOrLeft,
}: {
  project: Project;
  currentUserId: string;
  onClose: () => void;
  onDeletedOrLeft: () => void;
}) {
  const updateMutation = useUpdateProjectMutation();
  const deleteMutation = useDeleteProjectMutation();
  const rotateMutation = useRotateProjectInviteMutation();
  const removeMemberMutation = useRemoveProjectMemberMutation();
  const setMuteMutation = useSetProjectMuteMutation();

  const [name, setName] = useState(project.name);
  const [color, setColor] = useState(project.color);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isOwner = project.my_role === "owner";

  const handleCopy = async () => {
    if (!project.invite_code) return;
    await navigator.clipboard.writeText(project.invite_code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await updateMutation.mutateAsync({
        projectId: project.id,
        payload: { name: name.trim(), color },
      });
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "保存失败");
    }
  };

  const handleDelete = async () => {
    setError(null);
    try {
      await deleteMutation.mutateAsync(project.id);
      onDeletedOrLeft();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "删除失败");
    }
  };

  const handleRemoveMember = async (targetUserId: string) => {
    setError(null);
    try {
      await removeMemberMutation.mutateAsync({ projectId: project.id, userId: targetUserId });
      if (targetUserId === currentUserId) {
        onDeletedOrLeft();
        onClose();
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "操作失败");
    }
  };

  return (
    <ModalFrame title={project.is_shared ? "共同项目设置" : "个人项目设置"} onClose={onClose}>
      <div className="space-y-5">
        <form onSubmit={handleSave} className="space-y-3">
          <div className="space-y-1.5">
            <label htmlFor="edit-project-name" className="block text-xs font-medium text-[var(--tv-text-muted)]">
              项目名称
            </label>
            <input
              id="edit-project-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={!isOwner}
              className="w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3.5 py-2 text-sm outline-none focus:border-[var(--tv-primary)] disabled:opacity-60"
            />
          </div>

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              {PROJECT_COLORS.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  disabled={!isOwner}
                  onClick={() => setColor(swatch)}
                  className={cn(
                    "h-6 w-6 cursor-pointer rounded-full disabled:cursor-not-allowed disabled:opacity-60",
                    color === swatch && "ring-2 ring-[var(--tv-text)] ring-offset-2 ring-offset-[var(--tv-surface)]",
                  )}
                  style={{ backgroundColor: swatch }}
                  aria-label={`选择颜色 ${swatch}`}
                />
              ))}
            </div>
            {isOwner && (
              <Button type="submit" size="sm" disabled={updateMutation.isPending}>
                {updateMutation.isPending ? "保存中..." : "保存"}
              </Button>
            )}
          </div>
        </form>

        {project.is_shared && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3.5">
            <div className="flex items-center gap-2 text-xs">
              {project.my_muted ? (
                <BellOff className="h-4 w-4 text-[var(--tv-text-subtle)]" />
              ) : (
                <Bell className="h-4 w-4 text-[var(--tv-primary)]" />
              )}
              <div>
                <p className="font-medium text-[var(--tv-text)]">协作变更消息免打扰</p>
                <p className="text-[11px] text-[var(--tv-text-muted)]">
                  {project.my_muted ? "已静音，不再推送此共同项目的协作提醒" : "开启中，成员改动排期或备注时及时推送"}
                </p>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant={project.my_muted ? "primary" : "subtle"}
              disabled={setMuteMutation.isPending}
              onClick={() =>
                setMuteMutation.mutate({ projectId: project.id, muted: !project.my_muted })
              }
            >
              {project.my_muted ? "取消静音" : "开启静音"}
            </Button>
          </div>
        )}

        {project.is_shared && isOwner && (
          <div className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--tv-text-muted)]">项目邀请码</span>
              <button
                type="button"
                onClick={() => rotateMutation.mutate(project.id)}
                disabled={rotateMutation.isPending}
                className="inline-flex cursor-pointer items-center gap-1 text-xs text-[var(--tv-primary)] hover:underline"
              >
                <RefreshCw className={cn("h-3 w-3", rotateMutation.isPending && "animate-spin")} />
                重置
              </button>
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <code className="truncate rounded-lg bg-[var(--tv-surface)] px-2.5 py-1.5 font-mono text-xs">
                {project.invite_code ?? "—"}
              </code>
              <Button type="button" variant="outline" size="sm" onClick={handleCopy}>
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? "已复制" : "复制"}
              </Button>
            </div>
          </div>
        )}

        <div>
          <span className="text-xs font-medium text-[var(--tv-text-muted)]">
            成员（{project.members.length}）
          </span>
          <ul className="mt-2 space-y-2">
            {project.members.map((member) => (
              <li
                key={member.user_id}
                className="flex items-center justify-between rounded-xl border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3 py-2 text-xs"
              >
                <div className="flex items-center gap-2.5">
                  <span
                    className="flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold text-white"
                    style={{ backgroundColor: member.avatar_color }}
                  >
                    {member.display_name.slice(0, 1).toUpperCase()}
                  </span>
                  <div>
                    <p className="font-medium text-[var(--tv-text)]">{member.display_name}</p>
                    <p className="text-[11px] text-[var(--tv-text-subtle)]">
                      @{member.username} · {member.role === "owner" ? "所有者" : "协作者"}
                    </p>
                  </div>
                </div>
                {isOwner && member.role !== "owner" && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => handleRemoveMember(member.user_id)}
                    title="移除成员"
                  >
                    <UserMinus className="h-3.5 w-3.5 text-rose-500" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>

        {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}

        <div className="flex items-center justify-between border-t border-[var(--tv-border)] pt-3">
          {isOwner && !project.is_default ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
              onClick={handleDelete}
              disabled={deleteMutation.isPending}
            >
              <Trash2 className="h-3.5 w-3.5" />
              删除项目
            </Button>
          ) : !isOwner ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
              onClick={() => handleRemoveMember(currentUserId)}
              disabled={removeMemberMutation.isPending}
            >
              退出共同项目
            </Button>
          ) : (
            <span className="text-[11px] text-[var(--tv-text-subtle)]">默认个人空间受保护不可删除</span>
          )}
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            完成
          </Button>
        </div>
      </div>
    </ModalFrame>
  );
}
