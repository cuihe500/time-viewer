import { Loader2, Mic, Sparkles, Square, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatRecordingDuration } from "@/lib/aiCaptureUtils";

export function VoiceCapturePanel({
  sttConfigured,
  isSubmitting,
  onOpenSettings,
  onSubmitVoice,
  onError,
}: {
  sttConfigured: boolean;
  isSubmitting: boolean;
  onOpenSettings: () => void;
  onSubmitVoice: (payload: { blob: Blob; filename: string; hint: string }) => void;
  onError: (message: string | null) => void;
}) {
  const [voiceHint, setVoiceHint] = useState("");
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<{ blob: Blob; name: string } | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.stop();
      }
    };
  }, []);

  const handleStartRecording = async () => {
    onError(null);
    if (!navigator.mediaDevices || typeof MediaRecorder === "undefined") {
      onError("当前浏览器不支持直接录音，请使用下方「上传语音文件」");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "";
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        setRecordedBlob({ blob, name: "recording.webm" });
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setRecordedBlob(null);
      setRecordSeconds(0);
      timerRef.current = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    } catch {
      onError("无法访问麦克风，请检查浏览器权限或改用上传音频文件");
    }
  };

  const handleStopRecording = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
    setRecording(false);
  };

  const handleSubmit = () => {
    if (!recordedBlob) {
      onError("请先录音或选择一个语音文件");
      return;
    }
    onSubmitVoice({
      blob: recordedBlob.blob,
      filename: recordedBlob.name,
      hint: voiceHint,
    });
  };

  return (
    <div className="space-y-3 rounded-2xl border border-[var(--tv-border)] bg-[var(--tv-bg)] p-4">
      {!sttConfigured && (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <span>语音转写需要先配置 STT 服务（Whisper / Groq / Faster-Whisper）</span>
          <Button size="sm" variant="ghost" onClick={onOpenSettings}>
            去配置
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {!recording ? (
          <Button type="button" size="sm" onClick={handleStartRecording}>
            <Mic className="h-3.5 w-3.5" />
            开始录音
          </Button>
        ) : (
          <Button type="button" variant="danger" size="sm" onClick={handleStopRecording}>
            <Square className="h-3.5 w-3.5" />
            停止录音 · {formatRecordingDuration(recordSeconds)}
          </Button>
        )}

        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3 py-1.5 text-xs font-medium text-[var(--tv-text-muted)] hover:border-[var(--tv-primary)] hover:text-[var(--tv-text)]">
          <Upload className="h-3.5 w-3.5" />
          上传语音文件
          <input
            type="file"
            accept="audio/*,.webm,.mp3,.wav,.m4a,.ogg,.flac"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                setRecordedBlob({ blob: file, name: file.name });
                onError(null);
              }
            }}
          />
        </label>

        {recordedBlob && (
          <span className="text-xs text-emerald-700 dark:text-emerald-300">
            已就绪：{recordedBlob.name}（{Math.max(1, Math.round(recordedBlob.blob.size / 1024))} KB）
          </span>
        )}
      </div>

      <input
        type="text"
        value={voiceHint}
        onChange={(e) => setVoiceHint(e.target.value)}
        placeholder="可选补充说明（例如：这是关于杭州旅行的讨论）"
        className="w-full rounded-[var(--tv-radius-control)] border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3 py-2 text-xs outline-none focus:border-[var(--tv-primary)]"
        maxLength={500}
      />

      <div className="flex justify-end">
        <Button
          type="button"
          size="sm"
          onClick={handleSubmit}
          disabled={isSubmitting || recording || !recordedBlob}
        >
          {isSubmitting ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              转写并拆解中...
            </>
          ) : (
            <>
              <Sparkles className="h-3.5 w-3.5" />
              转写并生成预览
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
