import { useEffect, useRef } from "react";
import { TAG_COLOR_CSS, type Tag } from "../types/timeviewer";
import type {
  ParsedQuickCapture,
  ParsedQuickNoteCapture,
  QuickAutocompleteItem,
  QuickCaptureMode,
} from "../utils/quickCapture";

interface QuickCaptureModePillProps {
  mode: QuickCaptureMode;
  compact?: boolean;
  onToggle: () => void;
}

export function QuickCaptureModePill({ mode, compact = false, onToggle }: QuickCaptureModePillProps) {
  const isNote = mode === "note";
  return (
    <button
      type="button"
      tabIndex={-1}
      className={`dw-qc-mode-pill${isNote ? " is-note" : " is-task"}${compact ? " is-compact" : ""}`}
      title={isNote ? "当前：记笔记（点击或按 Tab 切换为记任务）" : "当前：记任务（点击或按 Tab 切换为记笔记）"}
      aria-label={isNote ? "当前为记笔记，切换为记任务" : "当前为记任务，切换为记笔记"}
      onMouseDown={(e) => {
        e.preventDefault();
        onToggle();
      }}
    >
      {isNote ? (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 2.5h5.5l3 3V13a.8.8 0 0 1-.8.8H4a.8.8 0 0 1-.8-.8V3.3a.8.8 0 0 1 .8-.8z" />
          <path d="M9.5 2.5v3h3M5.6 8.6h4.8M5.6 11h3.2" />
        </svg>
      ) : (
        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" />
          <path d="M5.7 8.1 7.3 9.7 10.5 6.4" />
        </svg>
      )}
      <span>{isNote ? "笔记" : "任务"}</span>
    </button>
  );
}

interface QuickCaptureAutocompleteMenuProps {
  items: QuickAutocompleteItem[];
  activeIndex: number;
  mode: QuickCaptureMode;
  placement?: "bottom" | "top";
  compact?: boolean;
  onHover: (index: number) => void;
  onSelect: (item: QuickAutocompleteItem) => void;
}

export function QuickCaptureAutocompleteMenu({
  items,
  activeIndex,
  mode,
  placement = "bottom",
  compact = false,
  onHover,
  onSelect,
}: QuickCaptureAutocompleteMenuProps) {
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>(`[data-ac-idx="${activeIndex}"]`);
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  if (items.length === 0) return null;

  return (
    <div
      className={`dw-qc-ac-pop is-${placement}${compact ? " is-compact" : ""}`}
      role="listbox"
      aria-label={mode === "note" ? "选择便签分组" : "快录指令提示"}
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className="dw-qc-ac-head">
        <span>{mode === "note" ? "便签分组" : "快捷指令 / 标签"}</span>
        <span className="dw-qc-ac-head-kbd">↑↓ 选择 · Enter 补全</span>
      </div>
      <div ref={listRef} className="dw-qc-ac-list win-scroll">
        {items.map((item, idx) => {
          const isActive = idx === activeIndex;
          return (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={isActive}
              data-ac-idx={idx}
              className={`dw-qc-ac-item${isActive ? " is-active" : ""}`}
              onMouseEnter={() => onHover(idx)}
              onMouseDown={(e) => {
                e.preventDefault();
                onSelect(item);
              }}
            >
              <span className="dw-qc-ac-main">
                {item.dotColor ? (
                  <span className="dw-qc-ac-dot" style={{ background: item.dotColor }} />
                ) : item.badge ? (
                  <span className={`dw-qc-ac-badge is-${item.badgeTone ?? "neutral"}`}>{item.badge}</span>
                ) : null}
                <span className="dw-qc-ac-label">{item.label}</span>
              </span>
              <span className="dw-qc-ac-token font-mono">{item.token}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface QuickCaptureCompiledPreviewProps {
  mode: QuickCaptureMode;
  taskPreview: ParsedQuickCapture | null;
  notePreview: ParsedQuickNoteCapture | null;
  scheduleLabel?: string;
  noteDateLabel?: string;
  tag?: Tag | null;
  compact?: boolean;
}

export function QuickCaptureCompiledPreview({
  mode,
  taskPreview,
  notePreview,
  scheduleLabel,
  noteDateLabel,
  tag,
  compact = false,
}: QuickCaptureCompiledPreviewProps) {
  if (mode === "note") {
    if (!notePreview) return null;
    return (
      <div className={`dw-qc-compiled${compact ? " is-compact" : ""} is-note`} role="status" aria-live="polite">
        <span className={`dw-qc-compiled-title${!notePreview.hasContent ? " is-placeholder" : ""}`}>
          {notePreview.hasContent ? notePreview.displayTitle : "输入笔记内容…"}
        </span>
        <span className="dw-qc-compiled-chips">
          {noteDateLabel && <span className="dw-qc-chip is-accent font-mono tabular-nums">{noteDateLabel}</span>}
          <span className={`dw-qc-chip is-group${notePreview.groupName ? " has-group" : ""}`}>
            <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M2.2 4.3a1.1 1.1 0 0 1 1.1-1.1h2.8l1.2 1.4h5.4a1.1 1.1 0 0 1 1.1 1.1v6a1.1 1.1 0 0 1-1.1 1.1H3.3a1.1 1.1 0 0 1-1.1-1.1v-7.4z" />
            </svg>
            <span>{notePreview.groupName || "未分组"}</span>
          </span>
        </span>
      </div>
    );
  }

  if (!taskPreview) return null;
  return (
    <div className={`dw-qc-compiled${compact ? " is-compact" : ""}`} role="status" aria-live="polite">
      <span className={`dw-qc-compiled-title${!taskPreview.hasTitle ? " is-placeholder" : ""}`}>
        {taskPreview.hasTitle ? taskPreview.title : "请输入任务标题…"}
      </span>
      <span className="dw-qc-compiled-chips">
        {scheduleLabel && <span className="dw-qc-chip is-accent font-mono tabular-nums">{scheduleLabel}</span>}
        {taskPreview.priority === "P1" && <span className="dw-qc-chip is-p1">P1</span>}
        {taskPreview.priority === "P2" && <span className="dw-qc-chip is-p2">P2</span>}
        {tag && (
          <span className="dw-qc-chip is-tag">
            <span className="dw-qc-ac-dot" style={{ background: TAG_COLOR_CSS[tag.color] ?? TAG_COLOR_CSS.blue }} />
            <span>{tag.name}</span>
          </span>
        )}
      </span>
    </div>
  );
}
