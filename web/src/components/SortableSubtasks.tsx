import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import type { Subtask } from "../types/timeviewer";

interface Props {
  subtasks: Subtask[];
  className: string;
  disabled?: boolean;
  rowClassName?: (subtask: Subtask) => string;
  onReorder: (subtasks: Subtask[]) => void | Promise<void>;
  children: (subtask: Subtask, index: number) => ReactNode;
}

interface RowMetric {
  top: number;
  height: number;
  bottom: number;
}

interface DragGesture {
  pointerId: number;
  index: number;
  fromGrip: boolean;
  startX: number;
  startY: number;
  x: number;
  y: number;
  moved: boolean;
  metrics: RowMetric[];
  scrollEl: HTMLElement | null;
  startScrollTop: number;
  step: number;
  minOffset: number;
  maxOffset: number;
  captureEl: HTMLElement | null;
}

export function SortableSubtasks({ subtasks, className, disabled, rowClassName, onReorder, children }: Props) {
  const list = useRef<HTMLDivElement>(null);
  const gesture = useRef<DragGesture | null>(null);
  const cleanupListeners = useRef<(() => void) | null>(null);
  const suppressClickUntil = useRef(0);
  const keyboardFocus = useRef<string | null>(null);
  const pending = useRef(false);
  const moveRef = useRef<(from: number, to: number) => void>(() => {});

  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState<number | null>(null);
  const [moved, setMoved] = useState(false);
  const [slot, setSlot] = useState(-1);
  const [dragOffset, setDragOffset] = useState(0);
  const [dragStep, setDragStep] = useState(0);

  function move(from: number, to: number) {
    if (disabled || pending.current || to < 0 || to >= subtasks.length || from === to) return;
    const next = subtasks.slice();
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    const write = onReorder(next);
    if (write) {
      pending.current = true;
      setSaving(true);
      void write.finally(() => {
        pending.current = false;
        setSaving(false);
      });
    }
  }
  moveRef.current = move;

  function clear() {
    const g = gesture.current;
    if (g?.captureEl) {
      try {
        if (g.captureEl.hasPointerCapture(g.pointerId)) {
          g.captureEl.releasePointerCapture(g.pointerId);
        }
      } catch {
        // Ignore if element unmounted or capture already released
      }
    }
    cleanupListeners.current?.();
    cleanupListeners.current = null;
    gesture.current = null;
    setDragging(null);
    setMoved(false);
    setSlot(-1);
    setDragOffset(0);
    setDragStep(0);
  }

  function updateFromGesture(g: DragGesture) {
    const scrollDelta = (g.scrollEl ? g.scrollEl.scrollTop : 0) - g.startScrollTop;
    const rawOffset = g.y - g.startY + scrollDelta;
    const clampedOffset = Math.max(g.minOffset, Math.min(g.maxOffset, rawOffset));
    setDragOffset(clampedOffset);

    const idx = g.metrics.findIndex((m) => g.y < m.top - scrollDelta + m.height / 2);
    const nextSlot = idx === -1 ? g.metrics.length : idx;
    setSlot(nextSlot);
    return nextSlot;
  }

  function startGesture(
    event: ReactPointerEvent<HTMLElement>,
    index: number,
    fromGrip: boolean,
  ) {
    const root = list.current;
    if (!root || disabled || pending.current || subtasks.length <= 1 || event.button !== 0 || !event.isPrimary || gesture.current) {
      return;
    }
    suppressClickUntil.current = 0;

    const rows = Array.from(root.children) as HTMLElement[];
    if (rows.length <= index) return;

    const metrics: RowMetric[] = rows.map((row) => {
      const r = row.getBoundingClientRect();
      return { top: r.top, height: r.height, bottom: r.bottom };
    });
    const gap = metrics.length >= 2 ? Math.max(0, metrics[1].top - metrics[0].bottom) : 0;
    const dragMetric = metrics[index];
    const step = dragMetric.height + gap;
    const minOffset = metrics[0].top - dragMetric.top;
    const maxOffset = metrics[metrics.length - 1].bottom - dragMetric.bottom;
    const scrollEl = root.closest<HTMLElement>(".win-scroll");
    const startScrollTop = scrollEl ? scrollEl.scrollTop : 0;

    const captureEl = event.currentTarget;
    const g: DragGesture = {
      pointerId: event.pointerId,
      index,
      fromGrip,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      moved: false,
      metrics,
      scrollEl,
      startScrollTop,
      step,
      minOffset,
      maxOffset,
      captureEl,
    };
    gesture.current = g;

    if (fromGrip) {
      event.preventDefault();
      captureEl.focus({ preventScroll: true });
      try {
        captureEl.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture may fail in synthetic event tests
      }
      setDragging(index);
      setDragStep(step);
      setDragOffset(0);
      setSlot(-1);
    }

    const onPointerMove = (e: globalThis.PointerEvent) => {
      const cur = gesture.current;
      if (!cur || cur.pointerId !== e.pointerId) return;
      cur.x = e.clientX;
      cur.y = e.clientY;
      if (!cur.moved) {
        const threshold = cur.fromGrip ? 4 : 6;
        if (Math.hypot(cur.x - cur.startX, cur.y - cur.startY) < threshold) return;
        cur.moved = true;
        window.getSelection()?.removeAllRanges();
        if (!cur.fromGrip) {
          try {
            cur.captureEl?.setPointerCapture(cur.pointerId);
          } catch {
            // Ignore capture errors
          }
          setDragging(cur.index);
          setDragStep(cur.step);
        }
        setMoved(true);
      }
      updateFromGesture(cur);
    };

    const onPointerUp = (e: globalThis.PointerEvent) => {
      const cur = gesture.current;
      if (!cur || cur.pointerId !== e.pointerId) return;
      cur.x = e.clientX;
      cur.y = e.clientY;
      const didMove = cur.moved;
      const target = didMove ? updateFromGesture(cur) : -1;
      const fromIndex = cur.index;
      clear();
      if (didMove) {
        suppressClickUntil.current = Date.now() + 250;
        if (target !== -1) {
          moveRef.current(fromIndex, target > fromIndex ? target - 1 : target);
        }
      }
    };

    const onPointerCancel = (e: globalThis.PointerEvent) => {
      if (gesture.current?.pointerId === e.pointerId) clear();
    };

    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape" && gesture.current) {
        e.preventDefault();
        e.stopPropagation();
        clear();
      }
    };

    const onBlur = () => {
      if (gesture.current) clear();
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onBlur);

    cleanupListeners.current = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }

  // Cleanup on unmount
  useEffect(() => () => clear(), []);

  // Reset if subtask list shrinks below active drag index
  useEffect(() => {
    if (dragging !== null && dragging >= subtasks.length) clear();
  }, [dragging, subtasks.length]);

  // Smooth edge auto-scroll inside scrollable containers
  useEffect(() => {
    if (dragging === null || !moved) return;
    let frame = 0;
    function tick() {
      const cur = gesture.current;
      const scroll = cur?.scrollEl;
      if (cur?.moved && scroll && scroll.scrollHeight > scroll.clientHeight) {
        const rect = scroll.getBoundingClientRect();
        const edge = 28;
        const speed = cur.y < rect.top + edge ? -6 : cur.y > rect.bottom - edge ? 6 : 0;
        if (speed) {
          const prev = scroll.scrollTop;
          scroll.scrollTop += speed;
          if (scroll.scrollTop !== prev) {
            updateFromGesture(cur);
          }
        }
      }
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [dragging, moved]);

  useLayoutEffect(() => {
    if (saving || keyboardFocus.current === null) return;
    const active = document.activeElement;
    if (active === document.body || list.current?.contains(active)) {
      const index = subtasks.findIndex((subtask) => subtask.id === keyboardFocus.current);
      (list.current?.children[index]?.firstElementChild as HTMLButtonElement | undefined)?.focus();
    }
    keyboardFocus.current = null;
  }, [subtasks, saving]);

  const showSlot = dragging !== null && moved && slot !== -1 && slot !== dragging && slot !== dragging + 1;

  return (
    <div
      ref={list}
      className={`dw-sortable-subtask-list ${className}`}
      data-sorting={dragging !== null && moved ? "true" : undefined}
      onClickCapture={(event) => {
        if (Date.now() < suppressClickUntil.current) {
          suppressClickUntil.current = 0;
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      {subtasks.map((subtask, index) => {
        const isDragged = dragging === index;
        let rowStyle: CSSProperties | undefined;

        if (dragging !== null && moved) {
          if (isDragged) {
            rowStyle = { transform: `translateY(${Math.round(dragOffset)}px)` };
          } else if (slot !== -1 && dragStep > 0) {
            let shift = 0;
            if (dragging < index && index < slot) {
              shift = -dragStep;
            } else if (slot <= index && index < dragging) {
              shift = dragStep;
            }
            if (shift !== 0) {
              rowStyle = { transform: `translateY(${Math.round(shift)}px)` };
            }
          }
        }

        const insertEdge =
          showSlot && slot === index
            ? "before"
            : showSlot && slot === subtasks.length && index === slot - 1
              ? "after"
              : undefined;

        return (
          <div
            key={subtask.id}
            className={`dw-sortable-subtask-row ${rowClassName?.(subtask) ?? ""}`}
            style={rowStyle}
            data-dragging={isDragged || undefined}
            data-moved={isDragged && moved ? "true" : undefined}
            data-insert={insertEdge}
            onPointerDown={(event) => {
              const target = event.target as HTMLElement | null;
              if (!target) return;
              if (target.closest(".dw-subtask-grip")) return;
              if (target.closest("input, textarea, select, a, [data-no-drag]")) return;
              if (target.closest("button:not(.dw-sub-pop-item)")) return;
              event.stopPropagation();
              startGesture(event, index, false);
            }}
          >
            {subtasks.length > 1 && (
              <button
                type="button"
                className="dw-subtask-grip"
                aria-disabled={disabled || saving || undefined}
                title="按住拖动排序，也可用 ↑ / ↓ 调整"
                aria-label={`拖动排序：${subtask.text}`}
                aria-keyshortcuts="ArrowUp ArrowDown"
                onClick={(event) => event.stopPropagation()}
                onPointerDown={(event) => {
                  event.stopPropagation();
                  startGesture(event, index, true);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && gesture.current) {
                    event.preventDefault();
                    event.stopPropagation();
                    clear();
                    return;
                  }
                  const offset = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
                  if (!offset) return;
                  event.preventDefault();
                  event.stopPropagation();
                  if (disabled || pending.current || dragging !== null || index + offset < 0 || index + offset >= subtasks.length) return;
                  keyboardFocus.current = subtask.id;
                  move(index, index + offset);
                }}
              >
                <svg width="12" height="14" viewBox="0 0 12 14" fill="currentColor" aria-hidden="true">
                  {[4, 7, 10].map((y) => <circle key={y} cx="4" cy={y} r="1" />)}
                  {[4, 7, 10].map((y) => <circle key={y} cx="8" cy={y} r="1" />)}
                </svg>
              </button>
            )}
            {children(subtask, index)}
          </div>
        );
      })}
    </div>
  );
}
