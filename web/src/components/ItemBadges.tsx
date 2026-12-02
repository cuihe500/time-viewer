import { Check, Clock, Sparkles, Star } from "lucide-react";
import type { Item, ItemType } from "@/api/items";
import { ITEM_TYPE_META, formatItemTimeBadge, getPriorityMeta } from "@/lib/itemUtils";
import { cn } from "@/lib/utils";

export function ItemTypeBadge({
  type,
  compact = false,
}: {
  type: ItemType;
  compact?: boolean;
}) {
  const meta = ITEM_TYPE_META[type];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full font-medium",
        compact ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-0.5 text-xs",
      )}
      style={{ backgroundColor: meta.bgVar, color: meta.fgVar }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: meta.dotVar }} />
      {compact ? meta.shortLabel : meta.label}
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: number }) {
  const meta = getPriorityMeta(priority);
  return (
    <span className={cn("inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium", meta.className)}>
      {meta.shortLabel}
    </span>
  );
}

export function ItemTimeBadge({
  item,
  now = new Date(),
}: {
  item: Pick<Item, "status" | "time_precision" | "fuzzy_time_label" | "start_at" | "due_at">;
  now?: Date;
}) {
  const badge = formatItemTimeBadge(item, now);
  const toneClass =
    badge.tone === "overdue"
      ? "bg-rose-500/12 text-rose-700 dark:text-rose-300"
      : badge.tone === "today"
        ? "bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]"
        : badge.tone === "fuzzy"
          ? "bg-[var(--tv-surface-subtle)] text-[var(--tv-text-muted)]"
          : "bg-[var(--tv-surface-subtle)] text-[var(--tv-text-muted)]";

  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium", toneClass)}>
      {badge.tone === "fuzzy" ? <Sparkles className="h-3 w-3 opacity-80" /> : <Clock className="h-3 w-3 opacity-80" />}
      {badge.label}
    </span>
  );
}

export function UserAvatar({
  displayName,
  color,
  size = "sm",
}: {
  displayName: string;
  color: string;
  size?: "xs" | "sm" | "md";
}) {
  const sizeClass =
    size === "xs"
      ? "h-5 w-5 text-[10px]"
      : size === "md"
        ? "h-7 w-7 text-xs"
        : "h-6 w-6 text-[11px]";
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white",
        sizeClass,
      )}
      style={{ backgroundColor: color }}
      title={displayName}
    >
      {displayName.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function ItemCheckButton({
  done,
  onToggle,
  label,
}: {
  done: boolean;
  onToggle: (e: React.MouseEvent) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={label}
      className={cn(
        "flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full border transition-all",
        done
          ? "border-emerald-500 bg-emerald-500 text-white"
          : "border-[var(--tv-border)] bg-[var(--tv-surface)] text-transparent hover:border-[var(--tv-primary)]",
      )}
    >
      <Check className="h-3 w-3 stroke-[2.75]" />
    </button>
  );
}

export function ItemStarButton({
  starred,
  onToggle,
  className,
}: {
  starred: boolean;
  onToggle: (e: React.MouseEvent) => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={starred ? "取消今日星标" : "星标为今日焦点"}
      title={starred ? "取消今日星标" : "星标为今日焦点"}
      className={cn(
        "cursor-pointer rounded-md p-1 transition-colors",
        starred
          ? "text-amber-500"
          : "text-[var(--tv-text-subtle)] hover:text-amber-500",
        className,
      )}
    >
      <Star className={cn("h-3.5 w-3.5", starred && "fill-amber-400")} />
    </button>
  );
}
