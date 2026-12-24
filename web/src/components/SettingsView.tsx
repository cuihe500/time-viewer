import {
  type CSSProperties,
  FormEvent,
  type KeyboardEvent,
  type MutableRefObject,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { CopySeparator } from "../copy-separator";
import { HolidayCalendarSettings } from "../holiday-calendar-status";
import { useHolidayCalendar } from "../holiday-calendar-sync";
import { Logo } from "../logo";
import { getTagColorLabel, TAG_COLOR_CSS } from "../types/timeviewer";
import { buildTagGroups, getTopLevelTags } from "../utils/tags";
import type {
  AppSettings,
  AuthUser,
  PomodoroState,
  ResolvedTheme,
  Tag,
  TagColor,
  Task,
  ThemeMode,
} from "../types/timeviewer";
import { AccountSettingsSection } from "./AccountSettingsSection";
import { DataBackupSettings } from "./DataBackupSettings";
import { PomodoroSettingsSection } from "./PomodoroSettingsSection";
import type { FocusRun } from "./FloatingPomodoro";
import {
  computeActiveSettingsSection,
  computeSectionTargetScrollTop,
  resolveSettingsSection,
  type SectionLayoutMetric,
} from "../utils/settingsScrollSpy";
import { useSaveAttempt } from "../utils/useSaveAttempt";
import type { SettingsSection, SettingsViewSnapshot } from "../utils/workspaceViewState";
import { FluentSelect } from "./FluentSelect";
import { NewTaskShortcutSetting } from "./NewTaskShortcutSetting";
import { ThemeModeIcon } from "./ThemeModeIcon";
import { THEME_STYLE_DESCRIPTIONS, THEME_STYLE_LABELS, THEME_STYLE_ORDER } from "../utils/theme";
import { tip } from "./TooltipHost";

interface SettingsNavItem {
  id: SettingsSection;
  label: string;
  previewTitle: string;
  icon: ReactNode;
}

interface SettingsNavGroup {
  id: string;
  label: string;
  items: readonly SettingsNavItem[];
}

const SECTION_ALIGN_OFFSET = 16;

const SETTINGS_NAV_GROUPS: readonly SettingsNavGroup[] = [
  {
    id: "interface",
    label: "账号与外观",
    items: [
      {
        id: "account",
        label: "账号与邀请",
        previewTitle: "账号与多用户管理",
        icon: (
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="8" r="4" />
            <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
          </svg>
        ),
      },
      {
        id: "appearance",
        label: "外观与显示",
        previewTitle: "外观与显示",
        icon: (
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2.5v2M12 19.5v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2.5 12h2M19.5 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
          </svg>
        ),
      },
      {
        id: "holidays",
        label: "法定节假日",
        previewTitle: "法定节假日数据",
        icon: (
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="4" width="18" height="17" rx="2.5" />
            <path d="M8 2.5v3M16 2.5v3M3 9.5h18" />
            <path d="M8.5 14h2.5M13.5 14h2M8.5 17.5h4" />
          </svg>
        ),
      },
    ],
  },
  {
    id: "schedule",
    label: "日程与专注",
    items: [
      {
        id: "tags",
        label: "任务标签",
        previewTitle: "任务标签",
        icon: (
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2.5 12.5V3h9.5l8.59 8.59a2 2 0 0 1 0 2.82z" />
            <circle cx="7.5" cy="7.5" r="1.2" fill="currentColor" stroke="none" />
          </svg>
        ),
      },
      {
        id: "timeline",
        label: "时间轴操作",
        previewTitle: "时间轴操作",
        icon: (
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3.5 2" />
          </svg>
        ),
      },
      {
        id: "pomodoro",
        label: "番茄专注",
        previewTitle: "番茄专注",
        icon: (
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="13.5" r="7.5" />
            <path d="M12 10v3.5l2.2 1.4" />
            <path d="M9.5 3.5h5M12 3.5V6" />
          </svg>
        ),
      },
    ],
  },
  {
    id: "system",
    label: "数据与关于",
    items: [
      {
        id: "data",
        label: "数据备份",
        previewTitle: "数据备份与恢复",
        icon: (
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <ellipse cx="12" cy="5.5" rx="8" ry="3" />
            <path d="M4 5.5v13c0 1.66 3.58 3 8 3s8-1.34 8-3v-13M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3" />
          </svg>
        ),
      },
      {
        id: "about",
        label: "关于",
        previewTitle: "关于 Time Viewer",
        icon: (
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 16v-4" />
            <circle cx="12" cy="8.2" r="0.95" fill="currentColor" stroke="none" />
          </svg>
        ),
      },
    ],
  },
];

const SETTINGS_SECTIONS: readonly SettingsNavItem[] = SETTINGS_NAV_GROUPS.flatMap((group) => group.items);

const SECTION_GROUP_ID: Readonly<Record<SettingsSection, string>> = Object.fromEntries(
  SETTINGS_NAV_GROUPS.flatMap((group) => group.items.map((item) => [item.id, group.id])),
) as Record<SettingsSection, string>;

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

interface SettingsViewProps {
  user: AuthUser;
  onUserUpdated: (user: AuthUser) => void;
  onLogout: () => Promise<void>;
  settings: AppSettings;
  resolvedTheme: ResolvedTheme;
  savingSettings: boolean;
  hasUnsavedWork: boolean;
  tags: Tag[];
  tasks: Task[];
  initialSnapshot?: SettingsViewSnapshot;
  snapshotGetterRef?: MutableRefObject<(() => SettingsViewSnapshot) | null>;
  onUpdateSetting: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
  onCreateTag: (name: string, color: TagColor, parentId?: string) => Promise<boolean>;
  onUpdateTag: (tagId: string, name: string, color: TagColor, parentId?: string) => Promise<boolean>;
  onDeleteTag: (tagId: string) => Promise<boolean>;
  onOpenPomodoroPanel?: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
  pomodoroState?: PomodoroState;
  onRunPomodoro?: FocusRun;
}

export function SettingsView({
  user,
  onUserUpdated,
  onLogout,
  settings,
  resolvedTheme,
  savingSettings,
  hasUnsavedWork,
  tags,
  tasks,
  initialSnapshot,
  snapshotGetterRef,
  onUpdateSetting,
  onCreateTag,
  onUpdateTag,
  onDeleteTag,
  onOpenPomodoroPanel,
  onNotify,
  pomodoroState,
  onRunPomodoro,
}: SettingsViewProps) {
  const holidaySnapshot = useHolidayCalendar();
  const scrollBodyRef = useRef<HTMLDivElement>(null);
  const navListRef = useRef<HTMLDivElement>(null);
  const navButtonRefs = useRef<Partial<Record<SettingsSection, HTMLButtonElement | null>>>({});
  const sectionRefs = useRef<Partial<Record<SettingsSection, HTMLElement | null>>>({});
  const minimapRef = useRef<HTMLDivElement>(null);
  const dotButtonRefs = useRef<Partial<Record<SettingsSection, HTMLButtonElement | null>>>({});

  const [activeSection, setActiveSection] = useState<SettingsSection>(() =>
    resolveSettingsSection(initialSnapshot?.section),
  );
  const activeSectionRef = useRef<SettingsSection>(activeSection);
  activeSectionRef.current = activeSection;

  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const collapsedGroupsRef = useRef<Record<string, boolean>>(collapsedGroups);
  collapsedGroupsRef.current = collapsedGroups;

  const [indicator, setIndicator] = useState<{
    top: number;
    left: number;
    width: number;
    height: number;
    visible: boolean;
    animated: boolean;
  }>({
    top: 0,
    left: 0,
    width: 0,
    height: 34,
    visible: false,
    animated: false,
  });
  const indicatorMountedRef = useRef(false);
  const indicatorRafRef = useRef<number>(0);

  const [hoveredDot, setHoveredDot] = useState<SettingsSection | null>(null);
  const [previewCenterY, setPreviewCenterY] = useState<number>(0);
  const hoverLeaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [pulsedSection, setPulsedSection] = useState<SettingsSection | null>(null);
  const pulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scrollLockRef = useRef<{
    targetId: SettingsSection;
    targetTop: number;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);
  const clampedPinnedRef = useRef<{ id: SettingsSection; scrollTop: number } | null>(null);
  const scrollRafRef = useRef<number>(0);

  const [newTagName, setNewTagName] = useState("");
  const [newTagColor, setNewTagColor] = useState<TagColor>("blue");
  const [newTagParentId, setNewTagParentId] = useState<string>("");
  const [addingChildParentId, setAddingChildParentId] = useState<string | null>(null);
  const [newChildName, setNewChildName] = useState("");
  const [editingTag, setEditingTag] = useState<{
    id: string;
    name: string;
    color: TagColor;
    parentId: string;
  } | null>(null);
  const deleteDialogRef = useRef<HTMLDialogElement>(null);
  const [deleteTagTarget, setDeleteTagTarget] = useState<{
    tag: Tag;
    count: number;
    childCount: number;
    parentTag: Tag | null;
  } | null>(null);
  const [deleteTagFailed, setDeleteTagFailed] = useState(false);
  const createTagAttempt = useSaveAttempt();
  const updateTagAttempt = useSaveAttempt();
  const deleteTagAttempt = useSaveAttempt();

  const tagGroups = useMemo(() => buildTagGroups(tags), [tags]);
  const topLevelTags = useMemo(() => getTopLevelTags(tags), [tags]);
  const effectiveNewTagParent = useMemo(
    () => topLevelTags.find((t) => t.id === newTagParentId) ?? null,
    [topLevelTags, newTagParentId],
  );

  const clearScrollLock = useCallback(() => {
    if (scrollLockRef.current) {
      clearTimeout(scrollLockRef.current.timer);
      scrollLockRef.current = null;
    }
  }, []);

  const syncIndicator = useCallback((section: SettingsSection, allowAnimate: boolean) => {
    const listEl = navListRef.current;
    const btn = navButtonRefs.current[section];
    const groupId = SECTION_GROUP_ID[section];
    const isHidden = Boolean(collapsedGroupsRef.current[groupId]);

    if (!listEl || !btn || isHidden) {
      setIndicator((prev) => (prev.visible ? { ...prev, visible: false } : prev));
      return;
    }

    const listRect = listEl.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    const top = Math.round(btnRect.top - listRect.top);
    const left = Math.round(btnRect.left - listRect.left);
    const width = Math.round(btnRect.width);
    const height = Math.round(btnRect.height);

    setIndicator((prev) => {
      if (
        prev.visible &&
        prev.top === top &&
        prev.left === left &&
        prev.width === width &&
        prev.height === height &&
        prev.animated === allowAnimate
      ) {
        return prev;
      }
      return { top, left, width, height, visible: true, animated: allowAnimate };
    });
  }, []);

  useLayoutEffect(() => {
    const shouldAnimate = indicatorMountedRef.current && !prefersReducedMotion();
    syncIndicator(activeSection, shouldAnimate);
    if (!indicatorMountedRef.current) {
      if (indicatorRafRef.current) cancelAnimationFrame(indicatorRafRef.current);
      indicatorRafRef.current = requestAnimationFrame(() => {
        indicatorMountedRef.current = true;
        setIndicator((prev) => (prev.visible ? { ...prev, animated: !prefersReducedMotion() } : prev));
      });
    }
  }, [activeSection, collapsedGroups, syncIndicator]);

  useEffect(() => {
    const listEl = navListRef.current;
    if (!listEl || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      syncIndicator(activeSectionRef.current, false);
    });
    observer.observe(listEl);
    return () => observer.disconnect();
  }, [syncIndicator]);

  useEffect(() => {
    if (!snapshotGetterRef) return;
    snapshotGetterRef.current = () => ({
      section: activeSectionRef.current,
      scrollTop: scrollBodyRef.current?.scrollTop ?? 0,
    });
    return () => {
      snapshotGetterRef.current = null;
    };
  }, [snapshotGetterRef]);

  const pulseSection = useCallback((section: SettingsSection) => {
    if (prefersReducedMotion()) return;
    if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current);
    setPulsedSection(section);
    pulseTimerRef.current = setTimeout(() => {
      pulseTimerRef.current = null;
      setPulsedSection(null);
    }, 720);
  }, []);

  const jumpToSection = useCallback(
    (section: SettingsSection, options?: { instant?: boolean; pulse?: boolean }) => {
      const container = scrollBodyRef.current;
      const targetEl = sectionRefs.current[section];
      const instant = options?.instant ?? false;
      const shouldPulse = options?.pulse ?? !instant;

      activeSectionRef.current = section;
      setActiveSection(section);
      if (shouldPulse) pulseSection(section);

      const groupId = SECTION_GROUP_ID[section];
      if (!collapsedGroupsRef.current[groupId]) {
        navButtonRefs.current[section]?.scrollIntoView({
          block: "nearest",
          behavior: instant || prefersReducedMotion() ? "auto" : "smooth",
        });
      }

      if (!container || !targetEl) return;

      const containerRect = container.getBoundingClientRect();
      const sectionRect = targetEl.getBoundingClientRect();
      const { targetTop, clamped } = computeSectionTargetScrollTop({
        containerScrollTop: container.scrollTop,
        containerTop: containerRect.top,
        sectionTop: sectionRect.top,
        alignOffset: SECTION_ALIGN_OFFSET,
        scrollHeight: container.scrollHeight,
        clientHeight: container.clientHeight,
      });

      clearScrollLock();
      clampedPinnedRef.current = clamped ? { id: section, scrollTop: targetTop } : null;

      if (Math.abs(container.scrollTop - targetTop) <= 1) return;

      if (instant || prefersReducedMotion()) {
        container.scrollTop = targetTop;
        return;
      }

      const timer = setTimeout(() => {
        scrollLockRef.current = null;
      }, 750);
      scrollLockRef.current = { targetId: section, targetTop, timer };
      container.scrollTo({ top: targetTop, behavior: "smooth" });
    },
    [clearScrollLock, pulseSection],
  );

  // Restore scroll & active section snapshot immediately before paint
  useLayoutEffect(() => {
    const container = scrollBodyRef.current;
    if (!container || !initialSnapshot) return;
    const restoredSection = resolveSettingsSection(initialSnapshot.section);
    if (initialSnapshot.scrollTop > 0) {
      container.scrollTop = initialSnapshot.scrollTop;
      clampedPinnedRef.current = { id: restoredSection, scrollTop: initialSnapshot.scrollTop };
      activeSectionRef.current = restoredSection;
      setActiveSection(restoredSection);
    } else if (restoredSection !== "account") {
      jumpToSection(restoredSection, { instant: true, pulse: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Scroll-spy & manual scroll interrupt listeners
  useEffect(() => {
    const container = scrollBodyRef.current;
    if (!container) return;

    const updateActiveFromScroll = () => {
      const scrollTop = container.scrollTop;

      if (clampedPinnedRef.current) {
        if (Math.abs(scrollTop - clampedPinnedRef.current.scrollTop) <= 8) {
          return;
        }
        clampedPinnedRef.current = null;
      }

      const containerRect = container.getBoundingClientRect();
      const metrics: SectionLayoutMetric[] = [];
      for (const item of SETTINGS_SECTIONS) {
        const el = sectionRefs.current[item.id];
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        metrics.push({
          id: item.id,
          top: scrollTop + (rect.top - containerRect.top),
          bottom: scrollTop + (rect.bottom - containerRect.top),
        });
      }

      const next = computeActiveSettingsSection({
        sections: metrics,
        scrollTop,
        clientHeight: container.clientHeight,
        scrollHeight: container.scrollHeight,
        alignOffset: SECTION_ALIGN_OFFSET,
      });

      if (next !== activeSectionRef.current) {
        activeSectionRef.current = next;
        setActiveSection(next);
        const nextGroup = SECTION_GROUP_ID[next];
        if (!collapsedGroupsRef.current[nextGroup]) {
          navButtonRefs.current[next]?.scrollIntoView({
            block: "nearest",
            behavior: prefersReducedMotion() ? "auto" : "smooth",
          });
        }
      }
    };

    const handleScroll = () => {
      if (scrollLockRef.current) {
        if (Math.abs(container.scrollTop - scrollLockRef.current.targetTop) <= 2) {
          clearScrollLock();
        }
        return;
      }
      if (scrollRafRef.current) return;
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = 0;
        updateActiveFromScroll();
      });
    };

    const handleManualInterrupt = () => {
      if (scrollLockRef.current) clearScrollLock();
    };

    const handleScrollEnd = () => {
      if (scrollLockRef.current) clearScrollLock();
    };

    container.addEventListener("scroll", handleScroll, { passive: true });
    container.addEventListener("wheel", handleManualInterrupt, { passive: true });
    container.addEventListener("pointerdown", handleManualInterrupt, { passive: true });
    container.addEventListener("touchstart", handleManualInterrupt, { passive: true });
    container.addEventListener("scrollend", handleScrollEnd);

    return () => {
      container.removeEventListener("scroll", handleScroll);
      container.removeEventListener("wheel", handleManualInterrupt);
      container.removeEventListener("pointerdown", handleManualInterrupt);
      container.removeEventListener("touchstart", handleManualInterrupt);
      container.removeEventListener("scrollend", handleScrollEnd);
    };
  }, [clearScrollLock]);

  useEffect(() => {
    return () => {
      clearScrollLock();
      if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current);
      if (hoverLeaveTimerRef.current) clearTimeout(hoverLeaveTimerRef.current);
      if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
      if (indicatorRafRef.current) cancelAnimationFrame(indicatorRafRef.current);
    };
  }, [clearScrollLock]);

  function toggleGroup(groupId: string) {
    setCollapsedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  }

  function handleNavKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const visibleItems = SETTINGS_SECTIONS.filter(
      (item) => !collapsedGroups[SECTION_GROUP_ID[item.id]],
    );
    if (visibleItems.length === 0) return;
    const focusedSection = (document.activeElement as HTMLElement | null)?.dataset.settingsSection as
      | SettingsSection
      | undefined;
    const currentId = focusedSection && visibleItems.some((i) => i.id === focusedSection)
      ? focusedSection
      : activeSection;
    const idx = visibleItems.findIndex((item) => item.id === currentId);
    if (idx < 0) return;

    let nextIdx: number | null = null;
    if (e.key === "ArrowDown") {
      nextIdx = (idx + 1) % visibleItems.length;
    } else if (e.key === "ArrowUp") {
      nextIdx = (idx - 1 + visibleItems.length) % visibleItems.length;
    } else if (e.key === "Home") {
      nextIdx = 0;
    } else if (e.key === "End") {
      nextIdx = visibleItems.length - 1;
    }
    if (nextIdx === null) return;
    e.preventDefault();
    const nextSection = visibleItems[nextIdx].id;
    jumpToSection(nextSection);
    navButtonRefs.current[nextSection]?.focus();
  }

  const showDotPreview = useCallback((section: SettingsSection) => {
    if (hoverLeaveTimerRef.current) {
      clearTimeout(hoverLeaveTimerRef.current);
      hoverLeaveTimerRef.current = null;
    }
    setHoveredDot(section);
    const minimapEl = minimapRef.current;
    const dotEl = dotButtonRefs.current[section];
    if (minimapEl && dotEl) {
      const mRect = minimapEl.getBoundingClientRect();
      const dRect = dotEl.getBoundingClientRect();
      setPreviewCenterY(Math.round(dRect.top - mRect.top + dRect.height / 2));
    }
  }, []);

  const scheduleHideDotPreview = useCallback(() => {
    if (hoverLeaveTimerRef.current) clearTimeout(hoverLeaveTimerRef.current);
    hoverLeaveTimerRef.current = setTimeout(() => {
      hoverLeaveTimerRef.current = null;
      setHoveredDot(null);
    }, 90);
  }, []);

  const sectionPreviewRows = useMemo<
    Record<
      SettingsSection,
      readonly { label: string; value: string; mono?: boolean; tone?: "success" | "error" | "accent" | "muted" }[]
    >
  >(() => {
    const themeLabel =
      settings.themeMode === "system"
        ? `跟随系统 · ${resolvedTheme === "dark" ? "暗色" : "浅色"}`
        : settings.themeMode === "dark"
          ? "暗色"
          : "浅色";
    const holidayYears = holidaySnapshot.years.map((y) => y.year).join("、");
    const subTagCount = Math.max(0, tags.length - topLevelTags.length);
    const tagCountText =
      subTagCount > 0 ? `${topLevelTags.length} 个一级 · ${subTagCount} 个二级` : `${tags.length} 个`;
    const tagListText =
      topLevelTags.length > 0
        ? topLevelTags
            .slice(0, 3)
            .map((t) => `#${t.name}`)
            .join(" ")
        : "暂无标签";
    const durationLabel = settings.defaultDuration === 0 ? "全天" : `${settings.defaultDuration} 分钟`;

    return {
      account: [
        { label: "当前用户", value: `@${user.username}`, mono: true },
        { label: "角色", value: user.role === "admin" ? "管理员" : "成员" },
      ],
      appearance: [
        { label: "界面主题", value: THEME_STYLE_LABELS[settings.themeStyle] },
        { label: "明暗模式", value: themeLabel },
        { label: "农历节气", value: settings.showLunar ? "已开启" : "已关闭", tone: settings.showLunar ? undefined : "muted" },
      ],
      holidays: [
        { label: "覆盖年份", value: holidayYears || "暂未加载", tone: holidayYears ? undefined : "muted" },
        { label: "数据状态", value: "已同步", tone: "success" },
      ],
      tags: [
        { label: "标签数量", value: tagCountText },
        { label: "已建标签", value: tagListText, tone: topLevelTags.length > 0 ? undefined : "muted" },
      ],
      timeline: [
        { label: "拖动步进", value: `${settings.snapStep} 分钟` },
        { label: "默认耗时", value: durationLabel },
        {
          label: "新建快捷键",
          value: settings.newTaskShortcut || "未启用",
          mono: Boolean(settings.newTaskShortcut),
          tone: settings.newTaskShortcut ? undefined : "muted",
        },
      ],
      pomodoro: [
        {
          label: "专注节奏",
          value: pomodoroState
            ? `${pomodoroState.settings.focusMinutes}/${pomodoroState.settings.shortBreakMinutes}/${pomodoroState.settings.longBreakMinutes} 分 · ${pomodoroState.settings.roundsPerCycle} 轮`
            : "读取中…",
          mono: Boolean(pomodoroState),
          tone: pomodoroState ? undefined : "muted",
        },
        {
          label: "阶段提示音",
          value: pomodoroState?.settings.soundEnabled ? "Web Audio 已开启" : "已静音",
        },
      ],
      data: [
        { label: "备份格式", value: ".tv-backup / .dayweave-backup" },
        { label: "隔离范围", value: "仅当前账号工作区" },
      ],
      about: [
        { label: "当前版本", value: "v1.0.0", mono: true },
        { label: "开源协议", value: "MIT License" },
      ],
    };
  }, [
    holidaySnapshot.years,
    pomodoroState,
    resolvedTheme,
    settings.defaultDuration,
    settings.newTaskShortcut,
    settings.showLunar,
    settings.snapStep,
    settings.themeMode,
    settings.themeStyle,
    tags.length,
    topLevelTags,
    user.role,
    user.username,
  ]);

  const hoveredItem = hoveredDot ? SETTINGS_SECTIONS.find((s) => s.id === hoveredDot) ?? null : null;
  const hoveredIndex = hoveredDot ? SETTINGS_SECTIONS.findIndex((s) => s.id === hoveredDot) : -1;

  useEffect(() => {
    if (!deleteTagTarget) return;
    const dlg = deleteDialogRef.current;
    if (dlg && !dlg.open) {
      dlg.showModal();
    }
  }, [deleteTagTarget]);

  async function handleAddTag(e: FormEvent) {
    e.preventDefault();
    if (createTagAttempt.pending.current) return;
    const clean = newTagName.trim().replace(/^#/, "").trim();
    if (!clean) return;
    const parent = effectiveNewTagParent;
    const created = await createTagAttempt.save(() =>
      onCreateTag(clean, parent ? parent.color : newTagColor, parent?.id ?? ""),
    );
    if (created) {
      setNewTagName("");
    }
  }

  async function handleAddChildTag(e: FormEvent, parent: Tag) {
    e.preventDefault();
    if (createTagAttempt.pending.current) return;
    const clean = newChildName.trim().replace(/^#/, "").trim();
    if (!clean) return;
    const created = await createTagAttempt.save(() => onCreateTag(clean, parent.color, parent.id));
    if (created) {
      setNewChildName("");
      setAddingChildParentId(null);
    }
  }

  async function handleSaveEditTag(e: FormEvent) {
    e.preventDefault();
    if (!editingTag || updateTagAttempt.pending.current) return;
    const orig = tags.find((t) => t.id === editingTag.id);
    if (!orig) {
      setEditingTag(null);
      return;
    }
    const clean = editingTag.name.trim().replace(/^#/, "").trim();
    if (!clean) return;
    const origParentId = orig.parentId?.trim() ?? "";
    const nextParentId = editingTag.parentId.trim();
    const targetParent = nextParentId ? topLevelTags.find((t) => t.id === nextParentId) ?? null : null;
    const resolvedColor = targetParent ? targetParent.color : editingTag.color;
    if (clean === orig.name && resolvedColor === orig.color && nextParentId === origParentId) {
      setEditingTag(null);
      return;
    }
    const ok = await updateTagAttempt.save(() =>
      onUpdateTag(editingTag.id, clean, resolvedColor, nextParentId),
    );
    if (ok) {
      setEditingTag(null);
    }
  }

  return (
    <main className="dw-module dw-settings-module" aria-label="偏好设置">
      <div className="dw-module-header">
        <div>
          <h2 className="dw-module-title">偏好设置</h2>
          <p className="dw-module-desc">设置与标签修改后自动保存</p>
        </div>
      </div>

      <div className="dw-settings-layout">
        <nav className="dw-settings-nav win-scroll" aria-label="设置目录">
          <div
            ref={navListRef}
            className="dw-settings-nav-list"
            onKeyDown={handleNavKeyDown}
          >
            <div
              className={`dw-settings-nav-indicator${indicator.visible ? " is-ready" : ""}${indicator.animated ? " is-animated" : ""}`}
              style={{
                transform: `translate3d(${indicator.left}px, ${indicator.top}px, 0)`,
                width: `${indicator.width}px`,
                height: `${indicator.height}px`,
              }}
              aria-hidden="true"
            />

            {SETTINGS_NAV_GROUPS.map((group) => {
              const isCollapsed = Boolean(collapsedGroups[group.id]);
              const containsActive = group.items.some((item) => item.id === activeSection);
              return (
                <div
                  key={group.id}
                  className={`dw-settings-nav-group${isCollapsed ? " is-collapsed" : ""}`}
                >
                  <button
                    type="button"
                    className={`dw-settings-nav-group-btn${isCollapsed && containsActive ? " has-active" : ""}`}
                    aria-expanded={!isCollapsed}
                    data-settings-group={group.id}
                    onClick={() => toggleGroup(group.id)}
                  >
                    <span className="dw-settings-nav-group-title">{group.label}</span>
                    {isCollapsed && containsActive && (
                      <span className="dw-settings-nav-group-active-dot" aria-hidden="true" />
                    )}
                    <svg
                      className="dw-settings-nav-group-chevron"
                      width="12"
                      height="12"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M6 9l6 6 6-6" />
                    </svg>
                  </button>

                  <div
                    className="dw-settings-nav-group-body"
                    onTransitionEnd={() => syncIndicator(activeSectionRef.current, false)}
                  >
                    <div className="dw-settings-nav-group-inner">
                      <div className="dw-settings-nav-group-items">
                        {group.items.map((item) => {
                          const isActive = activeSection === item.id;
                          return (
                            <button
                              key={item.id}
                              ref={(el) => {
                                navButtonRefs.current[item.id] = el;
                              }}
                              id={`dw-settings-nav-${item.id}`}
                              type="button"
                              tabIndex={isCollapsed ? -1 : undefined}
                              aria-current={isActive ? "location" : undefined}
                              aria-controls={`dw-settings-section-${item.id}`}
                              data-settings-section={item.id}
                              onClick={() => jumpToSection(item.id)}
                              className={`dw-settings-nav-item${isActive ? " is-active" : ""}`}
                            >
                              <span className="dw-settings-nav-icon">{item.icon}</span>
                              <span className="dw-settings-nav-label">{item.label}</span>
                              {item.id === "tags" && (
                                <span className="dw-settings-nav-meta-count tabular-nums" aria-hidden="true">
                                  {tags.length}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </nav>

        <div className="dw-settings-body-wrap">
          <div
            ref={scrollBodyRef}
            className="dw-module-body dw-settings-content win-scroll"
            aria-label="设置内容"
          >
            <div className="dw-settings-stack">
              {/* 0. Account & Multi-User Invites */}
              <section
                ref={(el) => {
                  sectionRefs.current.account = el;
                }}
                id="dw-settings-section-account"
                data-settings-section="account"
                aria-labelledby="dw-settings-heading-account"
                className={`dw-settings-section${pulsedSection === "account" ? " is-target-pulse" : ""}`}
              >
                <AccountSettingsSection
                  user={user}
                  onUserUpdated={onUserUpdated}
                  onLogout={onLogout}
                  onNotify={onNotify}
                />
              </section>

              {/* 1. Appearance & Display */}
              <section
                ref={(el) => {
                  sectionRefs.current.appearance = el;
                }}
                id="dw-settings-section-appearance"
                data-settings-section="appearance"
                aria-labelledby="dw-settings-heading-appearance"
                className={`dw-settings-section${pulsedSection === "appearance" ? " is-target-pulse" : ""}`}
              >
                <div className="dw-settings-card">
                  <div id="dw-settings-heading-appearance" className="dw-settings-card-title">外观与显示</div>

                  <div className="dw-theme-style-block">
                    <div className="dw-theme-style-head">
                      <div className="dw-settings-row-title">界面主题</div>
                      <div className="dw-settings-row-sub">
                        三套主题均完整支持浅色与暗色外观，切换后立即同步到当前账号工作台
                      </div>
                    </div>
                    <div className="dw-theme-style-grid" role="group" aria-label="界面主题">
                      {THEME_STYLE_ORDER.map((styleKey) => {
                        const active = settings.themeStyle === styleKey;
                        return (
                          <button
                            key={styleKey}
                            type="button"
                            aria-pressed={active}
                            disabled={savingSettings}
                            data-theme-style-card={styleKey}
                            className={`dw-theme-style-card is-${styleKey}${active ? " is-active" : ""}`}
                            onClick={() => {
                              if (!active) onUpdateSetting("themeStyle", styleKey);
                            }}
                          >
                            <span className="dw-theme-style-preview" aria-hidden="true">
                              <span className="dw-tsp-rail" />
                              <span className="dw-tsp-main">
                                <span className="dw-tsp-bar" />
                                <span className="dw-tsp-pomo">
                                  <span className="dw-tsp-track" />
                                  <span className="dw-tsp-cta" />
                                </span>
                              </span>
                            </span>
                            <span className="dw-theme-style-meta">
                              <span className="dw-theme-style-title-row">
                                <span className="dw-theme-style-name">{THEME_STYLE_LABELS[styleKey]}</span>
                                {active && <span className="dw-theme-style-active">当前</span>}
                              </span>
                              <span className="dw-theme-style-desc">{THEME_STYLE_DESCRIPTIONS[styleKey]}</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="dw-settings-row">
                    <div>
                      <div className="dw-settings-row-title">主应用外观</div>
                      <div className="dw-settings-row-sub">
                        {settings.themeMode === "system"
                          ? `跟随 Windows 系统浅色与暗色外观（当前：${resolvedTheme === "dark" ? "暗色" : "浅色"}）`
                          : settings.themeMode === "dark"
                            ? `固定使用「${THEME_STYLE_LABELS[settings.themeStyle]}」暗色外观，夜间排程舒适护眼`
                            : `固定使用「${THEME_STYLE_LABELS[settings.themeStyle]}」浅色外观`}
                      </div>
                    </div>
                    <div className="dw-theme-seg" role="group" aria-label="主应用外观">
                      <span
                        className="dw-theme-seg-thumb"
                        aria-hidden="true"
                        style={{
                          transform: `translateX(${
                            settings.themeMode === "system" ? "0%" : settings.themeMode === "light" ? "100%" : "200%"
                          })`,
                        }}
                      />
                      {(
                        [
                          { value: "system", label: "跟随系统" },
                          { value: "light", label: "浅色" },
                          { value: "dark", label: "暗色" },
                        ] as const satisfies readonly { value: ThemeMode; label: string }[]
                      ).map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={settings.themeMode === opt.value}
                          disabled={savingSettings}
                          onClick={() => {
                            if (settings.themeMode !== opt.value) {
                              onUpdateSetting("themeMode", opt.value);
                            }
                          }}
                          className={`dw-theme-seg-btn${settings.themeMode === opt.value ? " is-active" : ""}`}
                        >
                          <ThemeModeIcon mode={opt.value} size={13} />
                          <span>{opt.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="dw-settings-row">
                    <div>
                      <div className="dw-settings-row-title">显示农历与二十四节气</div>
                      <div className="dw-settings-row-sub">在日视图标题、月视图左栏与日期格中展示农历和节气</div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.showLunar}
                      disabled={savingSettings}
                      onClick={() => onUpdateSetting("showLunar", !settings.showLunar)}
                      className={`sw-track${settings.showLunar ? " on" : ""}`}
                    >
                      <div className="sw-thumb" />
                    </button>
                  </div>
                </div>
              </section>

              {/* 2. Official Holiday Calendar */}
              <section
                ref={(el) => {
                  sectionRefs.current.holidays = el;
                }}
                id="dw-settings-section-holidays"
                data-settings-section="holidays"
                aria-labelledby="dw-settings-heading-holidays"
                className={`dw-settings-section${pulsedSection === "holidays" ? " is-target-pulse" : ""}`}
              >
                <div className="dw-settings-card">
                  <div id="dw-settings-heading-holidays" className="dw-settings-card-title">法定节假日数据</div>
                  <HolidayCalendarSettings compact onResult={(msg, err) => onNotify(msg, err)} />
                </div>
              </section>

              {/* 3. Task Tag Management */}
              <section
                ref={(el) => {
                  sectionRefs.current.tags = el;
                }}
                id="dw-settings-section-tags"
                data-settings-section="tags"
                aria-labelledby="dw-settings-heading-tags"
                className={`dw-settings-section${pulsedSection === "tags" ? " is-target-pulse" : ""}`}
              >
                <div className="dw-settings-card">
                  <div>
                    <div id="dw-settings-heading-tags" className="dw-settings-card-title">任务标签</div>
                    <div className="dw-settings-row-sub">
                      支持一级与二级标签；二级标签自动采用父标签颜色，筛选父标签时自动包含其下二级标签
                    </div>
                  </div>

                  <div className="dw-tag-tree">
                    {tagGroups.map(({ parent, children }) => {
                      const childIdSet = new Set(children.map((c) => c.id));
                      const directCount = tasks.filter((t) => t.tagId === parent.id).length;
                      const totalCount =
                        children.length > 0
                          ? tasks.filter((t) => t.tagId === parent.id || childIdSet.has(t.tagId)).length
                          : directCount;
                      const isEditingParent = editingTag?.id === parent.id;
                      const isAddingChild = addingChildParentId === parent.id;
                      const parentColorCss = TAG_COLOR_CSS[parent.color] ?? TAG_COLOR_CSS.blue;

                      return (
                        <div key={parent.id} className="dw-tag-tree-group">
                          {isEditingParent && editingTag ? (
                            (() => {
                              const cleanDraftName = editingTag.name.trim().replace(/^#/, "").trim();
                              const hasTagDiff =
                                cleanDraftName !== parent.name || editingTag.color !== parent.color;
                              const canSaveTag =
                                cleanDraftName.length > 0 &&
                                cleanDraftName.length <= 24 &&
                                hasTagDiff &&
                                !updateTagAttempt.saving;
                              return (
                                <form
                                  className="dw-tag-mgmt-row is-editing"
                                  onSubmit={handleSaveEditTag}
                                  onKeyDown={(e) => {
                                    if (e.key === "Escape" && !e.nativeEvent.isComposing) {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      setEditingTag(null);
                                    }
                                  }}
                                >
                                  <div className="dw-tag-edit-main">
                                    <input
                                      type="text"
                                      className="dw-input dw-tag-edit-input"
                                      aria-label="标签名称"
                                      maxLength={24}
                                      autoFocus
                                      disabled={updateTagAttempt.saving}
                                      value={editingTag.name}
                                      onChange={(e) =>
                                        setEditingTag((prev) =>
                                          prev ? { ...prev, name: e.target.value } : null,
                                        )
                                      }
                                      placeholder="输入标签名"
                                    />
                                    <div
                                      className="dw-tag-swatch-group"
                                      role="radiogroup"
                                      aria-label="选择标签颜色"
                                    >
                                      {(["blue", "indigo", "emerald", "amber", "rose"] as const).map(
                                        (color) => {
                                          const selected = editingTag.color === color;
                                          const colorLabel = getTagColorLabel(
                                            color,
                                            resolvedTheme,
                                            true,
                                          );
                                          return (
                                            <button
                                              key={color}
                                              type="button"
                                              role="radio"
                                              aria-checked={selected}
                                              aria-label={`颜色：${colorLabel}`}
                                              disabled={updateTagAttempt.saving}
                                              className={`dw-tag-swatch-btn${selected ? " is-selected" : ""}`}
                                              style={
                                                { "--swatch-color": TAG_COLOR_CSS[color] } as CSSProperties
                                              }
                                              onClick={() =>
                                                setEditingTag((prev) =>
                                                  prev ? { ...prev, color } : null,
                                                )
                                              }
                                              {...tip(colorLabel, { side: "top" })}
                                            >
                                              {selected && (
                                                <svg
                                                  width="10"
                                                  height="10"
                                                  viewBox="0 0 12 12"
                                                  fill="none"
                                                  aria-hidden="true"
                                                >
                                                  <path
                                                    d="M2.4 6.2L4.9 8.7L9.6 3.5"
                                                    stroke="#FFFFFF"
                                                    strokeWidth="2"
                                                    strokeLinecap="round"
                                                    strokeLinejoin="round"
                                                  />
                                                </svg>
                                              )}
                                            </button>
                                          );
                                        },
                                      )}
                                    </div>
                                  </div>
                                  <div className="dw-tag-edit-actions">
                                    <button
                                      type="button"
                                      className="dw-btn-ghost dw-btn-sm"
                                      disabled={updateTagAttempt.saving}
                                      onClick={() => setEditingTag(null)}
                                    >
                                      取消
                                    </button>
                                    <button
                                      type="submit"
                                      className="dw-btn-primary dw-btn-sm"
                                      disabled={!canSaveTag}
                                    >
                                      保存
                                    </button>
                                  </div>
                                  {children.length > 0 && (
                                    <div className="dw-tag-edit-hint">
                                      修改颜色将同步至其下 {children.length} 个二级标签
                                    </div>
                                  )}
                                </form>
                              );
                            })()
                          ) : (
                            <div className="dw-tag-mgmt-row">
                              <div className="dw-tag-row-info">
                                <span
                                  className="dw-tag-dot"
                                  style={{ background: parentColorCss }}
                                  aria-hidden="true"
                                />
                                <span className="dw-tag-row-name">#{parent.name}</span>
                                <span className="dw-tag-row-meta tabular-nums">
                                  {getTagColorLabel(parent.color, resolvedTheme)} ·{" "}
                                  {children.length > 0
                                    ? `共 ${totalCount} 项任务 · ${children.length} 个二级`
                                    : `${directCount} 项任务`}
                                </span>
                              </div>
                              <div className="dw-tag-row-actions">
                                <button
                                  type="button"
                                  className="dw-tag-edit-trigger"
                                  disabled={
                                    createTagAttempt.saving ||
                                    updateTagAttempt.saving ||
                                    deleteTagAttempt.saving
                                  }
                                  onClick={() => {
                                    setEditingTag(null);
                                    setNewChildName("");
                                    setAddingChildParentId((prev) =>
                                      prev === parent.id ? null : parent.id,
                                    );
                                  }}
                                >
                                  + 二级
                                </button>
                                <button
                                  type="button"
                                  className="dw-tag-edit-trigger"
                                  disabled={updateTagAttempt.saving || deleteTagAttempt.saving}
                                  onClick={() => {
                                    setAddingChildParentId(null);
                                    setEditingTag({
                                      id: parent.id,
                                      name: parent.name,
                                      color: parent.color,
                                      parentId: "",
                                    });
                                  }}
                                >
                                  编辑
                                </button>
                                <button
                                  type="button"
                                  className="dw-btn-text-danger"
                                  disabled={deleteTagAttempt.saving}
                                  onClick={() => {
                                    if (deleteTagAttempt.pending.current) return;
                                    if (
                                      editingTag &&
                                      (editingTag.id === parent.id || childIdSet.has(editingTag.id))
                                    ) {
                                      setEditingTag(null);
                                    }
                                    if (addingChildParentId === parent.id) {
                                      setAddingChildParentId(null);
                                    }
                                    setDeleteTagFailed(false);
                                    setDeleteTagTarget({
                                      tag: parent,
                                      count: totalCount,
                                      childCount: children.length,
                                      parentTag: null,
                                    });
                                  }}
                                >
                                  删除
                                </button>
                              </div>
                            </div>
                          )}

                          {(children.length > 0 || isAddingChild) && (
                            <div className="dw-tag-sub-list">
                              {children.map((child) => {
                                const childCount = tasks.filter((t) => t.tagId === child.id).length;
                                const isEditingChild = editingTag?.id === child.id;
                                if (isEditingChild && editingTag) {
                                  const cleanDraftName = editingTag.name
                                    .trim()
                                    .replace(/^#/, "")
                                    .trim();
                                  const nextParent = editingTag.parentId
                                    ? topLevelTags.find((t) => t.id === editingTag.parentId) ?? null
                                    : null;
                                  const effectiveColor = nextParent
                                    ? nextParent.color
                                    : editingTag.color;
                                  const hasTagDiff =
                                    cleanDraftName !== child.name ||
                                    effectiveColor !== child.color ||
                                    editingTag.parentId !== (child.parentId ?? "");
                                  const canSaveTag =
                                    cleanDraftName.length > 0 &&
                                    cleanDraftName.length <= 24 &&
                                    hasTagDiff &&
                                    !updateTagAttempt.saving;
                                  return (
                                    <form
                                      key={child.id}
                                      className="dw-tag-mgmt-row is-child is-editing"
                                      onSubmit={handleSaveEditTag}
                                      onKeyDown={(e) => {
                                        if (e.key === "Escape" && !e.nativeEvent.isComposing) {
                                          e.preventDefault();
                                          e.stopPropagation();
                                          setEditingTag(null);
                                        }
                                      }}
                                    >
                                      <div className="dw-tag-edit-main">
                                        <input
                                          type="text"
                                          className="dw-input dw-tag-edit-input"
                                          aria-label="二级标签名称"
                                          maxLength={24}
                                          autoFocus
                                          disabled={updateTagAttempt.saving}
                                          value={editingTag.name}
                                          onChange={(e) =>
                                            setEditingTag((prev) =>
                                              prev ? { ...prev, name: e.target.value } : null,
                                            )
                                          }
                                          placeholder="输入二级标签名"
                                        />
                                        <FluentSelect<string>
                                          compact
                                          ariaLabel="所属一级标签"
                                          style={{ width: 136 }}
                                          value={editingTag.parentId}
                                          disabled={updateTagAttempt.saving}
                                          onChange={(nextPid) => {
                                            const p = topLevelTags.find((t) => t.id === nextPid);
                                            setEditingTag((prev) =>
                                              prev
                                                ? {
                                                    ...prev,
                                                    parentId: nextPid,
                                                    color: p ? p.color : prev.color,
                                                  }
                                                : null,
                                            );
                                          }}
                                          options={[
                                            { value: "", label: "升为一级标签" },
                                            ...topLevelTags.map((pt) => ({
                                              value: pt.id,
                                              label: pt.name,
                                              dotColor: TAG_COLOR_CSS[pt.color] ?? TAG_COLOR_CSS.blue,
                                            })),
                                          ]}
                                        />
                                        {!nextParent && (
                                          <div
                                            className="dw-tag-swatch-group"
                                            role="radiogroup"
                                            aria-label="选择一级标签颜色"
                                          >
                                            {(["blue", "indigo", "emerald", "amber", "rose"] as const).map(
                                              (color) => {
                                                const selected = editingTag.color === color;
                                                const colorLabel = getTagColorLabel(
                                                  color,
                                                  resolvedTheme,
                                                  true,
                                                );
                                                return (
                                                  <button
                                                    key={color}
                                                    type="button"
                                                    role="radio"
                                                    aria-checked={selected}
                                                    aria-label={`颜色：${colorLabel}`}
                                                    disabled={updateTagAttempt.saving}
                                                    className={`dw-tag-swatch-btn${selected ? " is-selected" : ""}`}
                                                    style={
                                                      {
                                                        "--swatch-color": TAG_COLOR_CSS[color],
                                                      } as CSSProperties
                                                    }
                                                    onClick={() =>
                                                      setEditingTag((prev) =>
                                                        prev ? { ...prev, color } : null,
                                                      )
                                                    }
                                                    {...tip(colorLabel, { side: "top" })}
                                                  >
                                                    {selected && (
                                                      <svg
                                                        width="10"
                                                        height="10"
                                                        viewBox="0 0 12 12"
                                                        fill="none"
                                                        aria-hidden="true"
                                                      >
                                                        <path
                                                          d="M2.4 6.2L4.9 8.7L9.6 3.5"
                                                          stroke="#FFFFFF"
                                                          strokeWidth="2"
                                                          strokeLinecap="round"
                                                          strokeLinejoin="round"
                                                        />
                                                      </svg>
                                                    )}
                                                  </button>
                                                );
                                              },
                                            )}
                                          </div>
                                        )}
                                      </div>
                                      <div className="dw-tag-edit-actions">
                                        <button
                                          type="button"
                                          className="dw-btn-ghost dw-btn-sm"
                                          disabled={updateTagAttempt.saving}
                                          onClick={() => setEditingTag(null)}
                                        >
                                          取消
                                        </button>
                                        <button
                                          type="submit"
                                          className="dw-btn-primary dw-btn-sm"
                                          disabled={!canSaveTag}
                                        >
                                          保存
                                        </button>
                                      </div>
                                    </form>
                                  );
                                }
                                return (
                                  <div key={child.id} className="dw-tag-mgmt-row is-child">
                                    <div className="dw-tag-row-info">
                                      <span
                                        className="dw-tag-dot is-child"
                                        style={{ background: parentColorCss }}
                                        aria-hidden="true"
                                      />
                                      <span className="dw-tag-row-name">#{child.name}</span>
                                      <span className="dw-tag-row-meta tabular-nums">
                                        {childCount} 项任务
                                      </span>
                                    </div>
                                    <div className="dw-tag-row-actions">
                                      <button
                                        type="button"
                                        className="dw-tag-edit-trigger"
                                        disabled={updateTagAttempt.saving || deleteTagAttempt.saving}
                                        onClick={() => {
                                          setAddingChildParentId(null);
                                          setEditingTag({
                                            id: child.id,
                                            name: child.name,
                                            color: parent.color,
                                            parentId: parent.id,
                                          });
                                        }}
                                      >
                                        编辑
                                      </button>
                                      <button
                                        type="button"
                                        className="dw-btn-text-danger"
                                        disabled={deleteTagAttempt.saving}
                                        onClick={() => {
                                          if (deleteTagAttempt.pending.current) return;
                                          if (editingTag?.id === child.id) setEditingTag(null);
                                          setDeleteTagFailed(false);
                                          setDeleteTagTarget({
                                            tag: child,
                                            count: childCount,
                                            childCount: 0,
                                            parentTag: parent,
                                          });
                                        }}
                                      >
                                        删除
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}

                              {isAddingChild && (
                                <form
                                  className="dw-tag-mgmt-row is-child is-editing"
                                  onSubmit={(e) => void handleAddChildTag(e, parent)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Escape" && !e.nativeEvent.isComposing) {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      setAddingChildParentId(null);
                                      setNewChildName("");
                                    }
                                  }}
                                >
                                  <div className="dw-tag-edit-main">
                                    <span
                                      className="dw-tag-dot is-child"
                                      style={{ background: parentColorCss }}
                                      aria-hidden="true"
                                    />
                                    <input
                                      type="text"
                                      className="dw-input dw-tag-edit-input"
                                      aria-label={`在 ${parent.name} 下新增二级标签`}
                                      maxLength={24}
                                      autoFocus
                                      disabled={createTagAttempt.saving}
                                      value={newChildName}
                                      onChange={(e) => setNewChildName(e.target.value)}
                                      placeholder={`在「${parent.name}」下新建二级标签（如：项目A）`}
                                    />
                                  </div>
                                  <div className="dw-tag-edit-actions">
                                    <button
                                      type="button"
                                      className="dw-btn-ghost dw-btn-sm"
                                      disabled={createTagAttempt.saving}
                                      onClick={() => {
                                        setAddingChildParentId(null);
                                        setNewChildName("");
                                      }}
                                    >
                                      取消
                                    </button>
                                    <button
                                      type="submit"
                                      className="dw-btn-primary dw-btn-sm"
                                      disabled={
                                        createTagAttempt.saving ||
                                        !newChildName.trim().replace(/^#/, "").trim()
                                      }
                                    >
                                      添加
                                    </button>
                                  </div>
                                </form>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <form onSubmit={handleAddTag} className="dw-tag-add-form">
                    <input
                      type="text"
                      className="dw-input dw-tag-add-input"
                      maxLength={24}
                      value={newTagName}
                      disabled={createTagAttempt.saving}
                      onChange={(e) => setNewTagName(e.target.value)}
                      placeholder={
                        effectiveNewTagParent
                          ? `在「${effectiveNewTagParent.name}」下新建二级标签`
                          : "新标签名（如：副业、项目A）"
                      }
                    />
                    <FluentSelect<string>
                      ariaLabel="选择标签层级"
                      style={{ width: 138 }}
                      value={effectiveNewTagParent?.id ?? ""}
                      disabled={createTagAttempt.saving}
                      onChange={setNewTagParentId}
                      options={[
                        { value: "", label: "一级标签" },
                        ...topLevelTags.map((pt) => ({
                          value: pt.id,
                          label: `${pt.name} / 二级`,
                          title: `作为「${pt.name}」的二级标签`,
                          dotColor: TAG_COLOR_CSS[pt.color] ?? TAG_COLOR_CSS.blue,
                        })),
                      ]}
                    />
                    {effectiveNewTagParent ? (
                      <span
                        className="dw-tag-inherited-color"
                        title={`二级标签自动采用父标签「${effectiveNewTagParent.name}」的颜色`}
                      >
                        <span
                          className="dw-tag-dot is-child"
                          style={{
                            background:
                              TAG_COLOR_CSS[effectiveNewTagParent.color] ?? TAG_COLOR_CSS.blue,
                          }}
                          aria-hidden="true"
                        />
                        <span>跟随父色</span>
                      </span>
                    ) : (
                      <FluentSelect<TagColor>
                        ariaLabel="选择标签颜色"
                        style={{ width: 112 }}
                        value={newTagColor}
                        disabled={createTagAttempt.saving}
                        onChange={setNewTagColor}
                        options={(["blue", "indigo", "emerald", "amber", "rose"] as const).map(
                          (color) => ({
                            value: color,
                            label: getTagColorLabel(color, resolvedTheme, true),
                            dotColor: TAG_COLOR_CSS[color],
                          }),
                        )}
                      />
                    )}
                    <button type="submit" className="dw-btn-primary" disabled={createTagAttempt.saving}>
                      + 新增标签
                    </button>
                  </form>
                </div>
              </section>

              {/* 4. Timeline Interaction */}
              <section
                ref={(el) => {
                  sectionRefs.current.timeline = el;
                }}
                id="dw-settings-section-timeline"
                data-settings-section="timeline"
                aria-labelledby="dw-settings-heading-timeline"
                className={`dw-settings-section${pulsedSection === "timeline" ? " is-target-pulse" : ""}`}
              >
                <div className="dw-settings-card">
                  <div id="dw-settings-heading-timeline" className="dw-settings-card-title">时间轴操作</div>

                  <div className="dw-settings-row">
                    <div>
                      <div className="dw-settings-row-title">拖动时间间隔</div>
                      <div className="dw-settings-row-sub">拖动或调整时长时的步进（按住 Alt 可 5 分钟微调）</div>
                    </div>
                    <FluentSelect<15 | 30>
                      ariaLabel="拖动时间间隔"
                      style={{ width: 148 }}
                      value={settings.snapStep}
                      disabled={savingSettings}
                      onChange={(v) => onUpdateSetting("snapStep", v)}
                      options={[
                        { value: 15, label: "15 分钟（推荐）" },
                        { value: 30, label: "30 分钟" },
                      ]}
                    />
                  </div>

                  <div className="dw-settings-row">
                    <div>
                      <div className="dw-settings-row-title">新建任务默认预计耗时</div>
                      <div className="dw-settings-row-sub">选择「全天」时，快速创建与弹窗新建默认归入全天安排；双击时间轴空白处默认按 1 小时创建</div>
                    </div>
                    <FluentSelect<number>
                      ariaLabel="新建任务默认预计耗时"
                      style={{ width: 148 }}
                      value={settings.defaultDuration}
                      disabled={savingSettings}
                      onChange={(v) => onUpdateSetting("defaultDuration", v)}
                      options={[
                        { value: 0, label: "全天（推荐）" },
                        { value: 30, label: "30 分钟" },
                        { value: 45, label: "45 分钟" },
                        { value: 60, label: "1 小时" },
                        { value: 90, label: "1.5 小时" },
                        { value: 120, label: "2 小时" },
                      ]}
                    />
                  </div>

                  <div className="dw-settings-row">
                    <div>
                      <div className="dw-settings-row-title">空白处拖动新建</div>
                      <div className="dw-settings-row-sub">在时间轴空白处上下拖动即可新建；关闭后仍可双击空白处新建</div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.enableDragCreate}
                      disabled={savingSettings}
                      onClick={() => onUpdateSetting("enableDragCreate", !settings.enableDragCreate)}
                      className={`sw-track${settings.enableDragCreate ? " on" : ""}`}
                    >
                      <div className="sw-thumb" />
                    </button>
                  </div>

                  <div className="dw-settings-row">
                    <div>
                      <div className="dw-settings-row-title">弹窗关闭自动暂存草稿</div>
                      <div className="dw-settings-row-sub">新建弹窗未提交关闭时，自动存入草稿箱</div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.autoDraft}
                      disabled={savingSettings}
                      onClick={() => onUpdateSetting("autoDraft", !settings.autoDraft)}
                      className={`sw-track${settings.autoDraft ? " on" : ""}`}
                    >
                      <div className="sw-thumb" />
                    </button>
                  </div>

                  <NewTaskShortcutSetting
                    shortcut={settings.newTaskShortcut}
                    disabled={savingSettings}
                    onSave={(next) => onUpdateSetting("newTaskShortcut", next)}
                  />
                </div>
              </section>

              {/* 5. Pomodoro Focus */}
              <section
                ref={(el) => {
                  sectionRefs.current.pomodoro = el;
                }}
                id="dw-settings-section-pomodoro"
                data-settings-section="pomodoro"
                aria-labelledby="dw-settings-heading-pomodoro"
                className={`dw-settings-section${pulsedSection === "pomodoro" ? " is-target-pulse" : ""}`}
              >
                <div className="dw-settings-card">
                  {pomodoroState && onRunPomodoro ? (
                    <PomodoroSettingsSection
                      headingId="dw-settings-heading-pomodoro"
                      state={pomodoroState}
                      run={onRunPomodoro}
                      onOpenPanel={onOpenPomodoroPanel}
                      onNotify={onNotify}
                    />
                  ) : (
                    <div className="dw-settings-pomo-block" aria-label="番茄专注设置">
                      <div id="dw-settings-heading-pomodoro" className="dw-settings-card-title">番茄专注</div>
                      <div className="dw-pomo-loading-skeleton" aria-busy="true">
                        <span className="dw-pomo-skel-bar is-wide" />
                        <span className="dw-pomo-skel-bar" />
                      </div>
                    </div>
                  )}
                </div>
              </section>

              <section
                ref={(el) => { sectionRefs.current.data = el; }}
                id="dw-settings-section-data"
                data-settings-section="data"
                aria-labelledby="dw-settings-heading-data"
                className={`dw-settings-section${pulsedSection === "data" ? " is-target-pulse" : ""}`}
              >
                <DataBackupSettings restoreBlocked={savingSettings || hasUnsavedWork} />
              </section>

              {/* About Time Viewer */}
              <section
                ref={(el) => {
                  sectionRefs.current.about = el;
                }}
                id="dw-settings-section-about"
                data-settings-section="about"
                aria-labelledby="dw-settings-heading-about"
                className={`dw-settings-section${pulsedSection === "about" ? " is-target-pulse" : ""}`}
              >
                <div className="dw-settings-card dw-about-card">
                  <div className="dw-about-hero">
                    <div className="dw-about-brand">
                      <div className="dw-about-logo">
                        <Logo />
                      </div>
                      <div className="dw-about-identity">
                        <div className="dw-about-name-row">
                          <h3 id="dw-settings-heading-about" className="dw-about-name">
                            Time Viewer
                          </h3>
                          <span className="dw-about-version font-mono tabular-nums">v1.0.0</span>
                        </div>
                        <div className="dw-about-meta">
                          <span>把待办放进真实的一天 · 跨平台多用户 Web 工作台</span>
                          <CopySeparator />
                          <span>Rust (Axum) · PostgreSQL / SQLite · MIT License</span>
                        </div>
                      </div>
                    </div>

                    <a
                      href="https://github.com/cuihe500/time-viewer"
                      target="_blank"
                      rel="noreferrer"
                      className="dw-btn-ghost dw-about-github-btn"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                        <path d="M12 2C6.48 2 2 6.58 2 12.26c0 4.53 2.87 8.37 6.84 9.73.5.09.68-.22.68-.49 0-.24-.01-.88-.01-1.72-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.63.07-.63 1 .07 1.53 1.05 1.53 1.05.9 1.57 2.36 1.12 2.94.86.09-.67.35-1.12.64-1.38-2.22-.26-4.56-1.14-4.56-5.08 0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.3.1-2.71 0 0 .84-.28 2.75 1.05a9.3 9.3 0 0 1 5 0c1.91-1.33 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.63 1.03 2.75 0 3.95-2.34 4.82-4.57 5.07.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.59.69.49A10.27 10.27 0 0 0 22 12.26C22 6.58 17.52 2 12 2z" />
                      </svg>
                      <span>GitHub 仓库</span>
                    </a>
                  </div>

                  <div className="dw-settings-row">
                    <div>
                      <div className="dw-settings-row-title">上游开源致谢（MIT License）</div>
                      <div className="dw-settings-row-sub">
                        Time Viewer 1.0 基于开源项目{" "}
                        <a
                          href="https://github.com/haoyz629/dayweave"
                          target="_blank"
                          rel="noreferrer"
                          style={{ color: "var(--w-accent-ink)" }}
                        >
                          haoyz629/dayweave
                        </a>{" "}
                        （今序，Copyright © 2026 今序开发者，MIT License）的核心日程编织交互与领域模型进行跨平台 Web 架构重构，并依 MIT 协议完整保留原版权声明。
                      </div>
                    </div>
                  </div>
                </div>
              </section>
            </div>
          </div>

          {/* Right-edge floating section dots + hover preview card */}
          <aside
            ref={minimapRef}
            className="dw-settings-minimap"
            aria-label="设置快捷定位节点"
            onMouseLeave={scheduleHideDotPreview}
          >
            <div className="dw-settings-minimap-dots">
              {SETTINGS_SECTIONS.map((item) => {
                const isActive = activeSection === item.id;
                const isHovered = hoveredDot === item.id;
                return (
                  <button
                    key={item.id}
                    ref={(el) => {
                      dotButtonRefs.current[item.id] = el;
                    }}
                    type="button"
                    data-settings-dot={item.id}
                    aria-label={`跳转到${item.label}`}
                    aria-current={isActive ? "location" : undefined}
                    onMouseEnter={() => showDotPreview(item.id)}
                    onFocus={() => showDotPreview(item.id)}
                    onBlur={scheduleHideDotPreview}
                    onClick={() => jumpToSection(item.id)}
                    className={`dw-settings-dot-btn${isActive ? " is-active" : ""}${isHovered ? " is-hovered" : ""}`}
                  >
                    <span className="dw-settings-dot" aria-hidden="true" />
                  </button>
                );
              })}
            </div>

            {hoveredItem && (
              <div
                className="dw-settings-minimap-preview"
                role="tooltip"
                style={{ top: `${previewCenterY}px` }}
              >
                <div className="dw-settings-minimap-preview-head">
                  <span className="dw-settings-minimap-preview-title">{hoveredItem.previewTitle}</span>
                  <span className="dw-settings-minimap-preview-index tabular-nums">
                    {hoveredIndex + 1} / {SETTINGS_SECTIONS.length}
                  </span>
                </div>
                <div className="dw-settings-minimap-preview-rows">
                  {sectionPreviewRows[hoveredItem.id].map((row) => (
                    <div key={row.label} className="dw-settings-minimap-preview-row">
                      <span className="dw-settings-minimap-preview-label">{row.label}</span>
                      <span
                        className={`dw-settings-minimap-preview-val${row.mono ? " font-mono" : ""} tabular-nums${row.tone ? ` is-${row.tone}` : ""}`}
                      >
                        {row.value}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </aside>
        </div>
      </div>

      {deleteTagTarget && (
        <dialog
          ref={deleteDialogRef}
          className="dw-modal"
          aria-labelledby="dw-delete-tag-title"
          aria-describedby="dw-delete-tag-desc"
          onKeyDown={(e) => {
            if (e.key === "Escape") e.stopPropagation();
          }}
          onCancel={(e) => {
            if (deleteTagAttempt.pending.current) e.preventDefault();
          }}
          onClose={() => {
            if (deleteTagAttempt.pending.current) return;
            setDeleteTagTarget(null);
            setDeleteTagFailed(false);
          }}
        >
          <div className="dw-modal-header">
            <span className="dw-modal-title" id="dw-delete-tag-title">
              {deleteTagTarget.parentTag
                ? "删除二级标签？"
                : deleteTagTarget.childCount > 0
                  ? "删除标签及二级标签？"
                  : "删除标签？"}
            </span>
          </div>
          <div className="dw-modal-form">
            <p id="dw-delete-tag-desc" style={{ margin: 0, overflowWrap: "anywhere" }}>
              {deleteTagTarget.parentTag
                ? deleteTagTarget.count > 0
                  ? `将删除二级标签「#${deleteTagTarget.tag.name}」，关联的 ${deleteTagTarget.count} 项任务及对应草稿、重复规则将退回至父标签「#${deleteTagTarget.parentTag.name}」。此操作无法撤销。`
                  : `将删除二级标签「#${deleteTagTarget.tag.name}」，对应草稿和重复规则中的该标签将退回至父标签「#${deleteTagTarget.parentTag.name}」。此操作无法撤销。`
                : deleteTagTarget.childCount > 0
                  ? deleteTagTarget.count > 0
                    ? `将删除标签「#${deleteTagTarget.tag.name}」及其下 ${deleteTagTarget.childCount} 个二级标签，关联的共 ${deleteTagTarget.count} 项任务及对应草稿、重复规则将变为无标签。此操作无法撤销。`
                    : `将删除标签「#${deleteTagTarget.tag.name}」及其下 ${deleteTagTarget.childCount} 个二级标签，对应草稿和重复规则中的相关标签也会一并清除。此操作无法撤销。`
                  : deleteTagTarget.count > 0
                    ? `将删除标签「#${deleteTagTarget.tag.name}」，关联的 ${deleteTagTarget.count} 项任务及对应草稿、重复规则将变为无标签。此操作无法撤销。`
                    : `将删除标签「#${deleteTagTarget.tag.name}」，对应草稿和重复规则中的该标签也会一并清除。此操作无法撤销。`}
            </p>
            {deleteTagFailed && (
              <p role="alert" style={{ margin: 0, color: "var(--w-rose-text)" }}>
                删除未完成，请重试或取消。
              </p>
            )}
            <div className="dw-modal-footer">
              <button
                type="button"
                className="dw-btn-ghost"
                autoFocus
                disabled={deleteTagAttempt.saving}
                onClick={() => {
                  deleteDialogRef.current?.close();
                  setDeleteTagTarget(null);
                  setDeleteTagFailed(false);
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="dw-btn-danger-outline"
                disabled={deleteTagAttempt.saving}
                onClick={async () => {
                  if (!deleteTagTarget || deleteTagAttempt.pending.current) return;
                  setDeleteTagFailed(false);
                  if (await deleteTagAttempt.save(() => onDeleteTag(deleteTagTarget.tag.id))) {
                    deleteDialogRef.current?.close();
                    setDeleteTagTarget(null);
                    setDeleteTagFailed(false);
                  } else {
                    setDeleteTagFailed(true);
                  }
                }}
              >
                确认删除
              </button>
            </div>
          </div>
        </dialog>
      )}
    </main>
  );
}
