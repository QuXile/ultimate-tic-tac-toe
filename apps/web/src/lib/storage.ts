import type { Settings, SettingValue } from '@uttt/core';

export const browserStorage = {
  getItem: (key: string) => localStorage.getItem(key),
  setItem: (key: string, value: string) => localStorage.setItem(key, value),
};

export function newId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function record(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
}

export function readValues(raw: unknown): Settings {
  const values: Record<string, SettingValue> = {};
  for (const [key, value] of Object.entries(record(raw))) {
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') values[key] = value;
  }
  if (values['race'] === true) values['settlement'] ??= 'race';
  delete values['race'];
  return values;
}
