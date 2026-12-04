import { BarChart3, Bell, CalendarPlus, Download, Plus, Settings2, Users, X } from "lucide-react";
import type { Project } from "@/api/projects";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { SpaceScope, ViewId } from "@/stores/appStore";
import { getViewDefinition } from "@/views/registry";

const SECONDARY_VIEWS: readonly ViewId[] = ["calendar", "kanban", "list", "people"];

export function MobileMoreSheet({
  activeView,
  spaceScope,
  projects,
  canInstallPWA,
  onSelectView,
  onSelectScope,
  onSelectProject,
  onOpenQuickCreate,
  onOpenAISettings,
  onOpenNotificationSettings,
  onOpenBriefAndICal,
  onOpenReview,
  onOpenJoinProject,
  onInstallPWA,
  onClose,
}: {
  activeView: ViewId;
  spaceScope: SpaceScope;
  projects: Project[];
  canInstallPWA: boolean;
  onSelectView: (view: ViewId) => void;
  onSelectScope: (scope: SpaceScope) => void;
  onSelectProject: (project: Project) => void;
  onOpenQuickCreate: () => void;
  onOpenAISettings: () => void;
  onOpenNotificationSettings: () => void;
  onOpenBriefAndICal: () => void;
  onOpenReview: () => void;
  onOpenJoinProject: () => void;
  onInstallPWA: () => void;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-end bg-black/40 backdrop-blur-[2px] md:hidden"
      onClick={onClose}
    >
      <div
        className="w-full max-h-[82vh] overflow-y-auto rounded-t-3xl border-t border-[var(--tv-border)] bg-[var(--tv-surface)] px-5 pt-4 pb-8 shadow-xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="更多视图与空间菜单"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-[var(--tv-border-strong)]" />

        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[var(--tv-text)]">更多视图与空间</h2>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="关闭底部菜单">
            <X className="h-4 w-4" />
          </Button>
        </div>

        {/* 二级视图 4 格 */}
        <div className="mt-3 grid grid-cols-2 gap-2">
          {SECONDARY_VIEWS.map((vid) => {
            const view = getViewDefinition(vid);
            const Icon = view.icon;
            const active = activeView === vid;
            return (
              <button
                key={vid}
                type="button"
                onClick={() => {
                  onSelectView(vid);
                  onClose();
                }}
                className={cn(
                  "flex cursor-pointer items-center gap-2.5 rounded-2xl border px-3.5 py-3 text-left text-xs font-medium transition-colors",
                  active
                    ? "border-[var(--tv-primary)] bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]"
                    : "border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text)]",
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{view.label}</span>
              </button>
            );
          })}
        </div>

        {/* 空间视角 */}
        <div className="mt-4">
          <p className="mb-2 text-[11px] font-medium text-[var(--tv-text-subtle)]">空间视角</p>
          <div className="grid grid-cols-3 gap-1.5 rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-1">
            {([
              { label: "全部", scope: { kind: "all" } },
              { label: "个人空间", scope: { kind: "personal" } },
              { label: "共同项目", scope: { kind: "shared" } },
            ] as const).map(({ label, scope }) => {
              const active =
                spaceScope.kind === scope.kind && (spaceScope.kind === "all" || !spaceScope.projectId);
              return (
                <button
                  key={scope.kind}
                  type="button"
                  onClick={() => {
                    onSelectScope(scope);
                    onClose();
                  }}
                  className={cn(
                    "cursor-pointer rounded-xl py-1.5 text-xs font-medium transition-colors",
                    active
                      ? "bg-[var(--tv-surface)] text-[var(--tv-text)] shadow-xs"
                      : "text-[var(--tv-text-muted)]",
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 项目快捷切换 */}
        {projects.length > 0 && (
          <div className="mt-4">
            <div className="mb-2 flex items-center justify-between">
              <p className="text-[11px] font-medium text-[var(--tv-text-subtle)]">我的项目与共同项目</p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenJoinProject();
                }}
                className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-[var(--tv-primary)]"
              >
                <Users className="h-3 w-3" />
                加入共同项目
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {projects.map((p) => {
                const active = spaceScope.kind !== "all" && spaceScope.projectId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onSelectProject(p);
                      onClose();
                    }}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium",
                      active
                        ? "border-[var(--tv-primary)] bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]"
                        : "border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text)]",
                    )}
                  >
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: p.color }} />
                    <span>{p.name}</span>
                    {p.is_shared && <span className="text-[10px] opacity-70">共同</span>}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 快捷操作 */}
        <div className="mt-4 grid grid-cols-2 gap-2 border-t border-[var(--tv-border)] pt-4">
          <Button
            type="button"
            variant="subtle"
            size="sm"
            onClick={() => {
              onClose();
              onOpenQuickCreate();
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            手动新建事项
          </Button>
          <Button
            type="button"
            variant="subtle"
            size="sm"
            onClick={() => {
              onClose();
              onOpenAISettings();
            }}
          >
            <Settings2 className="h-3.5 w-3.5" />
            AI 模型配置
          </Button>
          <Button
            type="button"
            variant="subtle"
            size="sm"
            onClick={() => {
              onClose();
              onOpenNotificationSettings();
            }}
          >
            <Bell className="h-3.5 w-3.5" />
            多渠道提醒
          </Button>
          <Button
            type="button"
            variant="subtle"
            size="sm"
            onClick={() => {
              onClose();
              onOpenReview();
            }}
          >
            <BarChart3 className="h-3.5 w-3.5" />
            个人轻复盘
          </Button>
          <Button
            type="button"
            variant="subtle"
            size="sm"
            onClick={() => {
              onClose();
              onOpenBriefAndICal();
            }}
          >
            <CalendarPlus className="h-3.5 w-3.5" />
            简报与订阅
          </Button>
          {canInstallPWA && (
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => {
                onClose();
                onInstallPWA();
              }}
            >
              <Download className="h-3.5 w-3.5" />
              安装到主屏幕
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
