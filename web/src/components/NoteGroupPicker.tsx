import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { NoteGroup } from "../types/timeviewer";

interface NoteGroupPickerProps {
  groups: NoteGroup[];
  value: string;
  groupCounts?: Map<string, number>;
  ungroupedCount?: number;
  onChange: (groupId: string) => void;
  onCreateGroup?: (name: string) => Promise<NoteGroup | null>;
}

export function NoteGroupPicker({
  groups,
  value,
  groupCounts,
  ungroupedCount,
  onChange,
  onCreateGroup,
}: NoteGroupPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedGroup = useMemo(() => groups.find((g) => g.id === value) ?? null, [groups, value]);

  const trimmedQuery = query.trim();
  const filteredGroups = useMemo(() => {
    if (!trimmedQuery) return groups;
    const q = trimmedQuery.toLowerCase();
    return groups.filter((g) => g.name.toLowerCase().includes(q));
  }, [groups, trimmedQuery]);

  const exactMatch = useMemo(() => {
    if (!trimmedQuery) return true;
    const q = trimmedQuery.toLowerCase();
    return groups.some((g) => g.name.trim().toLowerCase() === q);
  }, [groups, trimmedQuery]);

  const canCreate = Boolean(onCreateGroup && trimmedQuery && !exactMatch);

  useLayoutEffect(() => {
    if (!open) return;
    function updatePos() {
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const panelW = 240;
      const panelH = 290;
      const pad = 10;
      const spaceBelow = window.innerHeight - rect.bottom - pad;
      const top =
        spaceBelow >= 200 ? rect.bottom + 6 : Math.max(pad, rect.top - Math.min(panelH, 260) - 6);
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
    if (!onCreateGroup || !trimmedQuery || creating) return;
    setCreating(true);
    try {
      const created = await onCreateGroup(trimmedQuery);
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
        className={`dw-note-meta-pill${selectedGroup ? " has-tag" : ""}${open ? " is-open" : ""}`}
        aria-label="选择便签分组"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
        </svg>
        <span className="dw-note-meta-pill-text">{selectedGroup ? selectedGroup.name : "未分组"}</span>
      </button>

      {selectedGroup && (
        <button
          type="button"
          className="dw-note-meta-pill-clear"
          title="移出分组（设为未分组）"
          aria-label="移出分组"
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
            className="dw-note-tag-popover dw-note-group-popover"
            role="dialog"
            aria-label="便签分组选择面板"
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
                maxLength={32}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={onCreateGroup ? "搜索或新建分组…" : "搜索分组…"}
                aria-label="搜索或新建分组"
                onKeyDown={(e) => {
                  const total = filteredGroups.length + (canCreate ? 1 : 0);
                  if (e.key === "ArrowDown" && total > 0) {
                    e.preventDefault();
                    setHighlightIdx((i) => (i + 1) % total);
                  } else if (e.key === "ArrowUp" && total > 0) {
                    e.preventDefault();
                    setHighlightIdx((i) => (i - 1 + total) % total);
                  } else if (e.key === "Enter") {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    e.preventDefault();
                    if (filteredGroups[highlightIdx]) {
                      onChange(filteredGroups[highlightIdx].id);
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
                  aria-label="清空分组搜索"
                  onClick={() => setQuery("")}
                >
                  ×
                </button>
              )}
            </div>

            <div className="dw-note-tag-options win-scroll" role="listbox" aria-label="可用分组">
              {!trimmedQuery && (
                <button
                  type="button"
                  role="option"
                  aria-selected={!selectedGroup}
                  className={`dw-note-tag-opt${!selectedGroup ? " is-selected" : ""}`}
                  onClick={() => {
                    onChange("");
                    setOpen(false);
                  }}
                >
                  <span className="dw-note-tag-opt-main">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                      <rect x="3" y="5" width="18" height="14" rx="2" />
                      <path d="M3 10h18" />
                    </svg>
                    <span>未分组</span>
                  </span>
                  <span className="dw-note-tag-opt-right">
                    {ungroupedCount !== undefined && ungroupedCount > 0 && (
                      <span className="dw-note-tag-opt-count tabular-nums">{ungroupedCount}</span>
                    )}
                    {!selectedGroup && (
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                      </svg>
                    )}
                  </span>
                </button>
              )}

              {filteredGroups.map((g, idx) => {
                const isSelected = g.id === value;
                const count = groupCounts?.get(g.id) ?? 0;
                return (
                  <button
                    key={g.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`dw-note-tag-opt${isSelected ? " is-selected" : ""}${
                      idx === highlightIdx ? " is-highlighted" : ""
                    }`}
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onClick={() => {
                      onChange(g.id);
                      setOpen(false);
                    }}
                  >
                    <span className="dw-note-tag-opt-main">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M3 7a2 2 0 0 1 2-2h4.2l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
                      </svg>
                      <span className="dw-note-tag-opt-name">{g.name}</span>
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

              {filteredGroups.length === 0 && !canCreate && (
                <div className="dw-note-tag-empty">没有匹配的分组</div>
              )}
            </div>

            {canCreate && (
              <div className="dw-note-tag-create-box">
                <button
                  type="button"
                  className="dw-note-tag-create-btn"
                  disabled={creating}
                  onClick={() => void handleCreateNew()}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path strokeLinecap="round" d="M12 5v14M5 12h14" />
                  </svg>
                  <span className="dw-note-tag-create-text">
                    {creating ? "创建中…" : `新建分组「${trimmedQuery}」`}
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
