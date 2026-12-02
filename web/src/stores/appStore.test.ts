import { describe, expect, it } from "vitest";
import { formatSpaceScopeLabel, useAppStore } from "./appStore";

describe("appStore", () => {
  it("switches active view and space scope cleanly", () => {
    const store = useAppStore.getState();
    expect(store.activeView).toBe("today");

    store.setActiveView("gantt");
    expect(useAppStore.getState().activeView).toBe("gantt");

    store.setSpaceScope({ kind: "personal" });
    expect(formatSpaceScopeLabel(useAppStore.getState().spaceScope)).toBe("仅看个人");

    store.setSpaceScope({ kind: "shared" });
    expect(formatSpaceScopeLabel(useAppStore.getState().spaceScope)).toBe("共同项目");

    store.setSpaceScope({ kind: "shared", projectId: "proj-1" });
    expect(formatSpaceScopeLabel(useAppStore.getState().spaceScope, "杭州周末旅行")).toBe("杭州周末旅行");

    store.setSpaceScope({ kind: "all" });
    expect(formatSpaceScopeLabel(useAppStore.getState().spaceScope)).toBe("全部视角");
  });

  it("toggles sidebar and warm theme mode", () => {
    const initialCollapsed = useAppStore.getState().sidebarCollapsed;
    useAppStore.getState().toggleSidebar();
    expect(useAppStore.getState().sidebarCollapsed).toBe(!initialCollapsed);

    const initialTheme = useAppStore.getState().theme;
    useAppStore.getState().toggleTheme();
    expect(useAppStore.getState().theme).toBe(initialTheme === "light" ? "dark" : "light");
  });
});
