import { untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import {
  GRADE_NAMES, projectAnalysis, retainProofs, assessMoves, branchMoves, branchOutcome, cellIndex, decodeMove, gameRule, noteKeyAfter, position, propagateProofs,
  type Grade, type Player, type RatingAnalysis, type RatingOptions, type WorkerRatingHost,
} from '@uttt/core';
import { game } from '../game.svelte';
import { createRatingHost } from '../host';
import { params } from '../params.svelte';
import { prefs } from '../prefs.svelte';
import { saves } from '../saves/saves.svelte';
import { rateSeries, recommendation } from '../decide/rate';
import { ratingIssue, ratingMethod, ratingPolicy } from './ratingSettings';

function plan(): RatingOptions {
  const s = prefs.rating;
  return {
    method: ratingMethod(s, game.analysisModels), proofNodes: s['prove'] ? Number(s['proofNodes']) : 0,
    distances: s['goal'] !== 'outcome',
    share: s['prove'] && s['schedule'] === 'serial' ? Number(s['share']) / 100 : 0,
    stepMs: s['limit'] === 'step' ? Number(s['stepMs']) : 0,
    totalMs: s['limit'] === 'total' ? Number(s['totalSec']) * 1000 : 0,
  };
}

function reviewed(raw: RatingAnalysis, distances: boolean) {
  const empty = !raw.choices.some(c => c.rates || c.low > 0 || c.high < 1);
  const analysis = $derived(projectAnalysis(raw, !!prefs.rating['calibrate'], prefs.rating['goal'] !== 'outcome'));
  const choices = $derived(assessMoves(analysis, ratingPolicy(prefs.rating)));
  const needsSteps = !distances && raw.choices.some(c => c.exact && !c.steps);
  return { raw, empty, needsSteps, get analysis() { return analysis; }, get choices() { return choices; } };
}

interface Job {
  step: number;
  prefix: string;
  hint: boolean;
}

class MoveAnalysis {
  readonly #options = $derived(plan());
  readonly #scope = $derived(JSON.stringify([
    game.room.view ? [game.room.view.code, game.room.view.round] : saves.activeId,
    game.config.settings,
  ]));
  // 仅看胜负可以直接复用含步数的分析。重新要求步数时，只补算已解出结果的局面。
  readonly #method = $derived(JSON.stringify({ ...this.#options, distances: undefined }));
  readonly #moves = $derived(branchMoves(game.archive));
  readonly #prefixes = $derived.by(() => {
    const keys = [''];
    for (const move of this.#moves) keys.push(noteKeyAfter(keys.at(-1)!, move));
    return keys;
  });
  readonly #data = new SvelteMap<string, ReturnType<typeof reviewed>>();
  readonly #previous = new Map<string, RatingAnalysis>();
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
  readonly #length = $derived(game.shared && !this.ended ? game.track.cursor : this.#moves.length);
  readonly hidden = $derived(!!this.permission || !this.ended && !prefs.rating['live']);
  readonly limit = $derived(this.hidden ? 0 : this.#length);
  // 联机回看只收窄可见范围，不取消实战分支上已经排队的工作。
  readonly #allowed = $derived(game.notStarted || !this.showRates && this.permission ? 0 :
    this.#moves.length || Number(this.showRates));
  readonly issue = $derived(ratingIssue(prefs.rating, game.analysisModels));
  readonly engine = $derived(this.#options.method.engine === 'gnn' ? game.modelName(this.#options.method.model) : 'MCTS');
  readonly #analyzed = $derived.by(() => {
    if (!game.room.ratesAllowed) return [];
    const entries = this.#moves.slice(0, this.#length).map((move, i) => {
      const row = this.#data.get(this.#prefixes[i]!);
      if (!row || row.empty) return;
      const m = decodeMove(move);
      const id = cellIndex(game.projection.grid, m.board, m.cell);
      const actual = row.choices.find(c => c.actual.id === id);
      return actual && { analysis: row.analysis, choices: row.choices, ...actual };
    });
    if (!prefs.rating['propagate'] || this.permission) return entries;
    return propagateProofs(entries, ratingPolicy(prefs.rating));
  });
  readonly entries = $derived(this.hidden ? [] : this.#analyzed);
  readonly rates = $derived(this.showRates ? rateSeries(game.projection, this.#analyzed.map(e => e?.actual),
    this.#analyzed[0]?.choices ?? this.#data.get('')?.choices, this.#outcome, prefs.rating) : []);
  readonly rate = $derived(this.rates[game.track.cursor]);
  readonly msPerPlayout = $derived(this.#analyzed[game.track.cursor - 1]?.actual.msPerPlayout);
  readonly count = $derived(this.entries.filter(Boolean).length);

  summary(player: Player, through: number) {
    let analyzed = 0, exact = 0, brilliant = 0, tempo = 0, count = 0, sum = 0, highest = 0, turn = 0, last = 0;
    const groups = new Map<Grade, { count: number; exact: number }>();
    this.entries.forEach((value, i) => {
      if (!value || i >= through || game.rows[i]?.player !== player) return;
      last = i + 1;
      analyzed++;
      if (value.brilliant) brilliant++;
      if (value.tempo) tempo++;
      const group = groups.get(value.grade) ?? { count: 0, exact: 0 };
      group.count++;
      if (value.exact) { group.exact++; exact++; }
      groups.set(value.grade, group);
      if (value.loss === null) return;
      count++;
      sum += value.loss;
      if (value.loss > highest) { highest = value.loss; turn = last; }
    });
    const grades = (Object.keys(GRADE_NAMES) as Grade[]).filter(key => groups.has(key))
      .map(grade => ({ grade, ...groups.get(grade)! }));
    return { analyzed, exact, brilliant, tempo, count, average: count ? sum / count : undefined, turn, highest, last, grades };
  }
  #selected = $state(0);
  #preview = $state(0);
  readonly selected = $derived(this.limit ? Math.min(this.limit, this.#preview || this.#selected || game.track.cursor || 1) : 0);

  readonly unavailable = $derived(game.hintUnavailable || this.issue || null);
  readonly #cursor = $derived(this.#prefixes[game.track.cursor]!);
  #request = $state.raw<{ prefix: string; reveal: boolean } | null>(null);
  #dismissed: string | null = null;
  #lastCost = 0;
  readonly #requested = $derived(!this.unavailable && this.#request?.prefix === this.#cursor);
  readonly asking = $derived(this.#requested && !!this.#request?.reveal);
  readonly advice = $derived(this.asking ? (this.#analyzed[game.track.cursor] ?? this.#data.get(this.#cursor))?.choices : undefined);
  readonly pick = $derived(recommendation(this.advice));

  #queue = $state.raw<number[]>([]);
  #active = $state.raw<Job | null>(null);
  #host?: WorkerRatingHost;
  #remaining = 0;
  #started = 0;
  #auto = false;
  #recent = false;
  readonly pending = $derived(this.#queue.length);
  waiting(step: number) {
    return this.#queue.includes(step || 1) || this.#active?.step === (step || 1);
  }
  readonly step = $derived.by(() => {
    if (this.#active) return this.#active.step;
    if (this.#queue.includes(this.selected) && (this.#selected || !this.#auto)) return this.selected;
    return this.#recent ? this.#queue.at(-1) : this.#queue[0];
  });
  readonly advising = $derived(this.asking && !!this.#active?.hint);
  paused = $state(false);
  error = $state('');

  connect() {
    let scope = '', method = '', branch = '', moves: string[] = [], trigger = '', distances = false;
    $effect.pre(() => {
      const currentScope = this.#scope, currentMethod = this.#method, name = game.branchName, path = this.#moves;
      const allowed = this.#allowed, issue = this.issue, cursor = this.#cursor, blocked = this.unavailable;
      const auto = prefs.rating['auto'], steps = !!this.#options.distances;
      const next = allowed && !issue && (auto === 'each' || auto === 'end' && this.ended) ? auto + ':' + allowed : '';
      untrack(() => {
        const reset = scope !== currentScope;
        const expand = steps && !distances;
        if (!steps && distances && this.#auto) {
          this.#queue = this.#queue.filter(step => this.#missingRow(this.#prefixes[step - 1]!));
        }
        distances = steps;
        const reconfigure = currentMethod !== method;
        const pathChanged = reset || branch !== name || moves.some((move, i) => path[i] !== move);
        const changed = pathChanged || reconfigure;
        if (changed || issue || !allowed || this.#queue.some(step => step > allowed) || this.#auto && !next) {
          this.stop();
          if (pathChanged || !allowed) this.select(0);
        }
        if (reset || reconfigure || expand && this.#active) this.#interrupt();
        if (reset || reconfigure) {
          if (reset) this.#previous.clear();
          else for (const [prefix, row] of this.#data) {
            if (row.raw.choices.some(c => c.low > 0 || c.high < 1)) this.#previous.set(prefix, row.raw);
          }
          this.#data.clear();
          this.#lastCost = 0;
        }
        const current = this.#active;
        if (!next && !changed && !issue && current?.hint && this.#request?.reveal && path.length > moves.length && current.step <= allowed)
          this.#append([current.step]);
        if (changed || blocked || this.#request?.prefix !== cursor) this.#request = null;
        if (changed || this.#dismissed !== cursor) this.#dismissed = null;
        if (next && (changed || expand || next !== trigger)) {
          if (!this.pending) this.start('auto');
          else this.#append(this.#missing(true));
        }
        scope = currentScope;
        method = currentMethod;
        branch = name;
        moves = path;
        trigger = next;
      });
    });
    const running = $derived(game.snap.run === 'playing');
    const delay = $derived(game.aiTurn ? prefs.options.aiHintDelayMs : prefs.options.hintDelayMs);
    $effect(() => {
      if (this.asking || this.unavailable || game.reviewing || game.speculating || delay === null) {
        if (!this.asking) this.#request = null;
        return;
      }
      if (this.#dismissed === this.#cursor || !running && !(game.aiTurn && delay === 0)) return;
      if (game.aiTurn) {
        // AI 选定走法后，思考时钟会冻结，落子间隔仍可能没到。
        const left = delay - untrack(() => game.snap.clockMs);
        if (left <= 0) return this.request(true);
        const timer = setTimeout(() => this.request(true), left);
        return () => clearTimeout(timer);
      }
      const left = delay - game.snap.clockMs;
      if (left <= 0) this.request(true);
      else if (!this.#requested && left <= (this.#lastCost || this.#options.stepMs) + 100) {
        this.#request = { prefix: this.#cursor, reveal: false };
      }
    });
    $effect(() => {
      const active = this.#active;
      const requested = this.#requested && this.#missingRow(this.#cursor);
      const queue = this.paused ? [] : this.#queue;
      if (active) {
        // 落子或切到 AI 回合不会打断仍有用的工作，包括刚转入棋谱的建议。
        if (!(requested && active.prefix === this.#cursor) &&
            !(queue.includes(active.step) && this.#prefixes[active.step - 1] === active.prefix)) {
          untrack(() => this.#interrupt());
        }
        return;
      }
      if (!requested && !queue.length) return;
      const step = requested ? game.track.cursor + 1 : this.step!;
      const prefix = this.#prefixes[step - 1]!;
      untrack(() => void this.#run({ step, prefix, hint: requested }));
    });
    $effect(() => {
      if (params.detail?.name !== 'rating' && params.editorParent !== 'rating') this.select(0);
    });
    $effect(() => () => this.#interrupt());
  }

  request(automatic = false) {
    if (this.unavailable) return;
    if (!automatic) {
      const row = this.#data.get(this.#cursor);
      if (row && (row.empty || row.choices[0]?.reason === 'incomplete')) {
        this.#previous.set(this.#cursor, row.raw);
        this.#data.delete(this.#cursor);
      }
      if (!this.#data.has(this.#cursor) && this.#active && this.#active.prefix !== this.#cursor) this.#interrupt();
    }
    this.#request = { prefix: this.#cursor, reveal: true };
  }

  dismiss() {
    this.#dismissed = this.#cursor;
    this.#request = null;
  }

  select(step: number) { this.#selected = step; this.#preview = 0; }

  preview(step: number) {
    if (params.detail?.pinned) this.#preview = step;
    else this.select(step);
  }

  endPreview() { this.#preview = 0; }

  inspect(step: number) {
    if (this.hidden || !this.entries[step - 1]) return;
    this.select(step);
    game.clearBoardPreview();
    params.closePanel();
    params.showDetail('rating');
  }

  #append(steps: number[]) {
    const queued = new Set(this.#queue);
    const added = steps.filter(i => !queued.has(i));
    if (!added.length) return;
    this.#queue = [...this.#queue, ...added];
  }

  #missingRow(key: string, retry = false) {
    const row = this.#data.get(key);
    return !row || retry && row.empty || !!this.#options.distances && row.needsSteps;
  }

  #missing(automatic: boolean) {
    // 空结果只记为尝试过，避免每次落子重复超时。手动分析时再试。
    return this.#prefixes.slice(0, automatic ? this.#allowed : this.limit)
      .flatMap((key, index) => this.#missingRow(key, !automatic) ? [index + 1] : []);
  }

  start(target: 'auto' | 'branch' | number) {
    if (this.issue || !this.#allowed || this.pending) return;
    const automatic = target === 'auto';
    const steps = typeof target === 'number' ? [target] : this.#missing(automatic);
    if (target === 'branch' && !steps.length) {
      for (let i = 1; i <= this.limit; i++) steps.push(i);
    }
    if (!steps.length) return;
    this.#queue = steps;
    this.#auto = this.#recent = automatic;
    this.#remaining = this.#options.totalMs;
    this.error = '';
    this.paused = false;
  }

  pause() { this.paused = !this.paused; }

  stop() {
    this.#queue = [];
    this.error = '';
    this.paused = this.#auto = false;
  }

  #interrupt() {
    this.#host?.dispose();
    this.#host = undefined;
    if (this.#started && !this.#active?.hint) this.#remaining -= performance.now() - this.#started;
    this.#started = 0;
    this.#active = null;
  }

  async #run(job: Job) {
    this.#active = job;
    const options = this.#options;
    const host = this.#host ??= createRatingHost(game.config.ruleId, game.config.settings);
    try {
      if (options.totalMs && !job.hint && this.#remaining <= 0) {
        this.stop();
        this.error = '已到总用时上限，可继续分析剩余步骤。';
        return;
      }
      const cached = this.#data.get(job.prefix);
      // 补步数时沿用原模拟或直接预测。引导搜索自身也能证明距离，需要重新访问搜索树。
      const proofOnly = !!options.distances && !!cached?.needsSteps && (options.method.engine === 'mcts' || !options.method.visits);
      await host.prepare(options, proofOnly);
      if (host !== this.#host) return;
      const state = position(gameRule, game.archive, game.projection.grid, job.step - 1);
      const ms = options.totalMs ? job.hint ? options.totalMs : this.#remaining / this.pending : options.stepMs;
      this.#started = performance.now();
      const result = await host.analyze(state, options, ms, proofOnly);
      if (host !== this.#host) return;
      this.#lastCost = performance.now() - this.#started;
      if (!job.hint) this.#remaining -= this.#lastCost;
      const raw = cached && !cached.empty && !result.choices.some(c => c.rates)
        ? retainProofs(cached.raw, result)
        : retainProofs(result, cached?.raw ?? this.#previous.get(job.prefix));
      if (proofOnly) {
        raw.nodes += result.nodes;
        raw.elapsedMs += result.elapsedMs;
      }
      this.#data.set(job.prefix, reviewed(raw, !!options.distances));
      this.#previous.delete(job.prefix);
      this.#queue = this.#queue.filter(step => step !== job.step);
      if (this.#auto) this.#recent = !this.#recent;
    } catch (e) {
      if (host !== this.#host) return;
      const message = e instanceof Error ? e.message : '本次分析未完成，请重试。';
      if (this.#requested) {
        this.dismiss();
        params.warn(message);
      }
      this.stop();
      this.error = message;
      this.#interrupt();
    } finally {
      if (this.#active === job) {
        this.#started = 0;
        this.#active = null;
      }
    }
  }
}

export const ratings = new MoveAnalysis();
export type { RatedStep } from '@uttt/core';
