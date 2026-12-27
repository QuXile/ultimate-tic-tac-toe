import {
  branchLength, budgetIsOff, evaluationIssue, isTrial, previewPosition, ruleById,
  type MatchConfig, type Player,
} from '@uttt/core';
import { notStarted, boardCells, boardsOf, clockRuns, type Snap, type WinRateHidden } from './decide';
import { calibrationFor, type Calibration } from './ai/calibration';
import { EstimateScheduler } from './ai/estimate';
import { modelsFor, type Model } from '../../models/catalog';
import { params } from './params.svelte';
import { prefs } from './prefs.svelte';
import type { TableFrame } from './table';

interface BoardPreview {
  readonly step: number;
  readonly trial: boolean;
  readonly current: Player;
  readonly view: Snap['view'];
  readonly cells: ReturnType<typeof boardCells>;
  readonly boards: ReturnType<typeof boardsOf>;
}

export class TableModel {
  frame = $state.raw<TableFrame | null>(null);
  #revision = $state(0);
  #now = $state(0);
  #anchor = 0;
  #timer: ReturnType<typeof setInterval> | null = null;
  #active = false;
  #calibration: Calibration = false;
  rateIssue = $state<string | null>(null);
  readonly #controls: (player: Player) => boolean;
  readonly #est = new EstimateScheduler({
    onChange: () => { this.#revision++; this.#pump(); },
    onError: error => {
      this.rateIssue = error instanceof Error ? error.message : String(error);
      this.#est.setBudget(this.#budget);
      this.#revision++;
      params.warn('局面评估失败，请检查评估设置。', this.rateIssue);
    },
  });
  get #budget() { return this.ratesAllowed() && !this.rateIssue ? prefs.options.winRateBudget : { playouts: 0, timeLimitMs: 0 }; }
  get winRateOff(): boolean { return budgetIsOff(this.#budget); }

  #configureRates(config: MatchConfig): void {
    const budget = prefs.options.winRateBudget;
    this.rateIssue = this.ratesAllowed() && !budgetIsOff(budget) && (budget.strategy || budget.neural)
      ? evaluationIssue(budget, modelsFor(config.settings, this.catalog())) : null;
    this.#calibration = !budget.neural && !budget.movePlayouts && calibrationFor(config, budget.strategy);
  }

  constructor(controls: (player: Player) => boolean, private readonly ratesAllowed: () => boolean,
    private readonly catalog: () => readonly Model[]) {
    this.#controls = controls;
  }

  reset(config: MatchConfig): void {
    this.clearBoardPreview();
    this.#configureRates(config);
    this.#est.reset(config.ruleId, config.maxMoves, this.#budget);
    this.#active = true;
  }

  updateOptions(): void {
    if (this.frame) {
      this.#configureRates(this.frame.base.archive.config);
      this.#est.setBudget(this.#budget);
      this.#est.sync(this.frame.base.archive, this.frame.displayOutcome);
      this.#revision++;
      this.#pump();
    }
  }

  publish(frame: TableFrame, at: number): void {
    this.#est.sync(frame.base.archive, frame.displayOutcome);
    this.#anchor = at;
    this.#now = Date.now();
    this.frame = frame;
    if (clockRuns(this.projection)) {
      this.#timer ??= setInterval(() => { this.#now = Date.now(); }, 100);
    } else this.#stopClock();
    this.#pump();
  }

  #stopClock(): void {
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
  }

  dispose(): void {
    this.#active = false;
    this.#stopClock();
    this.#est.dispose();
  }

  #hidden(frame: TableFrame): WinRateHidden {
    const { archive, run } = frame.base;
    if (isTrial(archive) && !prefs.options.showSpecWinRate) return 'trial';
    return notStarted(run) ? 'idle' : null;
  }

  #pump(): void {
    if (!this.#active || !this.frame) return;
    const { archive, grid } = this.frame.base;
    this.#est.pump({ rule: ruleById(archive.config.ruleId), archive, grid, hidden: this.#hidden(this.frame) });
  }

  #position: Snap = $derived.by(() => {
    const frame = this.frame;
    if (!frame) throw new Error('会话尚未建立');
    return {
      ...frame.base, displayOutcome: frame.displayOutcome,
      rates: this.#est.rates, rateWall: this.#est.walls, ratesHidden: this.#hidden(frame),
      calibration: prefs.calibration && this.#calibration,
      showAhead: prefs.options.showAhead,
    };
  });

  projection: Snap = $derived.by(() => {
    void this.#revision;
    return { ...this.#position };
  });

  snap: Snap = $derived.by(() => {
    const base = this.projection;
    if (!clockRuns(base)) return base;
    return { ...base, clockMs: base.clockMs + Math.max(0, this.#now - this.#anchor) };
  });

  boards = $derived(boardsOf(this.#position));
  cells = $derived.by(() => boardCells(this.#position, this.#controls(this.#position.current)));

  #previewStep = $state<number | null>(null);
  showBoardPreview(step: number): void {
    this.#previewStep = step;
  }
  clearBoardPreview(): void {
    this.#previewStep = null;
  }
  previewBoard: BoardPreview | null = $derived.by(() => {
    const step = this.#previewStep;
    if (step === null || !prefs.options.hoverBoardPreview) return null;
    const archive = this.#position.archive;
    const length = branchLength(archive);
    if (step < 1 || step > length) return null;
    const preview = previewPosition(ruleById(archive.config.ruleId), archive, step);
    const snap: Snap = {
      ...this.#position,
      archive: preview.archive,
      view: preview.view,
      legal: preview.legal,
      current: preview.current,
      displayOutcome: preview.outcome,
    };
    return {
      step: preview.archive.cursor,
      trial: isTrial(preview.archive),
      current: preview.current,
      view: preview.view,
      cells: boardCells(snap),
      boards: boardsOf(snap),
    };
  });
}
