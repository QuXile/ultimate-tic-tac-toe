import type { SettingDef, SettingValue, Settings } from './types';

interface SettingsCheck {
  readonly ok: boolean;
  readonly values: Settings;
  readonly errors: Readonly<Record<string, string>>;
}

function choiceNames(def: SettingDef): string {
  const names = (def.options ?? []).map((option) => `「${option.label}」`);
  return names.length === 0 ? '给出的选项' : names.join('或');
}

function checkOne(
  def: SettingDef,
  raw: SettingValue | undefined,
): { value: SettingValue; error?: string } {
  if (raw === undefined) return { value: def.default };

  switch (def.type) {
    case 'bool': {
      if (typeof raw === 'boolean') return { value: raw };
      if (raw === 'true') return { value: true };
      if (raw === 'false') return { value: false };
      return { value: def.default, error: `「${def.label}」只能选择开或关。` };
    }
    case 'int':
    case 'float': {
      const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
      if (!Number.isFinite(n)) return { value: def.default, error: `请为「${def.label}」输入数字。` };
      if (def.type === 'int' && !Number.isInteger(n)) return { value: def.default, error: `请为「${def.label}」输入整数。` };
      if (def.min !== undefined && n < def.min) {
        return { value: def.default, error: `「${def.label}」不能小于 ${def.min}。` };
      }
      if (def.max !== undefined && n > def.max) {
        return { value: def.default, error: `「${def.label}」不能大于 ${def.max}。` };
      }
      return { value: n };
    }
    case 'select': {
      const allowed = def.options ?? [];
      if (allowed.some((o) => o.value === raw)) return { value: raw };
      return { value: def.default, error: `「${def.label}」请选择${choiceNames(def)}。` };
    }
    case 'text': {
      if (typeof raw !== 'string') return { value: def.default, error: `「${def.label}」请输入一行文字。` };

      return { value: raw };
    }
  }
}

export function withDefaults(defs: readonly SettingDef[], values: Settings): Settings {
  const out: Record<string, SettingValue> = {};
  for (const def of defs) out[def.key] = values[def.key] ?? def.default;
  return out;
}

export function checkSettings(defs: readonly SettingDef[], values: Settings): SettingsCheck {
  const out: Record<string, SettingValue> = {};
  const errors: Record<string, string> = {};
  const complete = withDefaults(defs, values);

  for (const def of defs) {
    const { value, error } = checkOne(def, values[def.key]);
    out[def.key] = value;
    // 保留隐藏项的值，只有可见项会阻止应用。
    if (def.visibleWhen?.(complete) === false) continue;
    if (error !== undefined) {
      errors[def.key] = error;
    } else {
      const extra = def.validate?.(value, complete) ?? null;
      if (extra !== null) errors[def.key] = extra;
    }
  }

  return { ok: Object.keys(errors).length === 0, values: out, errors };
}

export function describeSetting(def: SettingDef, values: Settings): string {
  const description = def.description;
  if (description === undefined) return '';
  if (typeof description === 'string') return description;
  return description(values[def.key] ?? def.default, values);
}
