import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatTaskNoteMultilinePreview, formatTaskNotePreview } from "../utils/markdownNote";

export type TooltipSide = "top" | "right" | "bottom" | "left";

export interface TooltipOptions {
  sub?: string;
  shortcut?: string;
  side?: TooltipSide;
}

export interface TooltipDataAttrs {
  "data-dw-tip"?: string;
  "data-dw-tip-sub"?: string;
  "data-dw-tip-kbd"?: string;
  "data-dw-tip-side"?: TooltipSide;
}

/**
 * Returns data attributes consumed by <TooltipHost /> to render a unified
 * light white-card tooltip without injecting extra wrapper elements.
 */
export function tip(content: string | undefined | null, opts?: TooltipOptions): TooltipDataAttrs {
  if (!content) return {};
  const attrs: TooltipDataAttrs = { "data-dw-tip": content };
  if (opts?.sub) attrs["data-dw-tip-sub"] = opts.sub;
  if (opts?.shortcut) attrs["data-dw-tip-kbd"] = opts.shortcut;
  if (opts?.side) attrs["data-dw-tip-side"] = opts.side;
  return attrs;
}

export function noteTip(note: string, sub?: string) {
  const preview = formatTaskNoteMultilinePreview(note);
  return { ...tip(preview, { sub, side: "top" }), "data-dw-tip-note": "" };
}

export interface TaskTooltipFields {
  title: string;
  parent?: string;
  schedule?: string;
  period?: string;
  priority?: string;
  tagName?: string;
  subtasks?: string;
  note?: string;
  done?: boolean;
  completedText?: string | null;
}

export function taskTip(fields: TaskTooltipFields, side: TooltipSide = "top"): TooltipDataAttrs {
  // Newlines separate metadata rows. Keep the entire note in its own clamped row.
  const note = formatTaskNotePreview(fields.note);
  const lines = [
    fields.parent ? `所属：${fields.parent}` : "",
    fields.schedule ? `安排：${fields.schedule}` : "",
    fields.period ? `周期：${fields.period}` : "",
    fields.priority ? `优先：${fields.priority}` : "",
    fields.tagName ? `标签：${fields.tagName}` : "",
    fields.subtasks ? `进度：${fields.subtasks}` : "",
    note ? `备注：${note}` : "",
    fields.completedText
      ? `完成：${fields.completedText}`
      : fields.done
        ? "完成：✓ 已完成"
        : "",
  ].filter(Boolean);
  return tip(fields.title, {
    sub: lines.length > 0 ? lines.join("\n") : undefined,
    side,
  });
}

const STRUCTURED_ROW_RE = /^(所属|安排|周期|优先|标签|进度|专注|备注|完成)：/;

interface ActiveTooltip {
  text: string;
  sub: string;
  kbd: string;
  side: TooltipSide;
  target: HTMLElement;
}

const OPEN_DELAY_MS = 220;
const WARM_WINDOW_MS = 360;
const VIEWPORT_PAD = 8;
const TRIGGER_GAP = 8;

function computePosition(target: HTMLElement, tipEl: HTMLElement, preferredSide: TooltipSide) {
  const rect = target.getBoundingClientRect();
  const tw = tipEl.offsetWidth;
  const th = tipEl.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  const place = (side: TooltipSide) => {
    if (side === "right") {
      return { left: rect.right + TRIGGER_GAP, top: rect.top + (rect.height - th) / 2 };
    }
    if (side === "left") {
      return { left: rect.left - tw - TRIGGER_GAP, top: rect.top + (rect.height - th) / 2 };
    }
    if (side === "bottom") {
      return { left: rect.left + (rect.width - tw) / 2, top: rect.bottom + TRIGGER_GAP };
    }
    return { left: rect.left + (rect.width - tw) / 2, top: rect.top - th - TRIGGER_GAP };
  };

  let side = preferredSide;
  let pos = place(side);

  // Flip to opposite side if preferred side overflows the viewport
  if (side === "top" && pos.top < VIEWPORT_PAD) {
    side = "bottom";
    pos = place(side);
  } else if (side === "bottom" && pos.top + th > vh - VIEWPORT_PAD) {
    side = "top";
    pos = place(side);
  } else if (side === "right" && pos.left + tw > vw - VIEWPORT_PAD) {
    side = "left";
    pos = place(side);
  } else if (side === "left" && pos.left < VIEWPORT_PAD) {
    side = "right";
    pos = place(side);
  }

  return {
    left: Math.round(Math.max(VIEWPORT_PAD, Math.min(vw - tw - VIEWPORT_PAD, pos.left))),
    top: Math.round(Math.max(VIEWPORT_PAD, Math.min(vh - th - VIEWPORT_PAD, pos.top))),
  };
}

export function TooltipHost() {
  const [active, setActive] = useState<ActiveTooltip | null>(null);
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<number | null>(null);
  const warmUntilRef = useRef<number>(0);
  const pendingTargetRef = useRef<HTMLElement | null>(null);
  const visibleRef = useRef(false);

  useEffect(() => {
    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const hide = (recordWarm = true) => {
      clearTimer();
      if (recordWarm && visibleRef.current) {
        warmUntilRef.current = Date.now() + WARM_WINDOW_MS;
      }
      pendingTargetRef.current = null;
      visibleRef.current = false;
      setActive(null);
      setCoords(null);
    };

    const scheduleShow = (target: HTMLElement, immediate: boolean) => {
      const text = target.getAttribute("data-dw-tip");
      if (!text) {
        hide(false);
        return;
      }
      clearTimer();
      pendingTargetRef.current = target;

      const sub = target.getAttribute("data-dw-tip-sub") ?? "";
      const kbd = target.getAttribute("data-dw-tip-kbd") ?? "";
      const sideAttr = target.getAttribute("data-dw-tip-side") as TooltipSide | null;
      const side: TooltipSide = sideAttr ?? "top";
      const delay = immediate || Date.now() < warmUntilRef.current ? 0 : OPEN_DELAY_MS;

      const commit = () => {
        if (pendingTargetRef.current !== target || !target.isConnected) return;
        visibleRef.current = true;
        const fallback = target.querySelector<HTMLElement>("[data-dw-tip-fallback]");
        const detail = fallback && !fallback.offsetWidth
          ? [sub, fallback.dataset.dwTipFallback].filter(Boolean).join("\n")
          : sub;
        setActive({ text, sub: detail, kbd, side, target });
      };

      if (delay === 0) commit();
      else timerRef.current = window.setTimeout(commit, delay);
    };

    const onPointerOver = (e: PointerEvent) => {
      if (e.buttons !== 0) return;
      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-dw-tip]");
      if (!el) return;
      if (el === pendingTargetRef.current) return;
      scheduleShow(el, false);
    };

    const onPointerOut = (e: PointerEvent) => {
      const cur = pendingTargetRef.current;
      if (!cur) return;
      const related = e.relatedTarget as Node | null;
      if (!related || !cur.contains(related)) {
        hide(true);
      }
    };

    const onFocusIn = (e: FocusEvent) => {
      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-dw-tip]");
      if (!el) return;
      try {
        if (el.matches(":focus-visible")) {
          scheduleShow(el, true);
        }
      } catch {
        // Fallback when :focus-visible selector is unsupported
      }
    };

    const onFocusOut = () => hide(false);
    const onPointerDown = () => hide(false);
    const onScroll = () => {
      if (visibleRef.current || pendingTargetRef.current) hide(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (visibleRef.current || pendingTargetRef.current)) {
        hide(false);
      }
    };

    document.addEventListener("pointerover", onPointerOver, true);
    document.addEventListener("pointerout", onPointerOut, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", onFocusOut, true);
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    window.addEventListener("keydown", onKeyDown, true);

    return () => {
      clearTimer();
      document.removeEventListener("pointerover", onPointerOver, true);
      document.removeEventListener("pointerout", onPointerOut, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("focusout", onFocusOut, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, []);

  const notePreview = active?.target.hasAttribute("data-dw-tip-note");
  useEffect(() => {
    if (!active || !tipRef.current) return;
    if (!active.target.isConnected) {
      setActive(null);
      return;
    }
    // Place note previews outside the whole block, clear of its subtask controls.
    const block = notePreview && active.target.closest<HTMLElement>(".dw-event-block");
    setCoords(computePosition(block || active.target, tipRef.current, active.side));
  }, [active, notePreview]);

  if (!active || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={tipRef}
      role="tooltip"
      className={`dw-tooltip${coords ? " is-visible" : ""}`}
      style={coords ? { left: `${coords.left}px`, top: `${coords.top}px` } : { left: 0, top: 0 }}
    >
      <span className={`dw-tooltip-text${notePreview ? " is-note" : ""}`}>{active.text}</span>
      {active.sub && (
        active.sub.includes("\n") || STRUCTURED_ROW_RE.test(active.sub) ? (
          <div className="dw-tooltip-rows">
            {active.sub.split("\n").filter(Boolean).map((line, idx) => {
              const sep = line.indexOf("：");
              if (sep === -1) return <span key={idx} className="dw-tooltip-row-full">{line}</span>;
              const label = line.slice(0, sep);
              const val = line.slice(sep + 1);
              const cls =
                label === "完成"
                  ? " is-done tabular-nums"
                  : label === "标签"
                    ? " is-tag"
                    : label === "优先"
                      ? val === "P1"
                        ? " is-p1"
                        : val === "P2"
                          ? " is-p2"
                          : ""
                      : label === "备注"
                        ? " is-note"
                        : label === "安排" || label === "周期" || label === "进度" || label === "专注"
                          ? " tabular-nums"
                          : "";
              return (
                <div key={idx} className="dw-tooltip-row">
                  <span className="dw-tooltip-row-label">{label}</span>
                  <span className={`dw-tooltip-row-value${cls}`}>{val}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <span className="dw-tooltip-sub">{active.sub}</span>
        )
      )}
      {active.kbd && <kbd className="dw-kbd">{active.kbd}</kbd>}
    </div>,
    document.body,
  );
}
