import type { Player } from '@uttt/core';

export type SeatTarget = Player | 'hint';
export type EvaluationTarget = 'rates' | 'fairness' | 'heatmap';
export type Detail = 'fairness' | 'opening' | 'routing' | 'review';

type BannerKind = 'notice' | 'warning' | 'error';

interface Banner {
  readonly branch?: string;
  readonly kind: BannerKind;
  readonly text: string;
  readonly step?: number;
  readonly player?: 0 | 1;
  readonly detail?: string;
}

type PanelKind = 'none' | 'rules' | 'settings' | 'saves' | EvaluationTarget | SeatTarget;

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
    mapRequested: false, paused: { fairness: false, heatmap: false },
  };
}

class Params {
  panel = $state<PanelKind>('none');
  editorParent = $state<'none' | 'rules' | 'settings'>('none');
  inspectRules = $state(false);
  detail = $state<{ name: Detail; pinned: boolean } | null>(null);
  ruleTools = $state(ruleTools());
  panelScroll = 0;
  lastEvaluation: EvaluationTarget = 'rates';
  panelTrigger: Element | null = null;
  banner = $state.raw<Banner | null>(null);
  confirm = $state<ConfirmRequest | null>(null);
  chartOpen = $state(false);
  get evaluation() {
    return this.panel === 'rates' || this.panel === 'fairness' || this.panel === 'heatmap' ? this.panel : null;
  }
  get aiEditor() {
    return this.panel === 'hint' || typeof this.panel === 'number' ? this.panel : this.evaluation;
  }

  showDetail(name: Detail, pinned = true): void {
    this.detail = { name, pinned };
    if (name === 'opening' && pinned) this.ruleTools.mapRequested = true;
  }

  openChart(): void {
    if (this.banner?.kind === 'notice') this.dismiss();
    this.chartOpen = true;
  }

  closeChart(): void {
    this.chartOpen = false;
  }

  #timer?: ReturnType<typeof setTimeout>;

  togglePanel(kind: PanelKind): void {
    if (this.editorParent !== 'none' && kind === this.editorParent) return this.back();
    this.inspectRules = false;
    this.detail = null;
    this.panelScroll = 0;
    this.editorParent = 'none';
    this.panel = this.panel === kind ? 'none' : kind;
    if (this.panel === 'rules') this.ruleTools = ruleTools();
    if (this.evaluation) this.lastEvaluation = this.evaluation;
    if (this.panel !== 'none') {
      this.panelTrigger = document.activeElement;
      this.confirm = null;
    }
  }

  editAi(target: SeatTarget | EvaluationTarget): void {
    if (!this.detail?.pinned) this.detail = null;
    if (this.panel === 'rules' || this.panel === 'settings') this.editorParent = this.panel;
    this.panel = target;
    if (this.evaluation) this.lastEvaluation = this.evaluation;
  }

  back(): void {
    this.panel = this.aiEditor === null ? 'none' : this.editorParent;
    if (this.panel !== 'rules') {
      this.detail = null;
      this.inspectRules = false;
    }
    this.editorParent = 'none';
  }

  closePanel(): void {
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

  clearNoteBanner(): void {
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
