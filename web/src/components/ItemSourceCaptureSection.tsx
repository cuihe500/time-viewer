import { ChevronDown, ChevronRight, Image as ImageIcon, Lock, Mic, Sparkles } from "lucide-react";
import { useState } from "react";
import type { SourceCapture } from "@/api/ai";
import { getCaptureAudioUrl, getCaptureImageUrl } from "@/lib/aiCaptureUtils";

export function ItemSourceCaptureSection({
  captureId,
  sourceCapture,
}: {
  captureId: string | null;
  sourceCapture: SourceCapture | null | undefined;
}) {
  const [expanded, setExpanded] = useState(false);

  if (!captureId && !sourceCapture) {
    return null;
  }

  // Shared item created via AI by another member: never leak creator's private capture text/audio
  if (!sourceCapture) {
    return (
      <div className="flex items-center gap-2 rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3.5 py-2.5 text-xs text-[var(--tv-text-subtle)]">
        <Lock className="h-3.5 w-3.5 shrink-0" />
        <span>由协作者通过 AI 拆解录入，原始语音或聊天文本仅录入者本人可见。</span>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)]">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-medium text-[var(--tv-text)]"
      >
        <span className="inline-flex items-center gap-2">
          {sourceCapture.input_type === "voice" ? (
            <Mic className="h-3.5 w-3.5 text-[var(--tv-primary)]" />
          ) : sourceCapture.input_type === "image" ? (
            <ImageIcon className="h-3.5 w-3.5 text-[var(--tv-primary)]" />
          ) : (
            <Sparkles className="h-3.5 w-3.5 text-[var(--tv-primary)]" />
          )}
          原始录入溯源（仅自己可见）
        </span>
        <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--tv-text-subtle)]">
          {new Date(sourceCapture.created_at).toLocaleString("zh-CN", {
            month: "numeric",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          })}
          {expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </span>
      </button>

      {expanded && (
        <div className="space-y-2.5 border-t border-[var(--tv-border)] px-3.5 py-3 text-xs">
          {sourceCapture.transcript_text && (
            <div>
              <p className="mb-1 text-[11px] font-medium text-[var(--tv-text-subtle)]">语音转写文本</p>
              <p className="whitespace-pre-wrap rounded-xl bg-[var(--tv-surface)] p-2.5 leading-relaxed text-[var(--tv-text-muted)]">
                {sourceCapture.transcript_text}
              </p>
            </div>
          )}

          {sourceCapture.raw_text && (
            <div>
              <p className="mb-1 text-[11px] font-medium text-[var(--tv-text-subtle)]">
                {sourceCapture.input_type === "voice" || sourceCapture.input_type === "image"
                  ? "补充说明"
                  : "原始输入文本"}
              </p>
              <p className="whitespace-pre-wrap rounded-xl bg-[var(--tv-surface)] p-2.5 leading-relaxed text-[var(--tv-text-muted)]">
                {sourceCapture.raw_text}
              </p>
            </div>
          )}

          {sourceCapture.has_image && (
            <div>
              <p className="mb-1 text-[11px] font-medium text-[var(--tv-text-subtle)]">
                原始截图附件（点击查看大图）
              </p>
              <a
                href={getCaptureImageUrl(sourceCapture.id)}
                target="_blank"
                rel="noreferrer"
                className="block overflow-hidden rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface)]"
              >
                <img
                  src={getCaptureImageUrl(sourceCapture.id)}
                  alt="原始识图截图"
                  className="max-h-56 w-full object-contain"
                />
              </a>
            </div>
          )}

          {sourceCapture.has_audio && (
            <div>
              <p className="mb-1 text-[11px] font-medium text-[var(--tv-text-subtle)]">原始语音回放</p>
              <audio
                controls
                preload="none"
                src={getCaptureAudioUrl(sourceCapture.id)}
                className="h-8 w-full"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
