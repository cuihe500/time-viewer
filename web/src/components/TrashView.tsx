import { type MutableRefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CaptureIcon, CaptureModes } from "./CaptureModes";
import type { Note, Task, TrashKind } from "../types/timeviewer";
import { formatRelativeTimestamp } from "../utils/dateUtils";
import { getNoteDisplayTitle } from "../utils/markdownNote";
import { formatTrashRetentionCountdown } from "../utils/trashRetention";
import { useSaveAttempt } from "../utils/useSaveAttempt";
import type { TrashViewSnapshot } from "../utils/workspaceViewState";

interface TrashViewProps {
  items: Task[];
  noteItems?: Note[];
  todayDate: string;
  initialSnapshot?: TrashViewSnapshot;
  snapshotGetterRef?: MutableRefObject<(() => TrashViewSnapshot) | null>;
  onRestore: (task: Task) => Promise<boolean>;
  onPurge: (taskId: string) => Promise<boolean>;
  onRestoreNote?: (note: Note) => Promise<boolean>;
  onPurgeNote?: (noteId: string) => Promise<boolean>;
  onEmptyTrash: (kind: TrashKind) => Promise<boolean>;
}

type TrashConfirmAction =
  | { kind: "purge"; task: Task }
  | { kind: "purgeNote"; note: Note }
  | { kind: "empty"; category: TrashKind; count: number }
  | { kind: "restore"; task: Task }
  | { kind: "restoreNote"; note: Note };

export function TrashView({
  items,
  noteItems = [],
  todayDate,
  initialSnapshot,
  snapshotGetterRef,
  onRestore,
  onPurge,
  onRestoreNote,
  onPurgeNote,
  onEmptyTrash,
}: TrashViewProps) {
  const scrollBodyRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [category, setCategory] = useState<TrashKind>(
    initialSnapshot?.category ?? (items.length || !noteItems.length ? "task" : "note"),
  );
  const isNote = category === "note";
  const kindLabel = isNote ? "便签" : "任务";
  const [action, setAction] = useState<TrashConfirmAction | null>(null);
  const [failed, setFailed] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const { pending, saving, save } = useSaveAttempt();

  useEffect(() => {
    if (!snapshotGetterRef) return;
    snapshotGetterRef.current = () => ({
      category,
      scrollTop: scrollBodyRef.current?.scrollTop ?? 0,
    });
    return () => {
      snapshotGetterRef.current = null;
    };
  }, [snapshotGetterRef, category]);

  useLayoutEffect(() => {
    if (!initialSnapshot || initialSnapshot.scrollTop <= 0 || !scrollBodyRef.current) return;
    scrollBodyRef.current.scrollTop = initialSnapshot.scrollTop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  function openConfirm(next: TrashConfirmAction) {
    if (pending.current) return;
    setAction(next);
    setFailed(false);
    dialogRef.current?.showModal();
  }

  const entries = useMemo(() => {
    const rows = isNote
      ? noteItems.map((note) => ({
          id: note.id,
          title: getNoteDisplayTitle(note),
          deletedAt: note.deletedAt ?? note.updatedAt,
          restore: { kind: "restoreNote", note } as const,
          purge: { kind: "purgeNote", note } as const,
        }))
      : items.map((task) => ({
          id: task.id,
          title: task.title,
          deletedAt: task.deletedAt ?? task.updatedAt,
          restore: { kind: "restore", task } as const,
          purge: { kind: "purge", task } as const,
        }));
    return rows.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  }, [items, noteItems, isNote]);

  const dialogTitle =
    action?.kind === "empty"
      ? action.category === "task"
        ? "清空已删除的任务？"
        : "清空已删除的便签？"
      : action?.kind === "restore"
        ? "恢复任务？"
        : action?.kind === "restoreNote"
          ? "恢复便签？"
          : action?.kind === "purgeNote"
            ? "彻底删除便签？"
            : "彻底删除任务？";

  const dialogDesc =
    action?.kind === "empty"
      ? `将永久删除 ${action.count} ${action.category === "task" ? "项任务，回收站中的便签" : "条便签，回收站中的任务"}不受影响。此操作无法撤销。`
      : action?.kind === "restore"
        ? `将恢复「${action.task.title}」到原来的任务列表与日程安排。`
        : action?.kind === "restoreNote"
          ? `将恢复便签「${getNoteDisplayTitle(action.note)}」到便签列表。`
          : action?.kind === "purgeNote"
            ? `将永久删除便签「${getNoteDisplayTitle(action.note)}」。此操作无法撤销。`
            : `将永久删除「${action?.task.title ?? ""}」。此操作无法撤销。`;

  const errorText =
    action?.kind === "restore" || action?.kind === "restoreNote"
      ? "恢复未完成，请重试或取消。"
      : "删除未完成，请重试或取消。";

  const confirmLabel =
    action?.kind === "empty"
      ? "确认清空"
      : action?.kind === "restore" || action?.kind === "restoreNote"
        ? "确认恢复"
        : "确认彻底删除";

  return (
    <main className="dw-module dw-trash" aria-label="回收站">
      <div className="dw-module-body win-scroll" ref={scrollBodyRef}>
        <div className="dw-trash-inner">
          <div className="dw-trash-heading">
            <h2 className="dw-module-title">回收站</h2>
            <span>删除后保留 30 天，到期自动清除</span>
          </div>
          <div className="dw-trash-nav">
            <CaptureModes value={category} counts={[items.length, noteItems.length]} change={setCategory} />
            <button
              type="button"
              className="dw-btn-danger-outline"
              disabled={saving || !entries.length}
              onClick={() => openConfirm({ kind: "empty", category, count: entries.length })}
            >
              <CaptureIcon name="trash" size={14} />
              清空已删{kindLabel}
            </button>
          </div>
          {!entries.length ? (
            <div className="dw-empty-state">暂无已删除的{kindLabel}</div>
          ) : (
            <div className="dw-list-stack">
              <div className="dw-trash-labels">
                <span>{kindLabel}名称</span>
                <span>删除时间</span>
                <span>剩余时间</span>
                <span>操作</span>
              </div>
              {entries.map((entry) => {
                const countdown = formatTrashRetentionCountdown(entry.deletedAt, nowMs);
                return (
                  <div key={entry.id} className="dw-task-row">
                    <div className="dw-trash-name">
                      <CaptureIcon name={category} size={17} />
                      <span title={entry.title}>{entry.title}</span>
                    </div>
                    <span className="deleted tabular-nums">{formatRelativeTimestamp(entry.deletedAt, todayDate)}</span>
                    <span className={`dw-trash-countdown is-${countdown.tone} tabular-nums`} title={countdown.label}>
                      {countdown.label.replace("后彻底删除", "")}
                    </span>
                    <div className="dw-trash-actions">
                      <button
                        type="button"
                        className="dw-btn-ghost dw-btn-sm"
                        disabled={saving}
                        aria-label={`恢复${kindLabel}「${entry.title}」`}
                        onClick={() => openConfirm(entry.restore)}
                      >
                        恢复
                      </button>
                      <button
                        type="button"
                        className="dw-btn-danger-outline dw-btn-sm"
                        disabled={saving}
                        aria-label={`彻底删除${kindLabel}「${entry.title}」`}
                        onClick={() => openConfirm(entry.purge)}
                      >
                        彻底删除
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
      <dialog
        ref={dialogRef}
        className="dw-modal"
        aria-labelledby="dw-trash-confirm-title"
        aria-describedby="dw-trash-confirm-description"
        onKeyDown={(e) => {
          if (e.key === "Escape") e.stopPropagation();
        }}
        onCancel={(e) => {
          if (pending.current) e.preventDefault();
        }}
        onClose={() => {
          if (pending.current) return;
          setFailed(false);
        }}
      >
        <div className="dw-modal-header">
          <span className="dw-modal-title" id="dw-trash-confirm-title">
            {dialogTitle}
          </span>
        </div>
        <div className="dw-modal-form">
          <p id="dw-trash-confirm-description" style={{ margin: 0, overflowWrap: "anywhere" }}>
            {dialogDesc}
          </p>
          {failed && (
            <p role="alert" style={{ margin: 0, color: "var(--w-rose-text)" }}>
              {errorText}
            </p>
          )}
          <div className="dw-modal-footer">
            <button
              type="button"
              className="dw-btn-ghost"
              autoFocus
              disabled={saving}
              onClick={() => dialogRef.current?.close()}
            >
              取消
            </button>
            <button
              type="button"
              className={
                action?.kind === "restore" || action?.kind === "restoreNote"
                  ? "dw-btn-primary"
                  : "dw-btn-danger-outline"
              }
              disabled={saving || !action}
              onClick={async () => {
                if (!action || pending.current) return;
                setFailed(false);
                const ok = await save(async () => {
                  if (action.kind === "empty") return onEmptyTrash(action.category);
                  if (action.kind === "restore") return onRestore(action.task);
                  if (action.kind === "restoreNote") return onRestoreNote ? onRestoreNote(action.note) : false;
                  if (action.kind === "purgeNote") return onPurgeNote ? onPurgeNote(action.note.id) : false;
                  return onPurge(action.task.id);
                });
                if (ok) {
                  dialogRef.current?.close();
                } else {
                  setFailed(true);
                }
              }}
            >
              {confirmLabel}
            </button>
          </div>
        </div>
      </dialog>
    </main>
  );
}
