import { untrack } from 'svelte';
import { fromStore } from 'svelte/store';
import { SvelteMap } from 'svelte/reactivity';
import {
  projectAnalysis, refineAnalysis, assessMoves, branchOutcome, cellIndex, gameRule, noteKeyAfter, position, propagateProofs,
  type Player, type ProofGoal, type RatedStep, type RatingAnalysis, type WorkerRatingHost,
} from '@uttt/core';
import { game } from '../game.svelte';
import { createRatingHost } from '../host';
import { params } from '../params.svelte';
import { prefs } from '../prefs.svelte';
import { saves } from '../saves/saves.svelte';
import { branchRates, recommendation } from '../decide/rate';
import { ctxOf } from '../decide/snap';
import { ratingSummary } from './ratingSummary';
import { aiMark } from '../match/marks';
import { GradeHistory, type GradeChange, type ReviewAction } from './gradeHistory';
import { fairness, heatmap } from './fairness';
import { nextProof, nextRecheck, proofBalance, queueLabel, queueResult, recordProof, stableCheck, type Effort, type IdleJob, type IdleRow } from './idleAnalysis';
import {
  changedResult, enqueue, hasEvidence, initialBasis, initialMs, initialPass, initialTiming, interrupt, mergedResult, needsDistances, nextStep,
  type InitialResult, type QueuedStep,
} from './initialAnalysis';
import { finishFirst, initialWait, MAX_YIELD_MS } from './pageSchedule';
import { canDeepen, canRecheck, distanceGoal, hasSteps, ratingIssue, ratingOptions, ratingPolicy } from './ratingSettings';

const opening = fromStore(fairness), heat = fromStore(heatmap);
const REVIEW_SETTLE_MS = 160;
const policy = $derived(ratingPolicy(prefs.rating));

function reviewed(result: InitialResult, action: ReviewAction = 'initial') {
  const { raw } = result;
  const empty = !hasEvidence(raw);
  const analysis = $derived(projectAnalysis(raw, true, hasSteps(prefs.rating)));
  const choices = $derived(assessMoves(analysis, policy));
  const needsSteps = $derived(needsDistances(result, prefs.rating['goal'] !== 'off', distanceGoal(prefs.rating)));
  // 一次只看一条分支。其他局面更新时复用本行，切换同一父局面的实着时再定位。
  let cached: RatedStep | undefined;
  function at(id: number) {
    if (cached?.actual.id === id && cached.choices === choices) return cached;
    const actual = choices.find(c => c.actual.id === id);
    return cached = actual && { analysis, choices, ...actual };
  }
  return { ...result, action, empty, at, get needsSteps() { return needsSteps; },
    get analysis() { return analysis; }, get choices() { return choices; } };
}

interface Job {
  step: number;
  prefix: string;
  hint: boolean;
  ticket: QueuedStep;
}

class MoveAnalysis {
  readonly #options = $derived(ratingOptions(prefs.rating, game.analysisModels));
  readonly #scope = $derived(JSON.stringify([
    game.room.view ? [game.room.view.code, game.room.view.round] : saves.activeId,
    game.config.settings,
  ]));
  // 仅看胜负可以直接复用含步数的分析。重新要求步数时，只补算已解出结果的局面。
  readonly #basis = $derived(initialBasis(this.#options));
  readonly #method = $derived(JSON.stringify(this.#basis));
  // 回看只改变光标。复用棋盘已经解码的同一条分支，避免每翻一步重建所有前缀和评级。
  readonly #path = $derived(ctxOf(game.projection).path);
  readonly #grid = $derived(game.projection.grid);
  readonly #levels = $derived(game.archive.levels);
  readonly #branch = $derived(game.branchName);
  readonly #moves = $derived(this.#path.map(step => step.key));
  readonly #prefixes = $derived.by(() => {
    const keys = [''];
    for (const move of this.#moves) keys.push(noteKeyAfter(keys.at(-1)!, move));
    return keys;
  });
  readonly #data = new SvelteMap<string, ReturnType<typeof reviewed>>();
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
  // 临时查看随本局跨分支生效，不写入偏好或存档。房间限制始终优先。
  #revealedGame = $state<string>();
  readonly liveVisible = $derived(prefs.rating['visibility'] === 'always' || this.#revealedGame === this.#scope);
  readonly hidden = $derived(!!this.permission || !(this.liveVisible || this.ended && prefs.rating['visibility'] === 'end'));
  readonly limit = $derived(this.hidden ? 0 : this.#length);

  revealForGame() {
    if (!this.permission && !game.notStarted && this.hidden) this.#revealedGame = this.#scope;
  }

  hideForGame() {
    this.#revealedGame = undefined;
  }
  // 联机回看只收窄可见范围，不取消实战分支上已经排队的工作。
  readonly #allowed = $derived(game.notStarted || !this.showRates &&
    (this.permission || prefs.rating['visibility'] === 'off' && !this.liveVisible) ? 0 :
    this.#moves.length || Number(this.showRates));
  readonly issue = $derived(ratingIssue(prefs.rating, game.analysisModels));
  readonly engine = $derived(this.#options.method.engine === 'gnn' ? game.modelName(this.#options.method.model) : 'MCTS');
  readonly #analyzed = $derived.by(() => {
    if (!game.room.ratesAllowed) return [];
    const entries = this.#path.slice(0, this.#length).map(({ move }, i) => {
      const row = this.#data.get(this.#prefixes[i]!);
      if (!row || row.empty) return;
      const id = cellIndex(this.#grid, move.board, move.cell);
      return row.at(id);
    });
    // 仅用可见路径内连续应手的证明。联机实战严格截到本人的回看位置。
    return this.permission ? entries : propagateProofs(entries, policy);
  });
  readonly entries = $derived(this.hidden ? [] : this.#analyzed);
  #changes = $state.raw<(GradeChange | undefined)[]>([]);
  readonly changes = $derived(this.hidden ? [] : this.#changes.slice(0, this.limit));
  readonly #ratesOf = branchRates();
  readonly #played = $derived(this.#analyzed.map(e => e?.actual));
  readonly rates = $derived(this.showRates ? this.#ratesOf(game.projection, this.#played,
    this.#analyzed[0]?.choices ?? this.#data.get('')?.choices, this.#outcome, prefs.rating, this.#length,
    this.permission ? undefined : this.#analyzed) : []);
  readonly rate = $derived(this.rates[game.track.cursor]);
  readonly msPerPlayout = $derived(this.#analyzed[game.track.cursor - 1]?.actual.msPerPlayout);
  readonly count = $derived(this.entries.filter((entry, i) => entry && !this.needsInitial(i + 1)).length);

  record(step: number) {
    if (step < 1 || step > this.limit) return;
    return this.#data.get(this.#prefixes[step - 1]!);
  }

  needsInitial(step: number) {
    const row = this.record(step);
    return !row || row.empty || !!row.pendingChange || row.needsSteps;
  }

  summary(player: Player, through: number) {
    return ratingSummary(this.entries, game.rows, player, through, prefs.rating);
  }
  #trialReturn?: { branch: string; step: number; line: string };

  readonly unavailable = $derived(game.hintUnavailable || this.issue || null);
  readonly #cursor = $derived(this.#prefixes[game.track.cursor]!);
  #request = $state.raw<{ prefix: string; reveal: boolean; automatic: boolean; ticket: QueuedStep } | null>(null);
  #dismissed: string | null = null;
  #lastCost = 0;
  readonly #requested = $derived(!this.unavailable && this.#request?.prefix === this.#cursor);
  readonly asking = $derived(this.#requested && !!this.#request?.reveal);
  readonly advice = $derived(this.asking && !this.#missingRow(this.#cursor)
    ? (this.#analyzed[game.track.cursor] ?? this.#data.get(this.#cursor))?.choices : undefined);
  readonly pick = $derived(recommendation(this.advice));

  #queue = $state.raw<QueuedStep[]>([]);
  readonly #steps = $derived(this.#queue.map(item => item.step));
  #active = $state.raw<Job | null>(null);
  #estimating = $state(false);
  #host?: WorkerRatingHost;
  #remaining = $state(0);
  #started = 0;
  #limitMs = 0;
  #auto = $state(false);
  #refresh = $state(false);
  #batch = $state(0);
  readonly pending = $derived(this.#queue.length);
  // 重估保留旧结果，不能用已有分析的步数代表本次任务进度。
  readonly refresh = $derived(this.pending && this.#refresh ? { total: this.#batch, processed: this.#batch - this.pending } : null);
  readonly allocation = $derived(this.pending && this.#options.totalMs ? {
    left: Math.max(0, this.#remaining), ms: Math.max(0, this.#remaining / this.pending),
  } : undefined);
  waiting(step: number) {
    return this.#steps.includes(step || 1) || this.#active?.step === (step || 1);
  }
  readonly step = $derived(this.#active?.step ?? nextStep(this.#steps, game.track.cursor));
  readonly advising = $derived(this.asking && !!this.#active?.hint);
  paused = $state(false);
  error = $state('');

  readonly #effort = new SvelteMap<string, Effort>();
  #background = $state.raw<{ job: IdleJob; result: Promise<void> } | null>(null);
  #cancelCheck?: () => void;
  #proofDue = $state(20);
  #hiddenPage = $state(false);
  #yielded = $state(false);
  #interleave = $state(false);
  readonly foreground = $derived(!!this.#active || this.#requested && this.#missingRow(this.#cursor));
  readonly waitingFor = $derived(!this.#active && (this.pending || this.foreground)
    ? initialWait(this.#hiddenPage, !game.shared && game.live.thinking, this.#auto, this.#requested, this.#yielded) : '');
  #manual = $state.raw<{ step: number; wasPaused: boolean } | null>(null);
  idlePaused = $state(false);
  idleError = $state('');
  readonly manualStep = $derived(this.#manual?.step);
  readonly manual = $derived(this.manualStep !== undefined);
  readonly solving = $derived(prefs.rating['goal'] !== 'off');
  readonly canDeepen = $derived(canDeepen(prefs.rating));
  readonly idleEnabled = $derived(this.manual || this.canDeepen && prefs.rating['autoDeepen'] !== 'off' && !this.hidden);
  readonly idleControl = $derived(this.idleError ? '重试' : this.idlePaused ? '继续' : '暂停');
  // 只延后后台任务的调度，棋盘与分析面板始终立即跟随同一个棋谱光标。
  #idleFocus = $state(1);
  readonly #focus = $derived(this.#manual?.step || this.#idleFocus);
  readonly idleScope = $derived.by(() => {
    if (this.manual) return this.manualStep ? '深入第 ' + this.manualStep + ' 步' : '深入本分支';
    return '自动深入';
  });
  readonly #hold = $derived.by(() => {
    if (!this.idleEnabled) return '仅手动';
    if (this.permission) return '房间限制';
    if (this.issue || this.error || this.idleError) return '等待处理错误';
    if (this.idlePaused) return '已暂停';
    if (game.notStarted) return '等待开局';
    if (this.#hiddenPage) return '页面不可见';
    if (!this.manual && !this.ended && prefs.rating['autoDeepen'] === 'end') return '等待终局';
    if (!this.manual && !this.ended && game.live.run !== 'paused') return '等待暂停或终局';
    if (game.live.thinking) return '棋手思考中';
    if (this.pending && this.paused) return '初评已暂停';
    return '';
  });
  readonly #block = $derived.by(() => {
    if (this.#hold) return this.#hold;
    if (this.foreground || this.pending && !this.#insert) return '等待初评';
    if (opening.current.state === 'running' || heat.current.state === 'running') return '正在评估开局';
    return '';
  });
  readonly #wholeBranch = $derived(this.idleEnabled && !this.manualStep);

  estimating(step: number) {
    const job = this.#background?.job;
    const prefix = this.#prefixes[step - 1];
    return this.#estimating && this.#active?.prefix === prefix ||
      !!job && 'units' in job && job.row.prefix === prefix;
  }
  readonly branchQueues = $derived.by(() => {
    const rows: IdleRow[] = [];
    for (let step = 1; step <= this.limit; step++) {
      const row = this.#row(step);
      if (row) rows.push(row);
    }
    // 单步和仅手动模式只要知道分支是否还有任务，翻步无需重排整条分支。
    return this.#queues(rows, this.#wholeBranch && !this.idlePaused ? this.#focus : 0);
  });
  readonly workload = $derived.by(() => {
    if (!this.idleEnabled || this.permission || game.notStarted) return;
    return this.#wholeBranch ? this.branchQueues : this.stepQueues(this.#focus);
  });

  // 手动指定一步后，在两次初评之间插入一个至多 40 毫秒的求解片段。
  // 耗时较长的 AI 复查仍等到初评队列清空后再启动。
  readonly #insert = $derived(this.#interleave && this.manualStep && this.pending && !this.foreground && !this.#refresh
    ? this.workload?.proof?.job : undefined);

  #row(step: number): IdleRow | undefined {
    if (step < 1 || step > this.limit) return;
    const prefix = this.#prefixes[step - 1]!, row = this.#data.get(prefix);
    if (!row || row.empty || row.pendingChange || row.needsSteps) return;
    const entry = this.#analyzed[step - 1];
    return { step, prefix, raw: row.raw, visible: entry?.analysis ?? row.analysis, entry, effort: this.#effort.get(prefix) };
  }

  #queues(rows: IdleRow[], focus: number) {
    const s = prefs.rating;
    const proof = this.solving ? nextProof(rows, focus, distanceGoal(s), Number(s['idleSec']) * 1000) : undefined;
    const ai = canRecheck(s) ? nextRecheck(rows, focus, this.#options.method,
      Number(s['idleAISeconds']) * 1000) : undefined;
    const job = this.#proofDue > 0 ? proof?.job ?? ai?.job : ai?.job ?? proof?.job;
    return { job, proof, ai, empty: !rows.length, result: queueResult(proof, ai) };
  }

  stepQueues(step: number) {
    const row = this.#row(step);
    return this.#queues(row ? [row] : [], step);
  }

  updatePhase(step: number, ai: boolean) {
    if (this.running?.step === step && this.running.ai === ai) return '更新中';
    if (!this.idleEnabled) return '可手动深入';
    if (!this.#wholeBranch && this.#focus !== step) return '可继续';
    if (this.idlePaused) return '已暂停';
    if (this.#between && !ai) return '初评间隙求解';
    if (this.#block || this.pending) return '可继续';
    return this.#wholeBranch ? '队列中' : '更新中';
  }

  // 整段交错计算期间保持同一进度提示，不跟随单次求解片段闪动。
  readonly #between = $derived(!!(this.manualStep && this.pending && !this.#hold && this.workload?.proof?.job));

  readonly #job = $derived(this.#block ? undefined : this.#insert ?? this.workload?.job);
  // 同一任务的两个计算片段之间仍显示已排定的步骤，避免状态短暂退回「队列中」。
  readonly running = $derived.by(() => {
    const job = this.#background?.job ?? this.#job;
    if (!job || job.row.step > this.limit || job.row.prefix !== this.#prefixes[job.row.step - 1]) return;
    return { step: job.row.step, ai: 'units' in job };
  });
  // 插入初评间隙的本步求解也可独立完成，无需等整条分支初评结束。
  readonly #settled = $derived(!this.#background && !this.idlePaused && !this.idleError && this.workload?.result);
  readonly idleStatus = $derived.by(() => {
    if (this.#settled) return this.#settled;
    if (this.#between) return '初评间隙求解';
    if (this.#block) return this.#block;
    return queueLabel(this.workload?.ai, this.workload?.proof) || '等待初评';
  });
  readonly activity = $derived.by(() => {
    if (this.error || this.issue) return { state: 'error', text: this.error || this.issue };
    if (this.pending || this.#active) {
      const task = this.#active?.hint ? '落子建议' : this.refresh ? '重新估算' : '初评';
      if (this.paused && !this.#active?.hint) return { state: 'paused', text: task + '已暂停' };
      if (this.waitingFor) return { state: 'waiting', text: this.waitingFor };
      return { state: 'busy', text: task + ' · 第 ' + this.step + ' 步' };
    }
    return this.idleActivity;
  });
  readonly idleActivity = $derived.by(() => {
    if (this.idleEnabled && !this.permission) {
      if (this.idleError) return { state: 'error', text: this.idleError };
      if (this.idlePaused) return { state: 'paused', text: '深入已暂停' };
      if (this.#between) return { state: 'busy', text: this.idleScope + ' · ' + this.idleStatus };
      if (this.#job) return { state: 'busy', text: queueLabel(this.workload?.ai, this.workload?.proof,
        this.#wholeBranch ? undefined : this.#focus) };
      if (this.#block && this.workload?.job) return { state: 'waiting', text: this.#block };
    }
    return { state: 'off', text: '' };
  });

  effort(step: number) { return this.#effort.get(this.#prefixes[step - 1]!); }

  deepen(target: 'branch' | number) {
    if (this.hidden || !this.limit || this.issue || !this.canDeepen) return;
    this.error = '';
    this.#manual = { step: target === 'branch' ? 0 : target, wasPaused: this.#manual?.wasPaused ?? this.idlePaused };
    this.#interleave = true;
    this.idlePaused = false;
    this.idleError = '';
  }

  endManual() {
    if (this.#manual) this.idlePaused = this.#manual.wasPaused;
    this.#manual = null;
    this.#interleave = false;
  }

  toggleIdle() {
    this.idlePaused = !this.idlePaused && !this.idleError;
    this.idleError = '';
  }

  async #extend(job: IdleJob) {
    const { row, ms } = job;
    const host = this.#host ??= createRatingHost(game.config.ruleId, game.config.settings);
    const branch = game.branchName, scope = this.#scope, method = this.#method;
    try {
      const state = position(gameRule, game.archive, game.projection.grid, row.step - 1);
      const effort: Effort = row.effort ? { ...row.effort, visits: new Map(row.effort.visits) }
        : { visits: new Map(), nodes: 0, ms: 0, features: 0 };
      const started = performance.now();
      let raw: RatingAnalysis;
      if ('units' in job) {
        const options = { ...this.#options, goal: distanceGoal(prefs.rating) };
        const task = host.recheck(state, options, row.raw, job.units, ms);
        this.#cancelCheck = task.cancel;
        // 让给前台或暂停时不发布半轮，但本步已经使用的复查时间仍计入上限。
        raw = await task.result ?? row.raw;
        effort.aiMs = (effort.aiMs ?? 0) + (performance.now() - started);
        if (raw.units === job.units) {
          effort.rounds = (effort.rounds ?? 0) + 1;
          const before = row.entry ?? assessMoves(row.visible, policy)[0];
          const view = projectAnalysis(raw, true, hasSteps(prefs.rating));
          const next = assessMoves(view, policy).find(c => c.actual.id === before?.actual.id);
          const id = row.entry?.actual.id;
          const count = effort.checkedId === id ? effort.stable ?? 0 : 0;
          effort.stable = before && next && stableCheck(before, next, row.visible, view) ? count + 1 : 0;
          effort.checkedId = id;
        }
      } else {
        const proof = await host.extend(state, job.candidate, job.goal, ms);
        if (!proof) return;
        raw = refineAnalysis(row.raw, proof);
        recordProof(effort, proof, raw !== row.raw, proof.elapsedMs ?? 0);
      }
      const current = this.#data.get(row.prefix);
      if (host !== this.#host || scope !== this.#scope || method !== this.#method || !current ||
          current.pendingChange || current.raw !== row.raw || this.permission ||
          branch !== game.branchName || this.#prefixes[row.step - 1] !== row.prefix ||
          row.step > this.limit) return;
      const cost = Math.max(1, performance.now() - started);
      this.#proofDue = this.workload?.ai?.job && this.workload?.proof?.job
        ? proofBalance(this.#proofDue, 'units' in job, cost) : 20;
      this.#effort.set(row.prefix, effort);
      if (raw !== row.raw) this.#data.set(row.prefix, reviewed({ raw, goal: current.goal, basis: current.basis,
        prepareMs: current.prepareMs, limitMs: current.limitMs, timing: current.timing,
        keptEstimate: current.keptEstimate && raw.units === row.raw.units, retryStop: current.retryStop },
        'units' in job ? 'check' : current.action));
    } catch (e) {
      if (host === this.#host) this.idleError = e instanceof Error ? e.message : '深入未完成，请重试。';
    } finally {
      this.#cancelCheck = undefined;
    }
  }

  connect() {
    let visibility = prefs.rating['visibility'];
    $effect.pre(() => {
      const current = prefs.rating['visibility'];
      if (this.#revealedGame !== undefined &&
          (this.#revealedGame !== this.#scope || current !== visibility || game.notStarted)) this.hideForGame();
      visibility = current;
    });
    let scope = '', method = '', branch = '', moves: string[] = [], trigger = '', lastGoal: ProofGoal = 'outcome';
    $effect.pre(() => {
      const currentScope = this.#scope, currentMethod = this.#method, name = this.#branch, path = this.#moves;
      const allowed = this.#allowed, issue = this.issue, cursor = this.#cursor, blocked = this.unavailable;
      const auto = prefs.rating['auto'], goal = distanceGoal(prefs.rating);
      const next = allowed && !issue && (auto === 'each' || auto === 'end' && this.ended) ? auto + ':' + allowed : '';
      untrack(() => {
        const reset = scope !== currentScope;
        const goalChanged = goal !== lastGoal;
        const expand = goalChanged && (lastGoal === 'outcome' || goal === 'full');
        lastGoal = goal;
        const reconfigure = currentMethod !== method;
        const pathChanged = reset || branch !== name || moves.some((move, i) => path[i] !== move);
        const changed = pathChanged || reconfigure;
        if (changed || issue || !allowed || this.#steps.some(step => step > allowed) || this.#auto && !next) {
          this.stop();
        }
        if (reset) this.#trialReturn = undefined;
        const origin = this.#trialReturn;
        if (origin && !game.liveTrial) {
          this.#trialReturn = undefined;
          if (name === origin.branch && this.#prefixes[origin.step] === origin.line)
            this.inspect(origin.step);
        }
        if (changed || !allowed || path.length !== moves.length) this.endManual();
        if (changed || expand && this.#active) this.#interrupt(reset);
        if (reset || reconfigure || goalChanged) {
          this.idleError = '';
          const basis = this.#basis;
          if (reset) {
            this.#data.clear();
            this.#effort.clear();
            this.idlePaused = false;
          } else for (const [prefix, row] of this.#data) {
            const previous = changedResult(row, basis, goal);
            if (previous === row) continue;
            if (previous) this.#data.set(prefix, reviewed(previous, row.action));
            else this.#data.delete(prefix);
            if (basis.source !== row.basis.source) this.#clearRechecks(prefix);
          }
          this.#proofDue = 20;
          this.#lastCost = 0;
        }
        // 缩回仅胜负和时，因缺少步数而标为待补算的记录可能已达目标。
        if (goalChanged && !expand && this.#auto) {
          this.#queue = this.#queue.filter(({ step }) => this.#missingRow(this.#prefixes[step - 1]!));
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
    let history = new GradeHistory(), context = '';
    $effect.pre(() => {
      const key = JSON.stringify([this.#scope, this.#basis.source, this.hidden]);
      if (key !== context) history = new GradeHistory();
      context = key;
      const changes = history.update(this.#levels, this.#branch, this.entries.map((entry, i) => {
        const row = this.record(i + 1);
        if (!entry || !row || row.pendingChange === 'method') return;
        const grade = aiMark(entry);
        if (!grade) return;
        return {
          line: this.#prefixes[i + 1]!, revision: row.raw, action: row.action,
          grade,
        };
      }));
      const last = untrack(() => this.#changes);
      if (changes.length !== last.length || changes.some((value, i) => last[i] !== value)) this.#changes = changes;
    });
    const running = $derived(game.snap.run === 'playing');
    const delay = $derived(game.aiTurn ? prefs.options.aiHintDelayMs : prefs.options.hintDelayMs);
    $effect(() => {
      if (params.analyzing || this.unavailable || game.reviewing || game.speculating || delay === null) {
        if (this.#request?.automatic) this.#request = null;
        return;
      }
      if (this.asking) return;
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
        this.#request = { prefix: this.#cursor, reveal: false, automatic: true, ticket: enqueue(game.track.cursor + 1, performance.now()) };
      }
    });
    $effect(() => {
      if (this.waitingFor !== '棋手思考中' || this.paused) return;
      const timer = setTimeout(() => this.#yielded = true, MAX_YIELD_MS);
      return () => clearTimeout(timer);
    });
    $effect(() => {
      const active = this.#active;
      const requested = this.#requested && this.#missingRow(this.#cursor);
      const queue = this.paused ? [] : this.#steps;
      if (active) {
        // 落子或切到 AI 回合不会打断仍有用的工作，包括刚转入棋谱的建议。
        if (!(requested && active.prefix === this.#cursor) &&
            !(queue.includes(active.step) && this.#prefixes[active.step - 1] === active.prefix)) {
          untrack(() => this.#interrupt());
        }
        return;
      }
      if (!requested && !queue.length) return;
      if (this.waitingFor || !requested && this.#insert && !this.#block) return;
      const step = requested ? game.track.cursor + 1 : this.step!;
      const prefix = this.#prefixes[step - 1]!;
      const ticket = requested ? this.#request!.ticket : this.#queue.find(item => item.step === step)!;
      untrack(() => void this.#run({ step, prefix, hint: requested, ticket }));
    });
    $effect(() => {
      const active = this.#active, selected = game.track.cursor;
      if (!active || active.hint || this.paused || this.#requested || !selected || active.step === selected ||
          !game.reviewing || !this.#steps.includes(selected) || params.panel !== 'analysis') return;
      // 只为已确认的选步让路。滑杆拖动、悬停、连续翻步不打断搜索，短任务原地收尾。
      const timer = setTimeout(() => {
        if (this.#active === active && this.#started && (!this.#limitMs || this.#started + this.#limitMs - performance.now() > 250))
          this.#interrupt();
      }, REVIEW_SETTLE_MS);
      return () => clearTimeout(timer);
    });
    $effect.pre(() => {
      const step = game.track.cursor || 1;
      if (!this.idleEnabled || !game.reviewing || this.manualStep) {
        this.#idleFocus = step;
        return;
      }
      const timer = setTimeout(() => this.#idleFocus = step, REVIEW_SETTLE_MS);
      return () => clearTimeout(timer);
    });
    $effect(() => {
      if (this.manual && (this.hidden || !this.canDeepen)) this.endManual();
      if (!this.idleEnabled) {
        this.idlePaused = false;
        this.idleError = '';
      }
    });
    $effect(() => {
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
        if (this.manual && (!this.#block || this.#settled)) {
          params.notice(this.idleScope + ' · ' + this.idleStatus);
          this.endManual();
        }
        return;
      }
      const timer = setTimeout(() => {
        if (job !== this.#job || document.hidden) return;
        const inserted = job === this.#insert;
        this.#background = { job, result: this.#extend(job).finally(() => {
          if (inserted) this.#interleave = false;
          this.#background = null;
        }) };
      }, 12);
      return () => clearTimeout(timer);
    });
    $effect(() => () => this.#interrupt(true));
  }

  request(automatic = false) {
    if (this.unavailable) return;
    if (!automatic) {
      const row = this.#data.get(this.#cursor);
      if (row && (row.empty || row.choices[0]?.reason === 'incomplete' || row.choices[0]?.reason === 'shallow')) {
        this.#data.set(this.#cursor, reviewed({ raw: row.raw, goal: row.goal, basis: row.basis, pendingChange: 'retry' }));
      }
      if (this.#missingRow(this.#cursor) && this.#active && this.#active.prefix !== this.#cursor &&
          !finishFirst(this.#started, this.#limitMs, performance.now())) this.#interrupt();
    }
    const ticket = this.#requested ? this.#request!.ticket : enqueue(game.track.cursor + 1, performance.now());
    this.#request = { prefix: this.#cursor, reveal: true, automatic, ticket };
  }

  dismiss() {
    this.#dismissed = this.#cursor;
    this.#request = null;
  }

  tryInstead(step: number, id: number) {
    const item = this.entries[step - 1];
    if (!item || item.actual.id === id || !item.choices.some(c => c.actual.id === id) || game.liveTrial) return;
    const origin = { branch: game.branchName, step, line: this.#prefixes[step]! };
    game.askTrialMove(step, id, () => { this.#trialReturn = origin; });
  }

  inspect(step: number, compare = false) {
    if (this.permission || step < 1 || step > this.limit) return;
    game.setPosition(step);
    if (params.panel !== 'analysis') params.openPanel('analysis');
    if (compare && this.entries[step - 1]) params.showDetail('comparison');
  }

  #append(steps: number[]) {
    const queued = new Set(this.#steps);
    const added = steps.filter(i => !queued.has(i));
    if (!added.length) return;
    const now = performance.now();
    if (!this.pending) this.#refresh = false;
    this.#batch = this.pending ? this.#batch + added.length : added.length;
    this.#queue = [...this.#queue, ...added.map(step => enqueue(step, now))];
  }

  #clearRechecks(prefix: string) {
    const effort = this.#effort.get(prefix);
    if (!effort?.aiMs) return;
    if (effort.ms) this.#effort.set(prefix, { ...effort, aiMs: undefined, rounds: undefined, stable: undefined, checkedId: undefined });
    else this.#effort.delete(prefix);
  }

  #missingRow(key: string, retry = false) {
    const row = this.#data.get(key);
    return !row || !!row.pendingChange || retry && row.empty || row.needsSteps;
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
    const now = performance.now();
    this.#batch = steps.length;
    this.#queue = steps.map(step => enqueue(step, now));
    this.#yielded = false;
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

  #interrupt(release = false) {
    if (release) {
      this.#host?.dispose();
      this.#host = undefined;
    } else this.#host?.cancel();
    if (this.#active) {
      const cost = interrupt(this.#active.ticket, this.#started, performance.now());
      if (!this.#active.hint) this.#remaining -= cost;
    }
    this.#started = 0;
    this.#estimating = false;
    this.#active = null;
  }

  async #run(job: Job) {
    this.#active = job;
    this.#yielded = false;
    const options = { ...this.#options }, basis = this.#basis;
    const host = this.#host ??= createRatingHost(game.config.ruleId, game.config.settings);
    const scope = this.#scope, branch = game.branchName, method = this.#method;
    const valid = () => this.#active === job && scope === this.#scope && branch === game.branchName &&
      method === this.#method && this.#prefixes[job.step - 1] === job.prefix &&
      (this.#requested && this.#cursor === job.prefix || !this.paused && this.#steps.includes(job.step) && job.step <= this.#allowed);
    try {
      if (options.totalMs && !job.hint && this.#remaining <= 0) {
        this.stop();
        this.error = '已到总用时上限，可继续分析剩余步骤。';
        return;
      }
      if (this.#background) await this.#background.result;
      if (!valid()) return;
      const cached = this.#data.get(job.prefix);
      const goal = options.goal ?? 'steps';
      const pass = initialPass(cached, basis, goal, this.#refresh && !job.hint);
      if (pass === 'estimate') options.proofNodes = 0;
      const proofOnly = pass === 'proof';
      const preparing = performance.now();
      await host.prepare(options, proofOnly);
      if (!valid()) return;
      const prepareMs = performance.now() - preparing;
      const state = position(gameRule, game.archive, game.projection.grid, job.step - 1);
      const ms = initialMs(options, this.#remaining, this.pending, job.hint, Number(prefs.rating['hintMs']));
      this.#limitMs = ms;
      this.#started = performance.now();
      const result = await host.analyze(state, options, ms, proofOnly, active => {
        if (this.#active === job) this.#estimating = active;
      });
      if (!valid()) return;
      this.#lastCost = performance.now() - this.#started;
      if (!job.hint) this.#remaining -= this.#lastCost;
      const timing = initialTiming(job.ticket, preparing, pass, options.share, this.#lastCost);
      const next = mergedResult(cached, result, goal, pass, basis);
      if (!proofOnly && !next.keptEstimate) this.#clearRechecks(job.prefix);
      this.#data.set(job.prefix, reviewed({ ...next, prepareMs, limitMs: ms, timing },
        pass === 'estimate' ? 'refresh' : proofOnly ? cached?.action : 'initial'));
      this.#queue = this.#queue.filter(item => item.step !== job.step);
      if (!job.hint && this.manualStep) this.#interleave = true;
    } catch (e) {
      if (!valid()) return;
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
        this.#estimating = false;
        this.#active = null;
      }
    }
  }
}

export const ratings = new MoveAnalysis();
export type { RatedStep } from '@uttt/core';
