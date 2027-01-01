import type { Position } from './engine';
import type { Grid } from './grid';
import type {
  Move,
  Outcome,
  Player,
  Seat,
  Seats,
  ViewModel,
} from './types';
import {
  assertArchive,
  atLiveEnd,
  atBranchEnd,
  branchHandCounts,
  branchLength,
  clampThinking,
  createArchive,
  isReviewing,
  isTrial,
  optionAtCursor,
  sameLine,
  swappedSeats,
  withNote,
  withSeat,
  type Archive,
  type MatchConfig,
} from './archive';
import {
  branchEndPosition,
  displayPosition,
  outcomeAt,
  position,
} from './fold';
import {
  createBranch,
  deleteBranch,
  jumpTo,
  play,
  setSeats,
  switchBranch,
  undoTo,
  type EditResult,
} from './edit';
import type { AIHost } from './aiHost';
import { matchIssue, resolveModel, seatIssue, type ModelSet } from './ai/models';
import type { Rule } from './rule';

export type RunMode = 'idle' | 'playing' | 'paused';

function sameSearch(rule: Rule, before: Seat, after: Seat) {
  if (before.kind !== 'ai' || after.kind !== 'ai' || before.aiId !== after.aiId) return false;
  return rule.ais.find(ai => ai.id === after.aiId)?.settings().every(def =>
    def.key === 'noteInfo' || def.visibleWhen?.(after.settings) === false ||
    before.settings[def.key] === after.settings[def.key]);
}

interface Pending {
  readonly move: Move;
  readonly note?: string;
}

interface SessionState {
  readonly archive: Archive;
  readonly run: RunMode;
  readonly pending: Pending | null;
  readonly error: string | null;
}

export const DEFAULT_MOVE_DELAY_MS = 420;

interface SessionOptions {
  readonly moveDelayMs?: number;
  readonly alternate?: boolean;
  readonly now?: () => number;
  readonly schedule?: (ms: number, fn: () => void) => () => void;
}

export interface ActionResult {
  readonly ok: boolean;
  readonly error?: string;
  readonly notice?: string;
}

interface PreviewSnapshot {
  readonly archive: Archive;
  readonly display: Position;
  readonly view: ViewModel;
  readonly legal: readonly Move[];
  readonly current: Player;
  readonly outcome: Outcome | null;
}

export interface SessionProgress {
  readonly archive: Archive;
  readonly alternateNext: boolean;
  readonly run: RunMode;
  readonly error: string | null;
  readonly thinking: boolean;
  readonly staged: boolean;
  readonly outcome: Outcome | null;
  readonly clockMs: number;
}

export function nextRound({ archive: { config }, alternateNext }: SessionProgress): MatchConfig {
  return alternateNext ? { ...config, seats: swappedSeats(config.seats) } : config;
}

export interface Snapshot extends SessionProgress {
  readonly grid: Grid;
  readonly display: Position;
  readonly trial: boolean;
  readonly reviewing: boolean;
  readonly view: ViewModel;
  readonly legal: readonly Move[];
  readonly current: Player;
  readonly branchHands: readonly [number, number];
  readonly stepThinkingMs: number | null;
}

export function snapshotOf(rule: Rule, progress: SessionProgress, cursor?: number | null): Snapshot {
  const saved = progress.archive;
  const archive = cursor != null && cursor < branchLength(saved) ? { ...saved, cursor } : saved;
  const grid = rule.grid(archive.config.settings);
  const display = displayPosition(rule, archive, grid);
  const legal = rule.legal(display, grid);
  const stepThinkingMs = optionAtCursor(archive)?.thinkingMs ?? null;
  return {
    ...progress, archive, grid, display, legal, stepThinkingMs,
    view: rule.view(display, grid, selectableOf(legal)),
    current: rule.current(display),
    trial: isTrial(archive),
    reviewing: isReviewing(archive),
    branchHands: branchHandCounts(archive),
    clockMs: atLiveEnd(archive) ? progress.clockMs : stepThinkingMs ?? 0,
  };
}

function defaultSchedule(ms: number, fn: () => void): () => void {
  const id = setTimeout(fn, ms);
  return () => clearTimeout(id);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const NO_BOARDS: readonly number[] = [];

function selectableOf(legal: readonly Move[]): readonly number[] {
  if (legal.length === 0) return NO_BOARDS;
  const out: number[] = [];
  const seen = new Set<number>();
  for (const move of legal) {
    if (seen.has(move.board)) continue;
    seen.add(move.board);
    out.push(move.board);
  }
  return out;
}

export class Session {
  readonly #rule: Rule;
  readonly #host: AIHost;
  readonly #now: () => number;
  readonly #schedule: (ms: number, fn: () => void) => () => void;
  readonly #listeners = new Set<() => void>();

  #state: SessionState;
  #models?: ModelSet;
  #moveDelayMs: number;
  #alternate: boolean;
  #lastPlacedAt: number | null = null;
  #pausedBeforeTrial = false;
  #anchor: number | null = null;

  #outcomeMemo: { readonly archive: Archive; readonly outcome: Outcome | null } | null = null;

  #generation = 0;
  #searching = false;
  #cancelSearch: (() => void) | null = null;
  #cancelDeliver: (() => void) | null = null;
  #disposed = false;

  constructor(rule: Rule, host: AIHost, config: MatchConfig, options: SessionOptions = {}) {
    this.#rule = rule;
    this.#host = host;
    this.#now = options.now ?? Date.now;
    this.#schedule = options.schedule ?? defaultSchedule;
    this.#moveDelayMs = Math.max(0, options.moveDelayMs ?? DEFAULT_MOVE_DELAY_MS);
    this.#alternate = options.alternate ?? false;

    const archive = createArchive(config);
    assertArchive(archive);
    this.#state = { archive, run: 'idle', pending: null, error: null };
  }

  static restore(
    rule: Rule,
    host: AIHost,
    archive: Archive,
    options: SessionOptions = {},
  ): Session {
    const session = new Session(rule, host, archive.config, options);
    session.#adopt(archive);
    return session;
  }

  get state(): SessionState {
    return this.#state;
  }

  get models() { return this.#models; }

  setModels(models: ModelSet): void {
    const { archive, run } = this.#state;
    this.#models = models;
    if (run === 'idle' || isTrial(archive)) return;
    const player = this.#rule.current(branchEndPosition(this.#rule, archive, this.grid));
    if (seatIssue(archive.config.seats[player], models)) {
      if (this.#searching || this.#state.pending) this.#stopSearch(null);
    } else if (run === 'paused' && !this.#state.error) this.#pump();
  }

  get rule(): Rule {
    return this.#rule;
  }

  get grid(): Grid {
    return this.#rule.grid(this.#state.archive.config.settings);
  }

  clockMs(now: number = this.#now()): number {
    const held = this.#state.archive.turnElapsedMs;
    if (this.#anchor === null) return clampThinking(held);
    return clampThinking(held + (now - this.#anchor));
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  setOptions(options: Pick<SessionOptions, 'moveDelayMs' | 'alternate'>): void {
    if (options.alternate !== undefined && options.alternate !== this.#alternate) {
      this.#alternate = options.alternate;
      // 终局后的开关立即改变下一局提示。无需编辑棋谱、重置时钟或重启 AI。
      if (!this.#state.archive.swappedAtEnd && this.progress().outcome) this.#notify();
    }
    if (options.moveDelayMs === undefined || options.moveDelayMs === this.#moveDelayMs) return;
    this.#moveDelayMs = Math.max(0, options.moveDelayMs);
    if (this.#state.pending) this.#pump();
  }

  start(): ActionResult {
    const archive = this.#state.archive;
    const grid = this.grid;
    const end = branchEndPosition(this.#rule, archive, grid);
    if (this.#branchEndOutcome(archive, grid, end) !== null) {
      return { ok: false, error: '本局已结束' };
    }
    if (this.#state.run === 'playing') return { ok: true };
    const issue = this.#models && !isTrial(archive) && matchIssue(archive.config.seats, this.#models);
    if (issue) return { ok: false, error: issue.message };

    if (this.#state.pending === null && !isTrial(archive)) this.#anchor ??= this.#now();
    this.#commit({ ...this.#state, run: 'playing', error: null });
    this.#pump();
    return { ok: true };
  }

  pause(): ActionResult {
    if (this.#state.run !== 'playing') return { ok: true };
    const archive = this.#searching ? this.#state.archive : this.#hold(this.#now());
    this.#commit({ ...this.#state, archive, run: 'paused' });
    this.#pump();
    return { ok: true };
  }

  jumpTo(k: number): ActionResult {
    return this.#applyEdit(jumpTo(this.#state.archive, k));
  }

  play(move: Move, from?: 'idle' | 'paused'): ActionResult {
    const { archive, run } = this.#state;
    if (run !== (from ?? 'playing')) return { ok: false, error: from ? '对局状态已变化。' : '请先开始或继续对局。' };
    if (atLiveEnd(archive)) {
      const current = this.#rule.current(branchEndPosition(this.#rule, archive, this.grid));
      if (archive.config.seats[current].kind === 'ai') return { ok: false, error: '轮到 AI 落子' };
      const issue = from && this.#models && matchIssue(archive.config.seats, this.#models);
      if (issue) return { ok: false, error: issue.message };
    }
    return this.#place(archive, move);
  }

  substitute(move: Move, fork: boolean): ActionResult {
    const { archive, run } = this.#state;
    if (run !== 'paused' || !atLiveEnd(archive)) return { ok: false, error: '请暂停并回到实战最新一步。' };
    const grid = this.grid;
    const player = this.#rule.current(branchEndPosition(this.#rule, archive, grid));
    if (archive.config.seats[player].kind !== 'ai') return { ok: false, error: '当前并非 AI 回合。' };
    return this.#manual(move, fork ? createBranch(archive, archive.cursor, false) : { ok: true, archive });
  }

  forkMove(move: Move, branch: string, at: number, trial = false): ActionResult {
    const { archive, run } = this.#state;
    const length = branchLength(archive, branch);
    if (run === 'idle' || !Number.isInteger(at) || at < 0 || at > length || (branch === archive.branch && at === length))
      return { ok: false, error: '请先回看到可新建分支的位置。' };
    const next = createBranch(archive, at, trial, branch);
    if (!trial || !next.ok) return this.#manual(move, next);
    // 推演保留双方座位，不记用时、搜索备注。先在临时棋谱验证落点，再一次提交。
    return this.#applyEdit(play(this.#rule, next.archive, this.grid, move), 'playing');
  }

  // 分支和落子一起提交。仅本手记为人类，不带入原回合的用时与搜索备注。
  #manual(move: Move, next: EditResult): ActionResult {
    if (!next.ok) return next;
    const { archive } = next;
    const grid = this.grid;
    const player = this.#rule.current(branchEndPosition(this.#rule, archive, grid));
    const { seats } = archive.config;
    const result = play(this.#rule, archive, grid, move, undefined,
      seats[player].kind === 'human' ? seats : withSeat(seats, player, { kind: 'human' }));
    if (result.ok) this.#lastPlacedAt = this.#now();
    return this.#applyEdit(result, 'paused');
  }

  #place(atEnd: Archive, move: Move, note?: string): ActionResult {
    const now = this.#now();
    const spent = isTrial(atEnd) ? undefined : this.clockMs(now);
    const result = play(this.#rule, atEnd, this.grid, move, spent);
    if (!result.ok) return { ok: false, error: result.error };

    const { archive } = this.#state;
    let placed = result.archive;
    if (note) {
      const seat = placed.config.seats[optionAtCursor(placed)!.player];
      if (seat.kind === 'ai' && seat.settings['noteInfo'] !== false) placed = withNote(placed, placed.cursor - 1, note);
    }
    if (archive.cursor !== atEnd.cursor) placed = { ...placed, cursor: archive.cursor };
    this.#lastPlacedAt = now;
    this.#commit({ archive: this.#resetClock(placed, 'playing', now), run: 'playing', pending: null, error: null });
    this.#pump();
    return { ok: true };
  }

  setNote(at: number, text: string, branch = this.#state.archive.branch): ActionResult {
    if (!Number.isInteger(at) || at < 0 || at >= branchLength(this.#state.archive, branch)) {
      return { ok: false, error: '这一步不存在。' };
    }
    const next = withNote(this.#state.archive, at, text, branch);
    if (next === this.#state.archive) return { ok: true };
    this.#commit({ ...this.#state, archive: next });
    return { ok: true };
  }

  setSeat(player: Player, seat: Seat): ActionResult {
    const issue = this.#models && seatIssue(seat, this.#models);
    if (issue) return { ok: false, error: issue };
    const { archive } = this.#state;
    if (archive.config.seats[player].kind !== seat.kind && atLiveEnd(archive)) this.pause();
    return this.#changeSeats(withSeat(archive.config.seats, player, seat), player);
  }

  swapSeats(): ActionResult {
    return this.#changeSeats(swappedSeats(this.#state.archive.config.seats));
  }

  #changeSeats(seats: Seats, player?: Player): ActionResult {
    const result = setSeats(this.#state.archive, seats);
    if (!result.ok) return { ok: false, error: result.error };

    const swapping = player === undefined;
    if (swapping || (!sameSearch(this.#rule, this.#state.archive.config.seats[player], seats[player]) &&
        this.#rule.current(branchEndPosition(this.#rule, result.archive, this.grid)) === player)) {
      this.#invalidateSearch();
      const run = swapping && this.#state.run === 'playing' ? 'paused' : this.#state.run;
      const next = swapping && this.progress().outcome
        ? { ...result.archive, swappedAtEnd: !result.archive.swappedAtEnd } : result.archive;
      const archive = this.#resetClock(next, run, this.#now());
      this.#commit({ archive, run, pending: null, error: null });
    } else {
      this.#commit({ ...this.#state, archive: result.archive });
    }
    this.#pump();
    return { ok: true };
  }

  createBranch(at: number, trial: boolean, parent = this.#state.archive.branch): ActionResult {
    return this.#applyEdit(createBranch(this.#state.archive, at, trial, parent));
  }

  switchBranch(name: string): ActionResult {
    return this.#applyEdit(switchBranch(this.#state.archive, name));
  }

  deleteBranch(name: string): ActionResult {
    const result = deleteBranch(this.#state.archive, name);
    if (!result.ok) return { ok: false, error: result.error };
    const action = this.#applyEdit(result);
    if (!action.ok) return action;

    const removed = result.removed;
    if (removed.length === 0) return { ok: true };
    return {
      ok: true,
      notice:
        removed.length === 1
          ? `已删除分支 ${removed[0] ?? name}。`
          : `已删除 ${removed.length} 条分支（${removed.join('、')}）。`,
    };
  }

  undoTo(to: number, branch = this.#state.archive.branch): ActionResult {
    const result = undoTo(this.#state.archive, to, branch);
    const empty = result.ok && result.archive.cursor === 0 && !isTrial(result.archive);
    return this.#applyEdit(result, empty ? 'paused' : this.#state.run);
  }

  load(archive: Archive, run: RunMode = 'paused'): ActionResult {
    try {
      this.#adopt(archive, run);
    } catch (error) {
      return { ok: false, error: `无法读取存档。${messageOf(error)}` };
    }
    return { ok: true };
  }

  progress(): SessionProgress {
    const { archive, run, pending, error } = this.#state;
    const grid = this.grid;
    const outcome = this.#branchEndOutcome(archive, grid, branchEndPosition(this.#rule, archive, grid));
    return {
      archive, run, error, outcome,
      alternateNext: !!outcome && this.#alternate && !archive.swappedAtEnd,
      thinking: this.#searching,
      staged: pending !== null,
      clockMs: this.clockMs(),
    };
  }

  snapshot(): Snapshot {
    return snapshotOf(this.#rule, this.progress());
  }

  previewAt(cursor: number): PreviewSnapshot {
    return previewPosition(this.#rule, this.#state.archive, cursor);
  }

  dispose(): void {
    this.#disposed = true;
    this.#clearDeliver();
    this.#cancelSearch?.();
    this.#cancelSearch = null;
    this.#searching = false;

    this.#host.dispose();
    this.#listeners.clear();
  }

  #adopt(archive: Archive, run: RunMode = 'paused'): void {
    const { ruleId, ruleVersion, settings } = archive.config;
    const { meta } = this.#rule;
    if (ruleId !== meta.id || ruleVersion !== meta.version) {
      throw new Error(`这份存档属于「${ruleId} · ${ruleVersion}」，与当前规则不符`);
    }
    assertArchive(archive);
    const grid = this.#rule.grid(settings);
    const branchEnd = branchEndPosition(this.#rule, archive, grid);
    const outcome = this.#branchEndOutcome(archive, grid, branchEnd);

    const player = this.#rule.current(branchEnd);
    const seat = archive.config.seats[player];
    const next = seat.kind === 'ai' ? { ...archive, turnElapsedMs: 0 } : archive;

    this.#invalidateSearch();
    this.#lastPlacedAt = null;
    this.#pausedBeforeTrial = false;
    this.#anchor =
      run === 'playing' && seat.kind === 'human' && !isTrial(next) && outcome === null
        ? this.#now()
        : null;
    this.#commit({ archive: next, run, pending: null, error: null });
    this.#pump();
  }

  #commit(state: SessionState): void {
    this.#state = state;
    this.#notify();
  }

  #notify(): void {
    for (const listener of [...this.#listeners]) {
      try {
        listener();
      } catch (error) {
        console.error('[uttt] 会话监听者抛出异常（已忽略）：', error);
      }
    }
  }

  #branchEndOutcome(archive: Archive, grid: Grid, state: Position): Outcome | null {
    const memo = this.#outcomeMemo;
    if (memo !== null && memo.archive === archive) return memo.outcome;
    const outcome = outcomeAt(this.#rule, archive, grid, state, branchLength(archive));
    this.#outcomeMemo = { archive, outcome };
    return outcome;
  }

  #applyEdit(result: EditResult, run = this.#state.run): ActionResult {
    if (!result.ok) return { ok: false, error: result.error };
    const before = this.#state.archive;
    if (result.archive === before) return { ok: true };

    if (sameLine(before, result.archive)) {
      this.#commit({ ...this.#state, archive: result.archive });
    } else {
      const now = this.#now();
      const returning = before.trialOrigin?.branch === result.archive.branch ? before.trialOrigin : null;
      if (isTrial(result.archive) && !isTrial(before)) this.#pausedBeforeTrial = this.#state.run === 'paused';
      if (returning && this.#pausedBeforeTrial) run = 'paused';
      const trialOrigin = !isTrial(result.archive) ? undefined : isTrial(before) ? before.trialOrigin
        : { branch: before.branch, turnElapsedMs: this.clockMs(now), swappedAtEnd: before.swappedAtEnd };
      this.#invalidateSearch();
      const next = { ...result.archive, trialOrigin, swappedAtEnd: returning?.swappedAtEnd ?? false };
      if (run === 'playing' && !isTrial(next)) {
        const grid = this.grid;
        const end = branchEndPosition(this.#rule, next, grid);
        if (next.config.seats[this.#rule.current(end)].kind === 'ai' && !this.#branchEndOutcome(next, grid, end)) run = 'paused';
      }
      const archive = this.#resetClock(next, run, now, returning?.turnElapsedMs);
      this.#commit({ archive, run, pending: null, error: null });
      this.#pump();
    }
    return { ok: true };
  }

  #resetClock(archive: Archive, run: RunMode, now: number, turnElapsedMs = 0): Archive {
    this.#anchor = null;
    const reset = archive.turnElapsedMs === turnElapsedMs ? archive : { ...archive, turnElapsedMs };
    if (run === 'idle' || isTrial(reset)) return reset;

    const grid = this.#rule.grid(reset.config.settings);
    const state = branchEndPosition(this.#rule, reset, grid);
    if (this.#branchEndOutcome(reset, grid, state) !== null) return reset;

    const player = this.#rule.current(state);
    const seat = reset.config.seats[player];
    if (seat.kind === 'human' && run === 'playing') this.#anchor = now;
    return reset;
  }

  #freeze(now: number): number {
    const held = this.clockMs(now);
    this.#anchor = null;
    return held;
  }

  #hold(now: number): Archive {
    return { ...this.#state.archive, turnElapsedMs: this.#freeze(now) };
  }

  frozenArchive(): Archive {
    const archive = this.#state.archive;
    const turnElapsedMs = this.clockMs();
    return turnElapsedMs === archive.turnElapsedMs ? archive : { ...archive, turnElapsedMs };
  }

  #pump(): void {
    if (this.#disposed) return;
    const { archive, run, pending } = this.#state;
    const realLine = !isTrial(archive);

    if (pending !== null) {
      if (run !== 'playing') {
        this.#clearDeliver();
        return;
      }
      const remaining = this.#lastPlacedAt === null ? 0 : this.#lastPlacedAt + this.#moveDelayMs - this.#now();
      if (remaining > 0) {
        this.#clearDeliver();
        this.#cancelDeliver = this.#schedule(remaining, () => {
          this.#cancelDeliver = null;
          this.#deliver();
        });
        return;
      }
      this.#deliver();
      return;
    }

    if (this.#searching || run === 'idle' || !realLine) return;

    const grid = this.grid;
    const state = branchEndPosition(this.#rule, archive, grid);
    if (this.#branchEndOutcome(archive, grid, state) !== null) {
      if (this.#anchor !== null) {
        const held = { ...archive, turnElapsedMs: this.#freeze(this.#now()) };
        this.#commit({ ...this.#state, archive: held });
      }
      return;
    }

    const player = this.#rule.current(state);

    const seat = archive.config.seats[player];
    if (seat.kind !== 'ai') return;
    if (this.#models && seatIssue(seat, this.#models)) {
      if (run === 'playing') this.pause();
      return;
    }

    this.#startSearch(player, seat, state);
  }

  #startSearch(player: Player, seat: Extract<Seat, { kind: 'ai' }>, state: Position): void {
    this.#generation += 1;
    const generation = this.#generation;
    // 搜索期间仍可切换记录开关，落子时再决定是否写入棋谱。
    const settings = { ...seat.settings };
    if ('noteInfo' in settings) settings['noteInfo'] = true;
    if (this.#models && seat.aiId === 'gnn' && settings['model'] === 'auto')
      settings['model'] = resolveModel(this.#models)!.id;
    const handle = this.#host.request({
      aiId: seat.aiId, settings, ruleSettings: this.#state.archive.config.settings, state, player,
    });

    this.#searching = true;
    this.#anchor = this.#now();
    this.#cancelSearch = handle.cancel;
    this.#commit({
      ...this.#state,
      archive: { ...this.#state.archive, turnElapsedMs: 0 },
      error: null,
    });

    void handle.result.then(
      (move) => {
        this.#settle(generation, () => {
          this.#onSearchDone(move, handle.note);
        });
      },
      (error: unknown) => {
        this.#settle(generation, () => {
          this.#stopSearch(`AI 思考中断。${error instanceof Error ? error.message : String(error)}`);
        });
      },
    );
  }

  #settle(generation: number, apply: () => void): void {
    if (this.#disposed || generation !== this.#generation) return;
    this.#searching = false;
    this.#cancelSearch = null;
    apply();
  }

  #onSearchDone(move: Move | null, note: string | undefined): void {
    if (move === null) {
      this.#stopSearch('AI 未能给出落子');
      return;
    }
    const endedAt = this.#now();
    const held = { ...this.#state.archive, turnElapsedMs: this.#freeze(endedAt) };
    this.#commit({
      ...this.#state,
      archive: held,
      pending: {
        move,
        ...(note === undefined ? {} : { note }),
      },
      error: null,
    });
    this.#pump();
  }

  #deliver(): void {
    const { pending, archive, run } = this.#state;
    if (!pending || run !== 'playing') return;
    this.#clearDeliver();
    const end = atBranchEnd(archive) ? archive : { ...archive, cursor: branchLength(archive) };
    const result = this.#place(end, pending.move, pending.note);
    if (!result.ok) this.#stopSearch(`AI 无法在此落子。${result.error}`);
  }

  #stopSearch(message: string | null): void {
    const held = this.frozenArchive();
    this.#invalidateSearch();
    this.#commit({ ...this.#state, archive: held, run: 'paused', pending: null, error: message });
  }

  #invalidateSearch(): void {
    this.#clearDeliver();
    this.#generation += 1;
    this.#cancelSearch?.();
    this.#cancelSearch = null;
    this.#searching = false;
    this.#anchor = null;
  }

  #clearDeliver(): void {
    if (this.#cancelDeliver !== null) {
      this.#cancelDeliver();
      this.#cancelDeliver = null;
    }
  }
}

export function previewPosition(rule: Rule, archive: Archive, cursor: number): PreviewSnapshot {
  const length = branchLength(archive);
  if (!Number.isInteger(cursor) || cursor < 0 || cursor > length) {
    throw new Error(`预览位置 ${cursor} 不在 0–${length} 之间`);
  }
  const shown: Archive = cursor === archive.cursor ? archive : { ...archive, cursor };
  const grid = rule.grid(archive.config.settings);
  const display = position(rule, shown, grid, cursor);
  const legal = rule.legal(display, grid);
  return {
    archive: shown,
    display,
    view: rule.view(display, grid, selectableOf(legal)),
    legal,
    current: rule.current(display),
    outcome: outcomeAt(rule, shown, grid, display, cursor),
  };
}
