import { MapPin, Plus, Tag, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { ItemDetail, TimePrecision, UpdateItemRequest } from "@/api/items";
import {
  TIME_PRECISION_LABELS,
  fromLocalDateTimeInputValue,
  toLocalDateTimeInputValue,
} from "@/lib/itemUtils";

export function ItemDetailScheduleAndTags({
  item,
  onPatch,
}: {
  item: ItemDetail;
  onPatch: (payload: UpdateItemRequest) => void;
}) {
  const [fuzzyLabel, setFuzzyLabel] = useState(item.fuzzy_time_label);
  const [location, setLocation] = useState(
    typeof item.ai_meta.location === "string" ? item.ai_meta.location : "",
  );
  const [startLocal, setStartLocal] = useState(toLocalDateTimeInputValue(item.start_at));
  const [dueLocal, setDueLocal] = useState(toLocalDateTimeInputValue(item.due_at));
  const [tagInput, setTagInput] = useState("");
  const [dateError, setDateError] = useState("");

  useEffect(() => {
    setFuzzyLabel(item.fuzzy_time_label);
    setLocation(typeof item.ai_meta.location === "string" ? item.ai_meta.location : "");
    setStartLocal(toLocalDateTimeInputValue(item.start_at));
    setDueLocal(toLocalDateTimeInputValue(item.due_at));
    setDateError("");
  }, [item.id, item.fuzzy_time_label, item.ai_meta.location, item.start_at, item.due_at]);

  const commitDates = (nextStartRaw: string, nextDueRaw: string) => {
    setDateError("");
    const startAt = fromLocalDateTimeInputValue(nextStartRaw);
    const dueAt = fromLocalDateTimeInputValue(nextDueRaw);
    if (startAt && dueAt && new Date(startAt).getTime() > new Date(dueAt).getTime()) {
      setDateError("开始时间不能晚于截止时间");
      return;
    }
    onPatch({
      start_at: startAt,
      due_at: dueAt,
      time_precision:
        startAt || dueAt
          ? item.time_precision === "date_only"
            ? "date_only"
            : "exact"
          : item.fuzzy_time_label
            ? "fuzzy"
            : "none",
    });
  };

  const handleAddTag = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = tagInput.trim();
    if (!trimmed || item.tags.includes(trimmed)) {
      setTagInput("");
      return;
    }
    onPatch({ tags: [...item.tags, trimmed] });
    setTagInput("");
  };

  return (
    <div className="space-y-4">
      {/* 时间排期区块 */}
      <div className="space-y-2.5 rounded-2xl border border-[var(--tv-border)]/80 bg-[var(--tv-bg)]/50 p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-[var(--tv-text-muted)]">时间排期</span>
          <select
            value={item.time_precision}
            onChange={(e) => {
              const next = e.target.value as TimePrecision;
              if (next === "none") {
                onPatch({ time_precision: "none", start_at: null, due_at: null, fuzzy_time_label: "" });
              } else if (next === "fuzzy") {
                onPatch({
                  time_precision: "fuzzy",
                  start_at: null,
                  due_at: null,
                  fuzzy_time_label: fuzzyLabel.trim() || "弹性排期",
                });
              } else {
                onPatch({ time_precision: next });
              }
            }}
            className="h-7 rounded-lg border border-[var(--tv-border)] bg-[var(--tv-surface)] px-2 text-xs text-[var(--tv-text)] focus:border-[var(--tv-primary)] focus:outline-none"
          >
            {(["exact", "date_only", "fuzzy", "none"] as const).map((p) => (
              <option key={p} value={p}>
                {TIME_PRECISION_LABELS[p]}
              </option>
            ))}
          </select>
        </div>

        {item.time_precision === "fuzzy" ? (
          <input
            type="text"
            value={fuzzyLabel}
            onChange={(e) => setFuzzyLabel(e.target.value)}
            onBlur={() => {
              if (fuzzyLabel.trim() !== item.fuzzy_time_label) {
                onPatch({ fuzzy_time_label: fuzzyLabel.trim() });
              }
            }}
            placeholder="例如：下周弹性、本月底抽空"
            maxLength={80}
            className="h-9 w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3 text-xs text-[var(--tv-text)] focus:border-[var(--tv-primary)] focus:outline-none"
          />
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="space-y-1 text-[11px] text-[var(--tv-text-subtle)]">
              <span>开始时间</span>
              <input
                type="datetime-local"
                value={startLocal}
                onChange={(e) => {
                  setStartLocal(e.target.value);
                  commitDates(e.target.value, dueLocal);
                }}
                className="h-8 w-full rounded-lg border border-[var(--tv-border)] bg-[var(--tv-surface)] px-2 text-xs text-[var(--tv-text)] focus:border-[var(--tv-primary)] focus:outline-none"
              />
            </label>
            <label className="space-y-1 text-[11px] text-[var(--tv-text-subtle)]">
              <span>截止 / 结束时间</span>
              <input
                type="datetime-local"
                value={dueLocal}
                onChange={(e) => {
                  setDueLocal(e.target.value);
                  commitDates(startLocal, e.target.value);
                }}
                className="h-8 w-full rounded-lg border border-[var(--tv-border)] bg-[var(--tv-surface)] px-2 text-xs text-[var(--tv-text)] focus:border-[var(--tv-primary)] focus:outline-none"
              />
            </label>
          </div>
        )}
        {dateError && <p className="text-xs text-rose-600">{dateError}</p>}
      </div>

      {/* 进度与地点 */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-xs text-[var(--tv-text-muted)]">
          <div className="flex items-center justify-between">
            <span>完成进度</span>
            <span className="font-medium text-[var(--tv-text)]">{item.progress}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={10}
            value={item.progress}
            onChange={(e) => onPatch({ progress: Number(e.target.value) })}
            className="h-2 w-full cursor-pointer accent-[var(--tv-primary)]"
          />
        </label>

        <label className="space-y-1 text-xs text-[var(--tv-text-muted)]">
          <span className="inline-flex items-center gap-1">
            <MapPin className="h-3 w-3" />
            地点 / 会议链接
          </span>
          <input
            type="text"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            onBlur={() => {
              const current = typeof item.ai_meta.location === "string" ? item.ai_meta.location : "";
              if (location.trim() !== current) {
                onPatch({ ai_meta: { ...item.ai_meta, location: location.trim() } });
              }
            }}
            placeholder="例如：西湖边、腾讯会议..."
            className="h-9 w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 text-xs text-[var(--tv-text)] placeholder:text-[var(--tv-text-subtle)] focus:border-[var(--tv-primary)] focus:outline-none"
          />
        </label>
      </div>

      {/* 标签 */}
      <div className="space-y-2">
        <span className="inline-flex items-center gap-1 text-xs text-[var(--tv-text-muted)]">
          <Tag className="h-3 w-3" />
          场景标签
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {item.tags.map((tag) => (
            <span
              key={tag}
              className="inline-flex items-center gap-1 rounded-full bg-[var(--tv-surface-subtle)] px-2.5 py-0.5 text-xs text-[var(--tv-text)]"
            >
              #{tag}
              <button
                type="button"
                onClick={() => onPatch({ tags: item.tags.filter((t) => t !== tag) })}
                className="cursor-pointer text-[var(--tv-text-subtle)] hover:text-rose-600"
                aria-label={`移除标签 ${tag}`}
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
          <form onSubmit={handleAddTag} className="inline-flex items-center gap-1">
            <input
              type="text"
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              placeholder="+ 添加标签"
              maxLength={32}
              className="h-7 w-24 rounded-full border border-dashed border-[var(--tv-border)] bg-transparent px-2.5 text-xs text-[var(--tv-text)] placeholder:text-[var(--tv-text-subtle)] focus:w-32 focus:border-[var(--tv-primary)] focus:outline-none"
            />
            {tagInput.trim() && (
              <button
                type="submit"
                className="cursor-pointer rounded-full bg-[var(--tv-primary-soft)] p-1 text-[var(--tv-primary)]"
                aria-label="确认添加标签"
              >
                <Plus className="h-3 w-3" />
              </button>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
