import type {
  CapturePreview,
  ConfirmCaptureItemInput,
  ConfirmCaptureRequest,
  PreviewItem,
} from "@/api/ai";
import type { ItemStatus, ItemType, TimePrecision } from "@/api/items";
import { fromLocalDateTimeInputValue, toLocalDateTimeInputValue } from "@/lib/itemUtils";

export interface PreviewDraftItem {
  tempId: string;
  selected: boolean;
  type: ItemType;
  status: ItemStatus;
  title: string;
  description: string;
  priority: number;
  projectId: string;
  assigneeId: string | null;
  visibilityHint: "private" | "shared_project";
  projectDowngraded: boolean;
  timePrecision: TimePrecision;
  fuzzyTimeLabel: string;
  startAtInput: string;
  dueAtInput: string;
  waitingFor: string;
  subtasksText: string;
  tagsText: string;
  aiMeta: Record<string, unknown>;
}

export function previewItemToDraft(item: PreviewItem): PreviewDraftItem {
  return {
    tempId: item.temp_id,
    selected: true,
    type: item.type,
    status: item.status,
    title: item.title,
    description: item.description,
    priority: item.priority,
    projectId: item.project_id,
    assigneeId: item.assignee_id ?? null,
    visibilityHint: item.visibility_hint,
    projectDowngraded: item.project_downgraded,
    timePrecision: item.time_precision,
    fuzzyTimeLabel: item.fuzzy_time_label,
    startAtInput: toLocalDateTimeInputValue(item.start_at),
    dueAtInput: toLocalDateTimeInputValue(item.due_at),
    waitingFor: item.waiting_for,
    subtasksText: item.subtasks.join("\n"),
    tagsText: item.tags.join(", "),
    aiMeta: item.ai_meta ?? {},
  };
}

export function previewToDrafts(preview: CapturePreview | null | undefined): PreviewDraftItem[] {
  if (!preview) return [];
  return preview.items.map(previewItemToDraft);
}

export function buildConfirmPayload(drafts: PreviewDraftItem[]): ConfirmCaptureRequest {
  const items: ConfirmCaptureItemInput[] = [];

  for (const draft of drafts) {
    if (!draft.selected) continue;
    const title = draft.title.trim();
    if (!title || !draft.projectId) continue;

    const isFuzzy = draft.timePrecision === "fuzzy";
    const isNone = draft.timePrecision === "none";

    const startAt = isFuzzy || isNone ? null : fromLocalDateTimeInputValue(draft.startAtInput);
    const dueAt = isFuzzy || isNone ? null : fromLocalDateTimeInputValue(draft.dueAtInput);
    const fuzzyTimeLabel = isFuzzy ? draft.fuzzyTimeLabel.trim() || "待排期" : "";

    let status: ItemStatus = draft.status;
    if (draft.type === "followup" && status === "todo") {
      status = "waiting";
    } else if (isFuzzy && status === "todo") {
      status = "unscheduled";
    }

    const subtasks = draft.subtasksText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
      .slice(0, 20);

    const tags = Array.from(
      new Set(
        draft.tagsText
          .split(/[,，\s]+/)
          .map((t) => t.trim())
          .filter((t) => t.length > 0),
      ),
    ).slice(0, 20);

    items.push({
      project_id: draft.projectId,
      assignee_id: draft.assigneeId,
      type: draft.type,
      status,
      priority: Math.max(0, Math.min(3, draft.priority)),
      title,
      description: draft.description.trim(),
      time_precision: draft.timePrecision,
      fuzzy_time_label: fuzzyTimeLabel,
      start_at: startAt,
      due_at: dueAt,
      waiting_for: draft.waitingFor.trim(),
      subtasks,
      tags,
      ai_meta: draft.aiMeta,
    });
  }

  return { items };
}

export function validateProviderForm(input: { baseUrl: string; model: string }): string | null {
  const url = input.baseUrl.trim();
  if (!url) return "请填写 API Base URL";
  if (!/^https?:\/\/.+/.test(url)) return "Base URL 必须以 http:// 或 https:// 开头";
  const model = input.model.trim();
  if (!model) return "请填写模型名称";
  return null;
}

export function formatRecordingDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function getCaptureAudioUrl(captureId: string): string {
  return `/api/v1/captures/${encodeURIComponent(captureId)}/audio`;
}

export function getCaptureImageUrl(captureId: string): string {
  return `/api/v1/captures/${encodeURIComponent(captureId)}/image`;
}

export interface AIProviderPreset {
  label: string;
  baseUrl: string;
  model: string;
}

export const LLM_PROVIDER_PRESETS: readonly AIProviderPreset[] = [
  { label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  {
    label: "Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-flash",
  },
  { label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  { label: "Ollama 本地", baseUrl: "http://127.0.0.1:11434/v1", model: "qwen2.5:14b" },
];

export const STT_PROVIDER_PRESETS: readonly AIProviderPreset[] = [
  { label: "OpenAI Whisper", baseUrl: "https://api.openai.com/v1", model: "whisper-1" },
  {
    label: "Groq Whisper",
    baseUrl: "https://api.groq.com/openai/v1",
    model: "whisper-large-v3-turbo",
  },
  {
    label: "Faster-Whisper 本地",
    baseUrl: "http://127.0.0.1:8000/v1",
    model: "Systran/faster-whisper-large-v3",
  },
];

export const VLM_PROVIDER_PRESETS: readonly AIProviderPreset[] = [
  { label: "OpenAI 4o-mini", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  {
    label: "Gemini 2.5 Flash",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-flash",
  },
  {
    label: "Qwen3-VL",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    model: "qwen-vl-max",
  },
  { label: "Ollama 本地视觉", baseUrl: "http://127.0.0.1:11434/v1", model: "qwen2.5vl:7b" },
];

export function detectClientTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai";
  } catch {
    return "Asia/Shanghai";
  }
}
