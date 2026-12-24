export const DEFAULT_NEW_TASK_SHORTCUT = "Ctrl+N";

export const SHORTCUT_MODIFIER_ORDER = ["Ctrl", "Alt", "Shift", "Win"] as const;
export type ShortcutModifier = (typeof SHORTCUT_MODIFIER_ORDER)[number];

export const LOCAL_SHORTCUT_MODIFIER_ORDER = ["Ctrl", "Alt", "Shift"] as const;
export type LocalShortcutModifier = (typeof LOCAL_SHORTCUT_MODIFIER_ORDER)[number];

export interface ShortcutMainKeyOption {
  value: string;
  label: string;
}

export const SHORTCUT_MAIN_KEY_OPTIONS: readonly ShortcutMainKeyOption[] = [
  { value: "Space", label: "Space（空格）" },
  { value: "Enter", label: "Enter" },
  { value: "Tab", label: "Tab" },
  ...Array.from({ length: 26 }, (_, i) => {
    const ch = String.fromCharCode(65 + i);
    return { value: ch, label: ch };
  }),
  ...Array.from({ length: 10 }, (_, i) => {
    const d = String(i);
    return { value: d, label: d };
  }),
  ...Array.from({ length: 11 }, (_, i) => {
    const fn = `F${i + 1}`;
    return { value: fn, label: fn };
  }),
];

export const RESERVED_SHORTCUT_CHORDS = new Set([
  "Ctrl+A",
  "Ctrl+C",
  "Ctrl+F",
  "Ctrl+L",
  "Ctrl+P",
  "Ctrl+R",
  "Ctrl+S",
  "Ctrl+T",
  "Ctrl+V",
  "Ctrl+W",
  "Ctrl+X",
  "Ctrl+Y",
  "Ctrl+Z",
  "Ctrl+Shift+I",
  "Ctrl+Shift+R",
  "Ctrl+Shift+T",
  "Ctrl+Shift+W",
  "Ctrl+Shift+Z",
  "Alt+F4",
  "Alt+Tab",
]);

export function normalizeShortcutMainKey(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === "space" || trimmed === " ") return "Space";
  if (lower === "enter" || lower === "return") return "Enter";
  if (lower === "tab") return "Tab";
  const upper = trimmed.toUpperCase();
  if (/^[A-Z0-9]$/.test(upper)) return upper;
  if (/^F(?:[1-9]|1[01])$/.test(upper)) return upper;
  return null;
}

export function canonicalizeShortcut(
  raw: string,
  options?: { allowWin?: boolean; requireCtrlOrAlt?: boolean },
): string | null {
  const allowWin = options?.allowWin ?? true;
  const requireCtrlOrAlt = options?.requireCtrlOrAlt ?? false;
  const parts = raw
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length < 2) return null;

  const mods = new Set<ShortcutModifier>();
  let mainKey = "";
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "ctrl" || lower === "control") {
      mods.add("Ctrl");
    } else if (lower === "alt") {
      mods.add("Alt");
    } else if (lower === "shift") {
      mods.add("Shift");
    } else if (lower === "win" || lower === "meta" || lower === "cmd" || lower === "command" || lower === "super") {
      if (!allowWin) return null;
      mods.add("Win");
    } else {
      const normalizedKey = normalizeShortcutMainKey(part);
      if (mainKey || !normalizedKey) return null;
      mainKey = normalizedKey;
    }
  }

  if (!mainKey || mods.size === 0) return null;
  if (requireCtrlOrAlt && !mods.has("Ctrl") && !mods.has("Alt")) return null;
  const ordered = SHORTCUT_MODIFIER_ORDER.filter((mod) => mods.has(mod));
  return [...ordered, mainKey].join("+");
}

export function parseShortcutParts(
  chord: string,
  allowedModifiers: readonly ShortcutModifier[] = SHORTCUT_MODIFIER_ORDER,
): { mods: ShortcutModifier[]; key: string } {
  const parts = chord.split("+").filter(Boolean);
  const modSet = new Set<ShortcutModifier>();
  let key = "";
  for (const part of parts) {
    const lower = part.toLowerCase();
    const matchedMod: ShortcutModifier | null =
      lower === "ctrl" || lower === "control"
        ? "Ctrl"
        : lower === "alt"
          ? "Alt"
          : lower === "shift"
            ? "Shift"
            : lower === "win" || lower === "meta" || lower === "cmd" || lower === "command" || lower === "super"
              ? "Win"
              : null;
    if (matchedMod && allowedModifiers.includes(matchedMod)) {
      modSet.add(matchedMod);
    } else {
      const normalizedKey = normalizeShortcutMainKey(part);
      if (normalizedKey) key = normalizedKey;
    }
  }
  return {
    mods: allowedModifiers.filter((mod) => modSet.has(mod)),
    key,
  };
}

export function resolveShortcutMainKey(event: {
  key: string;
  code: string;
  location?: number;
}): string {
  if (event.location === 3) return ""; // Exclude Numpad keys
  if (event.key === " ") return "Space";
  if (/^[a-z0-9]$/i.test(event.key)) return event.key.toUpperCase();
  if (/^(?:F[1-9]|F1[01]|Enter|Tab)$/i.test(event.key)) {
    const lower = event.key.toLowerCase();
    if (lower === "enter") return "Enter";
    if (lower === "tab") return "Tab";
    return event.key.toUpperCase();
  }
  // Fallback to physical event.code when Shift alters the character or Windows IME reports key="Process" (e.g. Ctrl+Space).
  if (event.code === "Space") return "Space";
  if (event.code === "Enter" || event.code === "Tab") return event.code;
  if (/^Key[A-Z]$/.test(event.code)) return event.code.slice(3);
  if (/^Digit[0-9]$/.test(event.code)) return event.code.slice(5);
  if (/^F(?:[1-9]|1[01])$/.test(event.code)) return event.code;
  return "";
}

export function isReservedShortcutChord(raw: string): boolean {
  const canonical = canonicalizeShortcut(raw, { allowWin: true, requireCtrlOrAlt: false });
  return Boolean(canonical && RESERVED_SHORTCUT_CHORDS.has(canonical));
}

export function shortcutsEqual(a: string, b: string): boolean {
  if (!a.trim() || !b.trim()) return false;
  const ca = canonicalizeShortcut(a, { allowWin: true, requireCtrlOrAlt: false });
  const cb = canonicalizeShortcut(b, { allowWin: true, requireCtrlOrAlt: false });
  if (ca && cb) return ca === cb;
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export function canonicalizeLocalShortcut(raw: string): string | null {
  return canonicalizeShortcut(raw, { allowWin: false, requireCtrlOrAlt: true });
}

export function validateNewTaskShortcut(
  raw: string,
  floatingShortcut = "",
): { ok: true; normalized: string } | { ok: false; reason: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, normalized: "" };
  }
  const normalized = canonicalizeLocalShortcut(trimmed);
  if (!normalized) {
    return { ok: false, reason: "请至少使用 Ctrl 或 Alt（可加 Shift）搭配受支持的主键。" };
  }
  if (RESERVED_SHORTCUT_CHORDS.has(normalized)) {
    return { ok: false, reason: "该组合键已用于编辑、保存或窗口操作，请换一组。" };
  }
  if (shortcutsEqual(normalized, floatingShortcut)) {
    return { ok: false, reason: "该快捷键已用于桌面浮窗全局呼出，请换一组。" };
  }
  return { ok: true, normalized };
}

export function normalizeNewTaskShortcut(raw: string | undefined): string {
  if (raw === undefined) return DEFAULT_NEW_TASK_SHORTCUT;
  const trimmed = raw.trim();
  if (trimmed === "") return "";
  const checked = validateNewTaskShortcut(trimmed);
  return checked.ok ? checked.normalized : DEFAULT_NEW_TASK_SHORTCUT;
}

export function resolveLocalShortcutMainKey(event: {
  key: string;
  code: string;
  location?: number;
}): string {
  return resolveShortcutMainKey(event);
}

export function eventToNewTaskShortcut(event: {
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  key: string;
  code: string;
  location?: number;
}): string {
  if (event.metaKey) return "";
  const mainKey = resolveShortcutMainKey(event);
  if (!mainKey) return "";
  const mods: LocalShortcutModifier[] = [];
  if (event.ctrlKey) mods.push("Ctrl");
  if (event.altKey) mods.push("Alt");
  if (event.shiftKey) mods.push("Shift");
  if (!mods.includes("Ctrl") && !mods.includes("Alt")) return "";
  return [...mods, mainKey].join("+");
}

export function matchesNewTaskShortcut(
  event: {
    ctrlKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    metaKey: boolean;
    key: string;
    code: string;
    location?: number;
  },
  shortcut: string,
): boolean {
  if (!shortcut) return false;
  const normalized = canonicalizeLocalShortcut(shortcut);
  if (!normalized) return false;
  // Support Cmd on macOS only for Ctrl-based chords if someone tests on macOS, while staying strict on Windows.
  const pressed = eventToNewTaskShortcut({
    ctrlKey: event.ctrlKey || (event.metaKey && !event.altKey),
    altKey: event.altKey,
    shiftKey: event.shiftKey,
    metaKey: false,
    key: event.key,
    code: event.code,
    location: event.location,
  });
  return pressed === normalized;
}

export function isShortcutRecorderTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest('[data-shortcut-recorder="true"]'));
}
