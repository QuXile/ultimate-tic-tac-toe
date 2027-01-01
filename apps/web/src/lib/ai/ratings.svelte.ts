import { untrack } from 'svelte';
import { fromStore } from 'svelte/store';
import { gameRule, position } from '@uttt/core';
import { game } from '../game.svelte';
import { createRatingHost } from '../host';
import { params } from '../params.svelte';
import { prefs } from '../prefs.svelte';
import { hintReading } from '../decide/rate';
import { RatedBranch } from './ratedBranch.svelte';
import { AnalysisQueue, type Job } from './analysisQueue.svelte';
import { RatingWorker } from './ratingWorker';
import { phaseLabel, queueLabel, taskNames, type Activity, type TaskPhase } from './taskState';
import { fairness, heatmap } from './fairness';
import { nextProof, nextRecheck, proofBalance, queueResult, type IdleJob, type IdleRow } from './idleAnalysis';
import { enqueue, pathChange, type AnalysisPath, type QueuedStep } from './initialAnalysis';
import { finishFirst, initialWait, MAX_YIELD_MS } from './pageSchedule';
import { canDeepen, canRecheck, distanceGoal } from './ratingSettings';

const opening = fromStore(fairness), heat = fromStore(heatmap);
const REVIEW_SETTLE_MS = 160;

class MoveAnalysis extends RatedBranch {
  #request = $state.raw<{ prefix: string; reveal: boolean; automatic: boolean; ticket: QueuedStep } | null>(null);
  #dismissed: string | null = null;
  #lastCost = 0;
  readonly #requested = $derived(!this.unavailable && this.#request?.prefix === this.cursor);
  readonly asking = $derived(this.#requested && !!this.#request?.reveal);
  readonly hint = $derived(hintReading(this.asking && !this.cache.missing(this.cursor)
    ? (this.analyzed[game.track.cursor] ?? this.cache.get(this.cursor))?.choices : undefined, game.room.ratesAllowed));

  readonly #runner = new RatingWorker(
    () => createRatingHost(game.config.ruleId, game.config.settings),
    step => position(gameRule, game.archive, game.projection.grid, step - 1),
    () => prefs.rating,
  );
  readonly #queue = new AnalysisQueue();
  #active = $state.raw<Job | null>(null);
  #estimating = $state(false);
  get pending() { return this.#queue.pending; }
  get refresh() { return this.#queue.refresh; }
  get allocation() { return this.#queue.allocation; }
  get paused() { return this.#queue.paused; }
  get error() { return this.#queue.error; }
  waiting(step: number) {
    return this.#queue.steps.includes(step || 1) || this.#active?.step === (step || 1);
  }
  readonly #step = $derived(this.#active?.step ?? this.#queue.next(game.track.cursor));

  #background = $state.raw<{ job: IdleJob; result: Promise<void> } | null>(null);
  #proofDue = $state(20);
  #hiddenPage = $state(false);
  #yielded = $state(false);
  #interleave = $state(false);
  readonly foreground = $derived(!!this.#active || this.#requested && this.cache.missing(this.cursor));
  readonly #wait = $derived(!this.#active && (this.pending || this.foreground)
    ? initialWait(this.#hiddenPage, !game.shared && game.live.thinking, this.#queue.automatic, this.#requested, this.#yielded) : undefined);
  #manual = $state.raw<{ step: number; wasPaused: boolean } | null>(null);
  idlePaused = $state(false);
  idleError = $state('');
  readonly manualStep = $derived(this.#manual?.step);
  readonly manual = $derived(this.manualStep !== undefined);
  readonly solving = $derived(prefs.rating['goal'] !== 'off');
  readonly canDeepen = $derived(canDeepen(prefs.rating));
  readonly idleEnabled = $derived(this.manual || this.canDeepen && prefs.rating['autoDeepen'] !== 'off' && !this.hidden);
  // 只延后后台任务的调度，棋盘与分析面板始终立即跟随同一个棋谱光标。
  #idleFocus = $state(1);
  readonly #focus = $derived(this.#manual?.step || this.#idleFocus);
  readonly idleScope = $derived.by(() => {
    if (this.manual) return this.manualStep ? '深入第 ' + this.manualStep + ' 步' : '深入本分支';
    return '自动深入';
  });
  readonly #hold = $derived.by((): TaskPhase | undefined => {
    if (!this.idleEnabled) return 'disabled';
    if (this.permission) return 'restricted';
    if (this.issue || this.error || this.idleError) return 'error';
    if (this.idlePaused) return 'paused';
    if (game.notStarted) return 'waiting';
    if (this.#hiddenPage) return 'hidden';
    if (!this.manual && !this.ended && prefs.rating['autoDeepen'] === 'end') return 'end';
    if (!this.manual && !this.ended && game.live.run !== 'paused') return 'quiet';
    if (game.live.thinking) return 'thinking';
    if (this.pending && this.paused) return 'initialPaused';
    return;
  });
  readonly #block = $derived.by((): TaskPhase | undefined => {
    if (this.#hold) return this.#hold;
    if (this.foreground || this.pending && !this.#insert) return 'initial';
    if (opening.current.state === 'running' || heat.current.state === 'running') return 'opening';
    return;
  });
  readonly #wholeBranch = $derived(this.idleEnabled && !this.manualStep);

  estimating(step: number) {
    const job = this.#background?.job;
    const prefix = this.prefixes[step - 1];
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
  readonly #insert = $derived(this.#interleave && this.manualStep && this.pending && !this.foreground && !this.refresh
    ? this.workload?.proof?.job : undefined);

  #row(step: number): IdleRow | undefined {
    if (step < 1 || step > this.limit) return;
    const prefix = this.prefixes[step - 1]!, row = this.cache.get(prefix);
    if (!row || row.empty || row.pendingChange || row.needsSteps) return;
    const entry = this.analyzed[step - 1];
    return { step, prefix, raw: row.raw, visible: entry?.analysis ?? row.analysis, entry, effort: this.cache.effort(prefix) };
  }

  #queues(rows: IdleRow[], focus: number) {
    const s = prefs.rating;
    const proof = this.solving ? nextProof(rows, focus, distanceGoal(s), Number(s['idleSec']) * 1000) : undefined;
    const ai = canRecheck(s) ? nextRecheck(rows, focus, this.options.method,
      Number(s['idleAISeconds']) * 1000) : undefined;
    const job = this.#proofDue > 0 ? proof?.job ?? ai?.job : ai?.job ?? proof?.job;
    return { job, proof, ai, empty: !rows.length, result: queueResult(proof, ai) };
  }

  stepQueues(step: number) {
    const row = this.#row(step);
    return this.#queues(row ? [row] : [], step);
  }

  updatePhase(step: number, ai: boolean): TaskPhase {
    if (this.running?.step === step && this.running.ai === ai) return 'updating';
    if (!this.idleEnabled) return 'manual';
    if (!this.#wholeBranch && this.#focus !== step) return 'ready';
    if (this.idlePaused) return 'paused';
    if (this.#between && !ai) return 'between';
    if (this.#block || this.pending) return 'ready';
    return this.#wholeBranch ? 'queued' : 'updating';
  }

  // 整段交错计算期间保持同一进度提示，不跟随单次求解片段闪动。
  readonly #between = $derived(!!(this.manualStep && this.pending && !this.#hold && this.workload?.proof?.job));

  readonly #job = $derived(this.#block ? undefined : this.#insert ?? this.workload?.job);
  // 同一任务的两个计算片段之间仍显示已排定的步骤，避免状态短暂退回「队列中」。
  readonly running = $derived.by(() => {
    const job = this.#background?.job ?? this.#job;
    if (!job || job.row.step > this.limit || job.row.prefix !== this.prefixes[job.row.step - 1]) return;
    return { step: job.row.step, ai: 'units' in job };
  });
  // 插入初评间隙的本步求解也可独立完成，无需等整条分支初评结束。
  readonly #settled = $derived(!this.#background && !this.idlePaused && !this.idleError && this.workload?.result);
  readonly idleStatus = $derived.by(() => {
    if (this.#settled) return phaseLabel(this.#settled);
    if (this.#between) return phaseLabel('between');
    if (this.#block) return phaseLabel(this.#block);
    return queueLabel(this.workload?.ai, this.workload?.proof) || phaseLabel('initial');
  });
  readonly activity = $derived.by((): Activity => {
    const error = this.error || this.issue;
    if (error) return { state: 'error', text: error };
    if (this.pending || this.#active) {
      const task = this.#active?.hint ? taskNames.hint : this.refresh ? taskNames.refresh : taskNames.initial;
      if (this.paused && !this.#active?.hint) return { state: 'paused', text: task + '已暂停' };
      if (this.#wait) return { state: 'waiting', text: phaseLabel(this.#wait) };
      return { state: 'busy', text: task + ' · 第 ' + this.#step + ' 步' };
    }
    return this.#idleActivity;
  });
  readonly #idleActivity = $derived.by((): Activity => {
    if (this.idleEnabled && !this.permission) {
      if (this.idleError) return { state: 'error', text: this.idleError };
      if (this.idlePaused) return { state: 'paused', text: '深入已暂停' };
      if (this.#between) return { state: 'busy', text: this.idleScope + ' · ' + this.idleStatus };
      if (this.#job) return { state: 'busy', text: queueLabel(this.workload?.ai, this.workload?.proof,
        this.#wholeBranch ? undefined : this.#focus) };
      if (this.#block && this.workload?.job) return { state: 'waiting', text: phaseLabel(this.#block) };
    }
    return { state: 'off', text: '' };
  });

  readonly updating = $derived(this.manual || ['busy', 'paused', 'error'].includes(this.#idleActivity.state));

  deepen(target: 'branch' | number) {
    if (this.hidden || !this.limit || this.issue || !this.canDeepen) return;
    this.#queue.error = '';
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
    const { row } = job;
    const branch = game.branchName, scope = this.scope, method = this.method;
    const valid = () => scope === this.scope && method === this.method && branch === game.branchName &&
      !this.permission && this.prefixes[row.step - 1] === row.prefix && row.step <= this.limit;
    try {
      const result = await this.#runner.extend(job, this.options);
      if (!result || !valid()) return;
      const ai = 'units' in job;
      const both = this.workload?.ai?.job && this.workload?.proof?.job;
      if (this.cache.extend(row.prefix, row.raw, result.raw, result.effort, ai))
        this.#proofDue = both ? proofBalance(this.#proofDue, ai, result.cost) : 20;
    } catch (e) {
      if (valid()) this.idleError = e instanceof Error ? e.message : '深入未完成，请重试。';
    }
  }

  connect() {
    this.bindVisibility();
    this.#trackBranch();
    this.bindHistory();
    this.#trackHints();
    this.#scheduleInitial();
    this.#scheduleIdle();
    $effect(() => {
      const visibility = () => { this.#hiddenPage = document.hidden; };
      visibility();
      document.addEventListener('visibilitychange', visibility);
      return () => document.removeEventListener('visibilitychange', visibility);
    });
    $effect(() => () => this.#interrupt(true));
  }

  #trackBranch() {
    let previous: AnalysisPath | undefined;
    $effect.pre(() => {
      const allowed = this.allowed, issue = this.issue, cursor = this.cursor, blocked = this.unavailable;
      const auto = prefs.rating['auto'], goal = distanceGoal(prefs.rating);
      const automatic = allowed && !issue && (auto === 'each' || auto === 'end' && this.ended) ? auto + ':' + allowed : '';
      const path = { scope: this.scope, method: this.method, branch: this.branch, prefixes: this.prefixes, goal, automatic };
      const { reset, reconfigure, goalChanged, expand, changed, refill, appended, endManual } = pathChange(previous, path);
      previous = path;
      untrack(() => {
        if (changed || issue || !allowed || this.#queue.steps.some(step => step > allowed) || this.#queue.automatic && !automatic) {
          this.stop();
        }
        this.restoreTrial(reset);
        if (endManual || !allowed) this.endManual();
        if (changed || expand && this.#active) this.#interrupt(reset);
        if (reset || reconfigure || goalChanged) {
          this.idleError = '';
          if (reset) {
            this.cache.clear();
            this.idlePaused = false;
          } else this.cache.reconfigure(this.basis, goal);
          this.#proofDue = 20;
          this.#lastCost = 0;
        }
        // 缩回仅胜负和时，因缺少步数而标为待补算的记录可能已达目标。
        if (goalChanged && !expand && this.#queue.automatic) {
          this.#queue.retain(step => this.cache.missing(this.prefixes[step - 1]!));
        }
        const current = this.#active;
        if (!automatic && !changed && !issue && current?.hint && this.#request?.reveal && appended && current.step <= allowed)
          this.#queue.append([current.step]);
        if (changed || blocked || this.#request?.prefix !== cursor) this.#request = null;
        if (changed || this.#dismissed !== cursor) this.#dismissed = null;
        if (refill) {
          if (!this.pending) this.start('auto');
          else this.#queue.append(this.#missing(true));
        }
      });
    });
  }

  #trackHints() {
    const running = $derived(game.snap.run === 'playing');
    const delay = $derived(game.aiTurn ? prefs.options.aiHintDelayMs : prefs.options.hintDelayMs);
    $effect(() => {
      if (params.analyzing || this.unavailable || game.reviewing || game.speculating || delay === null) {
        if (this.#request?.automatic) this.#request = null;
        return;
      }
      if (this.asking) return;
      if (this.#dismissed === this.cursor || !running && !(game.aiTurn && delay === 0)) return;
      if (game.aiTurn) {
        // AI 选定走法后，思考时钟会冻结，落子间隔仍可能没到。
        const left = delay - untrack(() => game.snap.clockMs);
        if (left <= 0) return this.request(true);
        const timer = setTimeout(() => this.request(true), left);
        return () => clearTimeout(timer);
      }
      const left = delay - game.snap.clockMs;
      if (left <= 0) this.request(true);
      else if (!this.#requested && left <= (this.#lastCost || this.options.stepMs) + 100) {
        this.#request = { prefix: this.cursor, reveal: false, automatic: true, ticket: enqueue(game.track.cursor + 1, performance.now()) };
      }
    });
  }

  #scheduleInitial() {
    $effect(() => {
      if (this.#wait !== 'thinking' || this.paused) return;
      const timer = setTimeout(() => this.#yielded = true, MAX_YIELD_MS);
      return () => clearTimeout(timer);
    });
    $effect(() => {
      const active = this.#active;
      const requested = this.#requested && this.cache.missing(this.cursor);
      const queue = this.paused ? [] : this.#queue.steps;
      if (active) {
        // 落子或切到 AI 回合不会打断仍有用的工作，包括刚转入棋谱的建议。
        if (!(requested && active.prefix === this.cursor) &&
            !(queue.includes(active.step) && this.prefixes[active.step - 1] === active.prefix)) {
          untrack(() => this.#interrupt());
        }
        return;
      }
      if (!requested && !queue.length) return;
      if (this.#wait || !requested && this.#insert && !this.#block) return;
      const step = requested ? game.track.cursor + 1 : this.#step!;
      const prefix = this.prefixes[step - 1]!;
      const ticket = requested ? this.#request!.ticket : this.#queue.ticket(step);
      untrack(() => void this.#run({ step, prefix, hint: requested, ticket }));
    });
    $effect(() => {
      const active = this.#active, selected = game.track.cursor;
      if (!active || active.hint || this.paused || this.#requested || !selected || active.step === selected ||
          !game.reviewing || !this.#queue.steps.includes(selected) || params.panel !== 'analysis') return;
      // 只为已确认的选步让路。滑杆拖动、悬停、连续翻步不打断搜索，短任务原地收尾。
      const timer = setTimeout(() => {
        if (this.#active === active && this.#runner.started && (!this.#runner.limitMs || this.#runner.started + this.#runner.limitMs - performance.now() > 250))
          this.#interrupt();
      }, REVIEW_SETTLE_MS);
      return () => clearTimeout(timer);
    });
  }

  #scheduleIdle() {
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
      const job = this.#background?.job;
      if (!job || !('units' in job)) return;
      const next = this.#job;
      if (!next || !('units' in next) || next.row.prefix !== job.row.prefix ||
        next.units !== job.units || next.ms < job.ms) this.#runner.cancelCheck();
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
  }

  request(automatic = false) {
    if (this.unavailable) return;
    if (!automatic) {
      this.cache.retry(this.cursor);
      if (this.cache.missing(this.cursor) && this.#active && this.#active.prefix !== this.cursor &&
          !finishFirst(this.#runner.started, this.#runner.limitMs, performance.now())) this.#interrupt();
    }
    const ticket = this.#requested ? this.#request!.ticket : enqueue(game.track.cursor + 1, performance.now());
    this.#request = { prefix: this.cursor, reveal: true, automatic, ticket };
  }

  dismiss() {
    this.#dismissed = this.cursor;
    this.#request = null;
  }

  #missing(automatic: boolean) {
    // 空结果只记为尝试过，避免每次落子重复超时。手动分析时再试。
    return this.prefixes.slice(0, automatic ? this.allowed : this.limit)
      .flatMap((key, index) => this.cache.missing(key, !automatic) ? [index + 1] : []);
  }

  start(target: 'auto' | 'branch' | number, refresh = false) {
    if (this.issue || !this.allowed || this.pending) return;
    const automatic = target === 'auto';
    const steps = typeof target === 'number' ? [target] : refresh ? [] : this.#missing(automatic);
    if (target === 'branch' && !steps.length) {
      for (let i = 1; i <= this.limit; i++) steps.push(i);
    }
    if (!steps.length) return;
    this.#queue.begin(steps, automatic, refresh, this.options.totalMs);
    this.#yielded = false;
  }

  pause() { this.#queue.paused = !this.paused; }
  stop() { this.#queue.stop(); }

  #interrupt(release = false) {
    const cost = this.#runner.interrupt(this.#active?.ticket, release);
    if (this.#active && !this.#active.hint) this.#queue.spend(cost);
    this.#estimating = false;
    this.#active = null;
  }

  async #run(job: Job) {
    this.#active = job;
    this.#yielded = false;
    const options = this.options;
    const scope = this.scope, branch = game.branchName, method = this.method;
    const valid = () => this.#active === job && scope === this.scope && branch === game.branchName &&
      method === this.method && this.prefixes[job.step - 1] === job.prefix &&
      (this.#requested && this.cursor === job.prefix || !this.paused && this.#queue.steps.includes(job.step) && job.step <= this.allowed);
    try {
      if (!job.hint && this.#queue.exhausted(options)) {
        this.stop();
        this.#queue.error = '已到总用时上限，可继续分析剩余步骤。';
        return;
      }
      if (this.#background) await this.#background.result;
      if (!valid()) return;
      const cached = this.cache.get(job.prefix);
      const result = await this.#runner.initial(job.ticket, options, cached, !!this.refresh && !job.hint,
        () => this.#queue.budget(options, job.hint, Number(prefs.rating['hintMs'])), valid,
        active => { if (this.#active === job) this.#estimating = active; });
      if (!result || !valid()) return;
      this.#lastCost = result.timing.elapsedMs;
      if (!job.hint) this.#queue.spend(this.#lastCost);
      const { pass } = result.timing;
      this.cache.publish(job.prefix, result, pass === 'estimate' ? 'refresh' : pass === 'proof' ? cached?.action : 'initial');
      this.#queue.retain(step => step !== job.step);
      if (!job.hint && this.manualStep) this.#interleave = true;
    } catch (e) {
      if (!valid()) return;
      const message = e instanceof Error ? e.message : '本次分析未完成，请重试。';
      if (this.#requested) {
        this.dismiss();
        params.warn(message);
      }
      this.stop();
      this.#queue.error = message;
      this.#interrupt();
    } finally {
      if (this.#active === job) {
        this.#estimating = false;
        this.#active = null;
      }
    }
  }
}

export const ratings = new MoveAnalysis();
export type { RatedStep } from '@uttt/core';
