import type { Player, Seat, Seats, Settings } from './types';

export interface Option {
  readonly player: Player;
  readonly move: string;
  readonly seats: Seats;
  readonly thinkingMs?: number;
  readonly branches: readonly string[];
}

export interface Level {
  readonly options: readonly Option[];
}

export interface MatchConfig {
  readonly ruleId: string;
  readonly ruleVersion: string;
  readonly maxMoves: number;
  readonly settings: Settings;
  readonly seats: Seats;
}

export const FALLBACK_MAX_MOVES = 400;

export const MAX_THINKING_MS = 86_400_000;

export function clampThinking(ms: number): number {
  if (!Number.isFinite(ms)) return 0;
  return Math.max(0, Math.min(MAX_THINKING_MS, Math.round(ms)));
}

export const MAX_NOTE_LENGTH = 500;

function normalizeNote(text: string): string {
  return text.replace(/\r\n?/g, '\n').trim().slice(0, MAX_NOTE_LENGTH);
}

export function noteKeyAfter(prefix: string, move: string): string {
  return prefix === '' ? move : `${prefix}/${move}`;
}

export const ROOT_BRANCH = '1';

const TRIAL_PREFIX = 'D-';

export function isTrialName(name: string): boolean {
  return name.startsWith(TRIAL_PREFIX);
}

interface Branch {
  readonly name: string;
  readonly parent: string | null;
  readonly forkAt: number;
}

export interface Archive {
  readonly config: MatchConfig;
  readonly levels: readonly Level[];
  readonly branches: readonly Branch[];
  readonly branch: string;
  readonly cursor: number;
  readonly turnElapsedMs: number;
  readonly swappedAtEnd: boolean;
  readonly trialOrigin?: Pick<Archive, 'branch' | 'turnElapsedMs' | 'swappedAtEnd'>;
  readonly notes?: Readonly<Record<string, string>>;
}

/** 同一条不可变更新链中可复用的棋谱内容，当前回合计时单独传送。 */
export function sameArchiveContent(a: Archive, b: Archive): boolean {
  return a === b || (a.config === b.config && a.levels === b.levels && a.branches === b.branches &&
    a.branch === b.branch && a.cursor === b.cursor && a.swappedAtEnd === b.swappedAtEnd &&
    a.trialOrigin === b.trialOrigin && a.notes === b.notes);
}

export function createArchive(config: MatchConfig): Archive {
  return {
    config,
    levels: [],
    branches: [{ name: ROOT_BRANCH, parent: null, forkAt: 0 }],
    branch: ROOT_BRANCH,
    cursor: 0,
    turnElapsedMs: 0,
    swappedAtEnd: false,
  };
}

const PATHS = new WeakMap<Archive['levels'], {
  branches: Archive['branches'];
  index: Map<string, readonly number[]>;
}>();

function pathIndex(archive: Archive): Map<string, readonly number[]> {
  const cached = PATHS.get(archive.levels);
  if (cached?.branches === archive.branches) return cached.index;

  const index = new Map<string, number[]>();
  for (const branch of archive.branches) index.set(branch.name, []);

  for (let level = 0; level < archive.levels.length; level++) {
    const options = archive.levels[level]?.options ?? [];
    for (let pick = 0; pick < options.length; pick++) {
      for (const name of options[pick]?.branches ?? []) {
        const path = index.get(name);
        if (path !== undefined && path.length === level) path.push(pick);
      }
    }
  }

  PATHS.set(archive.levels, { branches: archive.branches, index });
  return index;
}

const NO_PATH: readonly number[] = [];

export function branchOf(archive: Archive, name: string): Branch | undefined {
  return archive.branches.find((branch) => branch.name === name);
}

export function branchNames(archive: Archive): readonly string[] {
  return archive.branches.map((branch) => branch.name);
}

export function branchPath(archive: Archive, name: string = archive.branch): readonly number[] {
  return pathIndex(archive).get(name) ?? NO_PATH;
}

export function branchLength(archive: Archive, name: string = archive.branch): number {
  return branchPath(archive, name).length;
}

// 路径由层表和分支表共同索引。只移动光标、改计时或备注时可复用同一组落子。
const optionsByPath = new WeakMap<readonly number[], readonly Option[]>();

export function branchOptions(archive: Archive, name = archive.branch): readonly Option[] {
  const path = branchPath(archive, name);
  let options = optionsByPath.get(path);
  if (!options) {
    options = path.map((pick, level) => archive.levels[level]!.options[pick]!);
    optionsByPath.set(path, options);
  }
  return options;
}

export function activeOf(archive: Archive): number {
  return branchLength(archive);
}

export function optionOn(archive: Archive, name: string, level: number): Option | undefined {
  const pick = branchPath(archive, name)[level];
  return pick === undefined ? undefined : archive.levels[level]?.options[pick];
}

function noteKeyAt(archive: Archive, name: string, level: number): string | undefined {
  if (!Number.isInteger(level) || level < 0) return undefined;
  const path = branchPath(archive, name);
  if (level >= path.length) return undefined;
  let key = '';
  for (let at = 0; at <= level; at++) {
    const option = archive.levels[at]?.options[path[at]!];
    if (option === undefined) return undefined;
    key = noteKeyAfter(key, option.move);
  }
  return key;
}

export function withNote(archive: Archive, level: number, text: string, branch = archive.branch): Archive {
  const key = noteKeyAt(archive, branch, level);
  if (key === undefined) return archive;

  const note = normalizeNote(text);
  const current = archive.notes?.[key];
  if (note === '') {
    if (current === undefined) return archive;
    const kept = { ...(archive.notes ?? {}) };
    delete kept[key];
    return withNoteMap(archive, kept);
  }
  if (current === note) return archive;
  return withNoteMap(archive, { ...(archive.notes ?? {}), [key]: note });
}

export function pruneNotes(archive: Archive): Archive {
  const notes = archive.notes;
  if (notes === undefined) return archive;

  const reachable = new Set<string>();
  for (const item of archive.branches) {
    const path = branchPath(archive, item.name);
    let key = '';
    for (let level = 0; level < path.length; level++) {
      const option = archive.levels[level]?.options[path[level]!];
      if (option === undefined) break;
      key = noteKeyAfter(key, option.move);
      reachable.add(key);
    }
  }

  let removed = false;
  const kept: Record<string, string> = {};
  for (const [key, note] of Object.entries(notes)) {
    if (reachable.has(key)) kept[key] = note;
    else removed = true;
  }
  return removed ? withNoteMap(archive, kept) : archive;
}

function withNoteMap(archive: Archive, notes: Readonly<Record<string, string>>): Archive {
  if (Object.keys(notes).length === 0) {
    const next = { ...archive } as { -readonly [K in keyof Archive]: Archive[K] };
    delete next.notes;
    return next;
  }
  return { ...archive, notes };
}

export function optionAtCursor(archive: Archive): Option | undefined {
  return archive.cursor > 0 ? optionOn(archive, archive.branch, archive.cursor - 1) : undefined;
}

export function isTrial(archive: Archive): boolean {
  return isTrialName(archive.branch);
}

export function atBranchEnd(archive: Archive): boolean {
  return archive.cursor === branchLength(archive);
}

export function atLiveEnd(archive: Archive): boolean {
  return !isTrial(archive) && atBranchEnd(archive);
}

export function isReviewing(archive: Archive): boolean {
  return !isTrial(archive) && archive.cursor < branchLength(archive);
}

export function forkPoint(archive: Archive, name: string = archive.branch): number {
  const branch = branchOf(archive, name);
  if (branch === undefined || branch.parent === null) return 0;
  const limit = branchLength(archive, branch.parent);
  return Math.max(0, Math.min(branch.forkAt, limit));
}

export function descendantsOf(archive: Archive, name: string): readonly string[] {
  const children = new Map<string, string[]>();
  for (const branch of archive.branches) {
    if (branch.parent === null) continue;
    const list = children.get(branch.parent);
    if (list === undefined) children.set(branch.parent, [branch.name]);
    else list.push(branch.name);
  }

  const out: string[] = [];
  const seen = new Set<string>();
  const queue = [name];
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head]!;
    if (seen.has(current)) continue;
    seen.add(current);
    out.push(current);
    const below = children.get(current);
    if (below !== undefined) queue.push(...below);
  }
  return out;
}

export function lastHumanLevel(archive: Archive, name: string = archive.branch): number {
  const path = branchPath(archive, name);
  for (let level = path.length - 1; level >= 0; level--) {
    const option = optionOn(archive, name, level);
    if (option === undefined) continue;
    if (option.seats[option.player]?.kind === 'human') return level;
  }
  return -1;
}

function pathHandCounts(
  archive: Archive,
  path: readonly number[],
  upto: number,
): [number, number] {
  const counts: [number, number] = [0, 0];
  const end = Math.min(upto, path.length);
  for (let level = 0; level < end; level++) {
    const option = archive.levels[level]?.options[path[level] ?? 0];
    if (option !== undefined) counts[option.player]++;
  }
  return counts;
}

export function branchHandCounts(archive: Archive, name: string = archive.branch): [number, number] {
  const path = branchPath(archive, name);
  return pathHandCounts(archive, path, path.length);
}

export function branchMoves(
  archive: Archive,
  name: string = archive.branch,
  upto: number = branchLength(archive, name),
): string[] {
  const options = branchOptions(archive, name);
  return (upto >= options.length ? options : options.slice(0, Math.max(0, upto))).map(option => option.move);
}

export function seatsAt(archive: Archive, at: number): Seats {
  return optionOn(archive, archive.branch, at)?.seats ?? archive.config.seats;
}

export function sameLine(before: Archive, after: Archive): boolean {
  if (before.branch !== after.branch) return false;
  if (before.levels === after.levels) return true;
  const one = branchPath(before);
  const two = branchPath(after);
  return one.length === two.length && one.every((pick, i) =>
    before.levels[i]!.options[pick]!.move === after.levels[i]!.options[two[i]!]!.move);
}

export function childBranchName(archive: Archive, parent: string): string {
  const used = new Set(branchNames(archive));
  for (let n = 1; ; n++) {
    const name = `${parent}-${n}`;
    if (!used.has(name)) return name;
  }
}

export function trialBranchName(archive: Archive, parent: string): string {
  const used = new Set(branchNames(archive));
  const base = `${TRIAL_PREFIX}${parent}`;
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const name = `${base}-${n}`;
    if (!used.has(name)) return name;
  }
}

export function assertArchive(archive: Archive): void {
  const { levels, branches, branch, cursor, turnElapsedMs, notes } = archive;
  if (typeof archive.swappedAtEnd !== 'boolean') throw new Error('终局换边记录无效。');

  if (!Number.isSafeInteger(turnElapsedMs) || turnElapsedMs < 0) {
    throw new Error(`本回合用时 ${turnElapsedMs} 无效`);
  }
  if (notes !== undefined) {
    if (typeof notes !== 'object' || notes === null || Array.isArray(notes)) {
      throw new Error('备注格式无效');
    }
    for (const [key, note] of Object.entries(notes)) {
      if (key === '') throw new Error('有一条备注缺少对应走法');
      if (typeof note !== 'string' || note === '' || note.length > MAX_NOTE_LENGTH) {
        throw new Error(`备注「${key}」的内容无效`);
      }
    }
  }
  if (!Array.isArray(archive.config.seats) || archive.config.seats.length !== 2) {
    throw new Error('存档应包含两个座位');
  }
  if (!Number.isInteger(archive.config.maxMoves) || archive.config.maxMoves < 1) {
    throw new Error(`步数上限 ${archive.config.maxMoves} 无效`);
  }

  if (!Array.isArray(branches)) throw new Error('分支列表无效');
  const parents = new Map<string, string | null>();
  for (const item of branches) {
    if (typeof item.name !== 'string' || item.name === '') throw new Error('分支名不能为空');
    if (parents.has(item.name)) throw new Error(`分支名「${item.name}」重复`);
    parents.set(item.name, item.parent);
  }
  const root = branches[0];
  if (root === undefined || root.name !== ROOT_BRANCH || root.parent !== null) {
    throw new Error(`第一条分支应为主分支 ${ROOT_BRANCH}`);
  }
  for (const item of branches) {
    if (item.parent === null) {
      if (item.name !== ROOT_BRANCH) throw new Error(`分支 ${item.name} 缺少来源分支`);
    } else if (!parents.has(item.parent)) {
      throw new Error(`分支 ${item.name} 的来源分支 ${item.parent} 不存在`);
    }
    if (!Number.isInteger(item.forkAt) || item.forkAt < 0) {
      throw new Error(`分支 ${item.name} 的分叉位置 ${String(item.forkAt)} 无效`);
    }
    if (item.parent !== null && isTrialName(item.parent)) {
      throw new Error(`分支 ${item.name} 不能从推演分支创建`);
    }
  }
  const checkedBy = new Map<string, string>();
  for (const item of branches) {
    let at: string | null = item.name;
    while (at !== null) {
      const first = checkedBy.get(at);
      if (first === item.name) throw new Error(`分支 ${item.name} 循环引用了自身`);
      if (first !== undefined) break;
      checkedBy.set(at, item.name);
      at = parents.get(at)!;
    }
  }
  if (!parents.has(branch)) throw new Error(`找不到当前分支 ${branch}`);
  const origin = archive.trialOrigin;
  if (origin !== undefined && (!origin || !isTrial(archive) || !parents.has(origin.branch) || isTrialName(origin.branch) ||
      typeof origin.swappedAtEnd !== 'boolean' || clampThinking(origin.turnElapsedMs) !== origin.turnElapsedMs)) {
    throw new Error('推演前的对局信息无效。');
  }

  const owned = new Map<string, number>();
  for (let index = 0; index < levels.length; index++) {
    const level = levels[index];
    if (level === undefined || level.options.length === 0) {
      throw new Error(`第 ${index + 1} 步缺少走法`);
    }
    const here = new Set<string>();
    for (const option of level.options) {
      if (option.player !== 0 && option.player !== 1) {
        throw new Error(`第 ${index + 1} 步的落子方 ${String(option.player)} 无效`);
      }
      if (!Array.isArray(option.seats) || option.seats.length !== 2) {
        throw new Error(`第 ${index + 1} 步应记录两个座位`);
      }
      if (!Array.isArray(option.branches) || option.branches.length === 0) {
        throw new Error(`第 ${index + 1} 步有一个走法不属于任何分支`);
      }
      for (const name of option.branches) {
        if (!parents.has(name)) {
          throw new Error(`第 ${index + 1} 步引用的分支 ${name} 不存在`);
        }
        if (here.has(name)) {
          throw new Error(`分支 ${name} 在第 ${index + 1} 步有两个走法`);
        }
        here.add(name);
        owned.set(name, (owned.get(name) ?? 0) + 1);
      }
    }
  }

  const index = pathIndex(archive);
  let longest = 0;
  for (const item of branches) {
    const length = (index.get(item.name) ?? NO_PATH).length;
    if (length !== (owned.get(item.name) ?? 0)) {
      throw new Error(`分支 ${item.name} 的走法不连续`);
    }
    if (item.forkAt > length) {
      throw new Error(`分支 ${item.name} 共 ${length} 步，无法在第 ${item.forkAt} 步分叉`);
    }
    longest = Math.max(longest, length);
  }
  if (levels.length !== longest) {
    throw new Error(`棋谱有 ${levels.length} 步，最长分支只有 ${longest} 步`);
  }
  if (!Number.isInteger(cursor) || cursor < 0 || cursor > branchLength(archive)) {
    throw new Error(`回看位置 ${String(cursor)} 超出范围，应为 0 至 ${branchLength(archive)}`);
  }
}

export function withSeat(seats: Seats, player: Player, seat: Seat): Seats {
  return player === 0 ? [seat, seats[1]] : [seats[0], seat];
}

export function swappedSeats([first, second]: Seats): Seats {
  return [second, first];
}
