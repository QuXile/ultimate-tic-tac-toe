import {
  PREFS_KEY, gameRule, appSettingDefaults, normalizeAppSettings,
  resolveAiSettings, resolveAppSettings, validateConfig, withDefaults,
  type AIFactory, type AISeat, type AnyRule, type NamedPreset, type Player, type Seat, type Seats, type Settings,
} from '@uttt/core';
import { checkedRating, ratingDefaults, savedRating } from './ai/ratingSettings';
import { readPresets } from './settings/presets';
import { browserStorage, readValues, record } from './storage';

function aiKey(target: Player, ai: string): string {
  return `${target}:${ai}`;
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

export const presetError = '预设未保存，请检查浏览器权限和剩余空间。';

class Prefs {
  settings = $state.raw<Settings>(gameRule.defaults());
  seats = $state.raw<Seats>(readSeats(gameRule, null));
  presets = $state.raw<Record<string, readonly NamedPreset[]>>({});
  // 显示偏好只刷新实际读取它的组件，切换图标无需重新投影全分支的候选表。
  readonly rating = $state<Settings>({ ...ratingDefaults });
  appSettings = $state.raw<Settings>(appSettingDefaults());
  options = $derived(resolveAppSettings(this.appSettings, this.rating));
  readonly draft = $derived(validateConfig(gameRule, this.settings, this.seats));
  dark = $state(false);
  colorBlind = $state(false);
  readonly #lastAi: [string, string] = ['mcts', 'mcts'];
  readonly #aiSettings: Record<string, Settings> = {};
  #validSettings: Settings = this.settings;

  constructor() {
    let saved: Record<string, unknown>;
    try {
      saved = record(JSON.parse(browserStorage.getItem(PREFS_KEY) ?? '{}'));
    } catch {
      saved = {};
    }

    for (const [group, list] of Object.entries(record(saved['presets']))) {
      if (group !== 'ai:dual') this.presets[group] = readPresets(list);
    }
    for (const [key, value] of Object.entries(record(saved['aiSettings']))) {
      if (/^[01]:/.test(key) && gameRule.ais.some(ai => ai.id === key.slice(2))) this.#aiSettings[key] = readValues(value);
    }
    this.settings = this.#validSettings = withDefaults(gameRule.settings(), readValues(saved['settings']));
    this.seats = readSeats(gameRule, saved['seats']);
    const last = saved['lastAi'];
    for (const player of [0, 1] as const) {
      const seat = this.seats[player];
      const id = seat.kind === 'ai' ? seat.aiId : Array.isArray(last) ? last[player] : null;
      if (gameRule.ais.some(ai => ai.id === id)) this.#lastAi[player] = id;
    }
    const rating = savedRating(readValues(saved['rating']));
    if (rating.ok) Object.assign(this.rating, rating.values);
    this.appSettings = normalizeAppSettings(saved as Settings);
    this.dark = saved['dark'] === true;
    this.colorBlind = saved['colorBlind'] === true;
  }

  setAppSettings(changes: Settings): void {
    this.appSettings = normalizeAppSettings({ ...this.appSettings, ...changes });
    this.save();
  }

  setRating(changes: Settings): void {
    const next = checkedRating({ ...this.rating, ...changes });
    if (!next.ok) return;
    Object.assign(this.rating, next.values);
    this.save();
  }

  useConfig(settings: Settings): void {
    this.settings = settings;
    if (this.draft.config) {
      this.#validSettings = settings;
      this.save();
    }
  }

  setPresets(group: string, list: readonly NamedPreset[]) {
    const next = { ...this.presets, [group]: list };
    if (!this.save(next)) return false;
    this.presets = next;
    return true;
  }

  lastAi(player: Player): string {
    return this.#lastAi[player];
  }

  aiSeat(target: Player, factory: AIFactory): AISeat {
    const stored = this.#aiSettings[aiKey(target, factory.id)];
    const settings = resolveAiSettings(factory, stored);
    return { kind: 'ai', aiId: factory.id, settings };
  }

  setSeats(seats: Seats): void {
    this.seats = seats;
    for (const player of [0, 1] as const) {
      const seat = seats[player];
      if (seat.kind === 'ai') {
        this.#lastAi[player] = seat.aiId;
        this.#aiSettings[aiKey(player, seat.aiId)] = seat.settings;
      }
    }
    this.save();
  }

  saveFailed = $state(false);

  save(presets = this.presets) {
    try {
      browserStorage.setItem(PREFS_KEY, JSON.stringify({
        settings: this.#validSettings, seats: this.seats, lastAi: this.#lastAi,
        presets, rating: this.rating, aiSettings: this.#aiSettings,
        dark: this.dark, colorBlind: this.colorBlind,
        ...this.appSettings,
      }));
      this.saveFailed = false;
      return true;
    } catch {
      if (presets === this.presets) this.saveFailed = true;
      return false;
    }
  }
}

export const prefs = new Prefs();
