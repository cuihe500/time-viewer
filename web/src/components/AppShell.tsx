import {
  Mic,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Sparkles,
  Sun,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { User } from "@/api/auth";
import { useHealthQuery } from "@/api/health";
import { type Project, useProjectsQuery } from "@/api/projects";
import { AICaptureModal } from "@/components/AICaptureModal";
import { AIProviderSettingsModal } from "@/components/AIProviderSettingsModal";
import { ItemDetailDrawer } from "@/components/ItemDetailDrawer";
import { NotificationCenterPopover } from "@/components/NotificationCenterPopover";
import { NotificationChannelsModal } from "@/components/NotificationChannelsModal";
import { ProjectDetailModal } from "@/components/ProjectDetailModal";
import { CreateProjectModal, JoinProjectModal } from "@/components/ProjectModals";
import { QuickCreateItemModal } from "@/components/QuickCreateItemModal";
import { SidebarProjects } from "@/components/SidebarProjects";
import { UserMenuModal } from "@/components/UserMenuModal";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { type SpaceScope, useAppStore } from "@/stores/appStore";
import { VIEW_REGISTRY, getViewDefinition } from "@/views/registry";

const SPACE_SCOPES: ReadonlyArray<{ label: string; scope: SpaceScope }> = [
  { label: "全部", scope: { kind: "all" } },
  { label: "个人", scope: { kind: "personal" } },
  { label: "共同项目", scope: { kind: "shared" } },
];

export function AppShell({ user }: { user: User }) {
  const activeView = useAppStore((state) => state.activeView);
  const spaceScope = useAppStore((state) => state.spaceScope);
  const sidebarCollapsed = useAppStore((state) => state.sidebarCollapsed);
  const theme = useAppStore((state) => state.theme);
  const selectedItemId = useAppStore((state) => state.selectedItemId);
  const quickCreateOpen = useAppStore((state) => state.quickCreateOpen);
  const aiCaptureOpen = useAppStore((state) => state.aiCaptureOpen);
  const aiSettingsOpen = useAppStore((state) => state.aiSettingsOpen);
  const setActiveView = useAppStore((state) => state.setActiveView);
  const setSpaceScope = useAppStore((state) => state.setSpaceScope);
  const toggleSidebar = useAppStore((state) => state.toggleSidebar);
  const toggleTheme = useAppStore((state) => state.toggleTheme);
  const setSelectedItemId = useAppStore((state) => state.setSelectedItemId);
  const setQuickCreateOpen = useAppStore((state) => state.setQuickCreateOpen);
  const setAICaptureOpen = useAppStore((state) => state.setAICaptureOpen);
  const setAISettingsOpen = useAppStore((state) => state.setAISettingsOpen);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setAICaptureOpen(true);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [setAICaptureOpen]);

  const health = useHealthQuery();
  const projectsQuery = useProjectsQuery(true);
  const projects = projectsQuery.data ?? [];

  const [createModalShared, setCreateModalShared] = useState<boolean | null>(null);
  const [joinModalOpen, setJoinModalOpen] = useState(false);
  const [detailProjectId, setDetailProjectId] = useState<string | null>(null);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [channelsModalOpen, setChannelsModalOpen] = useState(false);

  const detailProject = projects.find((p) => p.id === detailProjectId) ?? null;
  const activeProject =
    spaceScope.kind !== "all" && spaceScope.projectId
      ? projects.find((p) => p.id === spaceScope.projectId) ?? null
      : null;

  const currentView = getViewDefinition(activeView);
  const ActiveViewComponent = currentView.component;

  const healthLabel = health.isLoading
    ? "连接中..."
    : health.isError
      ? "后端离线"
      : health.data?.database === "connected"
        ? "在线 · PG 已连接"
        : "在线 · 开发模式";

  const healthDotColor = health.isError
    ? "bg-rose-400"
    : health.data?.database === "connected"
      ? "bg-emerald-500"
      : "bg-amber-400";

  const handleSelectProject = (project: Project) => {
    setSpaceScope({
      kind: project.is_shared ? "shared" : "personal",
      projectId: project.id,
    });
  };

  return (
    <div className="flex h-full flex-col bg-[var(--tv-bg)] text-[var(--tv-text)]">
      {/* 顶栏：品牌 + 空间视角收敛 + AI 快捷捕获条 + 状态/用户 */}
      <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--tv-border)] bg-[var(--tv-surface)]/90 px-3 backdrop-blur-md md:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <Button
            variant="ghost"
            size="icon"
            className="hidden md:inline-flex"
            onClick={toggleSidebar}
            aria-label={sidebarCollapsed ? "展开导航栏" : "收起导航栏"}
          >
            {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </Button>

          <div className="flex shrink-0 items-center gap-2">
            <img src="/icon.svg" alt="time-viewer" className="h-7 w-7 rounded-lg" />
            <span className="text-sm font-semibold tracking-tight">time-viewer</span>
          </div>

          {/* 空间视角胶囊 */}
          <div className="ml-2 hidden items-center rounded-full border border-[var(--tv-border)] bg-[var(--tv-bg)] p-0.5 sm:flex">
            {SPACE_SCOPES.map(({ label, scope }) => {
              const active = spaceScope.kind === scope.kind && (spaceScope.kind === "all" || !spaceScope.projectId);
              return (
                <button
                  key={scope.kind}
                  type="button"
                  onClick={() => setSpaceScope(scope)}
                  className={cn(
                    "cursor-pointer rounded-full px-3 py-1 text-xs font-medium transition-colors",
                    active
                      ? "bg-[var(--tv-surface)] text-[var(--tv-text)] shadow-xs"
                      : "text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]",
                  )}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {activeProject && (
            <button
              type="button"
              onClick={() => setDetailProjectId(activeProject.id)}
              className="hidden max-w-44 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--tv-border)] bg-[var(--tv-primary-soft)]/70 px-3 py-1 text-xs font-medium text-[var(--tv-primary)] transition-opacity hover:opacity-90 lg:inline-flex"
              title="点击查看项目设置与成员"
            >
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: activeProject.color }} />
              <span className="truncate">{activeProject.name}</span>
            </button>
          )}
        </div>

        {/* 全局 AI 多模态捕获入口 */}
        <button
          type="button"
          onClick={() => setAICaptureOpen(true)}
          className="hidden max-w-sm flex-1 cursor-pointer items-center justify-between rounded-full border border-[var(--tv-border)] bg-[var(--tv-bg)] px-4 py-1.5 text-left text-xs text-[var(--tv-text-muted)] transition-colors hover:border-[var(--tv-primary)] xl:flex"
          title="AI 语音/文本智能拆解（⌘K）"
        >
          <span className="inline-flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 text-[var(--tv-primary)]" />
            粘贴聊天或语音速记，AI 自动拆解预览...
          </span>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--tv-text-subtle)]">
            <Mic className="h-3.5 w-3.5" />
            <kbd className="rounded bg-[var(--tv-surface-subtle)] px-1.5 py-0.5 font-sans">⌘K</kbd>
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            variant="primary"
            size="sm"
            onClick={() => setAICaptureOpen(true)}
            className="h-8 px-2.5 xl:hidden"
            aria-label="AI 速记拆解"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">AI 速记</span>
          </Button>
          <Button
            variant="subtle"
            size="icon"
            onClick={() => setQuickCreateOpen(true)}
            className="h-8 w-8"
            aria-label="手动新建事项"
            title="手动新建单条事项"
          >
            <Plus className="h-4 w-4" />
          </Button>
          <div
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 py-1 text-xs text-[var(--tv-text-muted)]"
            title={health.data ? `version: ${health.data.version}` : "健康检查状态"}
          >
            <span className={cn("h-2 w-2 rounded-full", healthDotColor)} />
            <span className="hidden sm:inline">{healthLabel}</span>
          </div>

          <NotificationCenterPopover
            onSelectItem={setSelectedItemId}
            onOpenChannelSettings={() => setChannelsModalOpen(true)}
          />

          <Button
            variant="ghost"
            size="icon"
            onClick={toggleTheme}
            aria-label={theme === "light" ? "切换至暖暗夜模式" : "切换至暖米白模式"}
          >
            {theme === "light" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
          </Button>

          <button
            type="button"
            onClick={() => setUserMenuOpen(true)}
            className="inline-flex cursor-pointer items-center gap-2 rounded-full border border-[var(--tv-border)] bg-[var(--tv-bg)] py-1 pr-3 pl-1 text-xs font-medium text-[var(--tv-text)] transition-colors hover:border-[var(--tv-primary)]"
            aria-label="打开账号与邀请管理"
          >
            <span
              className="flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold text-white"
              style={{ backgroundColor: user.avatar_color }}
            >
              {user.display_name.slice(0, 1).toUpperCase()}
            </span>
            <span className="hidden max-w-20 truncate sm:inline">{user.display_name}</span>
          </button>
        </div>
      </header>

      {/* 主体：桌面端可折叠左栏 + 单焦点主画布 */}
      <div className="flex min-h-0 flex-1">
        <aside
          className={cn(
            "hidden shrink-0 flex-col border-r border-[var(--tv-border)] bg-[var(--tv-surface)]/70 p-2.5 transition-[width] duration-200 md:flex",
            sidebarCollapsed ? "w-16" : "w-56",
          )}
        >
          <nav className="flex flex-col gap-1" aria-label="视图切换">
            {VIEW_REGISTRY.map((view) => {
              const Icon = view.icon;
              const isActive = view.id === activeView;
              return (
                <button
                  key={view.id}
                  type="button"
                  onClick={() => setActiveView(view.id)}
                  className={cn(
                    "flex cursor-pointer items-center gap-3 rounded-[var(--tv-radius-control)] px-3 py-2 text-sm font-medium transition-colors",
                    isActive
                      ? "bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]"
                      : "text-[var(--tv-text-muted)] hover:bg-[var(--tv-surface-subtle)] hover:text-[var(--tv-text)]",
                    sidebarCollapsed && "justify-center px-0",
                  )}
                  title={sidebarCollapsed ? view.label : undefined}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {!sidebarCollapsed && <span className="truncate">{view.label}</span>}
                </button>
              );
            })}
          </nav>

          {!sidebarCollapsed && (
            <SidebarProjects
              projects={projects}
              spaceScope={spaceScope}
              onSelectProject={handleSelectProject}
              onOpenCreate={(shared) => setCreateModalShared(shared)}
              onOpenJoin={() => setJoinModalOpen(true)}
              onOpenDetail={(project) => setDetailProjectId(project.id)}
            />
          )}
        </aside>

        {/* 单焦点主画布 */}
        <main className="min-w-0 flex-1 overflow-y-auto px-4 py-5 pb-20 md:px-8 md:py-7 md:pb-8">
          <ActiveViewComponent />
        </main>
      </div>

      {/* 移动端底部精简 4 Tab 导航 */}
      <nav
        className="fixed inset-x-0 bottom-0 z-20 flex h-15 items-center justify-around border-t border-[var(--tv-border)] bg-[var(--tv-surface)]/95 px-2 backdrop-blur-md md:hidden"
        aria-label="移动端视图切换"
      >
        {(["today", "gantt", "list", "people"] as const).map((viewId) => {
          const view = getViewDefinition(viewId);
          const Icon = view.icon;
          const isActive = activeView === viewId;
          return (
            <button
              key={view.id}
              type="button"
              onClick={() => setActiveView(view.id)}
              className={cn(
                "flex flex-col items-center gap-0.5 rounded-xl px-3 py-1.5 text-[11px] font-medium transition-colors",
                isActive ? "text-[var(--tv-primary)]" : "text-[var(--tv-text-muted)]",
              )}
            >
              <Icon className="h-4 w-4" />
              <span>{view.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {createModalShared !== null && (
        <CreateProjectModal
          defaultShared={createModalShared}
          onClose={() => setCreateModalShared(null)}
          onCreated={handleSelectProject}
        />
      )}

      {joinModalOpen && (
        <JoinProjectModal
          onClose={() => setJoinModalOpen(false)}
          onJoined={handleSelectProject}
        />
      )}

      {detailProject && (
        <ProjectDetailModal
          project={detailProject}
          currentUserId={user.id}
          onClose={() => setDetailProjectId(null)}
          onDeletedOrLeft={() => {
            if (spaceScope.kind !== "all" && spaceScope.projectId === detailProject.id) {
              setSpaceScope({ kind: "all" });
            }
          }}
        />
      )}

      {userMenuOpen && (
        <UserMenuModal
          user={user}
          onClose={() => setUserMenuOpen(false)}
          onOpenAISettings={() => {
            setUserMenuOpen(false);
            setAISettingsOpen(true);
          }}
          onOpenNotificationSettings={() => {
            setUserMenuOpen(false);
            setChannelsModalOpen(true);
          }}
        />
      )}

      {channelsModalOpen && (
        <NotificationChannelsModal onClose={() => setChannelsModalOpen(false)} />
      )}

      {aiCaptureOpen && (
        <AICaptureModal
          projects={projects}
          onClose={() => setAICaptureOpen(false)}
          onOpenSettings={() => setAISettingsOpen(true)}
          onSwitchToManual={() => {
            setAICaptureOpen(false);
            setQuickCreateOpen(true);
          }}
          onSelectItem={(itemId) => {
            setAICaptureOpen(false);
            setSelectedItemId(itemId);
          }}
        />
      )}

      {aiSettingsOpen && (
        <AIProviderSettingsModal onClose={() => setAISettingsOpen(false)} />
      )}

      {quickCreateOpen && (
        <QuickCreateItemModal
          projects={projects}
          spaceScope={spaceScope}
          onClose={() => setQuickCreateOpen(false)}
          onCreated={(created) => setSelectedItemId(created.id)}
        />
      )}

      {selectedItemId && (
        <ItemDetailDrawer
          itemId={selectedItemId}
          projects={projects}
          currentUserId={user.id}
          onSelectItem={setSelectedItemId}
          onClose={() => setSelectedItemId(null)}
        />
      )}
    </div>
  );
}
