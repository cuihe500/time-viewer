import { Link2, Lock, Plus, Settings2, Users } from "lucide-react";
import type { Project } from "@/api/projects";
import { cn } from "@/lib/utils";
import type { SpaceScope } from "@/stores/appStore";

interface SidebarProjectsProps {
  projects: Project[];
  spaceScope: SpaceScope;
  onSelectProject: (project: Project) => void;
  onOpenCreate: (isShared: boolean) => void;
  onOpenJoin: () => void;
  onOpenDetail: (project: Project) => void;
}

export function SidebarProjects({
  projects,
  spaceScope,
  onSelectProject,
  onOpenCreate,
  onOpenJoin,
  onOpenDetail,
}: SidebarProjectsProps) {
  const personalProjects = projects.filter((p) => !p.is_shared);
  const sharedProjects = projects.filter((p) => p.is_shared);

  const isSelected = (project: Project) =>
    spaceScope.kind !== "all" && spaceScope.projectId === project.id;

  return (
    <div className="mt-5 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto border-t border-[var(--tv-border)] pt-4">
      <div>
        <div className="mb-1.5 flex items-center justify-between px-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--tv-text-subtle)]">
            <Lock className="h-3 w-3" />
            我的项目
          </span>
          <button
            type="button"
            onClick={() => onOpenCreate(false)}
            className="cursor-pointer rounded-md p-1 text-[var(--tv-text-subtle)] transition-colors hover:bg-[var(--tv-surface-subtle)] hover:text-[var(--tv-text)]"
            title="新建个人私密项目"
            aria-label="新建个人私密项目"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        <ul className="space-y-0.5">
          {personalProjects.map((project) => (
            <li key={project.id} className="group flex items-center">
              <button
                type="button"
                onClick={() => onSelectProject(project)}
                className={cn(
                  "flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-[var(--tv-radius-control)] px-2.5 py-1.5 text-left text-xs font-medium transition-colors",
                  isSelected(project)
                    ? "bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]"
                    : "text-[var(--tv-text-muted)] hover:bg-[var(--tv-surface-subtle)] hover:text-[var(--tv-text)]",
                )}
              >
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: project.color }} />
                <span className="truncate">{project.name}</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenDetail(project)}
                className="cursor-pointer rounded-md p-1 text-[var(--tv-text-subtle)] opacity-0 transition-opacity group-hover:opacity-100 hover:bg-[var(--tv-surface-subtle)] hover:text-[var(--tv-text)]"
                title="项目设置"
                aria-label={`设置 ${project.name}`}
              >
                <Settings2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between px-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--tv-text-subtle)]">
            <Users className="h-3 w-3" />
            共同项目
          </span>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={onOpenJoin}
              className="cursor-pointer rounded-md p-1 text-[var(--tv-text-subtle)] transition-colors hover:bg-[var(--tv-surface-subtle)] hover:text-[var(--tv-text)]"
              title="凭邀请码加入共同项目"
              aria-label="凭邀请码加入共同项目"
            >
              <Link2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onOpenCreate(true)}
              className="cursor-pointer rounded-md p-1 text-[var(--tv-text-subtle)] transition-colors hover:bg-[var(--tv-surface-subtle)] hover:text-[var(--tv-text)]"
              title="新建共同项目"
              aria-label="新建共同项目"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {sharedProjects.length === 0 ? (
          <p className="px-2.5 py-1.5 text-[11px] leading-relaxed text-[var(--tv-text-subtle)]">
            点击 + 新建，或凭邀请码加入伴侣/好友的共同项目
          </p>
        ) : (
          <ul className="space-y-0.5">
            {sharedProjects.map((project) => (
              <li key={project.id} className="group flex items-center">
                <button
                  type="button"
                  onClick={() => onSelectProject(project)}
                  className={cn(
                    "flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-[var(--tv-radius-control)] px-2.5 py-1.5 text-left text-xs font-medium transition-colors",
                    isSelected(project)
                      ? "bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]"
                      : "text-[var(--tv-text-muted)] hover:bg-[var(--tv-surface-subtle)] hover:text-[var(--tv-text)]",
                  )}
                >
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: project.color }} />
                  <span className="truncate">{project.name}</span>
                  <span className="ml-auto shrink-0 text-[10px] text-[var(--tv-text-subtle)]">
                    {project.members.length}人
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenDetail(project)}
                  className="cursor-pointer rounded-md p-1 text-[var(--tv-text-subtle)] opacity-0 transition-opacity group-hover:opacity-100 hover:bg-[var(--tv-surface-subtle)] hover:text-[var(--tv-text)]"
                  title="项目设置与邀请码"
                  aria-label={`设置 ${project.name}`}
                >
                  <Settings2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
