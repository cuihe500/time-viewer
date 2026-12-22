import test from "node:test";
import assert from "node:assert/strict";
import {
  computeActiveSettingsSection,
  computeSectionTargetScrollTop,
  resolveSettingsSection,
  SETTINGS_SECTION_ORDER,
} from "./settingsScrollSpy.ts";

const sampleSections = [
  { id: "account", top: 18, bottom: 240 },
  { id: "appearance", top: 260, bottom: 450 },
  { id: "holidays", top: 470, bottom: 600 },
  { id: "tags", top: 620, bottom: 870 },
  { id: "timeline", top: 890, bottom: 1180 },
  { id: "pomodoro", top: 1200, bottom: 1580 },
  { id: "data", top: 1600, bottom: 1740 },
  { id: "about", top: 1760, bottom: 1980 },
];

test("resolveSettingsSection validates all 8 web sections and maps legacy schedule alias", () => {
  assert.equal(SETTINGS_SECTION_ORDER.length, 8);
  for (const id of SETTINGS_SECTION_ORDER) {
    assert.equal(resolveSettingsSection(id), id);
  }
  assert.equal(resolveSettingsSection("schedule"), "tags");
  assert.equal(resolveSettingsSection("unknown"), "account");
  assert.equal(resolveSettingsSection(undefined), "account");
});

test("computeSectionTargetScrollTop aligns section top cleanly and detects bottom clamping", () => {
  const mid = computeSectionTargetScrollTop({
    containerScrollTop: 0,
    containerTop: 100,
    sectionTop: 746,
    alignOffset: 16,
    scrollHeight: 2040,
    clientHeight: 600,
  });
  assert.deepEqual(mid, { targetTop: 630, clamped: false });

  const tail = computeSectionTargetScrollTop({
    containerScrollTop: 0,
    containerTop: 100,
    sectionTop: 1800,
    alignOffset: 16,
    scrollHeight: 2040,
    clientHeight: 600,
  });
  assert.deepEqual(tail, { targetTop: 1440, clamped: true });
});

test("computeActiveSettingsSection advances monotonically across full scroll range", () => {
  const clientHeight = 600;
  const scrollHeight = 2040;
  const alignOffset = 16;

  assert.equal(
    computeActiveSettingsSection({ sections: sampleSections, scrollTop: 0, clientHeight, scrollHeight, alignOffset }),
    "account",
  );

  let prevIdx = 0;
  const seen = new Set();
  const maxScroll = scrollHeight - clientHeight;
  const offsets = [];
  for (let y = 0; y < maxScroll; y += 20) offsets.push(y);
  offsets.push(maxScroll);
  for (const y of offsets) {
    const active = computeActiveSettingsSection({
      sections: sampleSections,
      scrollTop: y,
      clientHeight,
      scrollHeight,
      alignOffset,
    });
    const idx = SETTINGS_SECTION_ORDER.indexOf(active);
    assert.ok(idx >= prevIdx, `expected monotonic index at scrollTop=${y}: ${prevIdx} -> ${idx}`);
    prevIdx = idx;
    seen.add(active);
  }

  assert.equal(
    computeActiveSettingsSection({
      sections: sampleSections,
      scrollTop: maxScroll,
      clientHeight,
      scrollHeight,
      alignOffset,
    }),
    "about",
  );
  for (const id of ["account", "appearance", "holidays", "tags", "timeline", "pomodoro", "about"]) {
    assert.ok(seen.has(id), `expected scroll-spy to visit section ${id}`);
  }
});
