import { create } from "zustand";

export type ViewId = "today" | "gantt" | "calendar" | "kanban" | "list" | "people";

export type SpaceScope =
  | { kind: "all" }
  | { kind: "personal"; projectId?: string }
  | { kind: "shared"; projectId?: string };

export type ThemeMode = "light" | "dark";

export interface AppState {
  activeView: ViewId;
  spaceScope: SpaceScope;
  sidebarCollapsed: boolean;
  theme: ThemeMode;
  selectedItemId: string | null;
  quickCreateOpen: boolean;
  aiCaptureOpen: boolean;
  aiSettingsOpen: boolean;
  setActiveView: (view: ViewId) => void;
  setSpaceScope: (scope: SpaceScope) => void;
  toggleSidebar: () => void;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  setSelectedItemId: (itemId: string | null) => void;
  setQuickCreateOpen: (open: boolean) => void;
  setAICaptureOpen: (open: boolean) => void;
  setAISettingsOpen: (open: boolean) => void;
}

export function formatSpaceScopeLabel(scope: SpaceScope, projectName?: string): string {
  if (projectName && scope.kind !== "all" && scope.projectId) {
    return projectName;
  }
  switch (scope.kind) {
    case "all":
      return "全部视角";
    case "personal":
      return "仅看个人";
    case "shared":
      return "共同项目";
  }
}

export const useAppStore = create<AppState>((set) => ({
  activeView: "today",
  spaceScope: { kind: "all" },
  sidebarCollapsed: false,
  theme: "light",
  selectedItemId: null,
  quickCreateOpen: false,
  aiCaptureOpen: false,
  aiSettingsOpen: false,
  setActiveView: (activeView) => set({ activeView }),
  setSpaceScope: (spaceScope) => set({ spaceScope }),
  toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
  setTheme: (theme) => set({ theme }),
  toggleTheme: () => set((state) => ({ theme: state.theme === "light" ? "dark" : "light" })),
  setSelectedItemId: (selectedItemId) => set({ selectedItemId }),
  setQuickCreateOpen: (quickCreateOpen) => set({ quickCreateOpen }),
  setAICaptureOpen: (aiCaptureOpen) => set({ aiCaptureOpen }),
  setAISettingsOpen: (aiSettingsOpen) => set({ aiSettingsOpen }),
}));
