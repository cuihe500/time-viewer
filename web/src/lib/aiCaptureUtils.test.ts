import { describe, expect, it } from "vitest";
import type { CapturePreview } from "@/api/ai";
import {
  buildConfirmPayload,
  formatRecordingDuration,
  getCaptureAudioUrl,
  previewToDrafts,
  validateProviderForm,
} from "./aiCaptureUtils";

const samplePreview: CapturePreview = {
  intent: "create",
  summary: "识别出 2 条事项",
  items: [
    {
      temp_id: "t1",
      type: "task",
      status: "unscheduled",
      title: "去医院洗牙",
      description: "记得带医保卡",
      priority: 2,
      project_id: "11111111-1111-1111-1111-111111111111",
      assignee_id: null,
      visibility_hint: "private",
      project_downgraded: true,
      time_precision: "fuzzy",
      fuzzy_time_label: "下周抽空",
      start_at: null,
      due_at: null,
      waiting_for: "",
      subtasks: ["挂口腔科号", "带医保卡"],
      tags: ["健康", "个人"],
      ai_meta: { suggested_due_at: "2026-12-10T18:00:00+08:00" },
    },
    {
      temp_id: "t2",
      type: "followup",
      status: "waiting",
      title: "等老王发文档",
      description: "",
      priority: 1,
      project_id: "11111111-1111-1111-1111-111111111111",
      assignee_id: null,
      visibility_hint: "private",
      project_downgraded: false,
      time_precision: "exact",
      fuzzy_time_label: "",
      start_at: null,
      due_at: "2026-12-05T10:00:00.000Z",
      waiting_for: "老王",
      subtasks: [],
      tags: ["工作"],
      ai_meta: {},
    },
  ],
};

describe("aiCaptureUtils", () => {
  it("converts preview to editable drafts and builds confirm payload respecting fuzzy time invariant", () => {
    const drafts = previewToDrafts(samplePreview);
    expect(drafts).toHaveLength(2);
    expect(drafts[0]?.projectDowngraded).toBe(true);
    expect(drafts[0]?.subtasksText).toBe("挂口腔科号\n带医保卡");

    // Deselect second item and verify first item keeps fuzzy time with null due_at
    drafts[1]!.selected = false;
    drafts[0]!.dueAtInput = "2026-12-12T18:00"; // Should be ignored while timePrecision === 'fuzzy'
    drafts[0]!.tagsText = "健康，健康, 个人 ";

    const payload = buildConfirmPayload(drafts);
    expect(payload.items).toHaveLength(1);
    const first = payload.items[0]!;
    expect(first.title).toBe("去医院洗牙");
    expect(first.time_precision).toBe("fuzzy");
    expect(first.fuzzy_time_label).toBe("下周抽空");
    expect(first.due_at).toBeNull();
    expect(first.start_at).toBeNull();
    expect(first.subtasks).toEqual(["挂口腔科号", "带医保卡"]);
    expect(first.tags).toEqual(["健康", "个人"]);
  });

  it("validates provider form URL and model", () => {
    expect(validateProviderForm({ baseUrl: "", model: "gpt-4o" })).toBeTruthy();
    expect(validateProviderForm({ baseUrl: "ftp://bad", model: "gpt-4o" })).toBeTruthy();
    expect(validateProviderForm({ baseUrl: "https://api.openai.com/v1", model: "  " })).toBeTruthy();
    expect(validateProviderForm({ baseUrl: "http://localhost:11434/v1", model: "qwen2.5" })).toBeNull();
  });

  it("formats recording durations and audio URLs cleanly", () => {
    expect(formatRecordingDuration(0)).toBe("00:00");
    expect(formatRecordingDuration(65)).toBe("01:05");
    expect(getCaptureAudioUrl("abc-123")).toBe("/api/v1/captures/abc-123/audio");
  });
});
