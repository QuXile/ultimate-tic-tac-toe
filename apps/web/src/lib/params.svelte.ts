import type { Player } from '@uttt/core';

export type SeatTarget = Player | 'hint';

type BannerKind = 'notice' | 'warning' | 'error';

interface Banner {
  readonly branch?: string;
  readonly kind: BannerKind;
  readonly text: string;
  readonly step?: number;
  readonly player?: 0 | 1;
  readonly detail?: string;
}

type PanelKind = 'none' | 'rules' | 'settings' | 'saves' | 'rates' | SeatTarget;

interface ConfirmRequest {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly severity?: 'error' | 'warning' | 'notice';
  readonly alt?: { readonly label: string; readonly danger?: boolean; run: () => void };
  run: () => void;
}

const LIFETIME: Record<BannerKind, number> = { notice: 6000, warning: 6000, error: 12000 };

class Params {
  panel = $state<PanelKind>('none');
  editorParent = $state<'none' | 'rules' | 'settings'>('none');
  panelTrigger: Element | null = null;
  banner = $state.raw<Banner | null>(null);
  confirm = $state<ConfirmRequest | null>(null);
  chartOpen = $state(false);
  get aiEditor() {
    return this.panel === 'rates' || this.panel === 'hint' || typeof this.panel === 'number' ? this.panel : null;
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
    this.editorParent = 'none';
    this.panel = this.panel === kind ? 'none' : kind;
    if (this.panel !== 'none') {
      this.panelTrigger = document.activeElement;
      this.confirm = null;
    }
  }

  editAi(target: SeatTarget | 'rates'): void {
    if (this.panel === 'rules' || this.panel === 'settings') this.editorParent = this.panel;
    this.panel = target;
  }

  back(): void {
    this.panel = this.aiEditor === null ? 'none' : this.editorParent;
    this.editorParent = 'none';
  }

  closePanel(): void {
    this.editorParent = 'none';
    this.panel = 'none';
  }

  notice(text: string, detail?: string): void {
    this.#push({ kind: 'notice', text, detail });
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
