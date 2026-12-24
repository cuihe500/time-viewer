import type { SettingsSection } from "./workspaceViewState";

export const SETTINGS_SECTION_ORDER: readonly SettingsSection[] = [
  "account",
  "appearance",
  "holidays",
  "tags",
  "timeline",
  "pomodoro",
  "data",
  "about",
];

const LEGACY_SECTION_ALIASES: Readonly<Record<string, SettingsSection>> = {
  schedule: "tags",
};

export function resolveSettingsSection(section?: string | null): SettingsSection {
  if (!section) return "account";
  if ((SETTINGS_SECTION_ORDER as readonly string[]).includes(section)) {
    return section as SettingsSection;
  }
  return LEGACY_SECTION_ALIASES[section] ?? "account";
}

export interface SectionLayoutMetric {
  id: SettingsSection;
  top: number;
  bottom: number;
}

export interface TargetScrollParams {
  containerScrollTop: number;
  containerTop: number;
  sectionTop: number;
  alignOffset: number;
  scrollHeight: number;
  clientHeight: number;
}

export function computeSectionTargetScrollTop({
  containerScrollTop,
  containerTop,
  sectionTop,
  alignOffset,
  scrollHeight,
  clientHeight,
}: TargetScrollParams): { targetTop: number; clamped: boolean } {
  const maxScroll = Math.max(0, scrollHeight - clientHeight);
  const rawTop = containerScrollTop + (sectionTop - containerTop) - alignOffset;
  const clampedTop = Math.max(0, Math.min(rawTop, maxScroll));
  return {
    targetTop: Math.round(clampedTop),
    clamped: rawTop > maxScroll + 2,
  };
}

export interface ActiveSectionParams {
  sections: readonly SectionLayoutMetric[];
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
  alignOffset: number;
}

export function computeActiveSettingsSection({
  sections,
  scrollTop,
  clientHeight,
  scrollHeight,
  alignOffset,
}: ActiveSectionParams): SettingsSection {
  if (sections.length === 0) return "appearance";

  const maxScroll = Math.max(0, scrollHeight - clientHeight);
  if (scrollTop <= 2) {
    return sections[0].id;
  }

  if (maxScroll > 0 && scrollTop >= maxScroll - 4) {
    return sections[sections.length - 1].id;
  }

  const leadOffset = Math.min(96, Math.max(24, Math.round(clientHeight * 0.18)));
  const anchorY = scrollTop + alignOffset + leadOffset;

  let active = sections[0].id;
  for (const section of sections) {
    if (section.top <= anchorY) {
      active = section.id;
    } else {
      break;
    }
  }
  return active;
}
