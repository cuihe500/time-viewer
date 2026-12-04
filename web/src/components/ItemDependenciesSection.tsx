import { ArrowRight, GitBranch, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import {
  type DependencyRelation,
  type ItemDependency,
  useCreateDependencyMutation,
  useDeleteDependencyMutation,
  useItemsQuery,
} from "@/api/items";
import { Button } from "@/components/ui/button";

const RELATION_LABELS: Record<DependencyRelation, string> = {
  finish_to_start: "完成后开始 (FS)",
  start_to_start: "同时开始 (SS)",
  finish_to_finish: "同时完成 (FF)",
};

export function ItemDependenciesSection({
  itemId,
  dependenciesIn,
  dependenciesOut,
  onSelectItem,
}: {
  itemId: string;
  dependenciesIn: ItemDependency[];
  dependenciesOut: ItemDependency[];
  onSelectItem?: (id: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [direction, setDirection] = useState<"predecessor" | "successor">("predecessor");
  const [targetId, setTargetId] = useState("");
  const [relation, setRelation] = useState<DependencyRelation>("finish_to_start");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const itemsQuery = useItemsQuery({ scope: "all", include_subtasks: false }, adding);
  const createDep = useCreateDependencyMutation();
  const deleteDep = useDeleteDependencyMutation();

  const existingIds = useMemo(() => {
    const s = new Set<string>([itemId]);
    for (const d of dependenciesIn) s.add(d.from_item_id);
    for (const d of dependenciesOut) s.add(d.to_item_id);
    return s;
  }, [itemId, dependenciesIn, dependenciesOut]);

  const candidates = useMemo(
    () => (itemsQuery.data ?? []).filter((it) => !existingIds.has(it.id)),
    [itemsQuery.data, existingIds],
  );

  const handleCreate = () => {
    if (!targetId) return;
    setErrorMsg(null);
    const payload =
      direction === "predecessor"
        ? { from_item_id: targetId, to_item_id: itemId, relation }
        : { from_item_id: itemId, to_item_id: targetId, relation };

    createDep.mutate(payload, {
      onSuccess: () => {
        setTargetId("");
        setAdding(false);
      },
      onError: (err) => {
        setErrorMsg(err instanceof Error ? err.message : "创建依赖失败");
      },
    });
  };

  return (
    <section className="space-y-3 border-t border-[var(--tv-border)] pt-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--tv-text)]">
          <GitBranch className="h-3.5 w-3.5 text-[var(--tv-primary)]" />
          <span>前置与后置依赖</span>
          <span className="rounded-full bg-[var(--tv-surface-subtle)] px-1.5 py-0.5 text-[10px] font-normal text-[var(--tv-text-muted)]">
            {dependenciesIn.length + dependenciesOut.length}
          </span>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs"
          onClick={() => {
            setAdding((v) => !v);
            setErrorMsg(null);
          }}
        >
          <Plus className="h-3.5 w-3.5" />
          添加依赖
        </Button>
      </div>

      {adding && (
        <div className="space-y-2.5 rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface-subtle)]/50 p-3">
          <div className="grid grid-cols-2 gap-2">
            <select
              value={direction}
              onChange={(e) => setDirection(e.target.value as "predecessor" | "successor")}
              className="rounded-lg border border-[var(--tv-border)] bg-[var(--tv-surface)] px-2.5 py-1.5 text-xs text-[var(--tv-text)]"
              aria-label="依赖方向"
            >
              <option value="predecessor">前置任务（先做它）</option>
              <option value="successor">后置任务（再做它）</option>
            </select>
            <select
              value={relation}
              onChange={(e) => setRelation(e.target.value as DependencyRelation)}
              className="rounded-lg border border-[var(--tv-border)] bg-[var(--tv-surface)] px-2.5 py-1.5 text-xs text-[var(--tv-text)]"
              aria-label="依赖关系类型"
            >
              {Object.entries(RELATION_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          <select
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
            className="w-full rounded-lg border border-[var(--tv-border)] bg-[var(--tv-surface)] px-2.5 py-1.5 text-xs text-[var(--tv-text)]"
            aria-label="选择关联事项"
          >
            <option value="">选择要关联的事项...</option>
            {candidates.map((it) => (
              <option key={it.id} value={it.id}>
                [{it.project.name}] {it.title}
              </option>
            ))}
          </select>

          {errorMsg && (
            <p className="rounded-lg bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-700 dark:text-rose-300">
              {errorMsg}
            </p>
          )}

          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>
              取消
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!targetId || createDep.isPending}
              onClick={handleCreate}
            >
              确认关联
            </Button>
          </div>
        </div>
      )}

      {dependenciesIn.length === 0 && dependenciesOut.length === 0 ? (
        <p className="text-xs text-[var(--tv-text-subtle)]">
          暂无依赖关系。设置前置依赖后，甘特图将自动绘制连线并支持延期联动顺延。
        </p>
      ) : (
        <div className="space-y-2">
          {dependenciesIn.map((dep) => (
            <div
              key={dep.id}
              className="flex items-center justify-between gap-2 rounded-xl border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3 py-2 text-xs"
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 rounded bg-[var(--tv-surface-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--tv-text-muted)]">
                  前置
                </span>
                <button
                  type="button"
                  onClick={() => onSelectItem?.(dep.from_item_id)}
                  className="truncate font-medium text-[var(--tv-text)] hover:text-[var(--tv-primary)] hover:underline"
                >
                  {dep.from_item_title}
                </button>
                <ArrowRight className="h-3 w-3 shrink-0 text-[var(--tv-text-subtle)]" />
                <span className="shrink-0 text-[10px] text-[var(--tv-text-subtle)]">当前</span>
              </div>
              <button
                type="button"
                onClick={() => deleteDep.mutate({ dependencyId: dep.id })}
                className="cursor-pointer rounded p-1 text-[var(--tv-text-subtle)] hover:bg-rose-500/10 hover:text-rose-600"
                title="解除依赖"
                aria-label="解除前置依赖"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}

          {dependenciesOut.map((dep) => (
            <div
              key={dep.id}
              className="flex items-center justify-between gap-2 rounded-xl border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3 py-2 text-xs"
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 rounded bg-[var(--tv-primary-soft)] px-1.5 py-0.5 text-[10px] text-[var(--tv-primary)]">
                  后置
                </span>
                <span className="shrink-0 text-[10px] text-[var(--tv-text-subtle)]">当前</span>
                <ArrowRight className="h-3 w-3 shrink-0 text-[var(--tv-text-subtle)]" />
                <button
                  type="button"
                  onClick={() => onSelectItem?.(dep.to_item_id)}
                  className="truncate font-medium text-[var(--tv-text)] hover:text-[var(--tv-primary)] hover:underline"
                >
                  {dep.to_item_title}
                </button>
              </div>
              <button
                type="button"
                onClick={() => deleteDep.mutate({ dependencyId: dep.id })}
                className="cursor-pointer rounded p-1 text-[var(--tv-text-subtle)] hover:bg-rose-500/10 hover:text-rose-600"
                title="解除依赖"
                aria-label="解除后置依赖"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
