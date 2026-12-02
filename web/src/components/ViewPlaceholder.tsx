import type { LucideIcon } from "lucide-react";
import { useProjectsQuery } from "@/api/projects";
import { formatSpaceScopeLabel, useAppStore } from "@/stores/appStore";

interface ViewPlaceholderProps {
  icon: LucideIcon;
  title: string;
  subtitle: string;
  phase: string;
  highlights: readonly string[];
}

const ITEM_TYPE_TOKENS = [
  { label: "待办任务", bg: "var(--tv-type-task-bg)", fg: "var(--tv-type-task-fg)", dot: "var(--tv-type-task-dot)" },
  { label: "日程会议", bg: "var(--tv-type-event-bg)", fg: "var(--tv-type-event-fg)", dot: "var(--tv-type-event-dot)" },
  { label: "等待跟进", bg: "var(--tv-type-followup-bg)", fg: "var(--tv-type-followup-fg)", dot: "var(--tv-type-followup-dot)" },
  { label: "备忘承诺", bg: "var(--tv-type-memo-bg)", fg: "var(--tv-type-memo-fg)", dot: "var(--tv-type-memo-dot)" },
  { label: "周期事项", bg: "var(--tv-type-recurring-bg)", fg: "var(--tv-type-recurring-fg)", dot: "var(--tv-type-recurring-dot)" },
  { label: "里程碑", bg: "var(--tv-type-milestone-bg)", fg: "var(--tv-type-milestone-fg)", dot: "var(--tv-type-milestone-dot)" },
] as const;

export function ViewPlaceholder({
  icon: Icon,
  title,
  subtitle,
  phase,
  highlights,
}: ViewPlaceholderProps) {
  const spaceScope = useAppStore((state) => state.spaceScope);
  const projectsQuery = useProjectsQuery(true);
  const selectedProjectName =
    spaceScope.kind !== "all" && spaceScope.projectId
      ? projectsQuery.data?.find((p) => p.id === spaceScope.projectId)?.name
      : undefined;

  return (
    <section className="mx-auto flex w-full max-w-4xl flex-col gap-5">
      <div className="tv-card p-6 md:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[var(--tv-primary-soft)] text-[var(--tv-primary)]">
              <Icon className="h-6 w-6" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
                <span className="rounded-full bg-[var(--tv-surface-subtle)] px-2.5 py-0.5 text-xs text-[var(--tv-text-muted)]">
                  {phase}
                </span>
                <span className="rounded-full bg-[var(--tv-primary-soft)] px-2.5 py-0.5 text-xs font-medium text-[var(--tv-primary)]">
                  {formatSpaceScopeLabel(spaceScope, selectedProjectName)}
                </span>
              </div>
              <p className="mt-1.5 text-sm leading-relaxed text-[var(--tv-text-muted)]">{subtitle}</p>
            </div>
          </div>
        </div>

        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          {highlights.map((item) => (
            <div
              key={item}
              className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-bg)] px-4 py-3 text-sm text-[var(--tv-text)]"
            >
              {item}
            </div>
          ))}
        </div>

        <div className="mt-6 border-t border-[var(--tv-border)] pt-5">
          <p className="mb-3 text-xs font-medium text-[var(--tv-text-subtle)]">
            统一事项模型 · 六大低饱和语义色标
          </p>
          <div className="flex flex-wrap gap-2">
            {ITEM_TYPE_TOKENS.map((token) => (
              <span
                key={token.label}
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium"
                style={{ backgroundColor: token.bg, color: token.fg }}
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: token.dot }} />
                {token.label}
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
