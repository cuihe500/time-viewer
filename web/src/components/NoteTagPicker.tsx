import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { TAG_COLOR_CSS, UNTAGGED_COLOR_CSS, type Tag, type TagColor } from "../types/timeviewer";

const TAG_COLOR_ORDER: { color: TagColor; label: string }[] = [
  { color: "blue", label: "蓝色" },
  { color: "indigo", label: "靛蓝" },
  { color: "emerald", label: "翠绿" },
  { color: "amber", label: "琥珀" },
  { color: "rose", label: "玫红" },
];

interface NoteTagPickerProps {
  tags: Tag[];
  value: string;
  tagCounts?: Map<string, number>;
  onChange: (tagId: string) => void;
  onCreateTag?: (name: string, color: TagColor) => Promise<Tag | null>;
}

export function NoteTagPicker({
  tags,
  value,
  tagCounts,
  onChange,
  onCreateTag,
}: NoteTagPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [newColor, setNewColor] = useState<TagColor>("blue");
  const [creating, setCreating] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedTag = useMemo(() => tags.find((t) => t.id === value) ?? null, [tags, value]);

  const trimmedQuery = query.trim();
  const filteredTags = useMemo(() => {
    if (!trimmedQuery) return tags;
    const q = trimmedQuery.toLowerCase();
    return tags.filter((tg) => tg.name.toLowerCase().includes(q));
  }, [tags, trimmedQuery]);

  const exactMatch = useMemo(() => {
    if (!trimmedQuery) return true;
    const q = trimmedQuery.toLowerCase();
    return tags.some((tg) => tg.name.trim().toLowerCase() === q);
  }, [tags, trimmedQuery]);

  const canCreate = Boolean(onCreateTag && trimmedQuery && !exactMatch);

  useLayoutEffect(() => {
    if (!open) return;
    function updatePos() {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const panelW = 248;
      const panelH = 300;
      const pad = 10;
      const spaceBelow = window.innerHeight - rect.bottom - pad;
      const top =
        spaceBelow >= 210 ? rect.bottom + 6 : Math.max(pad, rect.top - Math.min(panelH, 280) - 6);
      const left = Math.max(pad, Math.min(rect.left, window.innerWidth - panelW - pad));
      setPos({ top: Math.round(top), left: Math.round(left) });
    }
    updatePos();
    window.addEventListener("resize", updatePos);
    window.addEventListener("scroll", updatePos, true);
    return () => {
      window.removeEventListener("resize", updatePos);
      window.removeEventListener("scroll", updatePos, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setHighlightIdx(0);
    window.requestAnimationFrame(() => searchInputRef.current?.focus());

    function handlePointerDown(e: PointerEvent) {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open]);

  useEffect(() => {
    setHighlightIdx(0);
  }, [trimmedQuery]);

  async function handleCreateNew() {
    if (!onCreateTag || !trimmedQuery || creating) return;
    setCreating(true);
    try {
      const created = await onCreateTag(trimmedQuery, newColor);
      if (created) {
        onChange(created.id);
        setOpen(false);
        setQuery("");
      }
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="dw-note-tag-picker">
      <button
        ref={triggerRef}
        type="button"
        className={`dw-note-meta-pill${selectedTag ? " has-tag" : ""}${open ? " is-open" : ""}`}
        aria-label="选择便签标签"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {selectedTag ? (
          <>
            <span
              className="dw-notes-tag-dot"
              style={{ background: TAG_COLOR_CSS[selectedTag.color] ?? TAG_COLOR_CSS.blue }}
            />
            <span className="dw-note-meta-pill-text">{selectedTag.name}</span>
          </>
        ) : (
          <>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M20.59 13.41l-7.17 7.17a2 2 0 01-2.83 0L2 12V2h10l8.59 8.59a2 2 0 010 2.82z" />
              <circle cx="7" cy="7" r="1.2" fill="currentColor" stroke="none" />
            </svg>
            <span>添加标签</span>
          </>
        )}
      </button>

      {selectedTag && (
        <button
          type="button"
          className="dw-note-meta-pill-clear"
          title="清除标签"
          aria-label="清除标签"
          onClick={(e) => {
            e.stopPropagation();
            onChange("");
          }}
        >
          ×
        </button>
      )}

      {open &&
        createPortal(
          <div
            ref={panelRef}
            className="dw-note-tag-popover"
            role="dialog"
            aria-label="标签选择面板"
            style={{ top: `${pos.top}px`, left: `${pos.left}px` }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="dw-note-tag-search-row">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-3.5-3.5" strokeLinecap="round" />
              </svg>
              <input
                ref={searchInputRef}
                type="text"
                className="dw-note-tag-search-input"
                value={query}
                maxLength={24}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={onCreateTag ? "搜索或新建标签…" : "搜索标签…"}
                aria-label="搜索或新建标签"
                onKeyDown={(e) => {
                  const total = filteredTags.length + (canCreate ? 1 : 0);
                  if (e.key === "ArrowDown" && total > 0) {
                    e.preventDefault();
                    setHighlightIdx((i) => (i + 1) % total);
                  } else if (e.key === "ArrowUp" && total > 0) {
                    e.preventDefault();
                    setHighlightIdx((i) => (i - 1 + total) % total);
                  } else if (e.key === "Enter") {
                    e.preventDefault();
                    if (filteredTags[highlightIdx]) {
                      onChange(filteredTags[highlightIdx].id);
                      setOpen(false);
                    } else if (canCreate) {
                      void handleCreateNew();
                    }
                  }
                }}
              />
              {query && (
                <button
                  type="button"
                  className="dw-note-tag-search-clear"
                  aria-label="清空标签搜索"
                  onClick={() => setQuery("")}
                >
                  ×
                </button>
              )}
            </div>

            <div className="dw-note-tag-options win-scroll" role="listbox" aria-label="可用标签">
              {!trimmedQuery && (
                <button
                  type="button"
                  role="option"
                  aria-selected={!selectedTag}
                  className={`dw-note-tag-opt${!selectedTag ? " is-selected" : ""}`}
                  onClick={() => {
                    onChange("");
                    setOpen(false);
                  }}
                >
                  <span className="dw-note-tag-opt-main">
                    <span className="dw-notes-tag-dot" style={{ background: UNTAGGED_COLOR_CSS }} />
                    <span>无标签</span>
                  </span>
                  {!selectedTag && (
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                  )}
                </button>
              )}

              {filteredTags.map((tg, idx) => {
                const isSelected = tg.id === value;
                const count = tagCounts?.get(tg.id) ?? 0;
                return (
                  <button
                    key={tg.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`dw-note-tag-opt${isSelected ? " is-selected" : ""}${
                      idx === highlightIdx ? " is-highlighted" : ""
                    }`}
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onClick={() => {
                      onChange(tg.id);
                      setOpen(false);
                    }}
                  >
                    <span className="dw-note-tag-opt-main">
                      <span
                        className="dw-notes-tag-dot"
                        style={{ background: TAG_COLOR_CSS[tg.color] ?? TAG_COLOR_CSS.blue }}
                      />
                      <span className="dw-note-tag-opt-name">{tg.name}</span>
                    </span>
                    <span className="dw-note-tag-opt-right">
                      {count > 0 && <span className="dw-note-tag-opt-count tabular-nums">{count}</span>}
                      {isSelected && (
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                        </svg>
                      )}
                    </span>
                  </button>
                );
              })}

              {filteredTags.length === 0 && !canCreate && (
                <div className="dw-note-tag-empty">没有匹配的标签</div>
              )}
            </div>

            {canCreate && (
              <div className="dw-note-tag-create-box">
                <div className="dw-note-tag-colors" role="radiogroup" aria-label="选择新标签颜色">
                  {TAG_COLOR_ORDER.map((item) => (
                    <button
                      key={item.color}
                      type="button"
                      role="radio"
                      aria-checked={newColor === item.color}
                      aria-label={item.label}
                      title={item.label}
                      className={`dw-note-tag-swatch${newColor === item.color ? " is-selected" : ""}`}
                      onClick={() => setNewColor(item.color)}
                    >
                      <span style={{ background: TAG_COLOR_CSS[item.color] }} />
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="dw-note-tag-create-btn"
                  disabled={creating}
                  onClick={() => void handleCreateNew()}
                >
                  <span className="dw-notes-tag-dot" style={{ background: TAG_COLOR_CSS[newColor] }} />
                  <span className="dw-note-tag-create-text">
                    {creating ? "创建中…" : `新建标签「${trimmedQuery}」`}
                  </span>
                </button>
              </div>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
