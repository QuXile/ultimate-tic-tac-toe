import type { Player } from '@uttt/core';

export type EvaluationTarget = 'rating' | 'fairness' | 'heatmap';
export type AiTarget = Player | EvaluationTarget;
export type Detail = Player | `page:${string}` | 'fairness' | 'opening' | 'routing' | 'review' | 'chart' | 'analysisStats' | 'calculation'
  | 'comparison' | 'ratingGuide' | 'moveNote' | 'locator'
  | 'method' | 'budget' | 'solver' | 'automation' | 'odds' | 'suggestions' | 'marks'
  | 'visibility' | 'automatic' | 'exact' | 'hintContent' | 'weights' | 'wins' | 'settling';

type BannerKind = 'notice' | 'warning' | 'error';

interface Banner {
  readonly branch?: string;
  readonly kind: BannerKind;
  readonly text: string;
  readonly step?: number;
  readonly player?: 0 | 1;
  readonly detail?: string;
}

type Tab = 'none' | 'analysis' | 'rules' | 'settings' | 'saves';
type PanelKind = Tab | AiTarget;

interface ConfirmRequest {
  readonly player?: Player;
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly severity?: 'error' | 'warning' | 'notice';
  readonly alt?: { readonly label: string; readonly danger?: boolean; run: () => void };
  run: () => void;
}

const LIFETIME: Record<BannerKind, number> = { notice: 6000, warning: 6000, error: 12000 };

function ruleTools() {
  return {
    draftTop: 0, choice: 'even' as 'even' | 'best', cursor: undefined as number | undefined,
    symmetry: false, showLimits: true,
    mapRequested: false,
  };
}

class Params {
  panel = $state<PanelKind>('none');
  editorParent = $state<Tab>('none');
  inspectRules = $state(false);
  detail = $state.raw<{ name: Detail; pinned: boolean } | null>(null);
  ruleTools = $state(ruleTools());
  // 计算暂停在本次使用中有效，切页只重置规则编辑器的临时选区。
  readonly openingPaused = $state({ fairness: false, heatmap: false });
  networkSettings = $state(false);
  panelScroll = 0;
  panelTrigger: Element | null = null;
  banner = $state.raw<Banner | null>(null);
  reading = $state.raw<Banner | null>(null);
  confirm = $state<ConfirmRequest | null>(null);
  #returnDetail: Detail | undefined;
  get analyzing() {
    return this.panel === 'analysis' || this.editorParent === 'analysis';
  }
  get evaluation() {
    return this.panel === 'rating' || this.panel === 'fairness' || this.panel === 'heatmap' ? this.panel : null;
  }
  get aiEditor() {
    return typeof this.panel === 'number' ? this.panel : this.evaluation;
  }

  showDetail(name: Detail, pinned = true): void {
    this.detail = { name, pinned };
    if (name === 'opening' && pinned) this.ruleTools.mapRequested = true;
  }

  // 入口因权限或局面变化失效时，也取消从设置页返回该入口的请求。
  forgetDetail(name: Detail): void {
    if (this.detail?.name === name) this.detail = null;
    if (this.#returnDetail === name) this.#returnDetail = undefined;
  }

  #timer?: ReturnType<typeof setTimeout>;

  openPanel(kind: Tab): void {
    if (this.panel === kind) return;
    if (this.editorParent !== 'none' && kind === this.editorParent) return this.back();
    this.inspectRules = false;
    this.detail = null;
    this.#returnDetail = undefined;
    this.panelScroll = 0;
    this.editorParent = 'none';
    this.panel = kind;
    if (this.panel === 'settings') this.networkSettings = false;
    if (this.panel === 'rules') this.ruleTools = ruleTools();
    if (this.panel !== 'none') {
      this.panelTrigger = document.activeElement;
      this.confirm = null;
    }
  }

  editAi(target: AiTarget, detail?: Detail): void {
    if (this.panel === 'none') {
      this.panelTrigger = document.activeElement;
      this.confirm = null;
    } else if (this.panel === 'rules' || this.panel === 'settings' || this.panel === 'analysis' || this.panel === 'saves') {
      this.editorParent = this.panel;
      this.#returnDetail = this.detail?.pinned ? this.detail.name : undefined;
    }
    if (detail) this.showDetail(detail);
    else if (target !== this.panel) this.detail = null;
    this.panel = target;
  }

  back(): void {
    this.panel = this.aiEditor === null ? 'none' : this.editorParent;
    if (this.panel !== 'rules') this.inspectRules = false;
    this.detail = null;
    if (this.#returnDetail !== undefined && this.panel !== 'none') this.showDetail(this.#returnDetail);
    this.#returnDetail = undefined;
    this.editorParent = 'none';
  }

  closePanel(): void {
    this.#returnDetail = undefined;
    this.inspectRules = false;
    this.detail = null;
    this.editorParent = 'none';
    this.panel = 'none';
  }

  notice(text: string, detail?: string): void {
    this.#push({ kind: 'notice', text, detail });
  }

  seatNotice(player: Player): void {
    this.#push({ kind: 'notice', player, text: '你现在执' });
  }

  noteBanner(branch: string, step: number, player: 0 | 1, text: string): void {
    this.#push({ kind: 'notice', text, branch, step, player });
  }

  // 横幅计时到期后，展开的备注仍可阅读。两者同时跟随棋谱里的修改和删除。
  syncNotes(branch: string, rows: readonly { player: Player; note: string }[]): void {
    const current = (message: Banner | null) => {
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
    this.#push({ kind: 'warning', text, detail });
  }

  error(text: string, detail?: string): void {
    this.#push({ kind: 'error', text, detail });
  }

  dismiss(): void {
    clearTimeout(this.#timer);
    this.banner = null;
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

  #push(banner: Banner): void {
    clearTimeout(this.#timer);
    this.banner = banner;
    this.#timer = setTimeout(() => this.dismiss(), LIFETIME[banner.kind]);
  }
}

export const params = new Params();
