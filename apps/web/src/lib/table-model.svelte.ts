import { branchLength, type Player } from '@uttt/core';
import { boardAt, boardCells, boardsOf, clockRuns, type Snap } from './decide';
import { prefs } from './prefs.svelte';
import type { TableFrame } from './table';

export class TableModel {
  frame = $state.raw<TableFrame | null>(null);
  #now = $state(0);
  #anchor = 0;
  #timer: ReturnType<typeof setInterval> | null = null;
  constructor(private readonly controls: (player: Player) => boolean) {}

  publish(frame: TableFrame, at: number): void {
    this.#anchor = at;
    this.#now = Date.now();
    this.frame = frame;
    if (clockRuns(this.projection)) {
      this.#timer ??= setInterval(() => { this.#now = Date.now(); }, 100);
    } else this.#stopClock();
  }

  #stopClock(): void {
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
  }

  dispose(): void {
    this.#stopClock();
    this.clearBoardPreview();
  }

  projection: Snap = $derived.by(() => {
    const frame = this.frame;
    if (!frame) throw new Error('会话尚未建立');
    return {
      ...frame.base, displayOutcome: frame.displayOutcome,
      showAhead: prefs.options.showAhead,
    };
  });

  snap: Snap = $derived.by(() => {
    const base = this.projection;
    if (!clockRuns(base)) return base;
    return { ...base, clockMs: base.clockMs + Math.max(0, this.#now - this.#anchor) };
  });

  boards = $derived(boardsOf(this.projection));
  cells = $derived.by(() => boardCells(this.projection, this.controls(this.projection.current)));

  #hoverStep = $state<number | null>(null);
  locatorPreview = $state.raw<{ step: number; id?: number } | null>(null);
  dragStep = $state<number | null>(null);
  hoverStep(step: number | null): void {
    this.#hoverStep = step;
  }
  clearBoardPreview(): void {
    this.#hoverStep = this.dragStep = null;
    this.locatorPreview = null;
  }
  readonly previewStep = $derived.by(() => {
    const step = this.dragStep ?? this.locatorPreview?.step ?? (prefs.options.hoverBoardPreview ? this.#hoverStep : null);
    if (step === null || step === this.projection.archive.cursor && this.previewCandidate === undefined) return null;
    return step >= 0 && step <= branchLength(this.projection.archive) ? step : null;
  });
  readonly previewCandidate = $derived(this.dragStep === null ? this.locatorPreview?.id : undefined);
  readonly previewBoard = $derived(this.previewStep === null ? null : boardAt(this.projection, this.previewStep, 'preview'));
}
