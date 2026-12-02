import { Lock, Users } from "lucide-react";
import { type FormEvent, useState } from "react";
import { ApiError } from "@/api/client";
import {
  type Project,
  useCreateProjectMutation,
  useJoinProjectMutation,
} from "@/api/projects";
import { ModalFrame, PROJECT_COLORS } from "@/components/ModalFrame";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function CreateProjectModal({
  defaultShared,
  onClose,
  onCreated,
}: {
  defaultShared: boolean;
  onClose: () => void;
  onCreated: (project: Project) => void;
}) {
  const createMutation = useCreateProjectMutation();
  const [name, setName] = useState("");
  const [isShared, setIsShared] = useState(defaultShared);
  const [color, setColor] = useState<string>(PROJECT_COLORS[0]);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError("请输入项目名称");
      return;
    }
    try {
      const created = await createMutation.mutateAsync({
        name: name.trim(),
        is_shared: isShared,
        color,
      });
      onCreated(created);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "创建失败，请重试");
    }
  };

  return (
    <ModalFrame title="新建项目空间" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setIsShared(false)}
            className={cn(
              "flex cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-medium transition-colors",
              !isShared
                ? "border-[var(--tv-primary)] bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]"
                : "border-[var(--tv-border)] text-[var(--tv-text-muted)] hover:bg-[var(--tv-surface-subtle)]",
            )}
          >
            <Lock className="h-3.5 w-3.5" />
            个人私密项目
          </button>
          <button
            type="button"
            onClick={() => setIsShared(true)}
            className={cn(
              "flex cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-medium transition-colors",
              isShared
                ? "border-[var(--tv-primary)] bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]"
                : "border-[var(--tv-border)] text-[var(--tv-text-muted)] hover:bg-[var(--tv-surface-subtle)]",
            )}
          >
            <Users className="h-3.5 w-3.5" />
            共同协作项目
          </button>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="project-name" className="block text-xs font-medium text-[var(--tv-text-muted)]">
            项目名称
          </label>
          <input
            id="project-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={isShared ? "例如：杭州周末旅行、新家装修" : "例如：副业学习、健康计划"}
            className="w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3.5 py-2 text-sm outline-none focus:border-[var(--tv-primary)]"
            maxLength={50}
            required
          />
        </div>

        <div className="space-y-1.5">
          <span className="block text-xs font-medium text-[var(--tv-text-muted)]">柔色标识</span>
          <div className="flex items-center gap-2.5">
            {PROJECT_COLORS.map((swatch) => (
              <button
                key={swatch}
                type="button"
                onClick={() => setColor(swatch)}
                className={cn(
                  "h-7 w-7 cursor-pointer rounded-full transition-transform",
                  color === swatch && "scale-110 ring-2 ring-[var(--tv-text)] ring-offset-2 ring-offset-[var(--tv-surface)]",
                )}
                style={{ backgroundColor: swatch }}
                aria-label={`选择颜色 ${swatch}`}
              />
            ))}
          </div>
        </div>

        <p className="text-xs leading-relaxed text-[var(--tv-text-muted)]">
          {isShared
            ? "共同项目创建后会自动生成邀请码，可分享给伴侣或好友加入协作。"
            : "个人项目默认完全私密，仅你自己可见，无法邀请外部成员。"}
        </p>

        {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button type="submit" disabled={createMutation.isPending}>
            {createMutation.isPending ? "创建中..." : "创建项目"}
          </Button>
        </div>
      </form>
    </ModalFrame>
  );
}

export function JoinProjectModal({
  onClose,
  onJoined,
}: {
  onClose: () => void;
  onJoined: (project: Project) => void;
}) {
  const joinMutation = useJoinProjectMutation();
  const [inviteCode, setInviteCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      const joined = await joinMutation.mutateAsync({ invite_code: inviteCode.trim() });
      onJoined(joined);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "加入失败，请核对邀请码");
    }
  };

  return (
    <ModalFrame title="凭邀请码加入共同项目" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="join-code" className="block text-xs font-medium text-[var(--tv-text-muted)]">
            共同项目邀请码
          </label>
          <input
            id="join-code"
            type="text"
            value={inviteCode}
            onChange={(e) => setInviteCode(e.target.value)}
            placeholder="粘贴对方分享的项目邀请码"
            className="w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3.5 py-2 font-mono text-sm outline-none focus:border-[var(--tv-primary)]"
            required
          />
        </div>

        {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button type="submit" disabled={joinMutation.isPending}>
            {joinMutation.isPending ? "加入中..." : "加入项目"}
          </Button>
        </div>
      </form>
    </ModalFrame>
  );
}
