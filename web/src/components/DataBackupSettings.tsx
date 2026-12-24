import { useEffect, useRef, useState } from "react";
import {
  cancelWorkspaceRestore,
  exportWorkspaceBackup,
  previewWorkspaceBackupFile,
  restoreWorkspaceBackup,
  type WorkspaceBackupPreview,
} from "../api/client";

const backupTime = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  dateStyle: "medium",
  timeStyle: "short",
});

export function DataBackupSettings({ restoreBlocked }: { restoreBlocked: boolean }) {
  const mounted = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const restoreButton = useRef<HTMLButtonElement>(null);
  const [preview, setPreview] = useState<WorkspaceBackupPreview | null>(null);
  const [busy, setBusy] = useState<"export" | "preview" | "restore" | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ text: string; detail: string } | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!preview) return;
    dialog.current?.showModal();
    return () => {
      void cancelWorkspaceRestore(preview.token).catch(() => {});
      if (mounted.current) restoreButton.current?.focus();
    };
  }, [preview]);

  async function handleFileSelected(file: File | undefined) {
    if (!file) return;
    setBusy("preview");
    setError("");
    try {
      const next = await previewWorkspaceBackupFile(file);
      if (mounted.current) setPreview(next);
      else await cancelWorkspaceRestore(next.token);
    } catch (e) {
      setError(`无法打开备份：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function exportBackup() {
    setBusy("export");
    setError("");
    try {
      const fileName = await exportWorkspaceBackup();
      setResult({ text: "工作区备份已开始下载", detail: fileName });
    } catch (e) {
      setError(`导出失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  }

  async function confirmRestore() {
    if (!preview || busy || restoreBlocked) return;
    dialog.current?.setAttribute("closedby", "none");
    setBusy("restore");
    setError("");
    try {
      await restoreWorkspaceBackup(preview.token);
      setResult({
        text: "已从备份恢复当前账号的工作区数据",
        detail: preview.fileName,
      });
    } catch (e) {
      setError(`恢复失败，当前数据未替换：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      dialog.current?.close();
      setPreview(null);
      setBusy(null);
    }
  }

  return (
    <div className="dw-settings-card">
      <div id="dw-settings-heading-data" className="dw-settings-card-title">
        数据备份与恢复
      </div>
      <div className="dw-settings-row">
        <div>
          <div className="dw-settings-row-title">导出工作区数据</div>
          <div className="dw-settings-row-sub">
            导出当前账号的全部任务、子任务、排期、标签、笔记与分组、草稿、重复规则、完成历史、番茄记录与回收站为 .tv-backup 文件（不含登录凭据，请妥善保管）。
          </div>
        </div>
        <button
          type="button"
          className="dw-btn-ghost"
          disabled={busy !== null}
          onClick={() => void exportBackup()}
        >
          {busy === "export" ? "正在导出…" : "导出备份"}
        </button>
      </div>
      <div className="dw-settings-row">
        <div>
          <div className="dw-settings-row-title">从备份恢复（兼容 Dayweave 备份）</div>
          <div id="dw-data-restore-help" className="dw-settings-row-sub">
            {restoreBlocked
              ? "请先完成或关闭未保存的编辑，再恢复备份。"
              : "支持导入 Time Viewer (.tv-backup) 与 Dayweave (.dayweave-backup) 备份文件；确认后会替换当前账号的工作区数据，不影响其他成员。"}
          </div>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept=".tv-backup,.dayweave-backup,.json"
          style={{ display: "none" }}
          onChange={(e) => void handleFileSelected(e.target.files?.[0])}
        />
        <button
          ref={restoreButton}
          type="button"
          className="dw-btn-ghost"
          aria-describedby="dw-data-restore-help"
          disabled={busy !== null || restoreBlocked}
          onClick={() => fileInputRef.current?.click()}
        >
          {busy === "preview" ? "正在校验…" : "选择备份文件"}
        </button>
      </div>
      {error && (
        <div
          className="dw-settings-row"
          role="alert"
          style={{ color: "var(--w-rose-text)", overflowWrap: "anywhere" }}
        >
          {error}
        </div>
      )}
      {result && (
        <div className="dw-settings-row">
          <div role="status" style={{ minWidth: 0, overflowWrap: "anywhere" }}>
            <div className="dw-settings-row-title">{result.text}</div>
            <div className="dw-settings-row-sub">{result.detail}</div>
          </div>
        </div>
      )}
      {preview && (
        <dialog
          ref={dialog}
          className="dw-modal"
          aria-labelledby="dw-restore-backup-title"
          aria-describedby="dw-restore-backup-warning"
          aria-busy={busy === "restore"}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.stopPropagation();
            if (busy === "restore") e.preventDefault();
          }}
          onCancel={(e) => {
            if (busy === "restore") e.preventDefault();
          }}
          onClose={() => {
            if (busy === "restore") dialog.current?.showModal();
            else setPreview(null);
          }}
        >
          <div className="dw-modal-header">
            <span id="dw-restore-backup-title" className="dw-modal-title">
              从备份恢复？
            </span>
          </div>
          <div className="dw-modal-form">
            <p style={{ margin: 0, overflowWrap: "anywhere" }}>
              <strong>{preview.fileName}</strong>
              <br />
              {backupTime.format(new Date(preview.exportedAt))}（北京时间）
              <br />
              任务 {preview.tasks} 项 · 笔记 {preview.notes ?? 0} 条（{preview.noteGroups ?? 0} 个分组） · 回收站 {preview.trash} 项 · 草稿 {preview.drafts} 份 ·
              重复规则 {preview.recurringRules} 条
            </p>
            <p id="dw-restore-backup-warning" style={{ margin: 0 }}>
              此操作会<strong>替换</strong>
              当前账号下的任务、标签、笔记与分组、草稿、重复规则、历史、番茄记录和回收站，不会合并；建议先导出一份当前备份留底。
            </p>
            <div className="dw-modal-footer">
              <button
                type="button"
                className="dw-btn-ghost"
                disabled={busy === "restore"}
                onClick={() => dialog.current?.close()}
              >
                取消
              </button>
              <button
                type="button"
                className="dw-btn-danger-outline"
                disabled={busy === "restore" || restoreBlocked}
                onClick={() => void confirmRestore()}
              >
                {busy === "restore" ? "正在恢复…" : "确认替换工作区数据"}
              </button>
            </div>
          </div>
        </dialog>
      )}
    </div>
  );
}
