import { Plus, Users, X } from "lucide-react";
import { useState } from "react";
import {
  type ItemPersonLink,
  type ItemPersonRole,
  PERSON_ROLE_LABELS,
  usePeopleQuery,
  useSetItemPeopleMutation,
} from "@/api/people";
import { Button } from "@/components/ui/button";

export function ItemPeopleSection({
  itemId,
  peopleLinks,
}: {
  itemId: string;
  peopleLinks: ItemPersonLink[];
}) {
  const [adding, setAdding] = useState(false);
  const [selectedPersonId, setSelectedPersonId] = useState("");
  const [selectedRole, setSelectedRole] = useState<ItemPersonRole>("participant");

  const peopleQuery = usePeopleQuery(adding);
  const setItemPeople = useSetItemPeopleMutation();

  const handleAdd = () => {
    if (!selectedPersonId) return;
    const exists = peopleLinks.some(
      (l) => l.person_id === selectedPersonId && l.role === selectedRole,
    );
    if (exists) {
      setAdding(false);
      return;
    }
    const nextLinks = [
      ...peopleLinks.map((l) => ({ person_id: l.person_id, role: l.role })),
      { person_id: selectedPersonId, role: selectedRole },
    ];
    setItemPeople.mutate(
      { itemId, links: nextLinks },
      {
        onSuccess: () => {
          setSelectedPersonId("");
          setAdding(false);
        },
      },
    );
  };

  const handleRemove = (personId: string, role: ItemPersonRole) => {
    const nextLinks = peopleLinks
      .filter((l) => !(l.person_id === personId && l.role === role))
      .map((l) => ({ person_id: l.person_id, role: l.role }));
    setItemPeople.mutate({ itemId, links: nextLinks });
  };

  return (
    <section className="space-y-3 border-t border-[var(--tv-border)] pt-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--tv-text)]">
          <Users className="h-3.5 w-3.5 text-[var(--tv-primary)]" />
          <span>关联人物（仅本人视角可见）</span>
          <span className="rounded-full bg-[var(--tv-surface-subtle)] px-1.5 py-0.5 text-[10px] font-normal text-[var(--tv-text-muted)]">
            {peopleLinks.length}
          </span>
        </div>
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setAdding((v) => !v)}>
          <Plus className="h-3.5 w-3.5" />
          关联人物
        </Button>
      </div>

      {adding && (
        <div className="space-y-2 rounded-xl border border-[var(--tv-border)] bg-[var(--tv-surface-subtle)]/50 p-3">
          <div className="grid grid-cols-2 gap-2">
            <select
              value={selectedPersonId}
              onChange={(e) => setSelectedPersonId(e.target.value)}
              className="rounded-lg border border-[var(--tv-border)] bg-[var(--tv-surface)] px-2.5 py-1.5 text-xs"
              aria-label="选择人物"
            >
              <option value="">选择人物档案...</option>
              {(peopleQuery.data ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.relation ? `（${p.relation}）` : ""}
                </option>
              ))}
            </select>
            <select
              value={selectedRole}
              onChange={(e) => setSelectedRole(e.target.value as ItemPersonRole)}
              className="rounded-lg border border-[var(--tv-border)] bg-[var(--tv-surface)] px-2.5 py-1.5 text-xs"
              aria-label="关联角色"
            >
              {Object.entries(PERSON_ROLE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>
              取消
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!selectedPersonId || setItemPeople.isPending}
              onClick={handleAdd}
            >
              确认关联
            </Button>
          </div>
        </div>
      )}

      {peopleLinks.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {peopleLinks.map((link) => (
            <span
              key={`${link.person_id}:${link.role}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--tv-border)] bg-[var(--tv-bg)] py-1 pr-2 pl-1.5 text-xs"
            >
              <span
                className="flex h-4.5 w-4.5 items-center justify-center rounded-full text-[9px] font-semibold text-white"
                style={{ backgroundColor: link.avatar_color }}
              >
                {link.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="font-medium text-[var(--tv-text)]">{link.name}</span>
              <span className="rounded bg-[var(--tv-surface-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--tv-text-muted)]">
                {PERSON_ROLE_LABELS[link.role]}
              </span>
              <button
                type="button"
                onClick={() => handleRemove(link.person_id, link.role)}
                className="cursor-pointer rounded-full p-0.5 text-[var(--tv-text-subtle)] hover:bg-rose-500/10 hover:text-rose-600"
                aria-label={`移除人物 ${link.name}`}
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}
    </section>
  );
}
