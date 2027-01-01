import {
  branchEndPosition, isTrial, previewPosition, sameArchiveContent, type AIHost, type Player,
} from '@uttt/core';
import { checkedConfig, checkedOptions, checkedSeat, importGame, RoomError } from './handoff';
import { Members } from './members';
import { Conversation } from './conversation';
import { PrivateRoom, type MatchChange } from './match';
import {
  HOST, REQUEST_MS, emptyPlaces, gameVoters, guestMayPause, historyDecision, hostPlace, positionOf, proposalIssue, type Command,
  type GameCommand, type HistoryCommand,
  type Places, type Proposal, type RequestKind, type RoomView, type Setup, type Ticket,
} from './protocol';

export class Room {
  readonly #members: Members;
  readonly talk = new Conversation(
    () => this.#match.options,
    id => ({ name: this.#members.get(id).name, player: positionOf(this.#places, id) }),
  );
  #places: Places = [null, null];
  readonly #match: PrivateRoom;
  #requests: Proposal[] = [];
  #serial = 0;
  get #session() { return this.#match.session; }
  #version = 1;
  #revision = 1;
  #contentVersion = 1;
  #closed = false;
  readonly #waiting = new Set<() => void>();

  constructor(
    readonly code: string,
    setup: Setup,
    createHost: (ruleId: string) => AIHost,
    name = '',
  ) {
    this.#members = new Members(code, name);
    const options = checkedOptions(setup.options);
    const archive = importGame(setup.archive, setup.started, setup.keepAI, this.#places);
    const seat = hostPlace(setup.archive.archive.config.seats, setup.keepAI);
    if (seat !== null) this.#places = seat === 0 ? [HOST, null] : [null, HOST];
    this.#match = new PrivateRoom(archive.config, options, createHost, change => this.#onMatch(change), archive, setup.started);
  }

  #onMatch(change: MatchChange): void {
    const current = this.#session.state.archive;
    if (change.kind === 'round') {
      this.#requests = [];
      if (change.alternate) this.#places = [this.#places[1], this.#places[0]];
      this.#contentVersion++;
    } else {
      const { previous } = change;
      if (!sameArchiveContent(previous, current)) this.#contentVersion++;
      if (current.branch !== previous.branch || current.levels !== previous.levels || current.config !== previous.config) {
        this.#requests = this.#requests.filter(r => r.action === 'sit' &&
          !(isTrial(current) && current.config.seats[r.player].kind === 'ai'));
      }
    }
    this.#changed(true);
  }

  #play(command: GameCommand): void {
    const result = this.#match.act(command);
    if (!result.ok) throw new RoomError(result.error);
  }

  // 观众进出只刷新成员列表，不让已发送的落子失效，也不重复传整份棋谱。
  #changed(game = false): void {
    this.#version++;
    if (game) this.#revision++;
    for (const wake of this.#waiting) wake();
  }

  owner(): Ticket {
    return { code: this.code, id: HOST, token: this.#members.get(HOST).token };
  }

  join(name = ''): Ticket {
    if (this.#closed) throw new RoomError('房间已关闭。');
    const ticket = this.#members.add(name);
    this.#changed();
    return ticket;
  }

  identify(token: string): number {
    if (this.#closed) throw new RoomError('房间已关闭。');
    return this.#members.identify(token);
  }

  view(): RoomView {
    const game = this.#session.progress();
    return {
      code: this.code, version: this.#version, revision: this.#revision, contentVersion: this.#contentVersion, round: this.#match.round,
      open: this.#members.open, members: this.#members.list, places: this.#places,
      options: this.#match.options, models: this.#match.models,
      requests: this.#requests, game,
    };
  }

  async wait(version: number, signal: AbortSignal, id: number, contentVersion?: number): Promise<boolean> {
    const member = this.#members.get(id);
    if (member.watches >= 3) throw new RoomError('已在其他窗口加入该房间。');
    member.watches++;
    if (member.away) {
      member.away = false;
      this.#changed();
    }
    const stale = () => this.#version !== version || (contentVersion !== undefined && contentVersion !== this.#contentVersion);
    if (!stale() && !signal.aborted) {
      await new Promise<void>(resolve => {
        const wake = (): void => {
          this.#waiting.delete(wake);
          signal.removeEventListener('abort', wake);
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(wake, 12000);
        this.#waiting.add(wake);
        signal.addEventListener('abort', wake);
      });
    }
    member.watches--;
    member.seen = Date.now();
    return stale();
  }

  afterWait(token: string): RoomView {
    if (this.#closed) throw new RoomError('房主已结束共享。');
    this.#members.identify(token);
    return this.view();
  }

  expire(now: number): boolean {
    if (!this.#closed) this.#members.check(now, id => this.#disconnect(id, false), id => this.leave(id));
    if (this.#requests.some(r => r.expires <= now)) {
      this.#requests = this.#requests.filter(r => r.expires > now);
      this.#changed();
    }
    return this.#closed;
  }

  #disconnect(id: number, remove: boolean): void {
    if (remove && id === HOST) this.talk.close();
    else this.talk.remove(id, remove ? 4003 : 4002);
    const seated = this.#places.includes(id);
    if (id === HOST || seated) this.#session.pause();
    this.#requests = this.#requests.filter(r => id !== HOST && r.from !== id && !r.voters.includes(id));
    if (remove) {
      if (id === HOST) {
        this.#closed = true;
        this.#session.dispose();
      } else {
        if (seated) this.#moveTo(id, null);
        this.#members.remove(id);
      }
    }
    this.#changed();
  }

  leave(id: number): void {
    if (!this.#closed) this.#disconnect(id, true);
  }

  #requireReady(): void {
    if (emptyPlaces(this.#session.state.archive.config.seats, this.#places).length) {
      throw new RoomError('请等待玩家入座，或由房主将空位设为 AI。');
    }
    if (this.#places.some(id => id !== null && this.#members.get(id).away)) {
      throw new RoomError('棋手正在重连。');
    }
  }

  act(id: number, revision: number, command: Command): void {
    if (this.#closed) throw new RoomError('房间已关闭。');
    const member = this.#members.get(id);
    if (member.away || this.#members.get(HOST).away) throw new RoomError('正在等待重连。');
    if (revision !== this.#revision && !['rename', 'gate', 'kick', 'reply'].includes(command.action)) {
      throw new RoomError('棋局或座位已变化，请重新操作。');
    }
    const game = this.#session;
    const seated = this.#places.includes(id);
    switch (command.action) {
      case 'rename':
        this.#members.rename(id, command.name);
        return this.#changed();
      case 'sit': return this.#sit(id, command.member, command.player);
      case 'stand':
        this.#members.get(command.member);
        if (id !== HOST && command.member !== id) throw new RoomError('只能操作自己的座位。');
        if (!this.#places.includes(command.member)) throw new RoomError('该成员已不在座位上。');
        return this.#moveTo(command.member, null);
      case 'reply': return this.#reply(id, command.id, command.accept);
      case 'move': return this.#move(id, command);
      case 'undo':
      case 'fork':
      case 'forkMove':
      case 'trialMove':
      case 'switch':
      case 'delete':
        return this.#propose(id, command);
      case 'swap':
      case 'substitute': {
        const issue = proposalIssue(this.view(), id, command.action, command.action === 'substitute' && command.fork);
        if (issue) throw new RoomError(issue);
        const voters = gameVoters(this.#places, id);
        if (command.action === 'swap') return this.#ask(id, { action: 'swap' }, voters);
        const { board, cell, fork } = command;
        const snap = game.snapshot();
        if (snap.run !== 'paused' || snap.outcome || snap.archive.config.seats[snap.current].kind !== 'ai' ||
            !snap.legal.some(m => m.board === board && m.cell === cell)) throw new RoomError('当前无法替 AI 在此落子。');
        return this.#ask(id, { action: 'substitute', board, cell, fork }, voters);
      }
      case 'pause':
      case 'start':
        if (id !== HOST && (!seated || !guestMayPause(this.#match.options, game.progress()))) throw new RoomError('仅房主可操作。');
        if (command.action === 'start' && !isTrial(game.state.archive)) {
          if (this.#requests.some(r => r.action === 'substitute')) throw new RoomError('请先处理代下请求。');
          this.#requireReady();
        }
        return this.#play(command);
    }
    if (id !== HOST) throw new RoomError('仅房主可操作。');
    const { config } = game.state.archive;
    switch (command.action) {
      case 'gate':
        if (typeof command.open !== 'boolean') throw new RoomError('无法更改房间的加入方式。');
        this.#members.open = command.open;
        return this.#changed();
      case 'kick':
        if (command.member === HOST || typeof command.close !== 'boolean') throw new RoomError('不能移出房主。');
        this.#members.get(command.member);
        if (command.close) this.#members.open = false;
        return this.leave(command.member);
      case 'seat': {
        const { player } = command;
        if (player !== 0 && player !== 1) throw new RoomError('请选择座位。');
        const holder = this.#places[player];
        const seat = checkedSeat(game.rule, command.seat);
        if ((command.replace ?? null) !== holder || (holder !== null && seat.kind !== 'ai')) {
          throw new RoomError('座位已变化，请重新选择。');
        }
        this.#play({ ...command, seat });
        if (holder !== null) return this.#moveTo(holder, null);
        this.#requests = this.#requests.filter(r => r.action === 'sit' && r.player !== player);
        return;
      }
      case 'note':
        if (typeof command.branch !== 'string' || typeof command.text !== 'string' || !Number.isInteger(command.step)) {
          throw new RoomError('无法保存这一步的备注。');
        }
        return this.#play(command);
      case 'options': {
        const next = checkedOptions(command.options);
        const prior = this.#match.options;
        this.#requests = this.#requests.filter(r => {
          if (r.action === 'sit') return prior.approveSeats === next.approveSeats;
          if (r.action === 'undo') return next.allowUndo || isTrial(game.state.archive);
          if (r.action === 'substitute') return r.from === HOST || next.guestPause && (!r.fork || next.allowBranches);
          return r.from === HOST || next.allowBranches ||
            (r.action !== 'fork' && r.action !== 'forkMove' && r.action !== 'trialMove' && r.action !== 'switch');
        });
        const before = this.#version;
        this.#play({ action: 'options', options: next });
        if (prior.allowVoice && !next.allowVoice) this.talk.silence();
        if (this.#version === before) this.#changed();
        return;
      }
      case 'reset': {
        const { rules } = command;
        return this.#match.replace(rules ? checkedConfig(rules.ruleId, rules.settings, config.seats) : config);
      }
      case 'load': {
        const saved = importGame(command.archive, true, true, this.#places);
        return this.#match.replace(saved.config, saved);
      }
      case 'again': {
        this.#requireReady();
        return this.#play(command);
      }
      default: throw new RoomError('操作无效。');
    }
  }

  #move(id: number, command: Extract<GameCommand, { action: 'move' }>): void {
    const game = this.#session;
    const { board, cell, from } = command;
    const { run, archive, error } = game.state;
    if (run !== (from ?? 'playing') || error) throw new RoomError('此处不能落子。');
    if (from && id !== HOST && !guestMayPause(this.#match.options, game.progress())) throw new RoomError('仅房主可操作。');
    if (game.progress().outcome) throw new RoomError('本局已结束。');
    if (isTrial(archive)) {
      if (id !== HOST && !this.#places.includes(id)) throw new RoomError('观战时只能查看推演。');
    } else {
      if (from) this.#requireReady();
      const mover = game.rule.current(branchEndPosition(game.rule, archive, game.grid));
      if (this.#places[mover] !== id || archive.config.seats[mover].kind !== 'human') {
        throw new RoomError('请在自己的回合落子。');
      }
    }
    if (!Number.isInteger(board) || !Number.isInteger(cell)) throw new RoomError('此处不能落子。');
    this.#play(command);
  }

  #moveTo(id: number, to: Player | null): void {
    const old = this.#places;
    const from = positionOf(old, id);
    const next: [number | null, number | null] = [...old];
    if (from !== null) next[from] = null;
    if (to !== null) {
      next[to] = id;
      if (this.#session.state.archive.config.seats[to].kind === 'ai') {
        this.#play({ action: 'seat', player: to, seat: { kind: 'human' } });
      }
    }
    this.#session.pause();
    this.#places = next;
    this.#requests = this.#requests.filter(r => r.action === 'sit' && old[r.player] === next[r.player] &&
      positionOf(old, r.member) === positionOf(next, r.member));
    this.#changed(true);
  }

  #sit(from: number, member: number, player: Player): void {
    if (player !== 0 && player !== 1) throw new RoomError('请选择座位。');
    const ai = this.#session.state.archive.config.seats[player].kind === 'ai';
    if (ai && isTrial(this.#session.state.archive)) throw new RoomError('请先退出推演，再接替 AI。');
    const holder = this.#places[player];
    if (holder === member) throw new RoomError('已在该座位。');
    if (from !== member && from !== HOST && from !== holder) throw new RoomError('你只能申请入座或让出自己的座位。');
    if (this.#members.get(member).away) throw new RoomError('该成员正在重连。');
    if (this.#places.includes(member) && (ai || holder !== null || member !== from)) {
      throw new RoomError('已入座的棋手可点击「交换双方」换边。');
    }
    const voters = new Set([member]);
    if (holder !== null) voters.add(holder);
    if (ai || this.#match.options.approveSeats) voters.add(HOST);
    voters.delete(from);
    this.#ask(from, { action: 'sit', player, member }, [...voters]);
  }

  #propose(from: number, edit: HistoryCommand): void {
    const decision = historyDecision(this.view(), from, edit);
    if (typeof decision === 'string') throw new RoomError(decision);
    if (!decision.live) return this.#play(edit);
    const { action, branch } = edit;
    if (action === 'forkMove' || action === 'trialMove') {
      const { at, board, cell } = edit;
      const game = this.#session;
      const preview = previewPosition(game.rule, { ...game.state.archive, branch }, at);
      if (preview.outcome || !preview.legal.some(m => m.board === board && m.cell === cell))
        throw new RoomError('这一步不能落在这里。');
      return this.#ask(from, { action, branch, at, board, cell }, decision.voters);
    }
    const request = action === 'fork' ? { action, branch, at: edit.at, trial: edit.trial } as const
      : action === 'undo' ? { action, branch, to: edit.to } as const : { action, branch };
    this.#ask(from, request, decision.voters);
  }

  #ask(from: number, request: RequestKind, voters: number[]): void {
    if (!voters.length) return this.#perform(request);
    if (voters.some(id => this.#members.get(id).away)) throw new RoomError('对方正在重连。');
    if (request.action === 'sit' && this.#requests.some(r => r.action === 'sit' && r.from === from)) {
      throw new RoomError('已有入座请求，请先撤回或等待答复。');
    }
    this.#requests = [...this.#requests, {
      ...request, id: ++this.#serial, from, voters, approved: [], expires: Date.now() + REQUEST_MS,
    }];
    this.#changed();
  }

  #reply(id: number, requestId: number, accept: boolean): void {
    const request = this.#requests.find(r => r.id === requestId);
    if (!request || request.expires <= Date.now()) throw new RoomError('请求已失效。');
    if (typeof accept !== 'boolean' || !(request.voters.includes(id) || (!accept && request.from === id))) {
      throw new RoomError('只有相关成员能处理这项请求。');
    }
    if (accept && request.approved.includes(id)) return;
    if (accept && request.approved.length + 1 < request.voters.length) {
      this.#requests = this.#requests.map(r => r === request ? { ...r, approved: [...r.approved, id] } : r);
    } else {
      this.#requests = this.#requests.filter(r => r !== request);
      if (accept) return this.#perform(request);
    }
    this.#changed();
  }

  #perform(request: RequestKind): void {
    if (request.action === 'sit') return this.#moveTo(request.member, request.player);
    this.#play(request);
    if (request.action === 'swap') {
      this.#places = [this.#places[1], this.#places[0]];
      this.#requests = [];
      return;
    }
    if (!isTrial(this.#session.state.archive)) this.#session.pause();
  }
}
