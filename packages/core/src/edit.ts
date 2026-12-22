import { encodeMove, type Grid } from './grid';
import { displayPosition, playability } from './fold';
import {
  atLiveEnd,
  branchLength,
  branchOf,
  branchPath,
  childBranchName,
  clampThinking,
  descendantsOf,
  forkPoint,
  isTrial,
  isTrialName,
  lastHumanLevel,
  optionOn,
  pruneNotes,
  ROOT_BRANCH,
  trialBranchName,
  type Archive,
  type Level,
  type Option,
} from './archive';
import type { Move, Seats } from './types';
import type { Rule } from './rule';

export interface EditResult {
  readonly archive: Archive;
  readonly ok: boolean;
  readonly error?: string;
}

function ok(archive: Archive): EditResult {
  return { archive, ok: true };
}

function refused(archive: Archive, error: string): EditResult {
  return { archive, ok: false, error };
}

function clampTo(n: number, hi: number): number {
  return Math.max(0, Math.min(n, hi));
}

function tidy(archive: Archive): Archive {
  const levels: Level[] = [];
  let changed = false;

  for (const level of archive.levels) {
    const options = level.options.filter((option) => option.branches.length > 0);
    if (options.length === 0) {
      changed = true;
      break;
    }
    if (options.length !== level.options.length) changed = true;
    levels.push(options.length === level.options.length ? level : { options });
  }

  if (levels.length !== archive.levels.length) changed = true;
  const next = changed ? { ...archive, levels } : archive;
  // 删分支 / 撤销会摘掉分支名，进而让一些备注键不再可达 —— 备注清理只有这一处入口。
  return pruneNotes(next);
}

export function jumpTo(archive: Archive, k: number): EditResult {
  if (!Number.isFinite(k)) return refused(archive, `步数 ${String(k)} 无效。`);
  const target = clampTo(Math.trunc(k), branchLength(archive));
  if (target === archive.cursor) return ok(archive);

  return ok({ ...archive, cursor: target });
}

export function switchBranch(archive: Archive, name: string): EditResult {
  if (name === archive.branch) return ok(archive);
  if (branchOf(archive, name) === undefined) return refused(archive, `找不到分支 ${name}。`);

  const next: Archive = {
    ...archive,
    branch: name,
    cursor: Math.min(archive.cursor, branchLength(archive, name)),
  };
  return ok(next);
}

export function play<S>(rule: Rule<S>, archive: Archive, grid: Grid, move: Move, thinkingMs?: number): EditResult {
  const cursor = archive.cursor;
  if (cursor !== branchLength(archive)) {
    return refused(archive, `正在回看第 ${cursor} 步，请先回到分支末尾再落子。`);
  }

  const state = displayPosition(rule, archive, grid);

  const playable = playability(rule, archive, grid, state, cursor);
  if (!playable.ok) return refused(archive, playable.reason);

  const actor = rule.current(state);
  const key = encodeMove(move);

  const allowed = playable.legal.some(
    (candidate) => candidate.board === move.board && candidate.cell === move.cell,
  );
  if (!allowed) return refused(archive, '这一步不能落在这里。');

  const levels = archive.levels.slice();
  const options = levels[cursor]?.options.slice() ?? [];
  const seats = archive.config.seats;
  const time = thinkingMs === undefined ? undefined : clampThinking(thinkingMs);
  const index = options.findIndex(item => item.move === key && item.player === actor &&
    item.seats === seats && item.thinkingMs === time);
  const known = options[index];
  if (known) options[index] = { ...known, branches: [...known.branches, archive.branch] };
  else options.push({ player: actor, move: key, seats, branches: [archive.branch], ...(time === undefined ? {} : { thinkingMs: time }) });
  levels[cursor] = { options };
  return ok({ ...archive, levels, cursor: cursor + 1, turnElapsedMs: 0 });
}

export function setSeats(archive: Archive, seats: Seats): EditResult {
  if (!atLiveEnd(archive)) return refused(archive, '请先回到最新一步，再修改座位。');
  return ok({ ...archive, config: { ...archive.config, seats } });
}

export function createBranch(archive: Archive, at: number, trial: boolean, parent = archive.branch): EditResult {
  if (!branchOf(archive, parent)) return refused(archive, '来源分支不存在。');
  if (isTrial(archive) || isTrialName(parent)) {
    return refused(archive, '请先退出推演，再新建分支。');
  }
  if (!Number.isFinite(at)) return refused(archive, `分支位置 ${String(at)} 无效。`);

  const target = clampTo(Math.trunc(at), branchLength(archive, parent));
  const name = trial ? trialBranchName(archive, parent) : childBranchName(archive, parent);

  const path = branchPath(archive, parent);
  const levels = archive.levels.slice();
  for (let level = 0; level < target; level++) {
    const current = levels[level]!;
    const pick = path[level]!;
    const option = current.options[pick]!;
    const options = current.options.slice();
    options[pick] = { ...option, branches: [...option.branches, name] };
    levels[level] = { options };
  }

  const next: Archive = {
    ...archive,
    levels,
    branches: [...archive.branches, { name, parent, forkAt: target }],
    branch: name,
    cursor: target,
  };
  return ok(next);
}

interface DeleteBranchResult {
  readonly archive: Archive;
  readonly ok: boolean;
  readonly error?: string;
  readonly removed: readonly string[];
}

export function deleteBranch(archive: Archive, name: string): DeleteBranchResult {
  const branch = branchOf(archive, name);
  if (branch === undefined) return { archive, ok: false, error: `找不到分支 ${name}。`, removed: [] };
  if (branch.name === ROOT_BRANCH) {
    return { archive, ok: false, error: '主分支不能删除。', removed: [] };
  }

  const removed = descendantsOf(archive, name);
  const drop = new Set(removed);
  const origin = archive.trialOrigin?.branch;
  if (origin && drop.has(origin) && !drop.has(archive.branch)) {
    return { archive, ok: false, error: '请先退出推演，再删除实战分支。', removed: [] };
  }

  const levels = archive.levels.slice();
  for (let index = 0; index < levels.length; index++) {
    const level = levels[index]!;
    let options: Option[] | null = null;
    for (let pick = 0; pick < level.options.length; pick++) {
      const option = level.options[pick]!;
      if (!option.branches.some((item) => drop.has(item))) continue;
      options ??= level.options.slice();
      options[pick] = { ...option, branches: option.branches.filter((item) => !drop.has(item)) };
    }
    if (options !== null) levels[index] = { options };
  }

  const stripped: Archive = {
    ...archive,
    levels,
    branches: archive.branches.filter((item) => !drop.has(item.name)),
  };
  let next = tidy(stripped);

  if (drop.has(archive.branch)) {
    const resume = origin && !drop.has(origin) ? origin : branch.parent ?? ROOT_BRANCH;
    next = {
      ...next,
      branch: resume,
      trialOrigin: undefined,
      cursor: resume === branch.parent ? Math.min(archive.cursor, forkPoint(archive, name)) : branchLength(next, resume),
    };
  }

  return { archive: next, ok: true, removed };
}

type UndoPlan =
  | { readonly kind: 'nothing' }
  | {
      readonly kind: 'cut';
      readonly to: number;
      readonly deleted: number;
      readonly atEnd: boolean;
      readonly trial: boolean;
      readonly barrier: number | null;
    };

function sharedBarrier(archive: Archive, name: string, to: number): number | null {
  const length = branchLength(archive, name);
  let deepest = -1;
  for (let level = to; level < length; level++) {
    const option = optionOn(archive, name, level);
    if (option !== undefined && option.branches.length > 1) deepest = Math.max(deepest, level);
  }
  return deepest < 0 ? null : deepest + 1;
}

export function undoPlan(archive: Archive): UndoPlan {
  const length = branchLength(archive);
  if (length === 0) return { kind: 'nothing' };

  const atEnd = archive.cursor === length;
  const trial = isTrial(archive);

  let to: number;
  if (atEnd) {
    const human = trial ? -1 : lastHumanLevel(archive);

    to = human >= 0 ? human : archive.cursor - 1;
  } else {
    to = archive.cursor;
  }

  return {
    kind: 'cut',
    to,
    deleted: length - to,
    atEnd,
    trial,
    barrier: sharedBarrier(archive, archive.branch, to),
  };
}

export function undoTo(archive: Archive, to: number, name = archive.branch): EditResult {
  if (!Number.isFinite(to)) return refused(archive, `撤销位置 ${String(to)} 无效。`);

  if (!branchOf(archive, name)) return refused(archive, '分支不存在。');
  const length = branchLength(archive, name);
  const target = clampTo(Math.trunc(to), length);
  if (target >= length) return ok(archive);

  const path = branchPath(archive, name);

  const levels = archive.levels.slice();
  for (let level = target; level < length; level++) {
    const current = levels[level]!;
    const pick = path[level]!;
    const option = current.options[pick]!;
    const options = current.options.slice();
    options[pick] = { ...option, branches: option.branches.filter((item) => item !== name) };
    levels[level] = { options };
  }

  const tidied = tidy({ ...archive, levels });

  const branches = tidied.branches.map((item) =>
    (item.name === name || item.parent === name) && item.forkAt > target ? { ...item, forkAt: target } : item,
  );
  const next: Archive = {
    ...tidied,
    branches,
    cursor: name === archive.branch ? target : archive.cursor,
  };
  return ok(next);
}
