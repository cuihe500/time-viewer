import test from "node:test";
import assert from "node:assert/strict";
import {
  computeNextOccurrenceLabel,
  describeFrequency,
  normalizeRecurringInterval,
  ruleOccursOn,
} from "./recurring.ts";

function baseRule(overrides = {}) {
  return {
    active: true,
    startsOn: "2026-12-01",
    endsOn: null,
    frequency: "daily",
    interval: 1,
    weekdays: [],
    monthDay: null,
    mode: "timeline",
    startMin: 9 * 60 + 30,
    ...overrides,
  };
}

test("normalizeRecurringInterval clamps to 1..99 and forces 1 for weekdays", () => {
  assert.equal(normalizeRecurringInterval("daily", 0), 1);
  assert.equal(normalizeRecurringInterval("daily", -5), 1);
  assert.equal(normalizeRecurringInterval("daily", 3), 3);
  assert.equal(normalizeRecurringInterval("monthly", 120), 99);
  assert.equal(normalizeRecurringInterval("weekdays", 4), 1);
  assert.equal(normalizeRecurringInterval("yearly", undefined), 1);
});

test("ruleOccursOn supports custom intervals for daily, biweekly, quarterly, and yearly", () => {
  const daily3 = baseRule({ frequency: "daily", interval: 3, startsOn: "2026-12-01" });
  assert.equal(ruleOccursOn(daily3, "2026-12-01"), true);
  assert.equal(ruleOccursOn(daily3, "2026-12-02"), false);
  assert.equal(ruleOccursOn(daily3, "2026-12-04"), true);

  // Starts Wed 2026-12-02, biweekly Mon & Fri -> week 0 Fri 12-04, week 1 skipped, week 2 Mon 12-14 & Fri 12-18
  const biweekly = baseRule({ frequency: "weekly", interval: 2, weekdays: [1, 5], startsOn: "2026-12-02" });
  assert.equal(ruleOccursOn(biweekly, "2026-12-04"), true);
  assert.equal(ruleOccursOn(biweekly, "2026-12-07"), false);
  assert.equal(ruleOccursOn(biweekly, "2026-12-11"), false);
  assert.equal(ruleOccursOn(biweekly, "2026-12-14"), true);
  assert.equal(ruleOccursOn(biweekly, "2026-12-18"), true);

  // Quarterly on 31st -> Mar 31, Jun 30, Sep 30, Dec 31
  const quarterly = baseRule({ frequency: "monthly", interval: 3, monthDay: 31, startsOn: "2026-03-01" });
  assert.equal(ruleOccursOn(quarterly, "2026-03-31"), true);
  assert.equal(ruleOccursOn(quarterly, "2026-04-30"), false);
  assert.equal(ruleOccursOn(quarterly, "2026-06-30"), true);
  assert.equal(ruleOccursOn(quarterly, "2026-09-30"), true);
  assert.equal(ruleOccursOn(quarterly, "2026-12-31"), true);

  // Yearly on Feb 29 -> clamps to Feb 28 in non-leap year, Feb 29 in leap year
  const leapYear = baseRule({ frequency: "yearly", interval: 1, startsOn: "2024-02-29" });
  assert.equal(ruleOccursOn(leapYear, "2025-02-28"), true);
  assert.equal(ruleOccursOn(leapYear, "2028-02-28"), false);
  assert.equal(ruleOccursOn(leapYear, "2028-02-29"), true);

  // Every 2 years
  const biennial = baseRule({ frequency: "yearly", interval: 2, startsOn: "2026-06-15" });
  assert.equal(ruleOccursOn(biennial, "2026-06-15"), true);
  assert.equal(ruleOccursOn(biennial, "2027-06-15"), false);
  assert.equal(ruleOccursOn(biennial, "2028-06-15"), true);
});

test("describeFrequency formats Chinese labels for standard and custom intervals", () => {
  assert.equal(describeFrequency(baseRule({ frequency: "daily", interval: 1 })), "每天");
  assert.equal(describeFrequency(baseRule({ frequency: "daily", interval: 3 })), "每 3 天");
  assert.equal(describeFrequency(baseRule({ frequency: "weekdays", interval: 2 })), "每个法定工作日");
  assert.equal(describeFrequency(baseRule({ frequency: "weekly", interval: 1, weekdays: [1, 3, 5] })), "每周一、三、五");
  assert.equal(describeFrequency(baseRule({ frequency: "weekly", interval: 2, weekdays: [5] })), "每两周五");
  assert.equal(describeFrequency(baseRule({ frequency: "weekly", interval: 4, weekdays: [1] })), "每 4 周一");
  assert.equal(describeFrequency(baseRule({ frequency: "monthly", interval: 1, monthDay: 15 })), "每月 15 日");
  assert.equal(describeFrequency(baseRule({ frequency: "monthly", interval: 3, monthDay: 1 })), "每季度 1 日");
  assert.equal(describeFrequency(baseRule({ frequency: "monthly", interval: 6, monthDay: 10 })), "每 6 个月 10 日");
  assert.equal(describeFrequency(baseRule({ frequency: "yearly", interval: 1, startsOn: "2026-03-15" })), "每年 3月15日");
  assert.equal(describeFrequency(baseRule({ frequency: "yearly", interval: 2, startsOn: "2026-03-15" })), "每 2 年 3月15日");
});

test("computeNextOccurrenceLabel resolves distant quarterly and yearly next dates", () => {
  const quarterly = baseRule({
    frequency: "monthly",
    interval: 3,
    monthDay: 15,
    mode: "flex",
    startMin: null,
    startsOn: "2026-01-15",
  });
  assert.equal(computeNextOccurrenceLabel(quarterly, "2026-02-01"), "4月15日");

  const yearly = baseRule({
    frequency: "yearly",
    interval: 1,
    mode: "timeline",
    startMin: 10 * 60,
    startsOn: "2026-03-15",
  });
  assert.equal(computeNextOccurrenceLabel(yearly, "2026-04-01"), "2027年3月15日 10:00");

  const biennial = baseRule({
    frequency: "yearly",
    interval: 2,
    mode: "flex",
    startMin: null,
    startsOn: "2026-06-01",
  });
  assert.equal(computeNextOccurrenceLabel(biennial, "2026-07-01"), "2028年6月1日");
});
