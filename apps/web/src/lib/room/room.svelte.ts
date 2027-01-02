import { HOST, PLAYERS, PRIVATE_IP, ROOM_PATH, emptyPlaces, gameVoters, guestMayPause, positionOf, proposalIssue, type Member, type Proposal, type Command, type LanLink, type LanStatus, type RoomPacket, type RoomView, type Setup, type Ticket } from '../../../lan/protocol';
import { isTrial, STORAGE_PREFIX, type Player } from '@uttt/core';
import { browserStorage } from '../storage';
import { params } from '../params.svelte';
import { nextView } from './sync';
import { Talk } from './talk.svelte';

const mode = document.querySelector<HTMLMetaElement>('meta[name="uttt-lan"]')?.content;
export const canShare = !!mode;
export const desktop = mode === 'desktop';
export const joinOnly = mode === 'guest';

export function invitation(value: string) {
  const input = value.trim();
  if (/^\d{6}$/.test(input)) return { code: input, origin: '' };
  if (!URL.canParse(input)) return null;
  const url = new URL(input);
  const code = url.searchParams.get('room') ?? '';
  if (!/^\d{6}$/.test(code) || url.username || url.password || url.pathname !== '/') return null;
  if (url.origin === location.origin) return { code, origin: '' };
  if (!canShare || joinOnly) return null;
  if (url.protocol === 'https:') return { code, origin: url.origin, browser: true };
  if (!window.isSecureContext || url.protocol !== 'http:'
    || !/^[\d.]+$/.test(url.hostname) || !PRIVATE_IP.test(url.hostname)) return null;
  return { code, origin: url.origin };
}

function address(code?: string, origin = ''): string {
  const url = new URL(location.href);
  if (origin) url.searchParams.set('via', new URL(origin).host);
  else url.searchParams.delete('via');
  if (code) url.searchParams.set('room', code);
  else url.searchParams.delete('room');
  return url.href;
}

class Rejected extends Error {}

async function request<T>(body: object, signal?: AbortSignal, origin = ''): Promise<T> {
  const response = await fetch(origin + ROOM_PATH, {
    method: 'POST',
    credentials: 'omit', redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(10000),
  });
  if (response.status === 404) throw new Rejected('联机版本不符，请刷新并核对版本。');
  const reply = await response.json() as { result: T; error?: string };
  if (reply.error) throw new Rejected(reply.error);
  return reply.result;
}

function message(error: unknown): string {
  return error instanceof Rejected ? error.message : '无法连接房间，请检查网络和邀请地址。';
}

const nicknameKey = STORAGE_PREFIX + 'name';
const key = (code: string, origin: string): string => STORAGE_PREFIX + 'room:' + origin + ':' + code;

// 收起面板不丢输入。换房时只沿用已保存的昵称，邀请链接不写入偏好。
function roomForm(nickname = '', code = '') {
  return { nickname, code, joining: joinOnly || !!code, keepAI: true, adapter: '', rename: null as string | null, filter: '' };
}

interface Events {
  receive(view: RoomView, previous: RoomView | null, restored: boolean): void;
  depart(view: RoomView | null, host: boolean, reason?: string): void;
}

export class RoomClient {
  readonly talk = new Talk();
  origin = $state('');
  ticket = $state.raw<Ticket | null>(null);
  view = $state.raw<RoomView | null>(null);
  addresses = $state.raw<LanLink[]>([]);
  adapters = $state.raw<LanStatus['adapters']>([]);
  https = $state(false);
  networkBusy = $state(false);
  panel = $state(false);
  form = $state(roomForm());
  settingsExpanded = $state(false);
  page = $state<'members' | 'invite'>('members');
  notice = $state('');
  offline = $state(false);
  busy = $state(false);
  #watch: AbortController | null = null;
  #restored = false;
  readonly #events: Events;
  constructor(events: Events) {
    this.#events = events;
    try { this.form.nickname = browserStorage.getItem(nicknameKey) ?? ''; } catch { /* 仅本次使用 */ }
  }

  get id(): number { return this.ticket?.id ?? 0; }
  get host(): boolean { return this.id === HOST; }
  get guest(): boolean { return !!this.ticket && !this.host; }
  get mine(): Player | null { return this.view ? positionOf(this.view.places, this.id) : null; }
  get spectator(): boolean { return !!this.view && this.mine === null; }
  get mayPropose(): boolean { return !this.guest || this.mine !== null; }
  get trial(): boolean { return !!this.view && isTrial(this.view.game.archive); }
  get opponent(): boolean { return !!this.view && gameVoters(this.view.places, this.id).length > 0; }
  get awaitingSubstitute(): boolean { return !!this.view?.requests.some(r => r.action === 'substitute'); }
  get negotiating(): boolean { return !!this.view?.requests.some(r => r.action !== 'sit'); }
  get inviting(): boolean { return !!this.view?.requests.some(r => r.action === 'sit' && r.from === this.id); }
  get needsApproval(): boolean { return this.guest && !!this.view?.options.approveSeats; }
  get sitLabel(): string { return this.needsApproval ? '申请入座' : this.spectator ? '入座' : '移座'; }
  get sitDisabled(): boolean { return this.locked || (this.needsApproval && this.inviting); }
  get hintRestriction(): string | null { return this.hintBlock(false); }

  hintBlock(ai: boolean): string | null {
    if (this.connecting || this.offline) return '正在连接房间';
    if (this.hostAway) return '等待房主重连';
    if (this.view?.options.allowHints === false) {
      return this.host ? '请先在联机设置中允许落子建议' : '房主未开启落子建议';
    }
    return this.spectator && !(this.host && (this.trial || ai)) ? '观战时无法查看落子建议' : null;
  }
  get ratesAllowed(): boolean { return this.view?.options.allowRates !== false; }
  get canPause(): boolean {
    const view = this.view;
    return !!view && this.mine !== null && guestMayPause(view.options, view.game);
  }
  get hostAway(): boolean { return !!this.member(HOST)?.away; }
  get vacancy(): Player[] {
    const view = this.view;
    return view ? emptyPlaces(view.game.archive.config.seats, view.places) : [];
  }
  get seatAway(): boolean { return PLAYERS.some(p => this.occupant(p)?.away); }
  get waiting(): boolean { return !!this.vacancy.length || this.seatAway; }
  get connecting(): boolean { return !this.view && (this.busy || !!this.ticket); }
  get locked(): boolean { return this.busy || this.offline || this.connecting || this.hostAway; }

  readonly watchers = $derived(this.view?.members.filter(m => !this.view!.places.includes(m.id)) ?? []);
  readonly pending = $derived(this.view?.requests.filter(r => this.needsReply(r)) ?? []);
  readonly request = $derived(this.pending[0] ?? this.view?.requests.find(r => r.from === this.id || r.voters.includes(this.id)));

  needsReply(r: Proposal): boolean {
    return r.voters.includes(this.id) && !r.approved.includes(this.id);
  }

  member(id: number): Member | undefined {
    return this.view?.members.find(m => m.id === id);
  }

  occupant(player: Player): Member | undefined {
    const id = this.view?.places[player];
    return id ? this.member(id) : undefined;
  }

  get canSubstitute(): boolean {
    return !this.view || !proposalIssue(this.view, this.id, 'substitute', false);
  }

  get canSwap(): boolean {
    return !this.view || !proposalIssue(this.view, this.id, 'swap', false);
  }

  controls(player: Player): boolean {
    if (this.trial) return this.mayPropose;
    return this.view ? this.mine === player : !this.ticket;
  }

  sit(player: Player, member = this.id): void {
    void this.act({ action: 'sit', member, player });
  }

  stand(player: Player): void {
    const holder = this.occupant(player);
    if (!holder) return;
    const self = holder.id === this.id;
    const run = () => {
      if (this.view?.places[player] !== holder.id) return params.notice('座位已变化，请重新选择');
      void this.act({ action: 'stand', member: holder.id });
    };
    if (self && (this.view?.game.run !== 'playing' || this.view.game.outcome)) return run();
    params.ask({
      title: self ? '回到观战席？' : `将「${holder.name}」移至观战席？`,
      message: '座位将腾空，对局暂停，棋谱保留。',
      confirmLabel: '确认离座', run,
    });
  }

  #remember(name: string): void {
    this.form.nickname = name.trim();
    try { browserStorage.setItem(nicknameKey, this.form.nickname); } catch { /* 仅本次使用 */ }
  }

  open(): void {
    if (desktop) void this.refreshLinks();
    const query = new URLSearchParams(location.search);
    const code = query.get('room') ?? '';
    const via = query.get('via');
    const input = via ? `http://${via}/?room=${code}` : code;
    const target = invitation(input);
    this.form = roomForm(this.form.nickname, target ? input : '');
    if (canShare && target) {
      try {
        const raw = sessionStorage.getItem(key(code, target.origin));
        if (raw) {
          this.#restored = true;
          this.origin = target.origin;
          this.#connect(JSON.parse(raw) as Ticket);
          return;
        }
      } catch { this.notice = '重连失败，请重新加入。'; }
    }
    if (target) this.show();
  }

  show(page: 'members' | 'invite' = 'members'): void {
    this.page = page;
    this.panel = true;
    if (!canShare || joinOnly || this.origin || this.guest) return;
    if (desktop) return void this.network();
    void this.refreshLinks();
  }

  async refreshLinks(): Promise<void> {
    if (this.networkBusy) return;
    if (!desktop) this.networkBusy = true;
    try {
      const links = await request<LanLink[]>({ action: 'info' });
      if (!desktop || !this.panel) this.addresses = links;
    } catch {
      this.notice = '无法获取邀请地址，请检查房间服务。';
    } finally { if (!desktop) this.networkBusy = false; }
  }

  async network(ip?: string | null): Promise<void> {
    if (!desktop || this.networkBusy) return;
    this.networkBusy = true;
    if (ip !== undefined) this.notice = '';
    try {
      const { adapters, link, https } = await request<LanStatus>({ action: 'lan', ip });
      this.adapters = adapters;
      this.https = https;
      this.addresses = link ? [link] : [];
    } catch (error) {
      this.notice = message(error);
    } finally { this.networkBusy = false; }
  }

  async enter(input: Setup | string, name: string): Promise<void> {
    if (!canShare || this.busy || this.ticket) return;
    this.busy = true;
    this.notice = '';
    try {
      const target = typeof input === 'string' ? invitation(input) : null;
      if (typeof input === 'string' && (!target || target.browser)) throw new Rejected('请输入 6 位房间号或完整的局域网邀请链接。');
      const origin = target?.origin ?? '';
      const ticket = await request<Ticket>(target
        ? { action: 'join', code: target.code, name }
        : { action: 'create', setup: input, name }, undefined, origin);
      this.origin = origin;
      this.#remember(name);
      this.page = typeof input === 'string' ? 'members' : 'invite';
      history.replaceState(null, '', address(ticket.code, origin));
      try { sessionStorage.setItem(key(ticket.code, origin), JSON.stringify(ticket)); }
      catch { this.notice = '未能记住房间，刷新后需重新加入。'; }
      this.#connect(ticket);
    } catch (error) { this.notice = message(error); }
    finally { this.busy = false; }
  }

  #connect(ticket: Ticket): void {
    this.ticket = ticket;
    this.#watch?.abort();
    this.#watch = new AbortController();
    void this.#listen(ticket, this.#watch.signal);
  }

  #accept(packet: RoomPacket): boolean {
    const previous = this.view;
    if (packet.code !== this.ticket?.code) return false;
    const view = nextView(packet, previous);
    if (!view) return false;
    if (view === previous) return true;
    this.view = view;
    if (!view.options.allowVoice && previous?.options.allowVoice) this.talk.endVoice('房主已关闭语音。');
    this.#events.receive(view, previous, this.#restored);
    if (!previous) {
      this.form = roomForm(this.form.nickname);
      this.panel = !this.#restored;
    }
    this.#restored = false;
    return true;
  }

  async #receive(packet: RoomPacket, ticket: Ticket, signal: AbortSignal): Promise<void> {
    if (this.#accept(packet)) return;
    // 命令响应与长轮询可能交错。缺失对应棋谱时保留旧画面，重新取一次完整快照。
    const full = await request<RoomPacket>({ action: 'watch', ...ticket, version: 0 }, signal, this.origin);
    if (!signal.aborted && this.ticket === ticket && !this.#accept(full)) throw new Rejected('无法同步棋谱，请重新加入房间。');
  }

  async #listen(ticket: Ticket, signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      try {
        const known = this.offline ? null : this.view;
        const update = await request<RoomPacket | null>({
          action: 'watch', ...ticket, version: known?.version ?? 0,
          revision: known?.revision, contentVersion: known?.contentVersion,
        }, signal, this.origin);
        if (signal.aborted) return;
        if (this.offline || !this.view) this.talk.connect(ticket, this.origin);
        this.offline = false;
        if (update) await this.#receive(update, ticket, signal);
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof Rejected) {
          this.#reset(ticket, message(error));
          return;
        }
        this.offline = true;
        this.talk.disconnect();
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
    }
  }

  async act(command: Command): Promise<boolean> {
    const { ticket, view } = this;
    if (this.locked || !view || !ticket) return false;
    this.busy = true;
    this.notice = '';
    if ((command.action === 'sit' || command.action === 'swap' || 'branch' in command) &&
        params.banner?.kind === 'notice' && !params.banner.step) params.dismiss();
    try {
      const update = await request<RoomPacket>({
        action: 'act', ...ticket, revision: view.revision, contentVersion: view.contentVersion, command,
      }, undefined, this.origin);
      if (this.ticket !== ticket) return false;
      await this.#receive(update, ticket, this.#watch!.signal);
      if (this.ticket !== ticket) return false;
      if (command.action === 'rename') this.#remember(command.name);
      return true;
    } catch (error) {
      if (this.ticket === ticket) {
        if (this.panel) this.notice = message(error);
        else params.notice(message(error));
      }
      return false;
    } finally { this.busy = false; }
  }

  async leave(force = false): Promise<void> {
    const ticket = this.ticket;
    if (this.busy || !ticket) return;
    this.busy = true;
    this.dispose();
    try {
      if (!force) {
        const last = await request<RoomPacket | null>({ action: 'leave', ...ticket }, undefined, this.origin);
        if (last) this.#accept(last);
      }
      this.#reset(ticket);
    } catch (error) {
      if (error instanceof Rejected) this.#reset(ticket, message(error));
      else {
        this.notice = '暂时无法离开，请重试。';
        this.offline = true;
        this.#connect(ticket);
      }
    } finally { this.busy = false; }
  }

  #reset(ticket: Ticket, reason?: string): void {
    const last = this.view;
    this.dispose();
    this.#restored = false;
    try { sessionStorage.removeItem(key(ticket.code, this.origin)); } catch { /* 隐私窗口 */ }
    history.replaceState(null, '', address());
    this.ticket = null;
    this.origin = '';
    this.talk.reset();
    this.view = null;
    this.panel = false;
    this.form = roomForm(this.form.nickname);
    this.notice = '';
    this.offline = false;
    this.#events.depart(last, ticket.id === HOST, reason);
  }

  dispose(): void {
    this.#watch?.abort();
    this.talk.disconnect();
  }
}
