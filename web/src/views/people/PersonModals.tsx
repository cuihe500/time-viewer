import { GitMerge } from "lucide-react";
import { type FormEvent, useState } from "react";
import { ApiError } from "@/api/client";
import {
  type Person,
  useCreatePersonMutation,
  useMergePersonMutation,
  useUpdatePersonMutation,
} from "@/api/people";
import type { ProjectMember } from "@/api/projects";
import { ModalFrame, PROJECT_COLORS } from "@/components/ModalFrame";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const RELATION_PRESETS = ["伴侣", "好友", "同事", "家人", "客户", "物业"];

export function PersonFormModal({
  editing,
  collaborators,
  onClose,
  onSaved,
}: {
  editing: Person | null;
  collaborators: ProjectMember[];
  onClose: () => void;
  onSaved: (person: Person) => void;
}) {
  const createMutation = useCreatePersonMutation();
  const updateMutation = useUpdatePersonMutation();

  const [name, setName] = useState(editing?.name ?? "");
  const [relation, setRelation] = useState(editing?.relation ?? "");
  const [aliasesText, setAliasesText] = useState((editing?.aliases ?? []).join("、"));
  const [color, setColor] = useState(editing?.avatar_color ?? "#9b88cf");
  const [linkedUserId, setLinkedUserId] = useState(editing?.linked_user_id ?? "");
  const [notes, setNotes] = useState(editing?.notes ?? "");
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const aliases = aliasesText
      .split(/[,，、\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      let saved: Person;
      if (editing) {
        saved = await updateMutation.mutateAsync({
          personId: editing.id,
          payload: {
            name: name.trim(),
            relation: relation.trim(),
            aliases,
            avatar_color: color,
            linked_user_id: linkedUserId || null,
            notes: notes.trim(),
          },
        });
      } else {
        saved = await createMutation.mutateAsync({
          name: name.trim(),
          relation: relation.trim(),
          aliases,
          avatar_color: color,
          linked_user_id: linkedUserId || null,
          notes: notes.trim(),
        });
      }
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "保存人物失败");
    }
  };

  return (
    <ModalFrame title={editing ? "编辑人物档案" : "添加人物档案"} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="text-xs font-medium text-[var(--tv-text-muted)]">主名称</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：女友、老王、物业"
              className="w-full rounded-xl border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3 py-2 text-sm outline-none focus:border-[var(--tv-primary)]"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-[var(--tv-text-muted)]">关系标签</label>
            <input
              type="text"
              value={relation}
              onChange={(e) => setRelation(e.target.value)}
              placeholder="例如：伴侣 / 同事 / 好友"
              className="w-full rounded-xl border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3 py-2 text-sm outline-none focus:border-[var(--tv-primary)]"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {RELATION_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setRelation(preset)}
              className={cn(
                "cursor-pointer rounded-full border px-2.5 py-0.5 text-[11px] transition-colors",
                relation === preset
                  ? "border-[var(--tv-primary)] bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]"
                  : "border-[var(--tv-border)] text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]",
              )}
            >
              {preset}
            </button>
          ))}
        </div>

        <div className="space-y-1">
          <label className="text-xs font-medium text-[var(--tv-text-muted)]">
            别名（逗号或顿号分隔，AI 拆解提及别名时会自动归一化到此人）
          </label>
          <input
            type="text"
            value={aliasesText}
            onChange={(e) => setAliasesText(e.target.value)}
            placeholder="例如：宝贝、小美、王工"
            className="w-full rounded-xl border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3 py-2 text-xs outline-none focus:border-[var(--tv-primary)]"
          />
        </div>

        {collaborators.length > 0 && (
          <div className="space-y-1">
            <label className="text-xs font-medium text-[var(--tv-text-muted)]">
              关联共同项目注册成员（可选，自动聚合其负责的共同排期）
            </label>
            <select
              value={linkedUserId}
              onChange={(e) => setLinkedUserId(e.target.value)}
              className="w-full rounded-xl border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3 py-2 text-xs outline-none focus:border-[var(--tv-primary)]"
            >
              <option value="">不关联系统账号</option>
              {collaborators.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.display_name} (@{m.username})
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="space-y-1">
          <label className="text-xs font-medium text-[var(--tv-text-muted)]">头像柔色</label>
          <div className="flex items-center gap-2">
            {PROJECT_COLORS.map((swatch) => (
              <button
                key={swatch}
                type="button"
                onClick={() => setColor(swatch)}
                className={cn(
                  "h-6 w-6 cursor-pointer rounded-full",
                  color === swatch && "ring-2 ring-[var(--tv-text)] ring-offset-2",
                )}
                style={{ backgroundColor: swatch }}
              />
            ))}
          </div>
        </div>

        <div className="space-y-1">
          <label className="text-xs font-medium text-[var(--tv-text-muted)]">个人备忘 / 偏好（仅自己可见）</label>
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="记录喜好、联系方式或注意事项..."
            className="w-full rounded-xl border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3 py-2 text-xs outline-none focus:border-[var(--tv-primary)]"
          />
        </div>

        {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            取消
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={createMutation.isPending || updateMutation.isPending}
          >
            {editing ? "保存修改" : "创建人物"}
          </Button>
        </div>
      </form>
    </ModalFrame>
  );
}

export function MergePersonModal({
  target,
  candidates,
  onClose,
  onMerged,
}: {
  target: Person;
  candidates: Person[];
  onClose: () => void;
  onMerged: (merged: Person) => void;
}) {
  const mergeMutation = useMergePersonMutation();
  const [sourceId, setSourceId] = useState("");
  const [error, setError] = useState<string | null>(null);

  const handleMerge = async () => {
    if (!sourceId) return;
    setError(null);
    try {
      const merged = await mergeMutation.mutateAsync({ targetId: target.id, sourceId });
      onMerged(merged);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "合并失败");
    }
  };

  return (
    <ModalFrame title={`将重复人物合并入「${target.name}」`} onClose={onClose}>
      <div className="space-y-4">
        <p className="text-xs leading-relaxed text-[var(--tv-text-muted)]">
          被合并人物的名称与别名会自动并入「{target.name}」的别名列表，其关联的所有等待跟进、承诺与备忘事项将无损迁移。
        </p>

        <select
          value={sourceId}
          onChange={(e) => setSourceId(e.target.value)}
          className="w-full rounded-xl border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3 py-2 text-xs outline-none focus:border-[var(--tv-primary)]"
          aria-label="选择要合并的重复人物"
        >
          <option value="">选择要并入的重复人物...</option>
          {candidates.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.aliases.length > 0 ? `（别名：${p.aliases.join("、")}）` : ""} · {p.total_linked_count} 条关联
            </option>
          ))}
        </select>

        {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}

        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>
            取消
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!sourceId || mergeMutation.isPending}
            onClick={handleMerge}
          >
            <GitMerge className="h-3.5 w-3.5" />
            {mergeMutation.isPending ? "合并中..." : "确认合并别名"}
          </Button>
        </div>
      </div>
    </ModalFrame>
  );
}
