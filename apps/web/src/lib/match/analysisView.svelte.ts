import { asBoardId, asCellId, branchOutcome, describeMove, gameRule, position } from '@uttt/core';
import { ratings } from '../ai/ratings.svelte';
import { previewMove } from '../board/preview';
import { boardAt, ctxOf } from '../decide/snap';
import { alternativeBranches } from '../decide/review';
import { candidateRate, hintReading, sharesPick } from '../decide/rate';
import { game } from '../game.svelte';
import { params } from '../params.svelte';
import { prefs } from '../prefs.svelte';
import { hasSteps } from '../ai/ratingSettings';

// 棋谱悬停只给棋盘临时换步。右侧的候选、对照、统计和计算任务始终跟随确认的光标。
class AnalysisView {
  readonly location = $derived(game.branchName + '/' + game.track.cursor);
  readonly step = $derived(game.track.cursor <= ratings.limit ? game.track.cursor : 0);
  readonly boardStep = $derived(game.previewStep ?? game.track.cursor);
  readonly row = $derived(this.step ? game.rows[this.step - 1] : undefined);
  readonly entry = $derived(ratings.entries[this.step - 1]);
  readonly grid = $derived(game.projection.grid);
  readonly board = $derived(boardAt(game.projection, this.boardStep, 'analysis'));
  readonly alternatives = $derived.by(() => {
    if (!this.step || game.liveTrial || game.shared && !game.live.outcome) return [];
    const others = alternativeBranches(game.archive, this.step);
    if (!game.shared && ratings.liveVisible) return others;
    return others.filter(({ name }) => branchOutcome(gameRule, { ...game.archive, branch: name }, this.grid));
  });
  readonly before = $derived(this.row ? position(gameRule, game.archive, this.grid, this.step - 1) : game.position);
  readonly played = $derived(ctxOf(game.projection).path[this.step - 1]?.id ?? -1);
  readonly ranked = $derived(this.entry?.choices ?? []);
  readonly byId = $derived(new Map(this.ranked.map(c => [c.actual.id, c])));
  readonly boardChoices = $derived.by(() => {
    if (this.boardStep === this.step) return this.byId;
    const choices = this.boardStep <= ratings.limit && ratings.entries[this.boardStep - 1]?.choices;
    return choices ? new Map(choices.map(c => [c.actual.id, c])) : undefined;
  });
  // entries 已按可见步数过滤。并列时和对局共用同一代表，候选列表仍标出所有并列着。
  readonly hint = $derived(hintReading(this.entry?.choices, true));
  readonly pick = $derived(this.hint.pick);
  readonly best = $derived(this.hint.id);
  readonly ties = $derived(this.best === undefined ? 0 : this.ranked.filter(c => sharesPick(c, this.pick)).length);
  readonly boardSuggestion = $derived(game.previewStep === null ? this.best : undefined);
  readonly solving = $derived(ratings.solving);
  readonly distances = $derived(hasSteps(prefs.rating));
  #pinned = $state<number>();
  #hover = $state<number>();
  #keyboard = $state<number>();
  readonly chosen = $derived(this.#pinned !== undefined && this.byId.has(this.#pinned) ? this.#pinned : this.played);
  readonly focus = $derived.by(() => {
    const target = this.#hover ?? this.#keyboard;
    return target !== undefined && this.byId.has(target) ? target : this.chosen;
  });
  readonly selected = $derived(this.byId.get(this.focus));
  readonly comparing = $derived(this.focus !== this.played);
  // 面板和详情共用同一组对照。实着本身是并列建议时，不再挑另一着。
  readonly alternate = $derived(this.comparing ? this.selected :
    this.entry && this.best !== undefined && !sharesPick(this.entry, this.pick) ? this.pick : undefined);
  readonly alternateLabel = $derived(this.comparing ? '对照' : this.ties > 1 ? '并列建议' : '建议');
  // 实着沿用同一手的棋谱读数，保留终局和下一手全部应手共同给出的界限。
  readonly prior = $derived(ratings.rates[this.step - 1]);
  readonly projected = $derived(this.rateAt(this.focus));

  rateAt(id: number) {
    const played = ratings.rates[this.step];
    if (!played || !this.row || played.source === 'hidden' || id === this.played) return played;
    return candidateRate(this.byId.get(id)?.actual, this.row.player, prefs.rating);
  }
  readonly route = $derived(this.focus < 0 ? undefined : previewMove(this.before, this.move(this.focus)));

  move(id: number) {
    return { board: asBoardId(Math.floor(id / this.grid.cells)), cell: asCellId(id % this.grid.cells) };
  }

  label(id: number) { return describeMove(this.move(id)); }

  shortLabel(id: number) {
    const { board, cell } = this.move(id);
    return `${board + 1}宫${cell + 1}格`;
  }

  pin(id?: number) {
    this.#pinned = id;
    this.#keyboard = this.#hover = undefined;
  }

  // 鼠标只暂时盖住键盘预览。移开后，显示内容应与回车将确认的着法一致。
  hover(id?: number) { this.#hover = id; }

  navigate(id?: number) {
    this.#keyboard = id;
    if (id !== undefined) this.#hover = undefined;
  }

  resetComparison(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || params.detail ||
        params.panel !== 'analysis' || params.confirm || document.querySelector('dialog[open]')) return false;
    if (this.chosen === this.played && this.focus === this.played) return false;
    event.preventDefault();
    this.pin();
    return true;
  }
}

export const analysis = new AnalysisView();
