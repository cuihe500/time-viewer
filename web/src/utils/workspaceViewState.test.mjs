import test from "node:test";
import assert from "node:assert/strict";
import {
  createInitialNavigationState,
  mergeWorkbenchSnapshot,
  pushNavigation,
  stepNavigation,
} from "./workspaceViewState.ts";

const sampleLeftPanel = {
  miniExpanded: true,
  flexCollapsed: false,
  bottomTab: "upcoming",
  poolFilter: "P1",
  poolTagFilter: "work",
  wovenScrollTop: 64,
  flexScrollTop: 28,
  poolScrollTop: 140,
  upcomingScrollTop: 210,
};

const sampleInsights = {
  boardMode: "upcoming",
  range: "last30",
  horizon: 14,
  offset: 1,
  tagFilter: "work",
  prioFilter: "P1",
  typeFilter: "all",
  statusFilter: "pending",
  viz: "curve",
  curveMode: "compare",
  showHolidays: true,
  showSubtaskBlocks: true,
  groupBy: "day",
  search: "评审",
  focus: null,
  collapsedGroups: ["2026-10-03"],
  expandedSubtaskRows: [],
  scrollTop: 460,
};

test("direct module switches restore each module's previous browsing snapshot (workbench <-> insights)", () => {
  let nav = createInitialNavigationState("2026-10-01");

  // Leave workbench (day, scroll 520) -> enter insights
  nav = pushNavigation(
    nav,
    { activeModule: "insights" },
    { module: "workbench", snapshot: { dayScrollTop: 520, leftPanel: sampleLeftPanel } },
  );
  assert.equal(nav.entries[0].workbenchSnapshot?.dayScrollTop, 520);
  assert.equal(nav.entries[1].activeModule, "insights");
  assert.equal(nav.entries[1].insightsSnapshot, undefined);

  // Leave insights (upcoming, scroll 460) -> click workbench directly
  nav = pushNavigation(
    nav,
    { activeModule: "workbench" },
    { module: "insights", snapshot: sampleInsights },
  );
  assert.equal(nav.entries[1].insightsSnapshot?.scrollTop, 460);
  assert.equal(nav.entries[2].activeModule, "workbench");
  assert.equal(nav.entries[2].workbenchSnapshot?.dayScrollTop, 520);
  assert.deepEqual(nav.entries[2].workbenchSnapshot?.leftPanel, sampleLeftPanel);

  // Scroll workbench to 0 (explicit top) -> click insights directly
  nav = pushNavigation(
    nav,
    { activeModule: "insights" },
    { module: "workbench", snapshot: { dayScrollTop: 0, leftPanel: { ...sampleLeftPanel, bottomTab: "pool" } } },
  );
  assert.equal(nav.entries[3].activeModule, "insights");
  assert.deepEqual(nav.entries[3].insightsSnapshot, sampleInsights);

  // Click workbench directly again -> restores explicit 0 scrollTop, not null/520
  nav = pushNavigation(
    nav,
    { activeModule: "workbench" },
    { module: "insights", snapshot: { ...sampleInsights, scrollTop: 720 } },
  );
  assert.equal(nav.entries[4].workbenchSnapshot?.dayScrollTop, 0);
  assert.equal(nav.entries[4].workbenchSnapshot?.leftPanel?.bottomTab, "pool");
  assert.equal(nav.moduleSnapshots.insights?.scrollTop, 720);
});

test("mergeWorkbenchSnapshot preserves day scroll when leaving month view and vice versa", () => {
  const afterDay = mergeWorkbenchSnapshot(undefined, { dayScrollTop: 640, leftPanel: sampleLeftPanel });
  assert.equal(afterDay?.dayScrollTop, 640);
  assert.equal(afterDay?.monthScrollTop, 0);

  const afterMonth = mergeWorkbenchSnapshot(afterDay, { monthScrollTop: 185 });
  assert.equal(afterMonth?.dayScrollTop, 640);
  assert.equal(afterMonth?.monthScrollTop, 185);
  assert.deepEqual(afterMonth?.leftPanel, sampleLeftPanel);

  const afterDayZero = mergeWorkbenchSnapshot(afterMonth, { dayScrollTop: 0 });
  assert.equal(afterDayZero?.dayScrollTop, 0);
  assert.equal(afterDayZero?.monthScrollTop, 185);

  const afterWeek = mergeWorkbenchSnapshot(afterDayZero, { weekScrollTop: 512 });
  assert.equal(afterWeek?.dayScrollTop, 0);
  assert.equal(afterWeek?.weekScrollTop, 512);
  assert.equal(afterWeek?.monthScrollTop, 185);
});

test("all non-workbench modules preserve and restore their snapshots on direct switches and history steps", () => {
  let nav = createInitialNavigationState("2026-10-01");
  const tasksSnap = {
    tab: "active",
    search: "计划",
    tagFilter: "work",
    prioFilter: "P1",
    modeFilter: "flex",
    scrollTop: 310,
  };
  const recurringSnap = { tab: "archived", scrollTop: 195 };
  const trashSnap = { scrollTop: 145 };
  const settingsSnap = { section: "mcp", scrollTop: 520 };

  nav = pushNavigation(nav, { activeModule: "tasks" }, { module: "workbench", snapshot: { dayScrollTop: 410 } });
  nav = pushNavigation(nav, { activeModule: "recurring" }, { module: "tasks", snapshot: tasksSnap });
  nav = pushNavigation(nav, { activeModule: "trash" }, { module: "recurring", snapshot: recurringSnap });
  nav = pushNavigation(nav, { activeModule: "settings" }, { module: "trash", snapshot: trashSnap });
  nav = pushNavigation(nav, { activeModule: "workbench" }, { module: "settings", snapshot: settingsSnap });

  // Direct re-entries via IconRail restore each module's snapshot
  nav = pushNavigation(nav, { activeModule: "tasks" }, { module: "workbench", snapshot: { dayScrollTop: 410 } });
  assert.deepEqual(nav.entries[nav.index].tasksSnapshot, tasksSnap);

  nav = pushNavigation(nav, { activeModule: "recurring" }, { module: "tasks", snapshot: { ...tasksSnap, scrollTop: 420 } });
  assert.deepEqual(nav.entries[nav.index].recurringSnapshot, recurringSnap);

  nav = pushNavigation(nav, { activeModule: "trash" }, { module: "recurring", snapshot: recurringSnap });
  assert.deepEqual(nav.entries[nav.index].trashSnapshot, trashSnap);

  nav = pushNavigation(nav, { activeModule: "settings" }, { module: "trash", snapshot: trashSnap });
  assert.deepEqual(nav.entries[nav.index].settingsSnapshot, settingsSnap);

  // Back step restores each historical visit's own snapshot
  nav = stepNavigation(nav, -1, { module: "settings", snapshot: { section: "about", scrollTop: 610 } });
  assert.equal(nav.entries[nav.index].activeModule, "trash");
  assert.deepEqual(nav.entries[nav.index].trashSnapshot, trashSnap);
  assert.equal(nav.moduleSnapshots.settings?.section, "about");
  assert.equal(nav.moduleSnapshots.settings?.scrollTop, 610);
});

test("same-view workbench date navigation does not force-restore mounted workbench, while history step does", () => {
  let nav = createInitialNavigationState("2026-10-01");
  const initialToken = nav.restoreToken;

  nav = pushNavigation(
    nav,
    { selectedDate: "2026-10-02" },
    { module: "workbench", snapshot: { dayScrollTop: 580, leftPanel: sampleLeftPanel } },
  );
  assert.equal(nav.restoreMountedWorkbench, false);
  assert.equal(nav.restoreToken, initialToken);
  assert.equal(nav.entries[0].workbenchSnapshot?.dayScrollTop, 580);

  // Step Back to 2026-10-01 while workbench stays mounted -> triggers mounted restore
  nav = stepNavigation(
    nav,
    -1,
    { module: "workbench", snapshot: { dayScrollTop: 180, leftPanel: { ...sampleLeftPanel, bottomTab: "pool" } } },
  );
  assert.equal(nav.entries[nav.index].selectedDate, "2026-10-01");
  assert.equal(nav.entries[nav.index].workbenchSnapshot?.dayScrollTop, 580);
  assert.equal(nav.restoreMountedWorkbench, true);
  assert.equal(nav.restoreToken, initialToken + 1);

  // Step Forward to 2026-10-02 -> restores 180
  nav = stepNavigation(
    nav,
    1,
    { module: "workbench", snapshot: { dayScrollTop: 580, leftPanel: sampleLeftPanel } },
  );
  assert.equal(nav.entries[nav.index].selectedDate, "2026-10-02");
  assert.equal(nav.entries[nav.index].workbenchSnapshot?.dayScrollTop, 180);
  assert.equal(nav.entries[nav.index].workbenchSnapshot?.leftPanel?.bottomTab, "pool");
  assert.equal(nav.restoreMountedWorkbench, true);
});

test("pushNavigation to identical location is a no-op and preserves forward history", () => {
  let nav = createInitialNavigationState("2026-10-01");
  nav = pushNavigation(nav, { activeModule: "insights" }, { module: "workbench", snapshot: { dayScrollTop: 300 } });
  nav = stepNavigation(nav, -1, { module: "insights", snapshot: sampleInsights });

  const same = pushNavigation(nav, { activeModule: "workbench", calendarView: "day", selectedDate: "2026-10-01" });
  assert.equal(same, nav);
  assert.equal(same.entries.length, 2);
  assert.equal(same.index, 0);
});
