import assert from "node:assert/strict";
import test from "node:test";
import {
  buildHierarchicalTagSelectOptions,
  buildTagGroups,
  getTagFullPath,
  matchesTagFilter,
  orderTagsHierarchically,
  resolveRootTagId,
} from "./tags.ts";
import { filterPoolTasks } from "./poolFilter.ts";
import {
  buildCurveBuckets,
  buildTagBreakdown,
  collectBoardItems,
  collectScheduledSubtasks,
  filterBoardItems,
  getReviewBounds,
} from "./insightsBoard.ts";
import { buildFocusReview } from "./focusStats.ts";
import { getQuickCaptureAutocomplete, parseQuickCapture, toggleQuickDirective } from "./quickCapture.ts";

const TAGS = [
  { id: "work", name: "工作", color: "blue", parentId: "" },
  { id: "study", name: "学习", color: "emerald", parentId: "" },
  { id: "proj-a", name: "项目A", color: "blue", parentId: "work" },
  { id: "proj-b", name: "项目B", color: "blue", parentId: "work" },
  { id: "rust", name: "Rust", color: "emerald", parentId: "study" },
];

test("tag hierarchy grouping, ordering, full path, and select options preserve parent-child structure", () => {
  const groups = buildTagGroups(TAGS);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].parent.id, "work");
  assert.deepEqual(groups[0].children.map((c) => c.id), ["proj-a", "proj-b"]);
  assert.equal(groups[1].parent.id, "study");
  assert.deepEqual(groups[1].children.map((c) => c.id), ["rust"]);

  assert.deepEqual(
    orderTagsHierarchically(TAGS).map((t) => t.id),
    ["work", "proj-a", "proj-b", "study", "rust"],
  );
  assert.equal(getTagFullPath(TAGS, TAGS[0]), "工作");
  assert.equal(getTagFullPath(TAGS, TAGS[2]), "工作 / 项目A");

  const opts = buildHierarchicalTagSelectOptions(TAGS, { includeAll: true, includeUntagged: true });
  assert.deepEqual(
    opts.map((o) => [o.value, o.depth, o.title]),
    [
      ["all", 0, "全部标签"],
      ["work", 0, "工作"],
      ["proj-a", 1, "工作 / 项目A"],
      ["proj-b", 1, "工作 / 项目B"],
      ["study", 0, "学习"],
      ["rust", 1, "学习 / Rust"],
      ["", 0, "无标签"],
    ],
  );
});

test("matchesTagFilter and filterPoolTasks include secondary tags when filtering by parent tag", () => {
  assert.equal(matchesTagFilter(TAGS, "work", "work"), true);
  assert.equal(matchesTagFilter(TAGS, "proj-a", "work"), true);
  assert.equal(matchesTagFilter(TAGS, "rust", "work"), false);
  assert.equal(matchesTagFilter(TAGS, "work", "proj-a"), false);
  assert.equal(matchesTagFilter(TAGS, "proj-a", "proj-a"), true);
  assert.equal(matchesTagFilter(TAGS, "", ""), true);
  assert.equal(matchesTagFilter(TAGS, "proj-a", ""), false);

  const poolTasks = [
    { id: "t1", title: "工作总览", mode: "pool", tagId: "work", priority: "", done: false, duration: 30 },
    { id: "t2", title: "项目A接口", mode: "pool", tagId: "proj-a", priority: "P1", done: false, duration: 60 },
    { id: "t3", title: "项目B评审", mode: "pool", tagId: "proj-b", priority: "", done: false, duration: 20 },
    { id: "t4", title: "Rust 练习", mode: "pool", tagId: "rust", priority: "", done: false, duration: 30 },
  ];
  assert.deepEqual(
    filterPoolTasks(poolTasks, "all", "work", TAGS).map((t) => t.id),
    ["t1", "t2", "t3"],
  );
  assert.deepEqual(
    filterPoolTasks(poolTasks, "all", "proj-a", TAGS).map((t) => t.id),
    ["t2"],
  );
  assert.deepEqual(
    filterPoolTasks(poolTasks, "all", "study", TAGS).map((t) => t.id),
    ["t4"],
  );
});

test("insights board and focus review aggregate secondary tags under their top-level parent tag", () => {
  assert.equal(resolveRootTagId(TAGS, "proj-a"), "work");
  assert.equal(resolveRootTagId(TAGS, "work"), "work");
  assert.equal(resolveRootTagId(TAGS, "missing"), "");

  const tasks = [
    {
      id: "t1",
      title: "工作例会",
      note: "",
      mode: "timeline",
      tagId: "work",
      priority: "",
      done: true,
      date: "2026-12-07",
      startMin: 600,
      duration: 60,
      dateStart: "2026-12-07",
      dateEnd: "2026-12-07",
      subtasks: [],
      cancelledAt: null,
      deletedAt: null,
      createdAt: "",
      updatedAt: "",
    },
    {
      id: "t2",
      title: "项目A开发",
      note: "",
      mode: "flex",
      tagId: "proj-a",
      priority: "P1",
      done: false,
      date: "2026-12-07",
      startMin: 600,
      duration: 60,
      dateStart: "2026-12-07",
      dateEnd: "2026-12-07",
      subtasks: [
        {
          id: "s1",
          text: "接口联调",
          done: false,
          schedule: { date: "2026-12-07", startMin: 660, duration: 30 },
        },
      ],
      cancelledAt: null,
      deletedAt: null,
      createdAt: "",
      updatedAt: "",
    },
    {
      id: "t3",
      title: "Rust 阅读",
      note: "",
      mode: "timeline",
      tagId: "rust",
      priority: "",
      done: true,
      date: "2026-12-07",
      startMin: 900,
      duration: 60,
      dateStart: "2026-12-07",
      dateEnd: "2026-12-07",
      subtasks: [],
      cancelledAt: null,
      deletedAt: null,
      createdAt: "",
      updatedAt: "",
    },
  ];

  const items = collectBoardItems(tasks, [], "2026-12-07", "2026-12-13");

  // Filtering by parent tag "work" includes both direct "work" and child "proj-a"
  const workFiltered = filterBoardItems(
    items,
    { boardMode: "review", tag: "work", prio: "all", type: "all", status: "all" },
    "2026-12-13",
    false,
    TAGS,
  );
  assert.deepEqual(workFiltered.map((i) => i.entityId), ["t1", "t2"]);

  // Filtering scheduled subtasks by parent tag "work" includes child "proj-a" subtasks
  const workSubs = collectScheduledSubtasks(
    tasks,
    "2026-12-07",
    "2026-12-13",
    { tag: "work", prio: "all", type: "all" },
    TAGS,
  );
  assert.equal(workSubs.length, 1);
  assert.equal(workSubs[0].subtaskId, "s1");

  // Tag breakdown aggregates strictly by top-level tags (work = 2, study = 1, untagged = 0)
  const breakdown = buildTagBreakdown(items, TAGS);
  assert.deepEqual(
    breakdown.map((r) => [r.id, r.name, r.count]),
    [
      ["work", "工作", 2],
      ["study", "学习", 1],
      ["", "无标签", 0],
    ],
  );

  // Curve buckets also aggregate by top-level tags
  const buckets = buildCurveBuckets(items, "week", getReviewBounds("2026-12-07", "week", 0), TAGS);
  assert.equal(buckets[0].byTag.work, 2);
  assert.equal(buckets[0].byTag.study, 1);
  assert.equal(buckets[0].byTag["proj-a"], undefined);

  // Focus review aggregates secondary tag sessions under parent tag
  const sessions = [
    { date: "2026-12-07", taskId: "t2", subtaskId: null, taskTitleSnapshot: "项目A开发", plannedMinutes: 25, actualSeconds: 1500, startedAt: "2026-12-07T09:00:00+08:00", endedAt: "2026-12-07T09:25:00+08:00" },
    { date: "2026-12-07", taskId: "t3", subtaskId: null, taskTitleSnapshot: "Rust 阅读", plannedMinutes: 25, actualSeconds: 900, startedAt: "2026-12-07T10:00:00+08:00", endedAt: "2026-12-07T10:15:00+08:00" },
  ];
  const focus = buildFocusReview(sessions, "2026-12-07", "2026-12-07", tasks, [], TAGS);
  assert.deepEqual(
    focus.tags.map((g) => [g.title, g.seconds]),
    [
      ["工作", 1500],
      ["学习", 900],
    ],
  );
});

test("quickCapture parses both #child and #parent/child and suggests secondary tags under parent query", () => {
  const opts = { todayDate: "2026-12-23", defaultDate: "2026-12-23" };

  const direct = parseQuickCapture("明天 接口联调 #项目A", TAGS, 0, 15, opts);
  assert.equal(direct.tagId, "proj-a");
  assert.equal(direct.title, "接口联调");

  const withPath = parseQuickCapture("明天 接口联调 #工作/项目A", TAGS, 0, 15, opts);
  assert.equal(withPath.tagId, "proj-a");
  assert.equal(withPath.title, "接口联调");

  // Searching "#工作" in autocomplete surfaces both parent "工作" and its secondary tags
  const ac = getQuickCaptureAutocomplete("评审 #工作", 6, "task", TAGS, []);
  assert.ok(ac);
  assert.deepEqual(
    ac.items.map((item) => [item.label, item.token]),
    [
      ["工作", "#工作"],
      ["工作 / 项目A", "#项目A"],
      ["工作 / 项目B", "#项目B"],
    ],
  );

  // Toggling chip "#项目A" cleanly clears a "#工作/项目A" token too
  assert.equal(toggleQuickDirective("接口联调 #工作/项目A", "tag", "#项目A", TAGS), "接口联调");
});
