import {
  ANY_OPENING, DEFAULT_EVALUATION, EVALUATIONS,
  gameRule, ruleName,
  ROOT_BRANCH,
  activeOf,
  branchLength,
  descendantsOf,
  isTrial,
  matchConfig,
  roomOptions,
  saveArchive,
  suggestedFileName,
  validateConfig,
  type ActionResult,
  type Archive,
  type MatchConfig,
  type Seat,
  type Seats,
  type SessionProgress,
  type Settings,
} from '@uttt/core';

import { downloadText } from './download';
import {
  clockView,
  historyRows,
  logText,
  notStarted,
  primaryAction,
  progress,
  reasonFor,
  resetAsk,
  seatRows,
  seatsEditable,
  statusLine,
  undoPlan,
  winRateView,
} from './decide';
import { followReview, LIVE_VIEW, reviewAt } from './decide/review';
import { requestNotice, roomNotice } from './decide/room';
import { RoomClient } from './room/room.svelte';
import { PrivateRoom } from '../../lan/match';
import { matchIssue, modelEntry, models, modelsFor, seatIssue, type Model } from '../../models/catalog';
import { isLocalModel, listLocalModels } from '../../models/local';
import { historyDecision, type Command, type GameCommand, type HistoryCommand } from '../../lan/protocol';
import { tableFrame, sameRound, rememberRound } from './table';
import { TableModel } from './table-model.svelte';
import { createAIHost } from './host';
import { params, type SeatTarget } from './params.svelte';
import { prefs } from './prefs.svelte';
import { saves } from './saves/saves.svelte';
import { settingsEqual } from './settings/format';

function roomSeats(seats: Seats): Seats {
  const shared = (s: Seat): Seat => s.kind === 'ai' && s.aiId === 'gnn' && isLocalModel(String(s.settings['model']))
    ? { kind: 'human' } : s;
  const [a, b] = seats;
  const x = shared(a), o = shared(b);
  return x === a && o === b ? seats : [x, o];
}

function roomSave(archive: Archive) {
  const saved = saveArchive(archive);
  const { config } = saved.archive;
  return { ...saved, archive: { ...saved.archive, config: { ...config, seats: roomSeats(config.seats) } } };
}

class Game {
  readonly rule = gameRule;
  readonly ruleName = $derived(ruleName(this.config.settings, prefs.presets['rules']));
  get position() { return this.#model.frame!.base.display; }
  get goals() { return this.position.goals; }
  catalog = $state.raw<readonly Model[]>(models);
  libraryError = $state('');
  readonly #model = new TableModel(
    player => !this.room.locked && this.room.controls(player),
    () => this.room.ratesAllowed,
    () => this.catalog,
  );
  get stats() { return this.#model.frame?.info ?? null; }

  #home: PrivateRoom | null = null;
  get #session() { return this.shared ? null : this.#home?.session ?? null; }
  #resume = false;
  #review = LIVE_VIEW;
  #receivedAt = 0;

  readonly room = new RoomClient({
    receive: (view, previous, restored) => {
      const first = previous === null;
      const nextRound = !first && previous.round !== view.round;
      if (first) {
        if (this.room.host) this.#detachSession();
        else this.#home?.session.pause();
        if (params.banner?.kind === 'notice') params.dismiss();
      }
      if (first || nextRound) {
        const keepView = first && this.room.host && !restored;
        this.#review = keepView ? reviewAt(this.liveArchive, this.branchName, this.track.cursor) : LIVE_VIEW;
        params.cancel();
        if (first || this.room.host || (params.panel !== 'rules' && params.panel !== 'settings')) params.closePanel();
        params.clearNoteBanner();
        this.clearBoardPreview();
        params.closeChart();
        this.#model.reset(view.game.archive.config);
        if (this.room.host && (nextRound || (restored && !sameRound(view.code, view.round, saves.activeId)))) {
          saves.beginRow();
        }
      } else {
        const { archive } = view.game;
        const before = previous.game.archive;
        this.#review = followReview(this.#review, before, archive, {
          id: this.room.id, mayPropose: this.room.mayPropose, requests: previous.requests,
        });
        if (archive.branch !== before.branch) {
          this.clearBoardPreview();
          params.clearNoteBanner();
        }
        if (previous.options.allowRates !== view.options.allowRates) this.#model.updateOptions();
        if (!this.room.ratesAllowed) {
          if (params.evaluation) params.back();
          if (params.detail?.name === 'fairness') params.detail = null;
          params.ruleTools.mapRequested = false;
        }
        const text = requestNotice(previous, view, this.room.id, Date.now());
        if (text && this.room.panel) this.room.notice = text;
        else if (text) params.notice(text);
      }
      if (previous?.game === view.game) return;
      this.#receivedAt = Date.now();
      this.#publish(view.game, first || nextRound);
      if (this.room.host) {
        const { seats } = view.game.archive.config;
        if (previous && (!nextRound || view.game.run === 'playing') && previous.game.archive.config.seats !== seats) {
          prefs.setSeats(seats);
        }
        saves.keepActive(view.game.archive, this.rule, view.game.run !== 'idle');
        saves.flush();
        rememberRound(view.code, view.round, saves.activeId);
      }
      if (first && this.#resume) {
        this.#resume = false;
        if (this.room.host && (!this.room.waiting || this.room.trial) && view.game.run === 'paused') void this.room.act({ action: 'start' });
      }
      if (previous) {
        const notice = roomNotice(previous, view, this.room.id, (player, ai) => this.seatLabel(player, ai));
        if (typeof notice === 'number') params.seatNotice(notice);
        else if (notice) params.notice(notice);
      }
    },
    depart: (view, host, reason) => {
      params.cancel();
      const { branch, cursor } = this.#review;
      this.#review = LIVE_VIEW;
      if (view) {
        saves.flush();
        params.closeChart();
        params.closePanel();
        if (host) {
          rememberRound(view.code, view.round, null);
          const { archive, run } = view.game;
          const restored = cursor === null || branch ? archive : { ...archive, cursor };
          this.#build(archive.config, run === 'idle' ? null : restored, saves.activeId);
          if (branch && run !== 'idle') this.#view(branch, cursor ?? branchLength(archive, branch));
        } else {
          this.#home!.act({ action: 'options', options: roomOptions(prefs.appSettings) });
          this.#prepare(saves.activeId);
        }
      } else if (this.#resume) this.#session?.start();
      this.#resume = false;
      if (!host && view) {
        params.notice(`${reason ?? ''}已回到私人对战。`);
      } else params.notice(reason ?? '已回到私人对战。');
    },
  });

  #detachSession(): void {
    this.#home?.session.dispose();
    this.#home = null;
  }

  get shared(): boolean { return this.room.view !== null; }
  get canControl(): boolean {
    return !this.aiBlock && !this.room.locked && (!this.room.waiting || this.room.trial) && (!this.room.guest || this.room.canPause);
  }

  async enterRoom(input: string | boolean, name: string) {
    const session = this.#session;
    if (!session || this.room.locked) return;
    this.#resume = session.state.run === 'playing' && !session.progress().outcome;
    session.pause();
    saves.flush();
    const setup = typeof input === 'string' ? input : {
      archive: roomSave(session.frozenArchive()), started: session.state.run !== 'idle',
      keepAI: input, options: roomOptions(prefs.appSettings),
    };
    await this.room.enter(setup, name);
    if (!this.room.ticket && this.#resume) {
      this.#resume = false;
      session.start();
    }
  }

  async #act(command: GameCommand): Promise<boolean> {
    if (this.room.locked) return false;
    if (this.shared) return this.room.act(command);
    if (!this.#home) return false;
    const result = this.#home.act(command);
    this.#run(result);
    if (result.ok && (command.action === 'seat' || command.action === 'swap' || command.action === 'again')) {
      prefs.setSeats(this.config.seats);
    }
    return result.ok;
  }

  get hintSeat() { return prefs.hint; }
  readonly hintModels = $derived(modelsFor(this.config.settings, this.catalog));
  readonly fairnessConfig = $derived(this.room.guest || params.inspectRules ? this.config : prefs.draft.config);
  readonly fairnessModels = $derived(this.fairnessConfig
    ? modelsFor(this.fairnessConfig.settings, this.catalog) : this.hintModels);
  readonly heatmapConfig = $derived.by(() => {
    const live = this.room.guest || params.inspectRules;
    const settings = live ? this.config.settings : prefs.settings;
    return validateConfig(this.rule, { ...settings, ...ANY_OPENING },
      live ? this.config.seats : prefs.seats).config;
  });
  readonly heatmapModels = $derived(this.heatmapConfig
    ? modelsFor(this.heatmapConfig.settings, this.catalog) : this.hintModels);
  readonly seatModels = $derived(this.room.view?.models ?? this.hintModels);
  readonly hostingSeats = $derived(roomSeats(this.config.seats));
  modelsFor(target: SeatTarget) { return target === 'hint' ? this.hintModels : this.seatModels; }

  modelName(id: string) {
    return this.catalog.find(m => m.id === id)?.name ?? (isLocalModel(id) ? '本地模型 · ' + id.slice(6, 14) : id);
  }

  modelUse(id: string) {
    const uses = (s: Seat) => s.kind === 'ai' && s.aiId === 'gnn' && s.settings['model'] === id;
    if (this.#home?.session.state.archive.config.seats.some(uses) || this.config.seats.some(uses)) return '私人对战棋手';
    if (uses(this.hintSeat)) return '落子建议';
    const raw = prefs.appSettings;
    if (raw[DEFAULT_EVALUATION.engine] === 'gnn' && raw[DEFAULT_EVALUATION.model] === id) return '默认评估';
    for (const [key, label] of [['rates', '局面胜率'], ['fairness', '公平性'], ['heatmap', '首步热力图']] as const) {
      const p = EVALUATIONS[key];
      if (raw[p.engine] === 'gnn' && raw[p.model] === id) return label;
    }
    return null;
  }

  async refreshModels() {
    try {
      const local = await listLocalModels();
      this.libraryError = '';
      if (!local.length && this.catalog === models) return;
      this.catalog = [...models, ...local];
      if (this.#home) {
        const config = this.#home.session.state.archive.config;
        this.#home.session.setModels(modelsFor(config.settings, this.catalog));
      }
      if (this.alive && prefs.options.winRateBudget.neural) this.#model.updateOptions();
    } catch {
      this.libraryError = '无法读取本地模型。请允许浏览器保存本站数据。';
    }
  }

  readonly hintUnavailable = $derived.by(() => {
    const { room, projection: snap } = this;
    const restriction = room.hintRestriction;
    if (restriction) return restriction;
    if (snap.error) return '对局中断，暂时无法查看建议';
    if (this.notStarted) return '开始对局后可查看建议';
    if (snap.displayOutcome) return '当前局面已结束';
    if (this.shared) {
      if (this.reviewing) return '联机回看时无法查看建议';
      if (!room.trial && room.vacancy.length) return '等待双方入座';
      if (room.seatAway) return '等待棋手重连';
      if (!room.controls(snap.current)) return '轮到你落子时可查看建议';
    }
    if (!this.reviewing && !this.speculating && snap.archive.config.seats[snap.current].kind === 'ai') {
      return '当前由 AI 落子';
    }
    return seatIssue(this.hintSeat, this.hintModels);
  });

  seatFor(target: SeatTarget): Seat {
    return target === 'hint' ? this.hintSeat : this.seats[target]!.seat;
  }

  seatAccess(target: SeatTarget) {
    if (target === 'hint') return { editable: true, disabled: false };
    const editable = this.seatsEditable && !this.room.guest;
    return { editable, disabled: !editable || this.room.locked };
  }

  constructor() {
    this.#boot();
    void this.refreshModels();
    this.room.open();
  }

  #boot(): void {
    saves.boot();
    if (saves.activeId !== null) {
      const restored = saves.archiveOf(saves.activeId);
      try {
        if (!restored.ok) throw new Error(restored.error);
        this.#build(restored.archive.config, restored.archive, saves.activeId);
        if (!params.banner) params.notice(`已恢复对局，共 ${activeOf(restored.archive)} 步。`);
        return;
      } catch (error) {
        params.error('未能恢复上次对局。原存档已保留，可在「存档」中导出。', String(error));
      }
    }
    const { config, error } = prefs.draft;
    this.#build(config ?? matchConfig(this.rule, this.rule.defaults(), prefs.seats));
    if (error) params.error('棋盘设置无效，已恢复默认规则。', error);
  }

  get snap() { return this.#model.snap; }
  get projection() { return this.#model.projection; }
  get cells() { return this.#model.cells; }
  get boards() { return this.#model.boards; }
  get previewBoard() { return this.#model.previewBoard; }
  showBoardPreview(step: number): void { this.#model.showBoardPreview(step); }
  clearBoardPreview(): void { this.#model.clearBoardPreview(); }

  readonly rows = $derived(historyRows(this.projection));
  readonly track = $derived(progress(this.projection));
  readonly status = $derived(statusLine(this.projection));
  readonly primaryAction = $derived(primaryAction(this.projection));
  readonly aiBlock = $derived(this.liveTrial || this.primaryAction.kind === 'pause' ? null
    : matchIssue(this.liveArchive.config.seats, this.seatModels));
  readonly seats = $derived(seatRows(this.projection));
  get seatsEditable(): boolean {
    return seatsEditable(this.projection);
  }

  readonly winRate = $derived(winRateView(this.projection));
  get rateIssue() { return this.#model.rateIssue; }
  retryRates() { this.#model.updateOptions(); }
  get winRateOff(): boolean {
    return this.#model.winRateOff;
  }

  readonly clock = $derived(clockView(this.snap));
  get liveArchive(): Archive { return this.#model.frame!.live; }
  get liveTrial(): boolean { return isTrial(this.liveArchive); }
  get speculating(): boolean { return isTrial(this.archive); }

  get branchName(): string {
    return this.projection.archive.branch;
  }

  get saveStamp(): number | null {
    if (this.room.guest) return null;
    const meta = saves.metas.find((one) => one.id === saves.activeId);
    return meta === undefined ? null : meta.startedAt;
  }

  get archive(): Archive {
    return this.projection.archive;
  }

  get config(): MatchConfig {
    return this.projection.archive.config;
  }


  play(board: number, cell: number): void {
    if (this.room.locked || this.otherBranch) return;
    const reason = reasonFor(this.projection, board, cell);
    if (reason.kind !== 'ok') {
      if (this.room.guest && !this.room.canPause && (reason.kind === 'idle' || reason.kind === 'paused')) {
        params.notice(reason.kind === 'idle' ? '等待房主开始对局。' : '对局已暂停，等待房主继续。');
      } else params.notice(reason.message, reason.detail);
      return;
    }
    if (!this.room.controls(this.projection.current)) {
      params.notice(this.room.spectator ? '正在观战。' : '等待对方落子。');
      return;
    }
    void this.#act({ action: 'move', board, cell });
  }

  primary(): void {
    if (!this.canControl) return;
    const { kind } = this.primaryAction;
    if (kind === 'restart') {
      saves.flush();
      const run = () => {
        const swap = this.projection.alternateNext;
        void this.#act({ action: 'again' }).then(ok => {
          if (ok && !this.shared) params.notice(swap ? '已换边开局。' : '已重新开始。');
        });
      };
      if (!this.shared && !saves.writeError) return run();
      params.ask({
        title: '再来一局？',
        message: saves.writeError ? '本局未能保存，建议先取消并导出存档。'
          : this.projection.alternateNext
            ? '房主保留本局存档。新局沿用当前规则，双方自动换边。'
            : '房主保留本局存档。新局沿用当前规则和座位。',
        confirmLabel: '重新开始', run,
      });
      return;
    }
    const action = kind === 'pause' ? 'pause' : 'start';
    void this.#act({ action });
  }

  #decision(edit: HistoryCommand) {
    if (this.room.locked) return '正在同步房间，请稍候。';
    return historyDecision(this.room.view ?? this.liveArchive, this.room.id, edit);
  }

  #edit(edit: HistoryCommand, revision = this.room.view?.revision): void {
    if (this.room.view?.revision !== revision) return params.warn('棋局已变化，请重新选择。');
    const decision = this.#decision(edit);
    if (typeof decision === 'string') return params.warn(decision);
    void this.#act(edit).then(ok => {
      if (!ok || decision.voters.length) return;
      params.clearNoteBanner();
      if (edit.action === 'undo' && this.branchName === edit.branch && this.track.max === edit.to) {
        if (this.shared || this.otherBranch) this.setPosition(edit.to);
        if (!decision.live) params.notice(`分支 ${edit.branch} 已撤到第 ${edit.to} 步，实战不变。`);
      }
      if (this.shared && decision.live) return;
      if (edit.action === 'fork') params.notice(edit.trial
        ? `已进入推演分支 ${this.branchName}。可以替双方试走，退出时会删除这条分支。`
        : `已从第 ${edit.at} 步新建分支 ${this.branchName}。`);
    });
  }

  undo(): void {
    const plan = this.#undoPlan;
    if (!plan || !this.canUndo) return;
    const branch = this.branchName;
    const revision = this.room.view?.revision;
    const submit = (to: number) => this.#edit({ action: 'undo', branch, to }, revision);
    const run = () => submit(plan.to);
    if (!plan.confirm) return run();
    const { alt } = plan;
    params.ask({
      title: plan.confirmTitle,
      message: (this.shared || this.otherBranch ? `分支 ${branch} · ${this.otherBranch ? '实战不变' : this.room.opponent ? '同意后生效' : '当前对局'}\n` : '') + plan.confirmMessage,
      confirmLabel: this.shared && this.room.opponent && !this.otherBranch && !alt ? '申请撤销' : plan.confirmLabel,
      severity: plan.severity,
      alt: alt ? { label: alt.label, run: () => submit(alt.to) } : undefined,
      run,
    });
  }

  readonly #undoPlan = $derived(undoPlan(this.projection));
  readonly #undoDecision = $derived(this.#undoPlan
    ? this.#decision({ action: 'undo', branch: this.branchName, to: this.#undoPlan.to })
    : '没有可撤销的落子');
  readonly canUndo = $derived(typeof this.#undoDecision !== 'string');
  readonly undoLabel = $derived(this.#undoPlan?.label === '撤销到此处' ? '撤销到此处'
    : !this.otherBranch && this.room.opponent ? '申请悔棋' : '撤销上步');
  readonly undoTitle = $derived(typeof this.#undoDecision === 'string' ? this.#undoDecision
    : this.#undoPlan!.title + (this.#undoDecision.voters.length ? '，需相关成员同意' : this.otherBranch ? '，实战不变' : ''));

  get canSwap(): boolean {
    return this.seatsEditable && (!this.shared || (this.room.mayPropose && !this.room.seatAway && this.room.vacancy.length < 2)) &&
      !this.room.locked && !this.room.negotiating;
  }

  swapSeats(): void {
    if (!this.canSwap) return;
    void this.#act({ action: 'swap' }).then(ok => {
      if (ok && !this.shared) params.notice('已交换双方。');
    });
  }

  #view(name: string, step: number): void {
    const length = branchLength(this.liveArchive, name);
    if (!Number.isInteger(step) || step < 0 || step > length) return;
    this.#review = reviewAt(this.liveArchive, name, step);
    const session = this.#session;
    if (session && !this.#review.branch && step !== this.liveArchive.cursor) {
      this.#run(session.jumpTo(step));
    } else {
      const current = this.room.view?.game ?? session!.progress();
      this.#publish(current, true);
    }
  }

  setPosition(k: number): void {
    this.#view(this.branchName, k);
    this.#showNoteForStep(this.track.cursor);
  }

  #showNoteForStep(step: number): void {
    const row = prefs.options.showNoteBanner && step > 0 ? this.rows.find(item => item.step === step) : null;
    if (row?.note) params.noteBanner(this.branchName, row.step, row.player, row.note);
    else params.clearNoteBanner();
  }

  #showNoteForNewMove(previous: Archive, archive: Archive): void {
    if (archive.branch !== previous.branch) return;
    const length = branchLength(archive);
    if (length !== branchLength(previous) + 1 || archive.cursor !== length) return;
    this.#showNoteForStep(length);
  }

  get otherBranch(): boolean {
    return this.branchName !== this.liveArchive.branch;
  }

  get reviewing(): boolean {
    return this.otherBranch || this.track.cursor < this.track.max;
  }

  goLive(): void {
    if (this.otherBranch) this.viewBranch(this.liveArchive.branch);
    else this.setPosition(this.track.max);
  }

  viewBranch(name: string): void {
    if (name === this.branchName) return;
    this.clearBoardPreview();
    params.clearNoteBanner();
    this.#view(name, branchLength(this.liveArchive, name));
  }

  #fork(trial: boolean): HistoryCommand {
    return { action: 'fork', branch: this.branchName, at: this.track.cursor, trial };
  }

  readonly forkDecision = $derived(this.#decision(this.#fork(false)));

  newBranch(): void {
    this.#edit(this.#fork(false));
  }

  branchAction(action: 'switch' | 'delete', branch: string) {
    return this.#decision({ action, branch });
  }

  makeLive(branch: string): void {
    this.#edit({ action: 'switch', branch });
  }

  deleteBranch(branch: string): void {
    const edit = { action: 'delete', branch } as const;
    const decision = this.#decision(edit);
    if (typeof decision === 'string') return params.warn(decision);
    const removed = descendantsOf(this.archive, branch);
    if (!removed.length || branch === ROOT_BRANCH) return;
    const exit = branch === this.liveArchive.branch && this.liveTrial;
    const also = removed.length > 1 ? `将同时删除 ${removed.length - 1} 条子分支。` : '';
    const impact = decision.live && !exit ? `当前对局将切回父分支${this.shared ? '并暂停' : ''}。` : '';
    const revision = this.room.view?.revision;
    params.ask({
      title: exit ? `退出推演并删除分支 ${branch}？` : `删除分支 ${branch}？`,
      message: (exit ? '推演的落子和独有备注将被删除，原分支保留。' : also + impact + '删除后无法恢复。') +
        (decision.voters.length ? '需相关成员同意后生效。' : ''),
      confirmLabel: exit ? '退出推演' : '删除分支',
      severity: exit ? 'warning' : 'error',
      run: () => this.#edit(edit, revision),
    });
  }

  toggleSpeculation(): void {
    if (!this.canSpeculate) return;
    if (this.speculating) this.deleteBranch(this.branchName);
    else this.#edit(this.#fork(true));
  }

  readonly #trialDecision = $derived(this.notStarted ? '开局后可进入推演。'
    : this.#decision(this.speculating ? { action: 'delete', branch: this.branchName } : this.#fork(true)));
  readonly canSpeculate = $derived(typeof this.#trialDecision !== 'string');
  readonly speculateLabel = $derived(this.speculating ? '退出推演' : '进入推演');
  readonly speculateTitle = $derived(typeof this.#trialDecision === 'string' ? this.#trialDecision
    : this.speculating ? '退出后删除临时分支，保留原分支。'
    : this.shared ? '全员可见，房主和在座棋手都能替双方试走。' : '从当前这一步开始试走，其他分支不受影响。');

  seatLabel(player: SeatTarget, seat: Seat | string): string {
    const id = typeof seat === 'string' ? seat : seat.kind === 'human' ? 'human' : seat.aiId;
    if (typeof seat !== 'string' && seat.kind === 'ai' && seat.aiId === 'gnn') {
      const model = String(seat.settings['model'] ?? '');
      if (model) return modelEntry(this.modelsFor(player), model)?.name ?? this.modelName(model);
    }
    if (id === 'human') return this.shared && !this.reviewing && player !== 'hint' ? this.room.occupant(player)?.name ?? '人类 · 空位' : '人类';
    if (id === 'dual') return '混合决策';
    return this.rule.ais.find(ai => ai.id === id)?.name ?? 'AI';
  }

  setSeat(target: SeatTarget, seat: Seat): void {
    if (target !== 'hint' && !this.seatsEditable) {
      params.warn('请先退出推演或回到最新一步，再修改座位。');
      return;
    }
    if (this.seatAccess(target).disabled) return;
    const issue = seatIssue(seat, this.modelsFor(target));
    if (issue) return params.warn(issue + '。');
    if (target === 'hint') {
      if (seat.kind === 'ai') prefs.setHint(seat);
    } else {
      const holder = this.room.occupant(target);
      if (!holder) return void this.#act({ action: 'seat', player: target, seat });
      if (seat.kind !== 'ai') return;
      const who = holder.id === this.room.id ? '你' : `「${holder.name}」`;
      params.ask({
        player: target,
        title: `由 ${this.seatLabel(target, seat)} 接手这个座位？`,
        message: `${who}将转到观战席。对局会暂停，棋盘和棋谱保留。`,
        confirmLabel: '切换为 AI',
        run: () => void this.#act({ action: 'seat', player: target, seat, replace: holder.id }),
      });
    }
  }

  async setNote(step: number, text: string): Promise<boolean> {
    if (this.room.guest || !await this.#act({ action: 'note', branch: this.branchName, step, text })) return false;
    if (params.banner?.step === step) this.#showNoteForStep(step);
    return true;
  }

  resetBoard(): void {
    this.#resetBoardWith();
  }

  #resetBoardWith(next?: MatchConfig): void {
    if (this.shared) {
      const rules = next && { ruleId: next.ruleId, settings: next.settings };
      this.#replaceRoom({ action: 'reset', rules }, next
        ? `新局使用「${ruleName(next.settings)}」，座位保持不变。`
        : '新局沿用当前规则与座位。');
      return;
    }
    const message = resetAsk(this.projection, next);
    if (!message) return this.#clearBoard(true, next);
    params.ask({
      title: next ? '应用设置并重置棋盘？' : '重置棋盘？',
      message,
      confirmLabel: '保留存档并重置',
      alt: { label: '删除存档并重置', danger: true, run: () => this.#clearBoard(false, next) },
      run: () => this.#clearBoard(true, next),
    });
  }

  #replaceRoom(command: Extract<Command, { action: 'reset' | 'load' }>, description: string): void {
    if (!this.room.host || this.room.locked) return;
    saves.flush();
    const run = () => { void this.room.act(command); };
    const loading = command.action === 'load';
    if (!loading && this.notStarted) return run();
    const reminder = saves.writeError ? '当前对局未保存，请先取消并导出。'
      : this.notStarted ? '' : '当前对局会保留在你的存档中。';
    params.ask({
      title: loading ? '向房间载入存档副本？' : '重置房间棋盘？',
      message: `${description}\n房间号不变，成员无需重新加入。${reminder}`,
      confirmLabel: loading ? '载入副本' : '重置棋盘',
      run,
    });
  }

  #clearBoard(save: boolean, next?: MatchConfig): void {
    saves.flush();
    if (!save && saves.activeId && !saves.remove([saves.activeId])) return;
    params.closePanel();
    this.#build(next ?? this.config);
    if (save && saves.writeError) params.warn('原对局尚未保存，请在关闭页面前到「存档」中导出。');
    else params.notice(next ? '已应用新设置。棋盘已重置。' : '棋盘已重置。');
  }

  get hasMatch(): boolean {
    return this.status.phase !== 'preview' && this.status.phase !== 'stopped';
  }

  get notStarted(): boolean {
    return notStarted(this.projection.run);
  }

  syncIdleDraft(): void {
    if (this.shared || !this.notStarted) return;
    const { config } = prefs.draft;
    if (!config) return;
    if (!settingsEqual(config.settings, this.config.settings)) this.#build({ ...config, seats: this.config.seats });
  }

  #exportStamp(): number {
    return this.saveStamp ?? Date.now();
  }

  exportCurrentSave(): void {
    if (this.room.guest) return;
    saves.exportArchive(this.liveArchive, this.#exportStamp());
  }

  applyDraftAndReset(): void {
    const { config } = prefs.draft;
    if (!config) return;
    this.#resetBoardWith({ ...config, seats: this.config.seats });
  }

  loadSave(id: string): void {
    if (this.room.guest || saves.activeId === id) return;
    const result = saves.archiveOf(id);
    if (!result.ok) {
      params.error('这份存档无法读取。', result.error);
      return;
    }
    if (this.shared) {
      const archive = roomSave(result.archive);
      const local = archive.archive.config.seats !== result.archive.config.seats;
      this.#replaceRoom({ action: 'load', archive },
        `将载入「${ruleName(result.archive.config.settings)}」第 ${activeOf(result.archive)} 步并暂停。已入座的玩家保留座位，其余位置沿用存档设置。${local ? '本地模型座位改为人类。' : ''}所有成员都能查看全部分支和备注。原存档不变。`);
      return;
    }
    prefs.useConfig(result.archive.config.settings);
    this.#build(result.archive.config, result.archive, id);
    params.closePanel();

    const moves = activeOf(result.archive);
    const name = ruleName(result.archive.config.settings);
    params.notice(`已载入「${name}」，共 ${moves} 步。对局已暂停，继续落子会更新这份存档。`);
  }

  deleteSelected(ids: readonly string[]): void {
    if (this.room.guest || (this.shared && saves.activeId && ids.includes(saves.activeId))) return;
    const n = ids.length;
    if (n === 0) return;
    const withCurrent = saves.activeId !== null && ids.includes(saves.activeId);

    params.ask({
      title: withCurrent ? `删除 ${n} 份存档并重置棋盘？` : `删除 ${n} 份存档？`,
      message: withCurrent
        ? `所选存档包含当前对局。删除后棋盘会重置，存档无法恢复。`
        : '所选存档将永久删除，无法恢复。',
      confirmLabel: withCurrent ? '删除并重置' : `删除 ${n} 份`,
      severity: 'error',
      run: () => {
        saves.flush();
        const reset = saves.activeId !== null && ids.includes(saves.activeId);
        if (!saves.remove(ids)) return;
        if (reset) {
          this.#build(this.config);
          params.notice(`已删除 ${n} 份存档。棋盘已重置。`);
          return;
        }
        params.notice(`已删除 ${n} 份存档。`);
      },
    });
  }

  exportLog(): void {
    const name = suggestedFileName(this.rule.meta.id, this.#exportStamp(), 'txt');
    downloadText(name, logText(this.projection));

    params.notice(`已导出${this.speculating ? '推演' : ''}棋谱「${name}」。`);
  }

  async applyOptions(changes: Settings): Promise<boolean> {
    const view = this.room.view;
    const current = view?.options ?? this.#home!.options;
    if (Object.keys(changes).some(key => key in current)) {
      const options = roomOptions({ ...current, ...changes });
      if (this.room.guest || !await this.#act({ action: 'options', options })) return false;
    }
    const previous = prefs.options;
    prefs.setAppSettings(changes);
    if (changes['showNoteBanner'] === false) params.clearNoteBanner();
    if (previous.showSpecWinRate !== prefs.options.showSpecWinRate ||
        JSON.stringify(previous.winRateBudget) !== JSON.stringify(prefs.options.winRateBudget)) this.#model.updateOptions();
    return true;
  }

  get alive(): boolean {
    return this.#session !== null || this.shared;
  }

  dispose(): void {
    this.#model.dispose();
    this.room.dispose();
    this.#detachSession();
    saves.flush();
  }

  revive(): void {
    if (this.alive) return;
    this.#boot();
  }

  #build(config: MatchConfig, restore: Archive | null = null, activeId?: string | null): void {
    if (this.#home && activeId === undefined) {
      this.#home.replace(config, restore ?? undefined);
      return;
    }
    const home = new PrivateRoom(config, roomOptions(prefs.appSettings), createAIHost, previous => {
      if (previous) this.#refresh(previous);
      else this.#prepare();
    }, restore ?? undefined);
    this.#detachSession();
    this.#home = home;
    this.#prepare(activeId);
  }

  #prepare(activeId?: string | null): void {
    if (params.aiEditor !== null) params.closePanel();
    const config = this.#session!.state.archive.config;
    this.#model.reset(config);
    if (activeId !== undefined && activeId !== null) {
      if (saves.activeId !== activeId) saves.activate(activeId);
    } else {
      saves.beginRow();
    }

    this.clearBoardPreview();
    params.clearNoteBanner();
    this.#refresh();
    if (this.catalog !== models) this.#home!.session.setModels(modelsFor(config.settings, this.catalog));
  }

  #refresh(previous?: Archive): void {
    const session = this.#session;
    if (!session) return;
    const current = session.progress();
    this.#review = previous ? followReview(this.#review, previous, current.archive) : LIVE_VIEW;
    this.#publish(current, !previous);
    saves.keepActive(session.frozenArchive(), session.rule, !notStarted(current.run));
  }

  #publish(current: SessionProgress, reset: boolean): void {
    const frame = tableFrame(current, this.#review.cursor, this.#review.branch);
    const previous = reset ? null : this.#model.frame?.base.archive;
    const archive = frame.base.archive;
    const tip = params.banner;
    if (tip?.step && (!prefs.options.showNoteBanner || tip.branch !== archive.branch || tip.step > activeOf(archive))) {
      params.clearNoteBanner();
    }
    this.#model.publish(frame, this.shared ? this.#receivedAt : Date.now());
    if (previous) this.#showNoteForNewMove(previous, archive);
  }

  #run(result: ActionResult): void {
    if (!result.ok) {
      params.error(result.error ?? '这一步无法执行。');
      return;
    }
    if (result.notice !== undefined) params.notice(result.notice);
  }
}

export const game = new Game();
