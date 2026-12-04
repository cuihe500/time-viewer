import { ClipboardPaste, ImagePlus, Loader2, Sparkles, Trash2 } from "lucide-react";
import { type DragEvent, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const ALLOWED_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_BYTES = 15 * 1024 * 1024;

export function ImageCapturePanel({
  visionReady,
  isSubmitting,
  onOpenSettings,
  onSubmitImage,
  onError,
}: {
  visionReady: boolean;
  isSubmitting: boolean;
  onOpenSettings: () => void;
  onSubmitImage: (payload: { file: File; hint: string }) => void;
  onError: (msg: string | null) => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [hint, setHint] = useState("");
  const [dragging, setDragging] = useState(false);

  const acceptFile = (candidate: File | null) => {
    if (!candidate) return;
    if (!ALLOWED_TYPES.has(candidate.type) && !/\.(png|jpe?g|webp)$/i.test(candidate.name)) {
      onError("仅支持 PNG、JPEG、WebP 格式图片");
      return;
    }
    if (candidate.size > MAX_BYTES) {
      onError("图片文件不能超过 15MB");
      return;
    }
    onError(null);
    setFile(candidate);
  };

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  // Listen for Cmd+V / Ctrl+V clipboard screenshot paste while panel is mounted.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const it of Array.from(items)) {
        if (it.type.startsWith("image/")) {
          const blob = it.getAsFile();
          if (blob) {
            const ext = it.type === "image/jpeg" ? "jpg" : it.type === "image/webp" ? "webp" : "png";
            acceptFile(new File([blob], `clipboard-${Date.now()}.${ext}`, { type: it.type }));
            e.preventDefault();
            return;
          }
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const dropped = e.dataTransfer.files?.[0] ?? null;
    acceptFile(dropped);
  };

  return (
    <div className="space-y-3">
      {!visionReady && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-2.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
          <span>尚未配置多模态视觉模型（VLM）或 LLM，请先前往模型配置。</span>
          <Button size="sm" variant="subtle" onClick={onOpenSettings}>
            配置 VLM
          </Button>
        </div>
      )}

      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          acceptFile(e.target.files?.[0] ?? null);
          e.target.value = "";
        }}
      />

      {!file ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          onClick={() => inputRef.current?.click()}
          className={cn(
            "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-6 py-8 text-center transition-colors",
            dragging
              ? "border-[var(--tv-primary)] bg-[var(--tv-primary-soft)]/40"
              : "border-[var(--tv-border)] bg-[var(--tv-bg)] hover:border-[var(--tv-primary)]/60",
          )}
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]">
            <ImagePlus className="h-5 w-5" />
          </span>
          <p className="text-sm font-medium text-[var(--tv-text)]">
            点击上传、拖拽图片，或直接 ⌘V / Ctrl+V 粘贴截图
          </p>
          <p className="flex items-center gap-1 text-[11px] text-[var(--tv-text-subtle)]">
            <ClipboardPaste className="h-3.5 w-3.5" />
            支持聊天记录截图、车票/酒店订单、活动海报或手写便签（PNG / JPEG / WebP ≤ 15MB）
          </p>
        </div>
      ) : (
        <div className="rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3">
          <div className="flex items-start gap-3">
            {previewUrl && (
              <img
                src={previewUrl}
                alt="待识图预览"
                className="h-28 w-40 shrink-0 rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface)] object-contain"
              />
            )}
            <div className="min-w-0 flex-1 space-y-1.5">
              <p className="truncate text-xs font-medium text-[var(--tv-text)]">{file.name}</p>
              <p className="text-[11px] text-[var(--tv-text-subtle)]">
                {(file.size / 1024).toFixed(1)} KB · {file.type || "image"}
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  type="button"
                  size="sm"
                  variant="subtle"
                  onClick={() => inputRef.current?.click()}
                  disabled={isSubmitting}
                >
                  更换图片
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setFile(null)}
                  disabled={isSubmitting}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  移除
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <input
          type="text"
          value={hint}
          onChange={(e) => setHint(e.target.value)}
          placeholder="可选补充说明（如：这是杭州旅行的高铁票，归到共同项目）"
          className="min-w-0 flex-1 rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3 py-2 text-xs outline-none focus:border-[var(--tv-primary)]"
          disabled={isSubmitting}
        />
        <Button
          type="button"
          size="sm"
          disabled={!file || isSubmitting}
          onClick={() => {
            if (file) onSubmitImage({ file, hint });
          }}
        >
          {isSubmitting ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              VLM 识图拆解中...
            </>
          ) : (
            <>
              <Sparkles className="h-3.5 w-3.5" />
              开始识图拆解
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
