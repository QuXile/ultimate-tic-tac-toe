import type { Player } from '@uttt/core';
import { untrack } from 'svelte';
import { headline, sentence } from './uiText';
import { acknowledge, record, report, syncAlerts, type Alert, type LogEntry, type Notice, type Problem } from './messages';

export type SettingsPage = 'general' | 'evaluation' | 'room';
export type Detail = Player | `page:${string}` | 'openingAnalysis' | 'opening' | 'routing' | 'review' | 'chart' | 'analysisStats' | 'calculation'
  | 'comparison' | 'ratingGuide' | 'moveNote' | 'locator'
  | 'seat0' | 'seat1' | 'fairnessSettings' | 'heatmapSettings'
  | 'method' | 'budget' | 'solver' | 'automation' | 'odds' | 'suggestions'
  | 'automatic' | 'weights' | 'wins' | 'settling';

type Tab = 'none' | 'analysis' | 'rules' | 'settings' | 'saves';

interface ConfirmRequest {
  readonly player?: Player;
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly severity?: 'error' | 'warning' | 'notice';
  readonly alt?: { readonly label: string; readonly danger?: boolean; run: () => void };
  run: () => void;
}

function ruleTools() {
  return {
    draftTop: 0, cursor: undefined as number | undefined, symmetry: false,
  };
}

class Params {
  panel = $state<Tab>('none');
  // 从详情直达设置后，返回时恢复原来的滚动位置与固定内容。
  #parent = $state<{ panel: Tab; scroll: number; detail?: Detail } | null>(null);
  inspectRules = $state(false);
  detail = $state.raw<{ name: Detail; pinned: boolean } | null>(null);
  ruleTools = $state(ruleTools());
  // 计算暂停在本次使用中有效，切页只重置规则编辑器的临时选区。
  openingPaused = $state({ fairness: false, heatmap: false });
  openingBusy = $state(false);
  settingsPage = $state<SettingsPage>('general');
  panelScroll = 0;
  panelTrigger: Element | null = null;
  banner = $state.raw<Notice | null>(null);
  reading = $state.raw<Notice | null>(null);
  messagesOpen = $state(false);
  alerts = $state.raw<readonly Alert[]>([]);
  readonly urgent = $derived(this.alerts.find(item => !item.acknowledged));
  recent = $state.raw<readonly LogEntry[]>([]);
  confirm = $state<ConfirmRequest | null>(null);
  get editorParent(): Tab {
    return this.#parent?.panel ?? 'none';
  }
  get analyzing() {
    return this.panel === 'analysis' || this.editorParent === 'analysis';
  }

  showDetail(name: Detail, pinned = true): void {
    this.detail = { name, pinned };
  }

  // 入口因权限或局面变化失效时，也取消从设置页返回该入口的请求。
  forgetDetail(name: Detail): void {
    if (this.detail?.name === name) this.detail = null;
    if (this.#parent?.detail === name) this.#parent.detail = undefined;
  }

  #timer?: ReturnType<typeof setTimeout>;
  #held = false;
  #started = 0;
  #remaining = 0;

  openPanel(kind: Tab): void {
    if (this.panel === kind) return;
    if (this.editorParent !== 'none' && kind === this.editorParent) return this.back();
    this.inspectRules = false;
    this.detail = null;
    this.#parent = null;
    this.panelScroll = 0;
    this.panel = kind;
    if (this.panel === 'settings') this.settingsPage = 'general';
    if (this.panel === 'rules') this.ruleTools = ruleTools();
    if (this.panel !== 'none') {
      this.panelTrigger = document.activeElement;
      this.confirm = null;
    }
  }

  showSettings(page: SettingsPage, detail?: Detail): void {
    if (this.panel !== 'settings') {
      if (this.panel === 'none') {
        this.panelTrigger = document.activeElement;
        this.confirm = null;
      } else {
        this.#parent = {
          panel: this.panel, scroll: this.panelScroll, detail: this.detail?.pinned ? this.detail.name : undefined,
        };
      }
      this.panel = 'settings';
      this.panelScroll = 0;
    }
    if (page !== this.settingsPage) this.panelScroll = 0;
    this.settingsPage = page;
    if (detail !== undefined) this.showDetail(detail);
    else this.detail = null;
  }

  editAi(target: Player | 'rating', detail?: Detail): void {
    if (typeof target === 'number') return this.showSettings('general', `seat${target}`);
    this.showSettings('evaluation', detail ?? 'automatic');
  }

  back(): void {
    const parent = this.#parent;
    this.#parent = null;
    this.panel = parent?.panel ?? 'none';
    this.panelScroll = parent?.scroll ?? 0;
    if (this.panel !== 'rules') this.inspectRules = false;
    this.detail = null;
    if (parent?.detail !== undefined) this.showDetail(parent.detail);
  }

  closePanel(): void {
    this.#parent = null;
    this.inspectRules = false;
    this.detail = null;
    this.panel = 'none';
  }

  notice(text: string, detail?: string): void {
    this.#push({ kind: 'notice', text: headline(text), detail: sentence(detail) });
  }

  seatNotice(player: Player): void {
    this.#push({ kind: 'notice', player, text: '你现在执' });
  }

  noteBanner(branch: string, step: number, player: 0 | 1, text: string): void {
    this.#push({ kind: 'notice', text, branch, step, player });
  }

  // 横幅计时到期后，展开的备注仍可阅读。两者同时跟随棋谱里的修改和删除。
  syncNotes(branch: string, rows: readonly { player: Player; note: string }[]): void {
    const current = (message: Notice | null) => {
      if (!message?.step) return message;
      const row = rows[message.step - 1];
      if (message.branch !== branch || !row?.note) return null;
      return row.note === message.text && row.player === message.player ? message :
        { ...message, text: row.note, player: row.player };
    };
    this.reading = current(this.reading);
    const next = current(this.banner);
    if (this.banner && !next) this.dismiss();
    else this.banner = next;
  }

  clearNoteBanner(): void {
    if (this.reading?.step !== undefined) this.reading = null;
    if (this.banner?.step !== undefined) this.dismiss();
  }

  warn(text: string, detail?: string): void {
    this.#report({ kind: 'warning', text: headline(text), detail: sentence(detail) });
  }

  error(text: string, detail?: string): void {
    this.#report({ kind: 'error', text: headline(text), detail: sentence(detail) });
  }

  dismiss(): void {
    clearTimeout(this.#timer);
    this.banner = null;
  }

  holdBanner(held: boolean): void {
    if (held === this.#held) return;
    this.#held = held;
    if (!this.banner) return;
    if (held) {
      clearTimeout(this.#timer);
      this.#remaining -= performance.now() - this.#started;
    } else this.#countDown();
  }

  #countDown(): void {
    this.#started = performance.now();
    this.#timer = setTimeout(() => this.dismiss(), this.#remaining);
  }

  resetMessages(): void {
    this.dismiss();
    this.reading = null;
    this.messagesOpen = false;
    this.alerts = [];
    this.recent = [];
  }

  ask(request: ConfirmRequest): void {
    this.confirm = request;
  }

  accept(): void {
    const request = this.confirm;
    this.confirm = null;
    request?.run();
  }

  acceptAlt(): void {
    const request = this.confirm;
    this.confirm = null;
    request?.alt?.run();
  }

  cancel(): void {
    this.confirm = null;
  }

  #report(problem: Problem) {
    this.dismiss();
    this.alerts = report(untrack(() => this.alerts), problem);
  }

  syncProblems(live: Problem[]) {
    const { pending, resolved } = syncAlerts(this.alerts, live);
    if (pending === this.alerts) return;
    this.alerts = pending;
    if (this.urgent) this.dismiss();
    for (const item of resolved) if (item.source !== 'save') this.#remember(item);
  }

  acknowledge(item: Alert) {
    if (item.source === undefined) this.#remember(item);
    this.alerts = acknowledge(this.alerts, item);
  }

  #remember(item: Alert | Notice) {
    this.recent = record(untrack(() => this.recent), item);
  }

  #push(banner: Notice): void {
    this.#remember(banner);
    if (untrack(() => this.urgent)) return;
    clearTimeout(this.#timer);
    this.banner = banner;
    this.#remaining = banner.step === undefined ? 3000 : 6000;
    if (!this.#held) this.#countDown();
  }
}

export const params = new Params();
