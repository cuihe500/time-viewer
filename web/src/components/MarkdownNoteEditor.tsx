import { type KeyboardEvent as ReactKeyboardEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { openExternalUrl } from "../api/client";
import { copyTextToClipboard } from "../utils/clipboard";
import {
  applyMarkdownSnippet,
  continueMarkdownListOnEnter,
  indentMarkdownLines,
  parseMarkdownBlocks,
  toggleMarkdownChecklistLine,
  type MarkdownInlineToken,
  type MarkdownSnippetKind,
} from "../utils/markdownNote";
import { RichMarkdownEditor } from "./RichMarkdownEditor";

interface MarkdownNotePreviewProps {
  value: string;
  readOnly?: boolean;
  emptyText?: string;
  onChange?: (next: string) => void;
  onNotify?: (msg: string, isError?: boolean) => void;
  onRequestEdit?: () => void;
  className?: string;
}

const SNIPPET_BUTTONS: { kind: MarkdownSnippetKind; label: string; title: string }[] = [
  { kind: "h2", label: "H2", title: "插入小节标题" },
  { kind: "bold", label: "B", title: "加粗选中文字" },
  { kind: "check", label: "[ ] 清单", title: "插入可勾选清单" },
  { kind: "code", label: "</> 代码", title: "插入代码块" },
  { kind: "link", label: "链接", title: "插入 Markdown 链接" },
];

export function MarkdownToolbar({
  onInsert,
  compact = false,
  disabled = false,
}: {
  onInsert: (kind: MarkdownSnippetKind) => void;
  compact?: boolean;
  disabled?: boolean;
}) {
  return (
    <div className={`dw-md-toolbar${compact ? " is-compact" : ""}`} role="toolbar" aria-label="Markdown 快捷格式">
      {SNIPPET_BUTTONS.map((btn) => (
        <button
          key={btn.kind}
          type="button"
          className="dw-md-tool-btn"
          title={btn.title}
          disabled={disabled}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onInsert(btn.kind)}
        >
          {compact && btn.kind === "check" ? "[ ]" : compact && btn.kind === "code" ? "</>" : btn.label}
        </button>
      ))}
    </div>
  );
}

export function MarkdownNotePreview({
  value,
  readOnly = false,
  emptyText = "暂无内容",
  onChange,
  onNotify,
  onRequestEdit,
  className = "",
}: MarkdownNotePreviewProps) {
  const blocks = useMemo(() => parseMarkdownBlocks(value), [value]);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleOpenLink = useCallback(
    async (url: string) => {
      try {
        await openExternalUrl(url);
      } catch (err) {
        onNotify?.(err instanceof Error ? err.message : "无法打开链接", true);
      }
    },
    [onNotify],
  );

  const handleCopyCode = useCallback(
    async (idx: number, code: string) => {
      const ok = await copyTextToClipboard(code);
      if (ok) {
        setCopiedIndex(idx);
        if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = window.setTimeout(() => {
          setCopiedIndex(null);
          copyTimerRef.current = null;
        }, 1500);
        onNotify?.("已复制代码片段");
      } else {
        onNotify?.("复制失败，请稍后重试", true);
      }
    },
    [onNotify],
  );

  function renderTokens(tokens: MarkdownInlineToken[]) {
    return tokens.map((tok, i) => {
      if (tok.type === "text") return <span key={i}>{tok.text}</span>;
      if (tok.type === "strong") return <strong key={i}>{tok.text}</strong>;
      if (tok.type === "em") return <em key={i}>{tok.text}</em>;
      if (tok.type === "code") {
        return (
          <code key={i} className="dw-md-inline-code">
            {tok.text}
          </code>
        );
      }
      return (
        <a
          key={i}
          href={tok.url}
          className="dw-md-link"
          title={tok.url}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void handleOpenLink(tok.url);
          }}
        >
          {tok.label}
          <span className="dw-md-link-arrow" aria-hidden="true">
            ↗
          </span>
        </a>
      );
    });
  }

  if (blocks.length === 0) {
    return (
      <div
        className={`dw-md-render dw-md-empty ${className}`}
        onClick={() => {
          if (!readOnly) onRequestEdit?.();
        }}
      >
        {emptyText}
      </div>
    );
  }

  return (
    <div
      className={`dw-md-render ${className}`}
      onDoubleClick={(e) => {
        if (readOnly) return;
        const target = e.target as HTMLElement;
        if (target.closest("a, button, input")) return;
        onRequestEdit?.();
      }}
    >
      {blocks.map((block, idx) => {
        if (block.type === "heading") {
          if (block.level === 1) return <h1 key={idx}>{renderTokens(block.tokens)}</h1>;
          if (block.level === 2) return <h2 key={idx}>{renderTokens(block.tokens)}</h2>;
          return <h3 key={idx}>{renderTokens(block.tokens)}</h3>;
        }
        if (block.type === "paragraph") {
          return <p key={idx}>{renderTokens(block.tokens)}</p>;
        }
        if (block.type === "blockquote") {
          return <blockquote key={idx}>{renderTokens(block.tokens)}</blockquote>;
        }
        if (block.type === "ul") {
          return (
            <ul key={idx}>
              {block.items.map((item, j) => (
                <li key={j}>{renderTokens(item)}</li>
              ))}
            </ul>
          );
        }
        if (block.type === "ol") {
          return (
            <ol key={idx}>
              {block.items.map((item, j) => (
                <li key={j}>{renderTokens(item)}</li>
              ))}
            </ol>
          );
        }
        if (block.type === "checklist") {
          return (
            <ul key={idx} className="dw-md-checklist">
              {block.items.map((item) => (
                <li key={item.lineIndex} className={`dw-md-check-item${item.done ? " is-done" : ""}`}>
                  <input
                    type="checkbox"
                    checked={item.done}
                    disabled={readOnly || !onChange}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => {
                      if (!readOnly && onChange) {
                        onChange(toggleMarkdownChecklistLine(value, item.lineIndex));
                      }
                    }}
                  />
                  <span>{renderTokens(item.tokens)}</span>
                </li>
              ))}
            </ul>
          );
        }
        return (
          <div key={idx} className="dw-md-code-block">
            <div className="dw-md-code-head">
              <span>{block.lang}</span>
              <button
                type="button"
                className={`dw-md-code-copy${copiedIndex === idx ? " is-copied" : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  void handleCopyCode(idx, block.code);
                }}
              >
                {copiedIndex === idx ? "已复制" : "复制"}
              </button>
            </div>
            <pre>
              <code>{block.code}</code>
            </pre>
          </div>
        );
      })}
    </div>
  );
}

interface MarkdownNoteFieldProps {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  readOnly?: boolean;
  defaultMode?: "read" | "edit" | "wysiwyg" | "source";
  resetKey?: string | null;
  placeholder?: string;
  minHeight?: number;
  maxHeight?: number;
  fixedHeight?: number;
  compact?: boolean;
  expandTitle?: string;
  expandSubtitle?: string;
  onNotify?: (msg: string, isError?: boolean) => void;
}

const MODAL_SOURCE_SNIPPETS: { kind: MarkdownSnippetKind; label: string; title: string }[] = [
  { kind: "h2", label: "H2", title: "小节标题" },
  { kind: "bold", label: "B", title: "加粗 (Ctrl+B)" },
  { kind: "italic", label: "I", title: "斜体 (Ctrl+I)" },
  { kind: "strike", label: "S", title: "删除线" },
  { kind: "check", label: "清单", title: "待办清单" },
  { kind: "ul", label: "列表", title: "无序列表" },
  { kind: "quote", label: "引用", title: "引用块" },
  { kind: "code", label: "代码", title: "代码块" },
  { kind: "table", label: "表格", title: "表格" },
  { kind: "link", label: "链接", title: "链接 (Ctrl+K)" },
];

export function MarkdownNoteField({
  id,
  value,
  onChange,
  readOnly = false,
  defaultMode = "wysiwyg",
  resetKey,
  placeholder = "输入备注，支持 Markdown 或 / 插入格式…",
  minHeight = 84,
  maxHeight = 280,
  fixedHeight,
  compact = false,
  expandTitle = "备注 · 大窗编辑",
  expandSubtitle,
  onNotify,
}: MarkdownNoteFieldProps) {
  const resolveInitialMode = useCallback((): "wysiwyg" | "source" => {
    if (readOnly) return "wysiwyg";
    return defaultMode === "source" ? "source" : "wysiwyg";
  }, [defaultMode, readOnly]);

  const [mode, setMode] = useState<"wysiwyg" | "source">(resolveInitialMode);
  const [expandOpen, setExpandOpen] = useState(false);
  const [expandMode, setExpandMode] = useState<"wysiwyg" | "source">("wysiwyg");
  const inlineTextareaRef = useRef<HTMLTextAreaElement>(null);
  const expandTextareaRef = useRef<HTMLTextAreaElement>(null);
  const expandDialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    setMode(resolveInitialMode());
    setExpandOpen(false);
  }, [resetKey, readOnly, resolveInitialMode]);

  useEffect(() => {
    const dlg = expandDialogRef.current;
    if (!dlg) return;
    if (expandOpen) {
      setExpandMode(readOnly ? "wysiwyg" : mode);
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [expandOpen, readOnly, mode]);

  const resolvedFixedHeight = fixedHeight ?? (minHeight === maxHeight ? minHeight : undefined);

  useLayoutEffect(() => {
    if (mode !== "source") return;
    const ta = inlineTextareaRef.current;
    if (!ta) return;
    if (resolvedFixedHeight !== undefined) {
      ta.style.height = `${resolvedFixedHeight}px`;
      return;
    }
    ta.style.height = "auto";
    const nextH = Math.min(Math.max(minHeight, ta.scrollHeight), maxHeight);
    ta.style.height = `${nextH}px`;
  }, [value, mode, minHeight, maxHeight, resolvedFixedHeight]);

  const handleInsertInto = useCallback(
    (ta: HTMLTextAreaElement | null, kind: MarkdownSnippetKind) => {
      if (readOnly) return;
      const start = ta?.selectionStart ?? value.length;
      const end = ta?.selectionEnd ?? value.length;
      const applied = applyMarkdownSnippet(value, start, end, kind);
      onChange(applied.value);
      window.requestAnimationFrame(() => {
        if (!ta) return;
        ta.focus();
        ta.setSelectionRange(applied.selectionStart, applied.selectionEnd);
      });
    },
    [onChange, readOnly, value],
  );

  const handleSourceKeyDown = useCallback(
    (ta: HTMLTextAreaElement | null, e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
      if (readOnly || !ta) return;
      const start = ta.selectionStart;
      const end = ta.selectionEnd;

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey) {
        const key = e.key.toLowerCase();
        if (key === "b" || key === "i" || key === "k") {
          e.preventDefault();
          handleInsertInto(ta, key === "b" ? "bold" : key === "i" ? "italic" : "link");
          return;
        }
      }

      if (e.key === "Tab") {
        e.preventDefault();
        const indented = indentMarkdownLines(value, start, end, e.shiftKey);
        onChange(indented.value);
        window.requestAnimationFrame(() => {
          ta.focus();
          ta.setSelectionRange(indented.selectionStart, indented.selectionEnd);
        });
        return;
      }

      if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const continued = continueMarkdownListOnEnter(value, start, end);
        if (continued) {
          e.preventDefault();
          onChange(continued.value);
          window.requestAnimationFrame(() => {
            ta.focus();
            ta.setSelectionRange(continued.selectionStart, continued.selectionEnd);
          });
        }
      }
    },
    [readOnly, value, onChange, handleInsertInto],
  );

  const effectiveMode: "wysiwyg" | "source" = readOnly ? "wysiwyg" : mode;
  const effectiveExpandMode: "wysiwyg" | "source" = readOnly ? "wysiwyg" : expandMode;
  const editorKey = `${resetKey ?? "note"}`;

  return (
    <div className={`dw-md-field${compact ? " is-compact" : ""}`}>
      <div className="dw-md-field-bar">
        <div className="dw-md-field-bar-left">
          {readOnly ? (
            <span className="dw-md-field-hint">只读 · 链接可直接点击</span>
          ) : (
            <div className="dw-notes-seg is-compact" role="group" aria-label="备注编辑模式">
              {(
                [
                  ["wysiwyg", "阅读"],
                  ["source", "源码"],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  className={`dw-notes-seg-btn${effectiveMode === m ? " is-active" : ""}`}
                  onClick={() => setMode(m)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="dw-md-field-bar-right">
          <button
            type="button"
            className="dw-md-mini-btn"
            aria-label="展开大窗编辑备注"
            title="展开大窗查看或编辑"
            onClick={() => setExpandOpen(true)}
          >
            ⤢ 大窗
          </button>
        </div>
      </div>

      {effectiveMode === "wysiwyg" ? (
        <RichMarkdownEditor
          id={id}
          noteId={`field-${editorKey}`}
          value={value}
          readOnly={readOnly}
          variant="field"
          compact={compact}
          minHeight={minHeight}
          maxHeight={maxHeight}
          fixedHeight={resolvedFixedHeight}
          placeholder={readOnly ? "无备注" : placeholder}
          onChange={onChange}
          onNotify={onNotify}
        />
      ) : (
        <textarea
          ref={inlineTextareaRef}
          id={id}
          className="dw-md-textarea win-scroll"
          style={
            resolvedFixedHeight !== undefined
              ? { height: resolvedFixedHeight, minHeight: resolvedFixedHeight, maxHeight: resolvedFixedHeight }
              : { minHeight, maxHeight }
          }
          value={value}
          disabled={readOnly}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => handleSourceKeyDown(inlineTextareaRef.current, e)}
          placeholder="输入 Markdown 源码…"
        />
      )}

      <dialog
        ref={expandDialogRef}
        className="dw-modal dw-md-expand-modal"
        aria-label={expandTitle}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setExpandOpen(false);
          }
        }}
        onCancel={(e) => {
          e.preventDefault();
          setExpandOpen(false);
        }}
        onClose={() => setExpandOpen(false)}
      >
        <div className="dw-md-expand-head">
          <div className="dw-md-expand-heading">
            <span className="dw-modal-title">{expandTitle}</span>
            {expandSubtitle && <span className="dw-md-expand-sub">{expandSubtitle}</span>}
          </div>
          <div className="dw-md-expand-actions">
            {!readOnly && (
              <div className="dw-notes-seg" role="group" aria-label="大窗编辑模式">
                {(
                  [
                    ["wysiwyg", "阅读"],
                    ["source", "源码"],
                  ] as const
                ).map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    className={`dw-notes-seg-btn${effectiveExpandMode === m ? " is-active" : ""}`}
                    onClick={() => setExpandMode(m)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              className="dw-btn-primary dw-btn-sm"
              onClick={() => setExpandOpen(false)}
            >
              完成
            </button>
          </div>
        </div>

        <div className="dw-md-expand-body">
          {effectiveExpandMode === "wysiwyg" ? (
            <RichMarkdownEditor
              noteId={`modal-${editorKey}-${expandOpen ? "open" : "closed"}`}
              value={value}
              readOnly={readOnly}
              variant="modal"
              placeholder={readOnly ? "无备注" : placeholder}
              onChange={onChange}
              onNotify={onNotify}
            />
          ) : (
            <>
              <div className="dw-md-expand-toolbar-row">
                <div className="dw-md-toolbar" role="toolbar" aria-label="Markdown 源码格式">
                  {MODAL_SOURCE_SNIPPETS.map((btn) => (
                    <button
                      key={btn.kind}
                      type="button"
                      className="dw-md-tool-btn"
                      title={btn.title}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleInsertInto(expandTextareaRef.current, btn.kind)}
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>
                <span className="dw-md-field-hint">Tab 缩进 · Enter 续行</span>
              </div>
              <textarea
                ref={expandTextareaRef}
                className="dw-md-expand-textarea win-scroll"
                value={value}
                onChange={(e) => onChange(e.target.value)}
                onKeyDown={(e) => handleSourceKeyDown(expandTextareaRef.current, e)}
                placeholder="输入 Markdown 源码…"
              />
            </>
          )}
        </div>
      </dialog>
    </div>
  );
}
