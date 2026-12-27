import { branchLength, isTrial, previewPosition, ruleById, type Player } from '@uttt/core';
import { boardCells, boardsOf, clockRuns, type Snap } from './decide';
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
    const archive = this.projection.archive;
    const length = branchLength(archive);
    if (step < 1 || step > length) return null;
    const preview = previewPosition(ruleById(archive.config.ruleId), archive, step);
    const snap: Snap = {
      ...this.projection,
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
