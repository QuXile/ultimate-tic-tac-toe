import { untrack } from 'svelte';
import { fromStore } from 'svelte/store';
import { SvelteMap } from 'svelte/reactivity';
import {
  projectAnalysis, proofReached, refineAnalysis, retainProofs, assessMoves, branchMoves, branchOutcome, cellIndex, decodeMove, gameRule, noteKeyAfter, position, propagateProofs,
  type Player, type ProofGoal, type RatingAnalysis, type RatingOptions, type WorkerRatingHost,
} from '@uttt/core';
import { game } from '../game.svelte';
import { createRatingHost } from '../host';
import { params } from '../params.svelte';
import { prefs } from '../prefs.svelte';
import { saves } from '../saves/saves.svelte';
import { rateSeries, recommendation } from '../decide/rate';
import { ratingSummary } from './ratingSummary';
import { fairness, heatmap } from './fairness';
import { nextProof, nextRecheck, proofBalance, recordProof, stableCheck, type Effort, type IdleJob, type IdleRow } from './idleAnalysis';
import { distanceGoal, hasSteps, idleAI, idleGoal, idlePreference, proofGoal, ratingIssue, ratingMethod, ratingPolicy } from './ratingSettings';

const opening = fromStore(fairness), heat = fromStore(heatmap);

function plan(): RatingOptions {
  const s = prefs.rating;
  return {
    method: ratingMethod(s, game.analysisModels), proofNodes: s['prove'] ? Number(s['proofNodes']) : 0,
    goal: proofGoal(s),
    share: s['prove'] && s['schedule'] === 'serial' ? Number(s['share']) / 100 : 0,
    stepMs: s['limit'] === 'step' ? Number(s['stepMs']) : 0,
    totalMs: s['limit'] === 'total' ? Number(s['totalSec']) * 1000 : 0,
  };
}

function reviewed(raw: RatingAnalysis, goal: ProofGoal) {
  const empty = raw.choices.length !== 1 && !raw.equivalent && !raw.choices.some(c => c.rates || c.low > 0 || c.high < 1);
  const analysis = $derived(projectAnalysis(raw, !!prefs.rating['calibrate'], hasSteps(prefs.rating)));
  const choices = $derived(assessMoves(analysis, ratingPolicy(prefs.rating)));
  const needsSteps = $derived(!!prefs.rating['prove'] && (goal === 'outcome' && prefs.rating['goal'] !== 'outcome' ||
    goal === 'steps' && prefs.rating['goal'] === 'full') &&
    raw.choices.some(c => c.exact && !proofReached(c, proofGoal(prefs.rating))));
  return { raw, empty, goal, get needsSteps() { return needsSteps; }, get analysis() { return analysis; }, get choices() { return choices; } };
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
  readonly #method = $derived(JSON.stringify({ ...this.#options, goal: undefined }));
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
    return ratingSummary(this.entries, game.rows, player, through);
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
  #refresh = false;
  readonly pending = $derived(this.#queue.length);
  waiting(step: number) {
    return this.#queue.includes(step || 1) || this.#active?.step === (step || 1);
  }
  readonly step = $derived.by(() => {
    if (this.#active) return this.#active.step;
    const focus = this.#selected || game.track.cursor;
    return this.#queue.includes(focus) ? focus : this.#queue.at(-1);
  });
  readonly advising = $derived(this.asking && !!this.#active?.hint);
  paused = $state(false);
  error = $state('');

  readonly #effort = new SvelteMap<string, Effort>();
  #background = $state.raw<{ job: IdleJob; result: Promise<void> } | null>(null);
  #cancelCheck?: () => void;
  #proofDue = $state(20);
  #hiddenPage = $state(false);
  #manual = $state.raw<{ step: number; wasPaused: boolean } | null>(null);
  idlePaused = $state(false);
  idleError = $state('');
  readonly manualStep = $derived(this.#manual?.step);
  readonly manual = $derived(this.manualStep !== undefined);
  readonly idleEnabled = $derived(this.manual || prefs.rating['idle'] !== 'off');
  readonly #focus = $derived(this.#manual?.step || (this.asking && params.detail?.name !== 'rating' ? game.track.cursor + 1
    : this.#selected || game.track.cursor || 1));
  readonly idleScope = $derived.by(() => {
    if (!this.idleEnabled) return '空闲续算';
    if (this.manual) return this.manualStep ? '深入第 ' + this.manualStep + ' 步' : '深入本分支';
    return prefs.rating['idle'] === 'branch' ? '分支续算' : '本步续算';
  });
  readonly #block = $derived.by(() => {
    if (!this.idleEnabled) return '仅手动';
    if (!prefs.rating['idleProof'] && !idleAI(prefs.rating)) return '未选择任务';
    if (this.permission) return '房间限制';
    if (this.issue || this.error || this.idleError) return '等待处理错误';
    if (this.idlePaused) return '已暂停';
    if (game.notStarted) return '等待开局';
    if (this.#hiddenPage) return '页面不可见';
    if (!this.manual && !this.ended && prefs.rating['idleWhen'] === 'end') return '等待终局';
    if (!this.manual && !this.ended && prefs.rating['idleWhen'] === 'paused' && game.snap.run !== 'paused') return '等待暂停或终局';
    if (game.snap.thinking) return '棋手思考中';
    if (this.pending && this.paused) return '初评已暂停';
    if (this.pending || this.#active || this.#requested && this.#missingRow(this.#cursor)) return '等待初评';
    if (opening.current.state === 'running' || heat.current.state === 'running') return '正在评估开局';
    return '';
  });
  readonly #through = $derived(Math.max(this.#length, this.asking ? game.track.cursor + 1 : Number(!this.#moves.length)));
  readonly branchQueues = $derived.by(() => {
    const rows: IdleRow[] = [];
    for (let step = 1; step <= this.#through; step++) {
      const row = this.#row(step);
      if (row) rows.push(row);
    }
    return this.#queues(rows);
  });
  readonly workload = $derived.by(() => {
    if (!this.idleEnabled || this.permission || game.notStarted) return;
    const all = this.#manual ? !this.#manual.step : prefs.rating['idle'] === 'branch';
    return all ? this.branchQueues : this.stepQueues(this.#focus);
  });

  #row(step: number): IdleRow | undefined {
    if (step < 1 || step > this.#through) return;
    const prefix = this.#prefixes[step - 1]!, row = this.#data.get(prefix);
    if (!row) return;
    const entry = this.#analyzed[step - 1];
    return { step, prefix, raw: row.raw, visible: entry?.analysis ?? row.analysis, entry, effort: this.#effort.get(prefix) };
  }

  #queues(rows: IdleRow[]) {
    const s = prefs.rating;
    const proof = s['idleProof'] ? nextProof(rows, this.#focus, idleGoal(s), Number(s['idleSec']) * 1000) : undefined;
    const ai = idleAI(s) ? nextRecheck(rows, this.#focus, this.#options.method,
      Number(s['idleFactor']), Number(s['idleAISeconds']) * 1000, !!s['idleStable']) : undefined;
    const job = this.#proofDue > 0 ? proof?.job ?? ai?.job : ai?.job ?? proof?.job;
    return { job, proof, ai, empty: !rows.length };
  }

  stepQueues(step: number) {
    const row = this.#row(step);
    return this.#queues(row ? [row] : []);
  }

  running(step: number, ai: boolean) {
    const job = this.#background?.job ?? this.#job;
    return job?.row.step === step && ('units' in job) === ai && !this.#block;
  }

  readonly #job = $derived(this.#block ? undefined : this.workload?.job);
  readonly idleStatus = $derived.by(() => {
    if (this.#block) return this.#block;
    const proof = this.workload?.proof?.job?.row.step;
    const ai = this.workload?.ai?.job?.row.step;
    if (proof && ai && proof !== ai) return '求解第 ' + proof + ' 步 · AI 第 ' + ai + ' 步';
    if (proof || ai) {
      const label = proof && ai ? '估算与求解' : proof ? '精确求解' : 'AI 深搜';
      return this.manualStep ? label : label + ' · 第 ' + (proof || ai) + ' 步';
    }
    if (this.workload?.empty) return '等待初评';
    if (this.workload?.proof?.capped || this.workload?.ai?.capped) return '已到追加上限';
    return '已达分析目标';
  });
  readonly activity = $derived.by(() => {
    if (this.error || this.issue) return { state: 'error', text: this.error || this.issue };
    if (this.pending || this.#active) {
      if (this.paused && !this.#active?.hint) return { state: 'paused', text: '初评已暂停' };
      return { state: 'busy', text: (this.#active?.hint ? '落子建议' : '初评') + ' · 第 ' + this.step + ' 步' };
    }
    return this.idleActivity;
  });
  readonly idleActivity = $derived.by(() => {
    if (this.idleEnabled && !this.permission) {
      if (this.idleError) return { state: 'error', text: this.idleError };
      if (this.idlePaused) return { state: 'paused', text: '续算已暂停' };
      if (this.#job) return { state: 'busy', text: this.manualStep ? this.idleScope + ' · ' + this.idleStatus : this.idleStatus };
      if (this.#block && this.workload?.job) return { state: 'waiting', text: this.#block };
    }
    return { state: 'off', text: '' };
  });

  effort(step: number) { return this.#effort.get(this.#prefixes[step - 1]!); }

  deepen(target: 'branch' | number) {
    if (this.hidden || !this.limit || this.issue) return;
    if (!prefs.rating['idleProof'] && !idleAI(prefs.rating)) return params.editAi('rating', 'automation');
    this.#manual = { step: target === 'branch' ? 0 : target, wasPaused: this.#manual?.wasPaused ?? this.idlePaused };
    this.idlePaused = false;
    this.idleError = '';
  }

  endManual() {
    if (this.#manual) this.idlePaused = this.#manual.wasPaused;
    this.#manual = null;
  }

  toggleIdle() {
    this.idlePaused = !this.idlePaused && !this.idleError;
    this.idleError = '';
  }

  async #extend(job: IdleJob) {
    const { row, ms } = job;
    const host = this.#host ??= createRatingHost(game.config.ruleId, game.config.settings);
    const branch = game.branchName;
    try {
      const state = position(gameRule, game.archive, game.projection.grid, row.step - 1);
      const effort: Effort = row.effort ? { ...row.effort } : { visits: new Map(), nodes: 0, ms: 0, features: 0 };
      const started = performance.now();
      let raw: RatingAnalysis | null;
      if ('units' in job) {
        const options = { ...this.#options, goal: distanceGoal(prefs.rating) };
        const task = host.recheck(state, options, row.raw, job.units, ms);
        this.#cancelCheck = task.cancel;
        raw = await task.result;
        if (!raw) return;
        effort.aiMs = (effort.aiMs ?? 0) + (performance.now() - started);
        if (raw.units === job.units) {
          effort.rounds = (effort.rounds ?? 0) + 1;
          const before = row.entry ?? assessMoves(row.visible, ratingPolicy(prefs.rating))[0];
          const view = projectAnalysis(raw, !!prefs.rating['calibrate'], hasSteps(prefs.rating));
          const next = assessMoves(view, ratingPolicy(prefs.rating)).find(c => c.actual.id === before?.actual.id);
          const id = row.entry?.actual.id;
          const count = effort.checkedId === id ? effort.stable ?? 0 : 0;
          effort.stable = before && next && stableCheck(before, next) ? count + 1 : 0;
          effort.checkedId = id;
        }
      } else {
        const proof = await host.extend(state, job.candidate, job.goal, ms);
        if (!proof) return;
        raw = refineAnalysis(row.raw, proof);
        recordProof(effort, proof, raw !== row.raw, proof.elapsedMs ?? 0);
      }
      const current = this.#data.get(row.prefix);
      if (host !== this.#host || !current || current.raw !== row.raw || this.permission ||
          branch !== game.branchName || this.#prefixes[row.step - 1] !== row.prefix ||
          game.shared && !this.ended && row.step > this.#length && !this.asking) return;
      const cost = Math.max(1, performance.now() - started);
      this.#proofDue = this.workload?.ai?.job && this.workload?.proof?.job
        ? proofBalance(this.#proofDue, 'units' in job, cost, idlePreference(prefs.rating)) : 20;
      this.#effort.set(row.prefix, effort);
      if (raw !== row.raw) this.#data.set(row.prefix, reviewed(raw, current.goal));
    } catch (e) {
      if (host === this.#host) this.idleError = e instanceof Error ? e.message : '空闲续算未完成，请重试。';
    } finally {
      this.#cancelCheck = undefined;
    }
  }

  connect() {
    let scope = '', method = '', branch = '', moves: string[] = [], trigger = '', lastGoal: ProofGoal = 'outcome';
    $effect.pre(() => {
      const currentScope = this.#scope, currentMethod = this.#method, name = game.branchName, path = this.#moves;
      const allowed = this.#allowed, issue = this.issue, cursor = this.#cursor, blocked = this.unavailable;
      const auto = prefs.rating['auto'], goal = proofGoal(prefs.rating);
      const next = allowed && !issue && (auto === 'each' || auto === 'end' && this.ended) ? auto + ':' + allowed : '';
      untrack(() => {
        const reset = scope !== currentScope;
        const expand = goal !== lastGoal && (lastGoal === 'outcome' || goal === 'full');
        if (goal !== lastGoal && !expand && this.#auto) {
          this.#queue = this.#queue.filter(step => this.#missingRow(this.#prefixes[step - 1]!));
        }
        lastGoal = goal;
        const reconfigure = currentMethod !== method;
        const pathChanged = reset || branch !== name || moves.some((move, i) => path[i] !== move);
        const changed = pathChanged || reconfigure;
        if (changed || issue || !allowed || this.#queue.some(step => step > allowed) || this.#auto && !next) {
          this.stop();
          if (pathChanged || !allowed) this.select(0);
        }
        if (changed || !allowed || path.length !== moves.length) this.endManual();
        if (reset || reconfigure || expand && this.#active) this.#interrupt();
        if (reset || reconfigure) {
          this.idleError = '';
          if (reset) {
            this.#previous.clear();
            this.#effort.clear();
            this.idlePaused = false;
          } else for (const [prefix, row] of this.#data) {
            if (row.raw.choices.some(c => c.low > 0 || c.high < 1)) this.#previous.set(prefix, row.raw);
          }
          this.#data.clear();
          this.#proofDue = 20;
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
    $effect(() => {
      if (!this.idleEnabled) {
        this.idlePaused = false;
        this.idleError = '';
        return;
      }
      const visibility = () => { this.#hiddenPage = document.hidden; };
      visibility();
      document.addEventListener('visibilitychange', visibility);
      return () => document.removeEventListener('visibilitychange', visibility);
    });
    $effect(() => {
      const job = this.#background?.job;
      if (!job || !('units' in job)) return;
      const next = this.#job;
      if (!next || !('units' in next) || next.row.prefix !== job.row.prefix ||
        next.units !== job.units || next.ms < job.ms) this.#cancelCheck?.();
    });
    $effect(() => {
      if (this.#background) return;
      const job = this.#job;
      if (!job) {
        if (this.manual && !this.#block) {
          params.notice(this.idleScope + ' · ' + this.idleStatus);
          this.endManual();
        }
        return;
      }
      const timer = setTimeout(() => {
        if (job === this.#job && !document.hidden)
          this.#background = { job, result: this.#extend(job).finally(() => { this.#background = null; }) };
      }, 12);
      return () => clearTimeout(timer);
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
    this.#preview = step;
  }

  endPreview() { if (params.detail?.pinned) this.#preview = 0; }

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
    return !row || retry && row.empty || row.needsSteps;
  }

  #missing(automatic: boolean) {
    // 空结果只记为尝试过，避免每次落子重复超时。手动分析时再试。
    return this.#prefixes.slice(0, automatic ? this.#allowed : this.limit)
      .flatMap((key, index) => this.#missingRow(key, !automatic) ? [index + 1] : []);
  }

  start(target: 'auto' | 'branch' | number, refresh = false) {
    if (this.issue || !this.#allowed || this.pending) return;
    const automatic = target === 'auto';
    const steps = typeof target === 'number' ? [target] : refresh ? [] : this.#missing(automatic);
    if (target === 'branch' && !steps.length) {
      for (let i = 1; i <= this.limit; i++) steps.push(i);
    }
    if (!steps.length) return;
    this.#queue = steps;
    this.#auto = automatic;
    this.#refresh = refresh;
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
    const options = { ...this.#options };
    const host = this.#host ??= createRatingHost(game.config.ruleId, game.config.settings);
    try {
      if (options.totalMs && !job.hint && this.#remaining <= 0) {
        this.stop();
        this.error = '已到总用时上限，可继续分析剩余步骤。';
        return;
      }
      if (this.#background) await this.#background.result;
      if (host !== this.#host) return;
      const cached = this.#data.get(job.prefix);
      // 升级求解目标只补证明，不重复模拟或预测。
      const refresh = this.#refresh && !job.hint && !!cached;
      if (refresh) options.proofNodes = 0;
      const proofOnly = !!options.proofNodes && !!cached?.needsSteps;
      await host.prepare(options, proofOnly);
      if (host !== this.#host) return;
      const state = position(gameRule, game.archive, game.projection.grid, job.step - 1);
      const ms = options.totalMs ? job.hint ? options.totalMs : this.#remaining / this.pending : options.stepMs;
      this.#started = performance.now();
      const result = await host.analyze(state, options, ms, proofOnly);
      if (host !== this.#host) return;
      this.#lastCost = performance.now() - this.#started;
      if (!job.hint) this.#remaining -= this.#lastCost;
      const fresh = result.choices.some(c => c.rates);
      const raw = cached && !cached.empty && !fresh
        ? retainProofs(cached.raw, result)
        : retainProofs(result, cached?.raw ?? this.#previous.get(job.prefix));
      const effort = this.#effort.get(job.prefix);
      if ((!cached || fresh) && effort?.aiMs) {
        if (effort.ms) this.#effort.set(job.prefix, { ...effort, aiMs: undefined, rounds: undefined, stable: undefined });
        else this.#effort.delete(job.prefix);
      }
      if (refresh && cached) {
        raw.nodes = cached.raw.nodes;
        raw.features = cached.raw.features;
        raw.searched = cached.raw.searched;
      }
      if (proofOnly) {
        raw.nodes += result.nodes;
        raw.timedOut = result.timedOut;
        raw.elapsedMs += result.elapsedMs;
      }
      this.#data.set(job.prefix, reviewed(raw, options.goal ?? 'steps'));
      this.#previous.delete(job.prefix);
      this.#queue = this.#queue.filter(step => step !== job.step);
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
