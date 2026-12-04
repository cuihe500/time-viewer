import { DndContext, type DragEndEvent, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { CalendarClock, Plus, X } from "lucide-react";
import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type CascadeItemChange,
  type Item,
  type ItemDependency,
  scopeToQueryParams,
  useCreateDependencyMutation,
  useDeleteDependencyMutation,
  useDependenciesQuery,
  useItemsQuery,
  useRescheduleItemMutation,
} from "@/api/items";
import { useProjectsQuery } from "@/api/projects";
import { UnscheduledPoolPanel } from "@/components/UnscheduledPoolPanel";
import { Button } from "@/components/ui/button";
import {
  type DragMode,
  type GanttBarGeometry,
  type GanttGroupBy,
  type GanttZoom,
  buildDropSchedule,
  buildSwimlanes,
  buildTimelineWindow,
  computeBarGeometry,
  computeDragRescheduleDates,
  computeMemberWorkload,
  getItemSpan,
  isUnscheduledPoolItem,
  xToDate,
} from "@/lib/ganttUtils";
import { startOfLocalDay } from "@/lib/itemUtils";
import { useAppStore } from "@/stores/appStore";
import { GanttCascadeModal } from "./GanttCascadeModal";
import { GanttHoverCard } from "./GanttHoverCard";
import { GanttTimelineGrid } from "./GanttTimelineGrid";
import { GanttToolbar } from "./GanttToolbar";

interface ActiveBarDrag {
  item: Item;
  mode: DragMode;
  originClientX: number;
  deltaDays: number;
}

interface PendingCascade {
  item: Item;
  start_at: string | null;
  due_at: string | null;
  cascaded: CascadeItemChange[];
}

export function GanttView() {
  const spaceScope = useAppStore((s) => s.spaceScope);
  const setSelectedItemId = useAppStore((s) => s.setSelectedItemId);
  const setQuickCreateOpen = useAppStore((s) => s.setQuickCreateOpen);

  const [zoom, setZoom] = useState<GanttZoom>("week");
  const [groupBy, setGroupBy] = useState<GanttGroupBy>("project");
  const [showWorkload, setShowWorkload] = useState(false);
  const [showDependencies, setShowDependencies] = useState(true);
  const [poolOpen, setPoolOpen] = useState(true);
  const [expandedParents, setExpandedParents] = useState<Set<string>>(() => new Set());
  const [activeDrag, setActiveDrag] = useState<ActiveBarDrag | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{ item: Item; x: number; y: number } | null>(null);
  const [linkSource, setLinkSource] = useState<Item | null>(null);
  const [pendingCascade, setPendingCascade] = useState<PendingCascade | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const dropZoneElRef = useRef<HTMLDivElement | null>(null);
  const didDragRef = useRef(false);

  const scopeParams = useMemo(() => scopeToQueryParams(spaceScope), [spaceScope]);
  const projectsQuery = useProjectsQuery(true);
  const itemsQuery = useItemsQuery({ ...scopeParams, include_subtasks: true });
  const depsQuery = useDependenciesQuery(scopeParams);

  const rescheduleMutation = useRescheduleItemMutation();
  const createDepMutation = useCreateDependencyMutation();
  const deleteDepMutation = useDeleteDependencyMutation();

  const items = itemsQuery.data ?? [];
  const projects = projectsQuery.data ?? [];
  const dependencies = depsQuery.data ?? [];

  const timeline = useMemo(() => buildTimelineWindow(zoom), [zoom]);
  const poolItems = useMemo(() => items.filter(isUnscheduledPoolItem), [items]);
  const { swimlanes, rowByItemId, totalHeightPx } = useMemo(
    () => buildSwimlanes(items, projects, groupBy, expandedParents),
    [items, projects, groupBy, expandedParents],
  );
  const workloadRows = useMemo(
    () => (showWorkload ? computeMemberWorkload(items, timeline.windowStart, timeline.totalDays) : []),
    [showWorkload, items, timeline.windowStart, timeline.totalDays],
  );

  const geometryByItemId = useMemo(() => {
    const map = new Map<string, GanttBarGeometry>();
    for (const row of rowByItemId.values()) {
      const span = getItemSpan(row.item);
      if (!span) continue;
      const isActive = activeDrag?.item.id === row.item.id;
      map.set(
        row.item.id,
        computeBarGeometry(
          span,
          timeline.windowStart,
          timeline.pxPerDay,
          isActive ? activeDrag.deltaDays : 0,
          isActive ? activeDrag.mode : "move",
        ),
      );
    }
    return map;
  }, [rowByItemId, timeline.windowStart, timeline.pxPerDay, activeDrag]);

  const hasInitializedScrollRef = useRef(false);

  const scrollToToday = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ left: Math.max(0, timeline.todayOffsetDays * timeline.pxPerDay - 108), behavior: "smooth" });
  }, [timeline.todayOffsetDays, timeline.pxPerDay]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollLeft = Math.max(0, timeline.todayOffsetDays * timeline.pxPerDay - 108);
    hasInitializedScrollRef.current = true;
  }, [zoom, timeline.todayOffsetDays, timeline.pxPerDay, itemsQuery.isLoading]);

  const showTempNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((curr) => (curr === msg ? null : curr)), 3200);
  }, []);

  const commitBarDrag = useCallback(
    async (drag: ActiveBarDrag) => {
      if (drag.deltaDays === 0) return;
      const dates = computeDragRescheduleDates(drag.item, drag.deltaDays, drag.mode);
      if (dependencies.some((d) => d.from_item_id === drag.item.id)) {
        try {
          const preview = await rescheduleMutation.mutateAsync({
            itemId: drag.item.id,
            payload: { ...dates, cascade_dependents: true, dry_run: true },
          });
          if (preview.cascaded.length > 0) {
            setPendingCascade({ item: drag.item, ...dates, cascaded: preview.cascaded });
            return;
          }
        } catch {
          // fallback to single move
        }
      }
      rescheduleMutation.mutate(
        { itemId: drag.item.id, payload: { ...dates, cascade_dependents: false, dry_run: false } },
        { onSuccess: () => showTempNotice(`已调整「${drag.item.title}」排期`) },
      );
    },
    [dependencies, rescheduleMutation, showTempNotice],
  );

  useEffect(() => {
    if (!activeDrag) return;
    const onMove = (e: PointerEvent) => {
      const dx = e.clientX - activeDrag.originClientX;
      if (Math.abs(dx) > 3) didDragRef.current = true;
      const deltaDays = Math.round(dx / timeline.pxPerDay);
      setActiveDrag((prev) => (prev && prev.deltaDays !== deltaDays ? { ...prev, deltaDays } : prev));
    };
    const onUp = () => {
      const finished = activeDrag;
      setActiveDrag(null);
      if (finished.deltaDays !== 0) void commitBarDrag(finished);
      window.setTimeout(() => {
        didDragRef.current = false;
      }, 60);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp, { once: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [activeDrag, timeline.pxPerDay, commitBarDrag]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const handlePoolDragEnd = (event: DragEndEvent) => {
    const data = event.active.data.current as { kind?: string; item?: Item } | undefined;
    if (data?.kind !== "pool-item" || !data.item || event.over?.id !== "gantt-timeline-dropzone") return;
    const dropEl = dropZoneElRef.current;
    const translated = event.active.rect.current.translated;
    if (!dropEl || !translated) return;

    const relX = Math.max(0, translated.left + translated.width / 2 - dropEl.getBoundingClientRect().left);
    const targetDay = xToDate(relX, timeline.windowStart, timeline.pxPerDay);
    const schedule = buildDropSchedule(targetDay, 1);

    rescheduleMutation.mutate(
      { itemId: data.item.id, payload: { ...schedule, cascade_dependents: false, dry_run: false } },
      {
        onSuccess: () =>
          showTempNotice(`已将「${data.item!.title}」落定到 ${targetDay.getMonth() + 1}月${targetDay.getDate()}日`),
      },
    );
  };

  const handleQuickScheduleToday = (item: Item) => {
    const schedule = buildDropSchedule(startOfLocalDay(new Date()), 1);
    rescheduleMutation.mutate(
      { itemId: item.id, payload: { ...schedule, cascade_dependents: false, dry_run: false } },
      { onSuccess: () => showTempNotice(`已将「${item.title}」快速排到今天`) },
    );
  };

  const handleClickItem = (item: Item) => {
    if (didDragRef.current) return;
    if (linkSource) {
      if (linkSource.id === item.id) return setLinkSource(null);
      createDepMutation.mutate(
        { from_item_id: linkSource.id, to_item_id: item.id, relation: "finish_to_start" },
        {
          onSuccess: () => {
            showTempNotice(`已建立依赖：${linkSource.title} → ${item.title}`);
            setLinkSource(null);
          },
          onError: (err) => {
            showTempNotice(err instanceof Error ? err.message : "无法建立该依赖关系");
            setLinkSource(null);
          },
        },
      );
      return;
    }
    setSelectedItemId(item.id);
  };

  const handleDeleteDependency = (dep: ItemDependency) => {
    deleteDepMutation.mutate(
      { dependencyId: dep.id },
      { onSuccess: () => showTempNotice(`已解除依赖：${dep.from_item_title} → ${dep.to_item_title}`) },
    );
  };

  const applyPendingCascade = (cascade: boolean) => {
    if (!pendingCascade) return;
    const target = pendingCascade;
    rescheduleMutation.mutate(
      {
        itemId: target.item.id,
        payload: { start_at: target.start_at, due_at: target.due_at, cascade_dependents: cascade, dry_run: false },
      },
      {
        onSuccess: (res) => {
          showTempNotice(
            cascade
              ? `已调整「${target.item.title}」并联动顺延 ${res.cascaded.length} 个后置事项`
              : `仅移动「${target.item.title}」排期`,
          );
          setPendingCascade(null);
        },
      },
    );
  };

  return (
    <DndContext sensors={sensors} onDragEnd={handlePoolDragEnd}>
      <div className="flex h-full min-h-[540px] flex-col gap-3.5">
        <GanttToolbar
          zoom={zoom}
          groupBy={groupBy}
          showWorkload={showWorkload}
          showDependencies={showDependencies}
          dependencyCount={dependencies.length}
          poolOpen={poolOpen}
          poolCount={poolItems.length}
          onChangeZoom={setZoom}
          onChangeGroupBy={setGroupBy}
          onToggleWorkload={() => setShowWorkload((v) => !v)}
          onToggleDependencies={() => setShowDependencies((v) => !v)}
          onScrollToToday={scrollToToday}
          onOpenCreate={() => setQuickCreateOpen(true)}
          onTogglePool={() => setPoolOpen((v) => !v)}
        />

        {linkSource && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--tv-primary)]/40 bg-[var(--tv-primary-soft)]/70 px-3.5 py-2 text-xs text-[var(--tv-primary)]">
            <span>
              依赖连线模式：已选中前置事项「<strong>{linkSource.title}</strong>」，请点击后置事项建立依赖。
            </span>
            <button type="button" onClick={() => setLinkSource(null)} className="inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-0.5 hover:bg-black/5">
              <X className="h-3.5 w-3.5" /> 取消
            </button>
          </div>
        )}

        {notice && (
          <div className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface)] px-3.5 py-2 text-xs font-medium text-[var(--tv-text)] shadow-xs">
            {notice}
          </div>
        )}

        <div className="flex min-h-0 flex-1 gap-4">
          {itemsQuery.isLoading ? (
            <div className="tv-card flex flex-1 items-center justify-center text-sm text-[var(--tv-text-muted)]">
              正在加载甘特时间轴...
            </div>
          ) : swimlanes.length === 0 && poolItems.length === 0 ? (
            <div className="tv-card flex flex-1 flex-col items-center justify-center gap-3 p-10 text-center">
              <CalendarClock className="h-9 w-9 text-[var(--tv-primary)]/70" />
              <p className="text-sm font-semibold text-[var(--tv-text)]">当前视角下暂无排期事项</p>
              <Button size="sm" variant="primary" onClick={() => setQuickCreateOpen(true)}>
                <Plus className="h-3.5 w-3.5" /> 新建排期事项
              </Button>
            </div>
          ) : (
            <GanttTimelineGrid
              scrollRef={scrollRef}
              dropZoneElRef={dropZoneElRef}
              zoom={zoom}
              timeline={timeline}
              swimlanes={swimlanes}
              rowByItemId={rowByItemId}
              geometryByItemId={geometryByItemId}
              totalHeightPx={totalHeightPx}
              dependencies={dependencies}
              showDependencies={showDependencies}
              showWorkload={showWorkload}
              workloadRows={workloadRows}
              draggingItemId={activeDrag?.item.id ?? null}
              linkSourceId={linkSource?.id ?? null}
              onToggleExpand={(id) =>
                setExpandedParents((prev) => {
                  const next = new Set(prev);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                })
              }
              onStartDrag={(e: ReactPointerEvent, item: Item, mode: DragMode) => {
                if (linkSource || e.button !== 0) return;
                setHoverInfo(null);
                didDragRef.current = false;
                setActiveDrag({ item, mode, originClientX: e.clientX, deltaDays: 0 });
              }}
              onClickItem={handleClickItem}
              onStartLink={(item) => setLinkSource(item)}
              onDeleteDependency={handleDeleteDependency}
              onHoverItem={(item: Item, e: ReactMouseEvent) => {
                if (!activeDrag) setHoverInfo({ item, x: e.clientX, y: e.clientY });
              }}
              onLeaveItem={() => setHoverInfo(null)}
            />
          )}

          <UnscheduledPoolPanel
            items={poolItems}
            open={poolOpen}
            onClose={() => setPoolOpen(false)}
            onSelectItem={setSelectedItemId}
            onQuickScheduleToday={handleQuickScheduleToday}
          />
        </div>

        {hoverInfo && !activeDrag && <GanttHoverCard item={hoverInfo.item} x={hoverInfo.x} y={hoverInfo.y} />}

        {pendingCascade && (
          <GanttCascadeModal
            movedTitle={pendingCascade.item.title}
            cascaded={pendingCascade.cascaded}
            submitting={rescheduleMutation.isPending}
            onCancel={() => setPendingCascade(null)}
            onMoveSingleOnly={() => applyPendingCascade(false)}
            onConfirmCascade={() => applyPendingCascade(true)}
          />
        )}
      </div>
    </DndContext>
  );
}
