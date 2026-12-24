import {
  DEFAULT_NEW_TASK_SHORTCUT,
  isReservedShortcutChord,
  LOCAL_SHORTCUT_MODIFIER_ORDER,
  shortcutsEqual,
} from "../utils/newTaskShortcut";
import { ShortcutSettingRow } from "./ShortcutSettingRow";

const SHORTCUT_LABEL = "新建任务快捷键";

export function NewTaskShortcutSetting({
  shortcut,
  disabled,
  onSave,
}: {
  shortcut: string;
  disabled: boolean;
  onSave: (next: string) => void | Promise<void>;
}) {
  return (
    <ShortcutSettingRow
      title={SHORTCUT_LABEL}
      subtitle="打开详细新建弹窗 · 在浏览器工作台内生效"
      shortcut={shortcut}
      defaultShortcut={DEFAULT_NEW_TASK_SHORTCUT}
      allowedModifiers={LOCAL_SHORTCUT_MODIFIER_ORDER}
      requireCtrlOrAlt
      disallowedModifierMessage="快捷键不支持 Win/Cmd 键，请使用 Ctrl 或 Alt 组合。"
      invalidMessage="请至少使用 Ctrl 或 Alt（可加 Shift）搭配受支持的主键。"
      availableMessage="可用于工作台新建任务"
      pickNeedKeyText="请选择一个主键以检查可用状态。"
      pickNeedModText="请至少点选 Ctrl 或 Alt（可搭配 Shift）。"
      recorderAriaLabel="录入新建任务快捷键"
      triggerAriaLabelEnabled={(cur) => `${SHORTCUT_LABEL}：${cur}，点击修改`}
      triggerAriaLabelDisabled={`${SHORTCUT_LABEL}：已关闭，点击录入`}
      triggerTipEditing="收起快捷键录入"
      triggerTipEnabled="点击修改新建任务快捷键"
      triggerTipDisabled="点击直接录入新建任务快捷键"
      switchAriaLabel="启用新建任务快捷键"
      switchTipEnabled="关闭新建任务快捷键"
      switchTipDisabled={(fallback) => `启用新建任务快捷键（${fallback}）`}
      resetTip={`恢复为默认快捷键 ${DEFAULT_NEW_TASK_SHORTCUT}`}
      disabled={disabled}
      onPrecheck={(candidate) => {
        if (shortcutsEqual(candidate, shortcut)) {
          return { status: "active" };
        }
        if (isReservedShortcutChord(candidate)) {
          return { status: "reserved", message: "该组合键已用于浏览器编辑、保存或标签页操作，请换一组。" };
        }
        return null;
      }}
      onProbe={async () => ({ status: "available" })}
      onCommit={async (value) => {
        await onSave(value);
      }}
    />
  );
}
