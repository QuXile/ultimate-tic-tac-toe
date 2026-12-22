import {
  BUILTIN_PRESETS, PREFS_KEY, RULES, appSettingDefaults,
  normalizeAppSettings, presetSettings, presetsFor,
  resolveAiSettings, resolveAppSettings, ruleById, validateConfig, withDefaults,
  type AIFactory, type AISeat, type AnyRule, type NamedPreset, type Seat, type Seats, type Settings, type SettingValue,
} from '@uttt/core';
import { params, type SeatTarget } from './params.svelte';
import { readPresets } from './presets';
import { browserStorage, readValues, record } from './storage';

function aiKey(rule: string, target: SeatTarget, ai: string): string {
  return `${rule}:${target}:${ai}`;
}

function readSeats(rule: AnyRule, raw: unknown): Seats {
  if (!Array.isArray(raw) || raw.length !== 2) {
    const mcts = rule.ais.find(ai => ai.id === 'mcts')!;
    return [{ kind: 'human' }, { kind: 'ai', aiId: mcts.id, settings: resolveAiSettings(mcts, {}) }];
  }
  const seat = (entry: unknown): Seat => {
    const item = record(entry);
    const id = item['aiId'];
    if (item['kind'] !== 'ai' || typeof id !== 'string') return { kind: 'human' };
    const factory = rule.ais.find(ai => ai.id === id);
    if (!factory) return { kind: 'human' };
    return { kind: 'ai', aiId: id, settings: resolveAiSettings(factory, readValues(item['settings'])) };
  };
  return [seat(raw[0]), seat(raw[1])];
}

class Prefs {
  ruleId = $state(RULES[0]!.meta.id);
  settingsByRule = $state.raw<Record<string, Settings>>({});
  seatsByRule = $state.raw<Record<string, Seats>>({});
  hintsByRule = $state.raw<Record<string, AISeat>>({});
  presets = $state.raw<Record<string, readonly NamedPreset[]>>({});
  appSettings = $state.raw<Settings>(appSettingDefaults());
  options = $derived(resolveAppSettings(this.appSettings));
  readonly draft = $derived(validateConfig(this.rule, this.settings, this.seats));
  dark = $state(false);
  readonly #aiSettings: Record<string, Settings> = {};
  readonly #validRules: Record<string, Settings> = {};

  constructor() {
    let saved: Record<string, unknown>;
    try {
      saved = record(JSON.parse(browserStorage.getItem(PREFS_KEY) ?? '{}'));
    } catch {
      saved = {};
    }

    const settings = record(saved['settingsByRule']);
    const seats = record(saved['seatsByRule']);
    for (const [group, list] of Object.entries(record(saved['presets']))) this.presets[group] = readPresets(list);
    const engines = record(saved['hintEngines']);
    for (const [key, value] of Object.entries(record(saved['aiSettings']))) this.#aiSettings[key] = readValues(value);
    for (const rule of RULES) {
      const id = rule.meta.id;
      if (saved['ruleId'] === id) this.ruleId = id;
      this.settingsByRule[id] = settings[id]
        ? withDefaults(rule.settings(), readValues(settings[id]))
        : presetSettings(rule, presetsFor(id, BUILTIN_PRESETS)[0]!);
      this.#validRules[id] = this.settingsByRule[id];
      this.seatsByRule[id] = readSeats(rule, seats[id]);
      const engine = rule.ais.find(ai => ai.id === engines[id])
        ?? rule.ais.find(ai => ai.id === 'minimax')!;
      this.hintsByRule[id] = this.aiSeat(id, 'hint', engine);
    }
    this.appSettings = normalizeAppSettings(saved as Settings);
    this.dark = saved['dark'] === true;
  }

  get rule() { return ruleById(this.ruleId); }
  get settings() { return this.settingsByRule[this.ruleId]!; }
  get seats() { return this.seatsByRule[this.ruleId]!; }

  setAppSettings(changes: Settings): void {
    this.appSettings = normalizeAppSettings({ ...this.appSettings, ...changes });
    this.save();
  }

  useRule(ruleId: string): void {
    this.ruleId = ruleId;
    this.save();
  }

  useConfig(ruleId: string, settings: Settings): void {
    this.settingsByRule = { ...this.settingsByRule, [ruleId]: settings };
    this.ruleId = ruleId;
    if (this.draft.config) {
      this.#validRules[ruleId] = settings;
      this.save();
    }
  }

  setSetting(key: string, value: SettingValue): void {
    this.useConfig(this.ruleId, { ...this.settings, [key]: value });
  }

  setPresets(group: string, list: readonly NamedPreset[]): void {
    this.presets = { ...this.presets, [group]: list };
    this.save();
  }

  aiSeat(ruleId: string, target: SeatTarget, factory: AIFactory): AISeat {
    const stored = this.#aiSettings[aiKey(ruleId, target, factory.id)];
    const settings = resolveAiSettings(factory, stored);
    return { kind: 'ai', aiId: factory.id, settings };
  }

  setHint(ruleId: string, seat: AISeat): void {
    this.hintsByRule = { ...this.hintsByRule, [ruleId]: seat };
    this.#aiSettings[aiKey(ruleId, 'hint', seat.aiId)] = seat.settings;
    this.save();
  }

  setSeats(ruleId: string, seats: Seats): void {
    this.seatsByRule = { ...this.seatsByRule, [ruleId]: seats };
    for (const player of [0, 1] as const) {
      const seat = seats[player];
      if (seat.kind === 'ai') this.#aiSettings[aiKey(ruleId, player, seat.aiId)] = seat.settings;
    }
    this.save();
  }

  save(): void {
    try {
      browserStorage.setItem(PREFS_KEY, JSON.stringify({
        ruleId: this.ruleId, settingsByRule: this.#validRules, seatsByRule: this.seatsByRule,
        hintEngines: Object.fromEntries(Object.entries(this.hintsByRule).map(([id, hint]) => [id, hint.aiId])),
        presets: this.presets, aiSettings: this.#aiSettings, dark: this.dark, ...this.appSettings,
      }));
    } catch {
      params.warn('设置未能保存，刷新后会恢复原值。');
    }
  }
}

export const prefs = new Prefs();
