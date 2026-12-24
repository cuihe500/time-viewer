import { useCallback, useEffect, useRef, useState } from "react";
import type { Subtask, SubtaskSchedule, Task } from "../types/timeviewer";
import { snapMinutes } from "../utils/timelineLayout";

export interface SubtaskPointerDrag {
  pointerId: number;
  taskId: string;
  subtaskId: string;
  tagId: string;
  title: string;
  duration: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  moved: boolean;
  hoverDate: string | null;
  hoverTimelineStartMin: number | null;
  hoverInvalidReason: string | null;
}

export function subtaskDragKey(taskId: string, subtaskId: string): string {
  return JSON.stringify([taskId, subtaskId]);
}

export function useSubtaskPointerDrag(
  parents: Task[],
  selectedDate: string,
  snapStep: number,
  onSchedule: (task: Task, subtask: Subtask, next: SubtaskSchedule) => void,
  onNotify: (message: string) => void,
) {
  const [drag, setDrag] = useState<SubtaskPointerDrag | null>(null);
  const dragRef = useRef<SubtaskPointerDrag | null>(null);
  dragRef.current = drag;
  const suppressClickRef = useRef(false);
  const suppressCleanupRef = useRef<(() => void) | null>(null);

  const clearClickSuppression = useCallback(() => {
    suppressClickRef.current = false;
    suppressCleanupRef.current?.();
    suppressCleanupRef.current = null;
  }, []);

  const armClickSuppression = useCallback((waitForPointerUp: boolean) => {
    suppressCleanupRef.current?.();
    suppressClickRef.current = true;
    let timer: number | null = null;
    const scheduleRelease = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        suppressClickRef.current = false;
        timer = null;
        suppressCleanupRef.current = null;
      }, 0);
    };
    if (waitForPointerUp) {
      const onRelease = () => {
        window.removeEventListener("pointerup", onRelease, true);
        window.removeEventListener("pointercancel", onRelease, true);
        scheduleRelease();
      };
      window.addEventListener("pointerup", onRelease, true);
      window.addEventListener("pointercancel", onRelease, true);
      suppressCleanupRef.current = () => {
        window.removeEventListener("pointerup", onRelease, true);
        window.removeEventListener("pointercancel", onRelease, true);
        if (timer !== null) window.clearTimeout(timer);
      };
    } else {
      scheduleRelease();
      suppressCleanupRef.current = () => {
        if (timer !== null) window.clearTimeout(timer);
      };
    }
  }, []);

  useEffect(() => () => clearClickSuppression(), [clearClickSuppression]);

  const parentsRef = useRef(parents);
  parentsRef.current = parents;
  const dateRef = useRef(selectedDate);
  dateRef.current = selectedDate;
  const snapStepRef = useRef(snapStep);
  snapStepRef.current = snapStep;
  const scheduleRef = useRef(onSchedule);
  scheduleRef.current = onSchedule;
  const notifyRef = useRef(onNotify);
  notifyRef.current = onNotify;

  const startDrag = useCallback(
    (task: Task, subtask: Subtask, clientX: number, clientY: number, pointerId: number) => {
      if (task.deletedAt || task.mode !== "flex" || subtask.done) return;
      clearClickSuppression();
      const next: SubtaskPointerDrag = {
        pointerId,
        taskId: task.id,
        subtaskId: subtask.id,
        tagId: task.tagId,
        title: subtask.text,
        duration: subtask.schedule?.duration ?? 30,
        startX: clientX,
        startY: clientY,
        x: clientX,
        y: clientY,
        moved: false,
        hoverDate: null,
        hoverTimelineStartMin: null,
        hoverInvalidReason: null,
      };
      dragRef.current = next;
      setDrag(next);
    },
    [clearClickSuppression],
  );

  const shouldSuppressClick = useCallback(() => {
    if (!suppressClickRef.current) return false;
    clearClickSuppression();
    return true;
  }, [clearClickSuppression]);

  const isActive = drag !== null;
  useEffect(() => {
    if (!isActive) return;

    function resolveLive(cur: SubtaskPointerDrag, targetDate: string) {
      const liveTask = parentsRef.current.find(
        (t) => t.id === cur.taskId && !t.deletedAt && t.mode === "flex",
      );
      const liveSubtask = liveTask?.subtasks.find((s) => s.id === cur.subtaskId);
      const outOfRange = Boolean(
        liveTask && (targetDate < liveTask.dateStart || targetDate > (liveTask.dateEnd || liveTask.dateStart)),
      );
      const invalidReason =
        !liveTask || !liveSubtask || liveSubtask.done
          ? "该子任务目前不能安排时间"
          : outOfRange
            ? "子任务只能安排在母任务日期范围内"
            : null;
      return { liveTask, liveSubtask, invalidReason };
    }

    function hitTestTimeline(clientX: number, clientY: number, cur: SubtaskPointerDrag) {
      const hits = document.elementsFromPoint(clientX, clientY);
      const weekScrollEl = hits.find((el): el is HTMLElement => el.classList.contains("dw-week-scroll"));
      const weekColEl = hits.find((el): el is HTMLElement => el.hasAttribute("data-week-col"));
      const dayScrollEl = hits.find((el): el is HTMLElement => el.classList.contains("dw-timeline-scroll"));
      const dayGridEl = hits.find((el): el is HTMLElement => el.classList.contains("dw-timeline-grid"));

      const scrollEl = weekScrollEl && weekColEl ? weekScrollEl : dayScrollEl && dayGridEl ? dayScrollEl : null;
      const gridEl = weekScrollEl && weekColEl ? weekColEl : dayScrollEl && dayGridEl ? dayGridEl : null;
      const targetDate = weekColEl?.getAttribute("data-week-col") ?? dateRef.current;

      if (!scrollEl || !gridEl) {
        return {
          overTimeline: false,
          date: null as string | null,
          startMin: null as number | null,
          duration: cur.duration,
          title: cur.title,
          invalidReason: null as string | null,
        };
      }
      const scrollRect = scrollEl.getBoundingClientRect();
      const stickyTopEl = weekScrollEl ? scrollEl.querySelector<HTMLElement>(".dw-week-sticky-top") : null;
      const topEdge = stickyTopEl ? stickyTopEl.getBoundingClientRect().bottom : scrollRect.top;
      if (clientY < topEdge + 44) {
        scrollEl.scrollTop = Math.max(0, scrollEl.scrollTop - 12);
      } else if (clientY > scrollRect.bottom - 44) {
        scrollEl.scrollTop += 12;
      }
      const { liveSubtask, invalidReason } = resolveLive(cur, targetDate);
      const duration = liveSubtask?.schedule?.duration ?? cur.duration;
      const title = liveSubtask?.text ?? cur.title;
      if (invalidReason) {
        return { overTimeline: true, date: targetDate, startMin: null, duration, title, invalidReason };
      }
      const step = snapStepRef.current;
      const relY = clientY - gridEl.getBoundingClientRect().top;
      const lastStart = Math.floor((1440 - duration) / step) * step;
      const startMin = Math.max(0, Math.min(lastStart, snapMinutes(relY, step)));
      return { overTimeline: true, date: targetDate, startMin, duration, title, invalidReason: null };
    }

    function clear(suppressClick = false, waitForPointerUp = false) {
      if (suppressClick) armClickSuppression(waitForPointerUp);
      dragRef.current = null;
      setDrag(null);
    }

    function onPointerMove(e: PointerEvent) {
      const cur = dragRef.current;
      if (!cur || cur.pointerId !== e.pointerId) return;
      if (e.pointerType === "mouse" && e.buttons === 0) {
        clear(cur.moved);
        return;
      }
      const moved = cur.moved || Math.hypot(e.clientX - cur.startX, e.clientY - cur.startY) > 5;
      if (!moved) return;
      if (!cur.moved) {
        window.getSelection()?.removeAllRanges();
      }
      const hit = hitTestTimeline(e.clientX, e.clientY, cur);
      const next: SubtaskPointerDrag = {
        ...cur,
        x: e.clientX,
        y: e.clientY,
        moved: true,
        title: hit.title,
        duration: hit.duration,
        hoverDate: hit.date,
        hoverTimelineStartMin: hit.startMin,
        hoverInvalidReason: hit.invalidReason,
      };
      dragRef.current = next;
      setDrag(next);
    }

    function onPointerUp(e: PointerEvent) {
      const cur = dragRef.current;
      if (!cur || cur.pointerId !== e.pointerId) return;
      clear(cur.moved);
      if (!cur.moved) return;
      const hit = hitTestTimeline(e.clientX, e.clientY, cur);
      if (!hit.overTimeline || !hit.date) return;
      const { liveTask, liveSubtask, invalidReason } = resolveLive(cur, hit.date);
      const reason = hit.invalidReason ?? invalidReason;
      if (reason || !liveTask || !liveSubtask || hit.startMin === null) {
        notifyRef.current(reason ?? "该子任务目前不能安排时间");
        return;
      }
      scheduleRef.current(liveTask, liveSubtask, {
        date: hit.date,
        startMin: hit.startMin,
        duration: hit.duration,
      });
    }

    function onPointerCancel(e: PointerEvent) {
      const cur = dragRef.current;
      if (cur && cur.pointerId === e.pointerId) clear(cur.moved);
    }

    function onKeyDown(e: KeyboardEvent) {
      const cur = dragRef.current;
      if (e.key === "Escape" && cur) {
        e.preventDefault();
        e.stopPropagation();
        clear(cur.moved, true);
      }
    }

    function onBlur() {
      const cur = dragRef.current;
      if (cur) clear(cur.moved);
    }

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [isActive, armClickSuppression]);

  return {
    drag,
    draggingKey: drag?.moved ? subtaskDragKey(drag.taskId, drag.subtaskId) : null,
    startDrag,
    shouldSuppressClick,
  };
}
