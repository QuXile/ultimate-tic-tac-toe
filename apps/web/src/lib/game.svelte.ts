import type { WinRateView } from './decide/rate';
import {
  ANY_OPENING, EVALUATIONS,
  gameRule, ruleName,
  ROOT_BRANCH,
  activeOf,
  branchLength, branchMoves,
  descendantsOf,
  isTrial,
  matchConfig,
  roomOptions,
  saveArchive,
  validateConfig,
  type ActionResult,
  type Archive,
  type MatchConfig,
  type Player,
  type Seat,
  type Seats,
  type SessionProgress,
  type Settings,
} from '@uttt/core';

import { downloadText, exportName } from './download';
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
import { params } from './params.svelte';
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
  readonly #model: TableModel = new TableModel(
    player => !this.room.locked && (this.reviewing ? typeof this.forkDecision !== 'string'
      : this.aiTurn ? this.room.canSubstitute
      : this.room.controls(player) && (this.projection.run === 'playing' || this.canControl)),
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
        if (!this.room.ratesAllowed) {
          params.forgetDetail('fairness');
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
    return !this.aiBlock && !this.room.locked && !this.room.awaitingSubstitute &&
      (!this.room.waiting || this.room.trial) && (!this.room.guest || this.room.canPause);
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

  readonly analysisModels = $derived(modelsFor(this.config.settings, this.catalog));
  readonly fairnessConfig = $derived(this.room.guest || params.inspectRules ? this.config : prefs.draft.config);
  readonly fairnessModels = $derived(this.fairnessConfig
    ? modelsFor(this.fairnessConfig.settings, this.catalog) : this.analysisModels);
  readonly heatmapConfig = $derived.by(() => {
    const live = this.room.guest || params.inspectRules;
    const settings = live ? this.config.settings : prefs.settings;
    return validateConfig(this.rule, { ...settings, ...ANY_OPENING },
      live ? this.config.seats : prefs.seats).config;
  });
  readonly heatmapModels = $derived(this.heatmapConfig
    ? modelsFor(this.heatmapConfig.settings, this.catalog) : this.analysisModels);
  readonly seatModels = $derived(this.room.view?.models ?? this.analysisModels);
  readonly hostingSeats = $derived(roomSeats(this.config.seats));

  modelName(id: string) {
    if (id === 'auto') return '暂无匹配模型';
    return this.catalog.find(m => m.id === id)?.name ?? (isLocalModel(id) ? '本地模型 · ' + id.slice(6, 14) : id);
  }

  modelUse(id: string) {
    const uses = (s: Seat) => s.kind === 'ai' && s.aiId === 'gnn' && s.settings['model'] === id;
    if (this.#home?.session.state.archive.config.seats.some(uses) || this.config.seats.some(uses)) return '私人对战棋手';
    if (prefs.rating['engine'] === 'gnn' && prefs.rating['gnn'] === id) return '局面分析';
    const raw = prefs.appSettings;
    for (const [key, label] of [['fairness', '公平性'], ['heatmap', '首步热力图']] as const) {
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
    } catch {
      this.libraryError = '无法读取本地模型。请允许浏览器保存本站数据。';
    }
  }

  readonly aiTurn = $derived(!this.reviewing && !this.speculating &&
    this.config.seats[this.projection.current].kind === 'ai');

  readonly hintUnavailable = $derived.by(() => {
    const { room, projection: snap } = this;
    const restriction = room.hintBlock(this.aiTurn);
    if (restriction) return restriction;
    if (snap.error) return '对局中断，暂时无法查看建议';
    if (this.notStarted) return '开始对局后可查看建议';
    if (snap.displayOutcome) return '当前局面已结束';
    if (this.shared) {
      if (this.reviewing) return '联机回看时无法查看建议';
      if (!room.trial && room.vacancy.length) return '等待双方入座';
      if (room.seatAway) return '等待棋手重连';
      if (this.aiTurn) {
        if (!room.canSubstitute) return room.negotiating ? '请先处理已有的对局请求' : '只有可代下的棋手能查看 AI 回合建议';
      } else if (!room.controls(snap.current)) return '轮到你落子时可查看建议';
    }
    return null;
  });

  get seatAccess() {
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
  get previewStep() { return this.#model.previewStep; }
  get previewBoard() { return this.#model.previewBoard; }
  get dragStep() { return this.#model.dragStep; }
  set dragStep(step: number | null) { this.#model.dragStep = step; }
  hoverStep(step: number | null): void { this.#model.hoverStep(step); }
  previewMatch(step: number | null): void { this.#model.locatorStep = step; }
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


  readonly clock = $derived(clockView(this.snap));
  get live(): SessionProgress { return this.#model.frame!.live; }
  get liveArchive(): Archive { return this.live.archive; }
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
    if (params.analyzing || this.room.locked || this.previewStep !== null || params.confirm) return;
    const reason = reasonFor(this.projection, board, cell);
    if (reason.kind !== 'ok') return params.notice(reason.message, reason.detail);
    const player = this.projection.current;
    if (this.reviewing) return this.#askForkMove(player, board, cell);
    if (this.aiTurn) {
      if (!this.room.canSubstitute) {
        params.notice(this.room.negotiating ? '请先处理已有的对局请求。' :
          this.room.waiting ? '请等待棋手入座或重连。' : '只有房主和有暂停权限的在座棋手能替 AI 落子。');
        return;
      }
      void this.#askSubstitute(player, board, cell);
      return;
    }
    if (!this.room.controls(player)) {
      params.notice(this.room.spectator ? '正在观战。' : '等待对方落子。');
      return;
    }
    const from = this.projection.run;
    if (from === 'playing') return void this.#act({ action: 'move', board, cell });
    const first = from === 'idle';
    if (!this.canControl) return params.notice(this.aiBlock?.message || (this.room.waiting
      ? '请等待棋手入座或重连。' : first ? '请等待房主开始对局。' : '请等待房主继续对局。'));
    const label = first ? '开始并落子' : '继续并落子';
    const before = this.turnKey;
    params.ask({
      player, title: first ? '开始对局并落子？' : '继续对局并落子？', severity: 'notice',
      message: `第 ${this.track.cursor + 1} 步 · 第 ${board + 1} 宫第 ${cell + 1} 格`,
      confirmLabel: label, run: () => {
        if (this.projection.run !== from || this.reviewing || !this.canControl ||
            !this.room.controls(player) || before !== this.turnKey) return params.warn('棋局已变化，请重新选择。');
        void this.#act({ action: 'move', board, cell, from });
      },
    });
  }

  #askForkMove(player: Player, board: number, cell: number) {
    const { branch, cursor: at } = this.archive;
    const edit = { action: 'forkMove', branch, at, board, cell } as const;
    const decision = this.#decision(edit);
    if (typeof decision === 'string') return params.notice(decision);
    const before = this.turnKey;
    const vote = decision.voters.length > 0;
    params.ask({
      player, title: '新建分支并落子？', severity: 'notice',
      message: `分支 ${branch} · 第 ${at + 1} 步 · 第 ${board + 1} 宫第 ${cell + 1} 格\n` +
        '保留原分支，在新分支记为人类落子，之后保持暂停。' + (vote ? '须经相关棋手同意。' : ''),
      confirmLabel: vote ? '申请分支落子' : '新建分支并落子', run: () => {
        if (!this.reviewing || before !== this.turnKey) return params.warn('棋局已变化，请重新选择。');
        this.#edit(edit);
      },
    });
  }

  askTrialMove(step: number, id: number, onEntered: () => void): void {
    const branch = this.branchName, cells = this.projection.grid.cells;
    const board = Math.floor(id / cells), cell = id % cells;
    const edit = { action: 'trialMove', branch, at: step - 1, board, cell } as const;
    const decision = this.#decision(edit);
    if (typeof decision === 'string') return params.warn(decision);
    const before = this.turnKey, revision = this.room.view?.revision, save = saves.activeId;
    const line = branchMoves(this.archive).slice(0, step);
    const vote = decision.voters.length > 0;
    params.ask({
      player: this.rows[step - 1]!.player, title: '试走这一步？', severity: 'notice',
      message: `分支 ${branch} · 第 ${step} 步改走第 ${board + 1} 宫第 ${cell + 1} 格。\n` +
        '在临时分支继续试走，退出推演时删除，原棋谱保留。' +
        (this.shared ? '推演全员可见。' : '') + (vote ? '须经相关成员同意。' : ''),
      confirmLabel: vote ? '申请推演' : '进入推演', run: () => {
        const moves = branchMoves(this.archive);
        if (before !== this.turnKey || save !== saves.activeId || revision !== this.room.view?.revision ||
            line.some((move, i) => moves[i] !== move) || !this.canSpeculate || this.liveTrial)
          return params.warn('棋局已变化，请重新选择。');
        void this.#act(edit).then(ok => {
          if (!ok) return;
          params.clearNoteBanner();
          params.closePanel();
          if (!this.shared && this.liveTrial) onEntered();
        });
      },
    });
  }

  // 暂停期间 AI 完成思考会更新房间版本，但不会改变落点所对应的局面。
  get turnKey() {
    const { view } = this.room;
    const { branch, cursor } = this.archive;
    return JSON.stringify([view?.code, view?.round, view?.places, this.liveArchive.branch, branchLength(this.liveArchive),
      branch, branchMoves(this.archive).slice(0, cursor), this.config.seats[this.projection.current]]);
  }

  async #askSubstitute(player: Player, board: number, cell: number) {
    const before = this.turnKey;
    if (this.projection.run === 'playing' && !await this.#act({ action: 'pause' })) return;
    const valid = () => this.projection.run === 'paused' && !this.reviewing && this.room.canSubstitute && before === this.turnKey;
    if (!valid()) return params.warn('棋局已变化，请重新选择。');
    const proposed = this.room.opponent;
    const submit = async (fork: boolean) => {
      if (!valid()) return params.warn('棋局已变化，请重新选择。');
      if (!await this.#act({ action: 'substitute', board, cell, fork })) return;
      params.notice(proposed ? '已申请代下，等待同意。' :
        (fork ? '已新建分支并落子。' : '已代下。') + (this.projection.outcome ? '本局已结束。' : '点击「继续」恢复对局。'));
    };
    params.ask({
      player, title: '替 AI 落一子？', severity: 'notice',
      message: `第 ${this.track.cursor + 1} 步 · 第 ${board + 1} 宫第 ${cell + 1} 格\n仅此步记为人类，之后仍由 AI 执子。\n` +
        (proposed ? '须经对方同意。' : '') + '确认或取消后，对局都不会自动继续。',
      confirmLabel: '直接落子', run: () => void submit(false),
      alt: this.room.guest && !this.room.view?.options.allowBranches ? undefined :
        { label: '新建分支后落子', run: () => void submit(true) },
    });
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
      if (edit.action === 'forkMove') params.notice(`已在新分支 ${this.branchName} 落子，原分支不变。`);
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
    this.clearBoardPreview();
    this.#review = reviewAt(this.liveArchive, name, step);
    const session = this.#session;
    if (session && !this.#review.branch && step !== this.liveArchive.cursor) {
      this.#run(session.jumpTo(step));
    } else {
      const current = this.room.view?.game ?? session!.progress();
      this.#publish(current, true);
    }
  }

  #reselected = $state(0);
  get reselected() { return this.#reselected; }

  setPosition(k: number): void {
    // 再点当前手是确认实着。只清除临时预览和候选对照，无需重建棋局投影或重排分析。
    if (k === this.track.cursor) {
      this.clearBoardPreview();
      this.#reselected++;
    } else this.#view(this.branchName, k);
    this.#showNoteForStep(this.track.cursor);
  }

  #showNoteForStep(step: number): void {
    const row = prefs.options.showNoteBanner && step > 0 ? this.rows[step - 1] : null;
    if (row?.note) params.noteBanner(this.branchName, row.step, row.player, row.note);
    else if (params.banner?.step) params.dismiss();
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

  get liveLabel(): string {
    if (!this.otherBranch) return '回到最新一步';
    return this.liveTrial ? '回到推演末尾' : '回到实战末尾';
  }

  goLive(): void {
    if (this.otherBranch) this.viewBranch(this.liveArchive.branch);
    else this.setPosition(this.track.max);
  }

  viewBranch(name: string, step = branchLength(this.liveArchive, name)): void {
    if (name === this.branchName) return;
    this.#view(name, step);
    this.#showNoteForStep(this.track.cursor);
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

  seatLabel(player: Player, seat: Seat | string): string {
    const id = typeof seat === 'string' ? seat : seat.kind === 'human' ? 'human' : seat.aiId;
    if (typeof seat !== 'string' && seat.kind === 'ai' && seat.aiId === 'gnn') {
      const model = String(seat.settings['model'] ?? '');
      if (model) return modelEntry(this.seatModels, model)?.name ?? this.modelName(model);
    }
    if (id === 'human') return this.shared && !this.reviewing ? this.room.occupant(player)?.name ?? '人类 · 空位' : '人类';
    if (id === 'dual') return '混合决策';
    return this.rule.ais.find(ai => ai.id === id)?.name ?? 'AI';
  }

  setSeat(target: Player, seat: Seat, onApplied?: () => void): void | Promise<boolean> {
    if (!this.seatsEditable) {
      params.warn('请先退出推演或回到最新一步，再修改座位。');
      return;
    }
    if (this.seatAccess.disabled) return;
    const issue = seatIssue(seat, this.seatModels);
    if (issue) return params.warn(issue + '。');
    const apply = async (replace?: number) => {
      const ok = await this.#act({ action: 'seat', player: target, seat, ...(replace === undefined ? {} : { replace }) });
      if (ok) onApplied?.();
      return ok;
    };
    const holder = this.room.occupant(target);
    if (!holder) return apply();
    if (seat.kind !== 'ai') return;
    const who = holder.id === this.room.id ? '你' : `「${holder.name}」`;
    params.ask({
      player: target,
      title: `由 ${this.seatLabel(target, seat)} 接手这个座位？`,
      message: `${who}将转到观战席。对局会暂停，棋盘和棋谱保留。`,
      confirmLabel: '切换为 AI',
      run: () => void apply(holder.id),
    });
  }

  async setNote(step: number, text: string): Promise<boolean> {
    return !this.room.guest && this.#act({ action: 'note', branch: this.branchName, step, text });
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

  exportCurrentSave(): void {
    if (this.room.guest) return;
    saves.exportArchive(this.liveArchive, this.saveStamp ?? Date.now());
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
    const status = this.live.outcome ? '对局已结束，可回看棋谱。' : '对局已暂停，继续落子会更新这份存档。';
    params.notice(`已载入「${name}」，共 ${moves} 步。${status}`);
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

  exportLog(rates: readonly WinRateView[], grades?: readonly (string | undefined)[]): void {
    const name = exportName('moves', this.saveStamp, this.branchName);
    downloadText(name, logText(this.projection, rates, grades));

    params.notice(`已导出${this.speculating ? '推演' : ''}棋谱「${name}」。`);
  }

  async applyOptions(changes: Settings): Promise<boolean> {
    const view = this.room.view;
    const current = view?.options ?? this.#home!.options;
    if (Object.keys(changes).some(key => key in current)) {
      const options = roomOptions({ ...current, ...changes });
      if (this.room.guest || !await this.#act({ action: 'options', options })) return false;
    }
    prefs.setAppSettings(changes);
    if (changes['showNoteBanner'] === false) params.clearNoteBanner();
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
    this.#model.publish(frame, this.shared ? this.#receivedAt : Date.now());
    if (params.banner?.step || params.reading?.step) params.syncNotes(archive.branch, this.rows);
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
