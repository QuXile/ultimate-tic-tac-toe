import { untrack } from 'svelte';
import { branchOutcome, gameRule, propagateProofs, type Player } from '@uttt/core';
import { game } from '../game.svelte';
import { params } from '../params.svelte';
import { prefs } from '../prefs.svelte';
import { saves } from '../saves/saves.svelte';
import { branchRates } from '../decide/rate';
import { ctxOf } from '../decide/snap';
import { ratingSummary } from './ratingSummary';
import { aiMark } from '../match/marks';
import { GradeHistory, type GradeChange } from './gradeHistory';
import { initialBasis } from './initialAnalysis';
import { ratingIssue, ratingOptions, ratingPolicy } from './ratingSettings';
import { RatingCache } from './ratingCache.svelte';

// 一条可见分支的投影。只在此处把原始分析对应到实着，按权限裁切，再由连续应手反推。
export class RatedBranch {
  protected readonly options = $derived(ratingOptions(prefs.rating, game.analysisModels));
  protected readonly scope = $derived(JSON.stringify([
    game.room.view ? [game.room.view.code, game.room.view.round] : saves.activeId,
    game.config.settings,
  ]));
  // 仅看胜负可以直接复用含步数的分析。重新要求步数时，只补算已解出结果的局面。
  protected readonly basis = $derived(initialBasis(this.options));
  protected readonly method = $derived(JSON.stringify(this.basis));
  // 回看只改变光标。复用棋盘已经解码的同一条分支，避免每翻一步重建所有前缀和评级。
  readonly #path = $derived(ctxOf(game.projection).path);
  readonly #levels = $derived(game.archive.levels);
  protected readonly branch = $derived(game.branchName);
  protected readonly prefixes = $derived(ctxOf(game.projection).prefixes);
  protected readonly cache = new RatingCache(() => prefs.rating);
  readonly #outcome = $derived(game.otherBranch
    ? branchOutcome(gameRule, game.archive, game.projection.grid) : game.projection.outcome);
  readonly ended = $derived(!game.liveTrial && !!this.#outcome && (!game.shared || !!game.room.view?.game.outcome));
  readonly permission = $derived.by(() => {
    const room = game.room;
    if (!room.ratesAllowed) return '房间已关闭 AI 评估，无法分析棋谱。';
    if (!game.shared || this.ended) return '';
    if (game.liveTrial || game.otherBranch) return '实战结束前只能分析实战分支。';
    if (room.hintRestriction) return '实战结束后可评级。' + room.hintRestriction + '。';
    return '';
  });
  readonly showRates = $derived(game.room.ratesAllowed && !!prefs.rating['rates']);
  readonly #length = $derived(game.shared && !this.ended ? game.track.cursor : this.#path.length);
  // 临时查看随本局跨分支生效，不写入偏好或存档。房间限制始终优先。
  #revealedGame = $state<string>();
  readonly liveVisible = $derived(prefs.rating['visibility'] === 'always' || this.#revealedGame === this.scope);
  readonly hidden = $derived(!!this.permission || !(this.liveVisible || this.ended && prefs.rating['visibility'] === 'end'));
  readonly limit = $derived(this.hidden ? 0 : this.#length);

  revealForGame() {
    if (!this.permission && !game.notStarted && this.hidden) this.#revealedGame = this.scope;
  }

  hideForGame() {
    this.#revealedGame = undefined;
  }
  // 联机回看只收窄可见范围，不取消实战分支上已经排队的工作。
  protected readonly allowed = $derived(game.notStarted || !this.showRates &&
    (this.permission || prefs.rating['visibility'] === 'off' && !this.liveVisible) ? 0 :
    this.#path.length || Number(this.showRates));
  readonly issue = $derived(ratingIssue(prefs.rating, game.analysisModels));
  readonly engine = $derived(this.options.method.engine === 'gnn' ? game.modelName(this.options.method.model) : 'MCTS');
  protected readonly analyzed = $derived.by(() => {
    if (!game.room.ratesAllowed) return [];
    const entries = this.#path.slice(0, this.#length).map(({ id }, i) => {
      const row = this.cache.get(this.prefixes[i]!);
      if (!row || row.empty) return;
      return row.at(id);
    });
    // 仅用可见路径内连续应手的证明。联机实战严格截到本人的回看位置。
    return this.permission ? entries : propagateProofs(entries, ratingPolicy(prefs.rating));
  });
  readonly entries = $derived(this.hidden ? [] : this.analyzed);
  #changes = $state.raw<(GradeChange | undefined)[]>([]);
  readonly changes = $derived(this.hidden ? [] : this.#changes.slice(0, this.limit));
  readonly #ratesOf = branchRates();
  readonly #played = $derived(this.analyzed.map(e => e?.actual));
  readonly rates = $derived(this.showRates ? this.#ratesOf(game.projection, this.#played,
    this.analyzed[0]?.choices ?? this.cache.get('')?.choices, this.#outcome, prefs.rating, this.#length,
    this.permission ? undefined : this.analyzed) : []);
  readonly rate = $derived(this.rates[game.track.cursor]);
  readonly msPerPlayout = $derived(this.analyzed[game.track.cursor - 1]?.actual.msPerPlayout);
  readonly count = $derived(this.entries.filter((entry, i) => entry && !this.needsInitial(i + 1)).length);

  record(step: number) {
    if (step < 1 || step > this.limit) return;
    return this.cache.get(this.prefixes[step - 1]!);
  }

  needsInitial(step: number) {
    return step < 1 || step > this.limit || this.cache.missing(this.prefixes[step - 1]!, true);
  }

  summary(player: Player, through: number) {
    return ratingSummary(this.entries, game.rows, player, through, prefs.rating);
  }
  #trialReturn?: { branch: string; step: number; line: string };

  readonly unavailable = $derived(game.hintUnavailable || this.issue || null);
  protected readonly cursor = $derived(this.prefixes[game.track.cursor]!);

  effort(step: number) {
    if (step < 1 || step > this.limit) return;
    return this.cache.effort(this.prefixes[step - 1]!);
  }

  tryInstead(step: number, id: number) {
    const item = this.entries[step - 1];
    if (!item || item.actual.id === id || !item.choices.some(c => c.actual.id === id) || game.liveTrial) return;
    const origin = { branch: game.branchName, step, line: this.prefixes[step]! };
    game.askTrialMove(step, id, () => { this.#trialReturn = origin; });
  }

  protected restoreTrial(reset: boolean) {
    if (reset) this.#trialReturn = undefined;
    const origin = this.#trialReturn;
    if (!origin || game.liveTrial) return;
    this.#trialReturn = undefined;
    if (this.branch === origin.branch && this.prefixes[origin.step] === origin.line) this.inspect(origin.step);
  }

  inspect(step: number, compare = false) {
    if (this.permission || step < 1 || step > this.limit) return;
    game.setPosition(step);
    if (params.panel !== 'analysis') params.openPanel('analysis');
    if (compare && this.entries[step - 1]) params.showDetail('comparison');
  }

  protected bindVisibility() {
    let visibility = prefs.rating['visibility'];
    $effect.pre(() => {
      const current = prefs.rating['visibility'];
      if (this.#revealedGame !== undefined &&
          (this.#revealedGame !== this.scope || current !== visibility || game.notStarted)) this.hideForGame();
      visibility = current;
    });
  }

  protected bindHistory() {
    let history = new GradeHistory(), context = '';
    $effect.pre(() => {
      const key = JSON.stringify([this.scope, this.basis.source, this.hidden]);
      if (key !== context) history = new GradeHistory();
      context = key;
      const changes = history.update(this.#levels, this.branch, this.entries.map((entry, i) => {
        const row = this.record(i + 1);
        if (!entry || !row || row.pendingChange === 'method') return;
        const grade = aiMark(entry);
        if (!grade) return;
        return {
          line: this.prefixes[i + 1]!, revision: row.raw, action: row.action,
          grade,
        };
      }));
      const last = untrack(() => this.#changes);
      if (changes.length !== last.length || changes.some((value, i) => last[i] !== value)) this.#changes = changes;
    });
  }
}
