import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  parseShortcutParts,
  resolveShortcutMainKey,
  SHORTCUT_MAIN_KEY_OPTIONS,
  SHORTCUT_MODIFIER_ORDER,
  type ShortcutModifier,
} from "../utils/newTaskShortcut";
import { FluentSelect, type FluentSelectOption } from "./FluentSelect";
import { tip } from "./TooltipHost";

export type ShortcutProbeStatus = "available" | "active" | "occupied" | "reserved" | "unsupported" | "error" | "invalid";

export interface ShortcutProbeResult {
  status: ShortcutProbeStatus;
  message?: string;
}

type CheckState = ShortcutProbeStatus | "checking";
type FeedbackTone = "checking" | "available" | "active" | "warn" | "error";
type EditorMode = "record" | "pick";

const MAIN_KEY_SELECT_OPTIONS: FluentSelectOption<string>[] = SHORTCUT_MAIN_KEY_OPTIONS.map((opt) => ({
  value: opt.value,
  label: opt.label,
}));

function readModifiers(event: Pick<ReactKeyboardEvent, "ctrlKey" | "altKey" | "shiftKey" | "metaKey">): ShortcutModifier[] {
  const mods: ShortcutModifier[] = [];
  if (event.ctrlKey) mods.push("Ctrl");
  if (event.altKey) mods.push("Alt");
  if (event.shiftKey) mods.push("Shift");
  if (event.metaKey) mods.push("Win");
  return mods;
}

function ShortcutKeycaps({ keys, holding = false }: { keys: string[]; holding?: boolean }) {
  return (
    <span className="dw-shortcut-keys">
      {keys.map((key, index) => (
        <span key={`${key}-${index}`} className="dw-shortcut-key-group">
          {index > 0 && (
            <span className="dw-shortcut-plus" aria-hidden="true">
              +
            </span>
          )}
          <kbd className={`dw-shortcut-keycap${holding ? " is-holding" : ""}`}>{key}</kbd>
        </span>
      ))}
    </span>
  );
}

function StatusIcon({ tone }: { tone: FeedbackTone }) {
  if (tone === "checking") {
    return (
      <svg className="dw-shortcut-spin" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
        <path d="M21 12a9 9 0 1 1-3.1-6.8" />
      </svg>
    );
  }
  if (tone === "available") {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M8.5 12.2l2.3 2.3 4.8-4.8" />
      </svg>
    );
  }
  if (tone === "error") {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 8v4.5" />
        <circle cx="12" cy="16" r="0.9" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (tone === "warn") {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M10.3 4.3L2.8 17.5a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3L13.7 4.3a2 2 0 0 0-3.4 0z" />
        <path d="M12 9.5v4" />
        <circle cx="12" cy="16.8" r="0.85" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11.5v4.5" />
      <circle cx="12" cy="8.2" r="0.85" fill="currentColor" stroke="none" />
    </svg>
  );
}

export interface ShortcutSettingRowProps {
  title: string;
  subtitle: string;
  shortcut: string;
  defaultShortcut: string;
  allowedModifiers: readonly ShortcutModifier[];
  requireCtrlOrAlt?: boolean;
  disallowedModifierMessage?: string;
  invalidMessage: string;
  availableMessage: string;
  pickNeedKeyText: string;
  pickNeedModText: string;
  recorderAriaLabel: string;
  triggerAriaLabelEnabled: (shortcut: string) => string;
  triggerAriaLabelDisabled: string;
  triggerTipEditing: string;
  triggerTipEnabled: string;
  triggerTipDisabled: string;
  switchAriaLabel: string;
  switchTipEnabled: string;
  switchTipDisabled: (fallback: string) => string;
  resetTip: string;
  disabled?: boolean;
  onPrecheck?: (candidate: string) => ShortcutProbeResult | null;
  onProbe: (candidate: string) => Promise<ShortcutProbeResult>;
  onCommit: (nextShortcut: string, fromEditor: boolean) => Promise<void>;
}

const DEFAULT_CHECK_LABELS: Record<Exclude<CheckState, "available" | "invalid">, string> = {
  checking: "正在检测…",
  active: "这组快捷键已在Time Viewer启用。",
  occupied: "该快捷键已被占用，请换一组。",
  reserved: "Windows 不允许注册此快捷键，请换一组。",
  unsupported: "仅 Windows 桌面版支持检测。",
  error: "暂无法检测，请重试。",
};

export function ShortcutSettingRow({
  title,
  subtitle,
  shortcut,
  defaultShortcut,
  allowedModifiers,
  requireCtrlOrAlt = false,
  disallowedModifierMessage,
  invalidMessage,
  availableMessage,
  pickNeedKeyText,
  pickNeedModText,
  recorderAriaLabel,
  triggerAriaLabelEnabled,
  triggerAriaLabelDisabled,
  triggerTipEditing,
  triggerTipEnabled,
  triggerTipDisabled,
  switchAriaLabel,
  switchTipEnabled,
  switchTipDisabled,
  resetTip,
  disabled = false,
  onPrecheck,
  onProbe,
  onCommit,
}: ShortcutSettingRowProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [mode, setMode] = useState<EditorMode>("record");
  const [heldMods, setHeldMods] = useState<ShortcutModifier[]>([]);
  const [interceptedMods, setInterceptedMods] = useState<ShortcutModifier[] | null>(null);
  const [pickedMods, setPickedMods] = useState<ShortcutModifier[]>([]);
  const [pickedKey, setPickedKey] = useState("");
  const [check, setCheck] = useState<CheckState | null>(null);
  const [checkMessage, setCheckMessage] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const checkId = useRef(0);
  const heldModsRef = useRef<ShortcutModifier[]>([]);
  const lastEnabled = useRef(shortcut || defaultShortcut);
  const triggerButton = useRef<HTMLButtonElement>(null);
  const recorder = useRef<HTMLInputElement>(null);
  const restoreFocus = useRef(false);
  const editorId = useId();
  const statusId = `${editorId}-status`;
  const editing = draft !== null;
  const enabled = shortcut.length > 0;
  const isDefault = shortcut === defaultShortcut;
  const isBusy = saving || disabled;

  if (enabled) {
    lastEnabled.current = shortcut;
  }

  function updateHeldMods(next: ShortcutModifier[]) {
    heldModsRef.current = next;
    setHeldMods(next);
  }

  useLayoutEffect(() => {
    if (editing && mode === "record") {
      recorder.current?.focus();
    } else if (!editing && restoreFocus.current) {
      restoreFocus.current = false;
      triggerButton.current?.focus();
    }
  }, [editing, mode]);

  useEffect(() => {
    if (!editing || mode !== "record") return;
    function handleWindowBlur() {
      if (heldModsRef.current.length === 0) return;
      const captured = [...heldModsRef.current];
      updateHeldMods([]);
      setInterceptedMods(captured);
    }
    window.addEventListener("blur", handleWindowBlur);
    return () => window.removeEventListener("blur", handleWindowBlur);
  }, [editing, mode]);

  function openEditor() {
    ++checkId.current;
    setMode("record");
    setDraft("");
    updateHeldMods([]);
    setInterceptedMods(null);
    setPickedMods([]);
    setPickedKey("");
    setCheck(null);
    setCheckMessage("");
    setSaveError("");
  }

  function closeEditor() {
    ++checkId.current;
    restoreFocus.current = true;
    setDraft(null);
    setMode("record");
    updateHeldMods([]);
    setInterceptedMods(null);
    setPickedMods([]);
    setPickedKey("");
    setCheck(null);
    setCheckMessage("");
    setSaveError("");
  }

  function switchMode(nextMode: EditorMode, seedMods?: ShortcutModifier[]) {
    if (pending.current || isBusy) return;
    if (nextMode === mode) {
      if (mode === "record") recorder.current?.focus();
      return;
    }
    setMode(nextMode);
    updateHeldMods([]);
    setInterceptedMods(null);
    if (nextMode === "record") {
      ++checkId.current;
      setDraft("");
      setCheck(null);
      setCheckMessage("");
      setSaveError("");
    } else {
      if (seedMods && seedMods.length > 0) {
        ++checkId.current;
        setDraft("");
        setCheck(null);
        setCheckMessage("");
        setSaveError("");
        setPickedMods(allowedModifiers.filter((mod) => seedMods.includes(mod)));
        setPickedKey("");
      } else if (draft) {
        const parsed = parseShortcutParts(draft, allowedModifiers);
        setPickedMods(parsed.mods);
        setPickedKey(parsed.key);
      } else {
        setPickedMods([]);
        setPickedKey("");
      }
    }
  }

  async function detect(candidate: string) {
    const id = ++checkId.current;
    setDraft(candidate);
    updateHeldMods([]);
    setInterceptedMods(null);
    setSaveError("");

    const prechecked = onPrecheck?.(candidate) ?? null;
    if (prechecked) {
      setCheck(prechecked.status);
      setCheckMessage(prechecked.message ?? "");
      return;
    }

    setCheck("checking");
    setCheckMessage("");
    try {
      const result = await onProbe(candidate);
      if (checkId.current === id) {
        setCheck(result.status);
        setCheckMessage(result.message ?? "");
      }
    } catch {
      if (checkId.current === id) {
        setCheck("error");
        setCheckMessage("");
      }
    }
  }

  function hasRequiredModifiers(mods: readonly ShortcutModifier[]): boolean {
    if (mods.length === 0) return false;
    if (requireCtrlOrAlt) {
      return mods.includes("Ctrl") || mods.includes("Alt");
    }
    return true;
  }

  function applyPicker(nextMods: ShortcutModifier[], nextKey: string) {
    const orderedMods = allowedModifiers.filter((mod) => nextMods.includes(mod));
    setPickedMods(orderedMods);
    setPickedKey(nextKey);
    if (hasRequiredModifiers(orderedMods) && nextKey) {
      void detect([...orderedMods, nextKey].join("+"));
    } else {
      ++checkId.current;
      setDraft("");
      setCheck(null);
      setCheckMessage("");
      setSaveError("");
    }
  }

  function togglePickedMod(mod: ShortcutModifier) {
    if (pending.current || isBusy) return;
    const nextMods = pickedMods.includes(mod)
      ? pickedMods.filter((item) => item !== mod)
      : [...pickedMods, mod];
    applyPicker(nextMods, pickedKey);
  }

  function setInvalidCandidate(message = "") {
    ++checkId.current;
    setDraft("");
    updateHeldMods([]);
    setInterceptedMods(null);
    setCheck("invalid");
    setCheckMessage(message);
    setSaveError("");
  }

  function record(event: ReactKeyboardEvent<HTMLInputElement>) {
    event.stopPropagation();
    const key = resolveShortcutMainKey(event);
    const reportedMods = readModifiers(event);
    const imeKey = event.nativeEvent.isComposing || event.key === "Process" || event.key === "Unidentified";
    const mods = imeKey && key === "Space" && reportedMods.length === 0 && heldModsRef.current.includes("Ctrl")
      ? heldModsRef.current
      : reportedMods;
    if (imeKey && (mods.length === 0 || !key)) return;
    if ((event.key === "Tab" || event.code === "Tab") && mods.length === 0) return;
    event.preventDefault();
    if (event.repeat || pending.current || isBusy) return;
    const isModifierKey =
      ["Control", "Alt", "AltGraph", "Shift", "Meta"].includes(event.key) ||
      /^(?:Control|Alt|Shift|Meta)(?:Left|Right)$/.test(event.code);
    if (isModifierKey) {
      if (!event.getModifierState("AltGraph") && mods.length > 0) {
        setInterceptedMods(null);
        updateHeldMods(mods);
      }
      return;
    }

    if (event.getModifierState("AltGraph")) {
      setInvalidCandidate();
      return;
    }

    const disallowed = mods.some((mod) => !allowedModifiers.includes(mod));
    if (disallowed) {
      setInvalidCandidate(disallowedModifierMessage ?? invalidMessage);
      return;
    }

    const orderedMods = SHORTCUT_MODIFIER_ORDER.filter((mod) => mods.includes(mod));
    if (hasRequiredModifiers(orderedMods) && key) {
      void detect([...orderedMods, key].join("+"));
    } else {
      setInvalidCandidate();
    }
  }

  function handleRecorderKeyUp(event: ReactKeyboardEvent<HTMLInputElement>) {
    const held = heldModsRef.current;
    if (held.length === 0) return;
    const mods = readModifiers(event);
    // An IME can hide Space's keydown but still deliver its keyup while Ctrl is held.
    if (
      !pending.current &&
      !isBusy &&
      held.includes("Ctrl") &&
      mods.includes("Ctrl") &&
      resolveShortcutMainKey(event) === "Space" &&
      !event.getModifierState("AltGraph")
    ) {
      const disallowed = mods.some((mod) => !allowedModifiers.includes(mod));
      event.preventDefault();
      event.stopPropagation();
      if (disallowed) {
        setInvalidCandidate(disallowedModifierMessage ?? invalidMessage);
        return;
      }
      const orderedMods = SHORTCUT_MODIFIER_ORDER.filter((mod) => mods.includes(mod));
      if (hasRequiredModifiers(orderedMods)) {
        void detect([...orderedMods, "Space"].join("+"));
      } else {
        setInvalidCandidate();
      }
      return;
    }
    updateHeldMods(mods);
  }

  async function save(value: string, fromEditor = false) {
    if (pending.current || isBusy || value === shortcut) return;
    pending.current = true;
    setSaving(true);
    setSaveError("");
    try {
      await onCommit(value, fromEditor);
      if (fromEditor) closeEditor();
    } catch (err) {
      if (fromEditor) setSaveError(String(err));
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  const draftKeys = draft ? draft.split("+").filter(Boolean) : [];
  const currentKeys = shortcut ? shortcut.split("+").filter(Boolean) : [];
  const pickHasValidMods = hasRequiredModifiers(pickedMods);
  const pickIncompleteText =
    mode === "pick" && !saveError && !check
      ? pickHasValidMods && !pickedKey
        ? pickNeedKeyText
        : (!pickHasValidMods && (pickedKey || pickedMods.length > 0))
          ? pickNeedModText
          : ""
      : "";
  const showInterceptHint = mode === "record" && Boolean(interceptedMods) && !saveError;
  const resolvedCheckLabel = !check
    ? ""
    : checkMessage
      ? checkMessage
      : check === "available"
        ? availableMessage
        : check === "invalid"
          ? invalidMessage
          : DEFAULT_CHECK_LABELS[check];
  const feedbackText = showInterceptHint
    ? `按住 ${interceptedMods!.join("+")} 时失焦，可能已被系统或其他应用截获`
    : saveError || (check ? resolvedCheckLabel : pickIncompleteText);
  const feedbackTone: FeedbackTone | null = showInterceptHint
    ? "warn"
    : saveError
      ? "error"
      : check === "checking"
        ? "checking"
        : check === "available"
          ? "available"
          : check === "active"
            ? "active"
            : check === "unsupported"
              ? "warn"
              : check
                ? "error"
                : pickIncompleteText
                  ? "active"
                  : null;
  const captureStateClass =
    feedbackTone === "error"
      ? " is-error"
      : feedbackTone === "available"
        ? " is-available"
        : feedbackTone === "checking"
          ? " is-checking"
          : feedbackTone === "warn"
            ? " is-warn"
            : "";
  const isInvalid = check === "invalid" || check === "occupied" || check === "reserved" || Boolean(saveError);

  return (
    <div
      className="dw-settings-row dw-shortcut-setting"
      onKeyDownCapture={(event) => {
        if (!editing || event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        if (!pending.current) closeEditor();
      }}
    >
      <div className="dw-shortcut-head">
        <div className="dw-shortcut-meta">
          <div className="dw-settings-row-title">{title}</div>
          <div className="dw-settings-row-sub">{subtitle}</div>
        </div>

        <div className="dw-shortcut-controls">
          {enabled && !isDefault && (
            <button
              type="button"
              className="dw-btn-ghost dw-shortcut-reset-btn"
              disabled={editing || isBusy}
              onClick={() => void save(defaultShortcut)}
              {...tip(resetTip, { side: "top" })}
            >
              恢复默认
            </button>
          )}

          <button
            type="button"
            ref={triggerButton}
            className={`dw-shortcut-trigger${editing ? " is-editing" : ""}${!enabled ? " is-off" : ""}`}
            disabled={isBusy}
            aria-label={enabled ? triggerAriaLabelEnabled(shortcut) : triggerAriaLabelDisabled}
            aria-expanded={editing}
            aria-controls={editing ? editorId : undefined}
            onClick={() => {
              if (editing) {
                if (!pending.current) closeEditor();
              } else {
                openEditor();
              }
            }}
            {...tip(editing ? triggerTipEditing : enabled ? triggerTipEnabled : triggerTipDisabled, { side: "top" })}
          >
            {enabled ? (
              <>
                <ShortcutKeycaps keys={currentKeys} />
                {isDefault && <span className="dw-shortcut-default-tag">默认</span>}
              </>
            ) : (
              <span className="dw-shortcut-off-label">已关闭 · 点击录入</span>
            )}
            <span className="dw-shortcut-edit-icon" aria-hidden="true">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
              </svg>
            </span>
          </button>

          <button
            type="button"
            role="switch"
            aria-label={switchAriaLabel}
            aria-checked={enabled}
            disabled={editing || isBusy}
            onClick={() => void save(enabled ? "" : lastEnabled.current || defaultShortcut)}
            className={`sw-track${enabled ? " on" : ""}`}
            {...tip(enabled ? switchTipEnabled : switchTipDisabled(lastEnabled.current || defaultShortcut), { side: "top" })}
          >
            <div className="sw-thumb" />
          </button>
        </div>
      </div>

      {editing && (
        <div className="dw-shortcut-editor" id={editorId}>
          <div className="dw-shortcut-editor-head">
            <div className="dw-shortcut-mode-seg" role="group" aria-label="快捷键输入方式">
              <button
                type="button"
                className={`dw-shortcut-mode-btn${mode === "record" ? " is-active" : ""}`}
                aria-pressed={mode === "record"}
                disabled={isBusy}
                onClick={() => switchMode("record")}
              >
                按键录入
              </button>
              <button
                type="button"
                className={`dw-shortcut-mode-btn${mode === "pick" ? " is-active" : ""}`}
                aria-pressed={mode === "pick"}
                disabled={isBusy}
                onClick={() => switchMode("pick")}
                {...tip("不触发系统或其他应用的全局快捷键，直接点选并检测占用状态", { side: "top" })}
              >
                点选组合
              </button>
            </div>

            <div id={statusId} className="dw-shortcut-status-slot">
              <span
                className={`dw-shortcut-feedback${feedbackTone ? ` is-${feedbackTone}` : ""}${!feedbackText ? " is-empty" : ""}`}
                role="status"
              >
                {feedbackTone && (
                  <span className="dw-shortcut-feedback-icon" aria-hidden="true">
                    <StatusIcon tone={feedbackTone} />
                  </span>
                )}
                <span className="dw-shortcut-feedback-text">{feedbackText}</span>
              </span>
              {showInterceptHint && !isBusy && (
                <button
                  type="button"
                  className="dw-btn-ghost dw-shortcut-switch-btn"
                  onClick={() => switchMode("pick", interceptedMods ?? undefined)}
                >
                  改用点选组合
                </button>
              )}
            </div>

            <span className="dw-shortcut-esc-hint" aria-hidden="true">
              <kbd className="dw-kbd">Esc</kbd>
              <span>取消</span>
            </span>
          </div>

          <div className="dw-shortcut-editor-bar">
            {mode === "record" ? (
              <div className={`dw-shortcut-capture${captureStateClass}`}>
                <div className="dw-shortcut-capture-visual" aria-hidden="true">
                  {draftKeys.length > 0 ? (
                    <>
                      <ShortcutKeycaps keys={draftKeys} />
                      {feedbackTone && !showInterceptHint && (
                        <span className={`dw-shortcut-capture-badge is-${feedbackTone}`}>
                          <StatusIcon tone={feedbackTone} />
                        </span>
                      )}
                    </>
                  ) : heldMods.length > 0 ? (
                    <span className="dw-shortcut-holding-row">
                      <ShortcutKeycaps keys={heldMods} holding />
                      <span className="dw-shortcut-plus">+</span>
                      <span className="dw-shortcut-await">等待主键…</span>
                    </span>
                  ) : (
                    <span className="dw-shortcut-prompt">
                      <span className="dw-shortcut-rec-dot" />
                      <span>直接按下组合键，如 {defaultShortcut}</span>
                    </span>
                  )}
                </div>
                <input
                  ref={recorder}
                  type="text"
                  data-shortcut-recorder="true"
                  className="dw-shortcut-capture-input"
                  aria-label={recorderAriaLabel}
                  aria-describedby={statusId}
                  readOnly
                  value={draft}
                  aria-invalid={isInvalid}
                  onKeyDown={record}
                  onKeyUp={handleRecorderKeyUp}
                  onBlur={() => updateHeldMods([])}
                />
              </div>
            ) : (
              <div className="dw-shortcut-picker">
                <div className="dw-shortcut-mod-group" role="group" aria-label="选择修饰键">
                  {allowedModifiers.map((mod) => {
                    const active = pickedMods.includes(mod);
                    return (
                      <button
                        key={mod}
                        type="button"
                        className={`dw-shortcut-mod-btn${active ? " is-active" : ""}`}
                        aria-pressed={active}
                        disabled={isBusy}
                        onClick={() => togglePickedMod(mod)}
                      >
                        {mod}
                      </button>
                    );
                  })}
                </div>
                <span className="dw-shortcut-plus" aria-hidden="true">+</span>
                <FluentSelect<string>
                  ariaLabel="选择主键"
                  placeholder="选择主键"
                  style={{ width: 136, height: 36 }}
                  value={pickedKey}
                  disabled={isBusy}
                  onChange={(nextKey) => applyPicker(pickedMods, nextKey)}
                  options={MAIN_KEY_SELECT_OPTIONS}
                />
              </div>
            )}

            <div className="dw-shortcut-editor-actions">
              <button
                type="button"
                className="dw-btn-primary"
                disabled={isBusy || check !== "available" || draft === shortcut}
                onClick={() => void save(draft, true)}
              >
                {saving ? "保存中…" : "保存"}
              </button>
              <button
                type="button"
                className="dw-btn-ghost"
                disabled={isBusy}
                onClick={closeEditor}
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
