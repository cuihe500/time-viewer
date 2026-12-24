import test from "node:test";
import assert from "node:assert/strict";
import { layoutWeekDayColumn } from "./weekOverlapLayout.ts";

test("layoutWeekDayColumn renders 1 item full-width and 2 overlapping items 50/50 split", () => {
  const single = layoutWeekDayColumn([{ id: "a", startMin: 540, duration: 60 }]);
  assert.equal(single.overflowGroups.length, 0);
  assert.deepEqual(single.visible.get("a"), {
    id: "a",
    leftPct: 0,
    widthPct: 100,
    density: "full",
    col: 0,
    totalCols: 1,
  });

  const pair = layoutWeekDayColumn([
    { id: "a", startMin: 540, duration: 60 },
    { id: "b", startMin: 570, duration: 60 },
  ]);
  assert.equal(pair.overflowGroups.length, 0);
  assert.equal(pair.visible.get("a")?.widthPct, 50);
  assert.equal(pair.visible.get("a")?.leftPct, 0);
  assert.equal(pair.visible.get("a")?.density, "split");
  assert.equal(pair.visible.get("b")?.widthPct, 50);
  assert.equal(pair.visible.get("b")?.leftPct, 50);
  assert.equal(pair.visible.get("b")?.density, "split");
});

test("layoutWeekDayColumn collapses 3+ concurrent items into primary 60% + stacked overflow 40%", () => {
  const res = layoutWeekDayColumn([
    { id: "a", startMin: 540, duration: 90 },
    { id: "b", startMin: 540, duration: 60 },
    { id: "c", startMin: 570, duration: 60 },
  ]);
  assert.equal(res.visible.size, 1);
  assert.equal(res.visible.get("a")?.leftPct, 0);
  assert.equal(res.visible.get("a")?.widthPct, 60);
  assert.equal(res.visible.get("a")?.density, "primary");

  assert.equal(res.overflowGroups.length, 1);
  const ovf = res.overflowGroups[0];
  assert.equal(ovf.leftPct, 60);
  assert.equal(ovf.widthPct, 40);
  assert.equal(ovf.startMin, 540);
  assert.equal(ovf.endMin, 630);
  assert.deepEqual(ovf.hiddenIds, ["b", "c"]);
  assert.deepEqual(ovf.clusterIds, ["a", "b", "c"]);
});

test("layoutWeekDayColumn keeps non-competing lane-1 items directly visible instead of +1", () => {
  const res = layoutWeekDayColumn([
    { id: "long", startMin: 540, duration: 180 }, // 09:00-12:00
    { id: "b", startMin: 540, duration: 60 }, // 09:00-10:00
    { id: "c", startMin: 540, duration: 60 }, // 09:00-10:00
    { id: "d", startMin: 660, duration: 60 }, // 11:00-12:00 (only overlaps long)
  ]);
  assert.equal(res.visible.has("long"), true);
  assert.equal(res.visible.has("d"), true);
  assert.equal(res.visible.get("d")?.leftPct, 60);
  assert.equal(res.visible.get("d")?.widthPct, 40);
  assert.equal(res.visible.get("d")?.density, "compact");

  assert.equal(res.overflowGroups.length, 1);
  assert.deepEqual(res.overflowGroups[0].hiddenIds, ["b", "c"]);
  assert.deepEqual(res.overflowGroups[0].clusterIds, ["long", "b", "c"]);
});

test("layoutWeekDayColumn prioritizes pinnedVisibleIds so dragged/selected/ghost items never collapse", () => {
  const res = layoutWeekDayColumn(
    [
      { id: "a", startMin: 540, duration: 90 },
      { id: "b", startMin: 540, duration: 60 },
      { id: "dragged", startMin: 555, duration: 45 },
    ],
    { pinnedVisibleIds: new Set(["dragged"]) },
  );
  assert.equal(res.visible.has("dragged"), true);
  assert.equal(res.visible.get("dragged")?.leftPct, 0);
  assert.equal(res.visible.get("dragged")?.widthPct, 60);
  assert.equal(res.overflowGroups.length, 1);
  assert.deepEqual(res.overflowGroups[0].hiddenIds, ["a", "b"]);
  assert.deepEqual(res.overflowGroups[0].clusterIds, ["a", "b", "dragged"]);
});

test("layoutWeekDayColumn keeps staggered 2-concurrent chains uncollapsed", () => {
  const res = layoutWeekDayColumn([
    { id: "a", startMin: 540, duration: 60 }, // 09:00-10:00
    { id: "b", startMin: 570, duration: 60 }, // 09:30-10:30
    { id: "c", startMin: 600, duration: 60 }, // 10:00-11:00
  ]);
  assert.equal(res.overflowGroups.length, 0);
  assert.equal(res.visible.size, 3);
  assert.equal(res.visible.get("a")?.widthPct, 50);
  assert.equal(res.visible.get("b")?.widthPct, 50);
  assert.equal(res.visible.get("c")?.widthPct, 50);
});
