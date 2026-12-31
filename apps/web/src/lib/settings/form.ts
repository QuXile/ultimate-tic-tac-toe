import { withDefaults, type SettingDef, type Settings } from '@uttt/core';
import { settingsEqual } from './format';

export interface FieldDraft {
  base: Settings;
  next: Settings;
}

// 组外的操作不覆盖正在编辑的值。换预设、收到新的房间设置或改为只读时优先使用生效值。
export function currentDraft(draft: FieldDraft | undefined, saved: Settings, reading: boolean) {
  return draft && !reading && settingsEqual(draft.base, saved) ? draft : undefined;
}

// 校验会把隐藏的非法输入归一到默认值。切换模式只提交可见项，隐藏项继续沿用上一次生效值。
export function appliedFields(defs: readonly SettingDef[], saved: Settings, checked: Settings) {
  const next = { ...withDefaults(defs, checked) };
  for (const def of defs) {
    if (def.visibleWhen?.(checked) === false) next[def.key] = saved[def.key] ?? def.default;
  }
  return next;
}
