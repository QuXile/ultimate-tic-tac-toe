import type { Position } from './engine';
import type { Move, Outcome, Settings } from './types';
import type { Grid } from './grid';
import { decodeMove } from './grid';
import {
  branchLength,
  branchPath,
  FALLBACK_MAX_MOVES,
  type Archive,
} from './archive';
import type { Rule } from './rule';

interface FoldChain {
  readonly rule: Rule;
  readonly settings: Settings;
  readonly grid: Grid;
  readonly moves: readonly string[];
  readonly states: readonly Position[];
}

const MAX_CHAINS = 4;
const chains: FoldChain[] = [];

function matchChain(
  rule: Rule,
  grid: Grid,
  archive: Archive,
  path: readonly number[],
  upto: number,
): { at: number; steps: number } {
  let at = -1;
  let steps = 0;
  for (let index = 0; index < chains.length; index++) {
    const chain = chains[index]!;
    if (chain.rule !== rule || chain.settings !== archive.config.settings || chain.grid !== grid) continue;
    const limit = Math.min(chain.moves.length, upto);
    let matched = 0;
    while (matched < limit) {
      const option = archive.levels[matched]?.options[path[matched]!];
      if (!option || option.move !== chain.moves[matched] || option.player !== rule.current(chain.states[matched]!)) break;
      matched += 1;
    }
    if (matched === upto) return { at: index, steps: matched };
    if (matched > steps || at < 0) {
      at = index;
      steps = matched;
    }
  }
  return { at, steps };
}

function statesThrough(
  rule: Rule,
  archive: Archive,
  grid: Grid,
  upto: number,
  path: readonly number[] = branchPath(archive),
): readonly Position[] {
  if (!Number.isInteger(upto) || upto < 0) throw new Error(`要回看的步数 ${upto} 无效`);
  if (upto > path.length) throw new Error(`当前分支只有 ${path.length} 步，无法回看第 ${upto} 步`);

  const settings = archive.config.settings;
  const { at, steps } = matchChain(rule, grid, archive, path, upto);
  if (at >= 0 && steps === upto) {
    if (at > 0) chains.unshift(chains.splice(at, 1)[0]!);
    return chains[0]!.states;
  }

  const base = at >= 0 ? chains[at]! : null;
  const moves = base?.moves.slice(0, steps) ?? [];
  const states = base?.states.slice(0, steps + 1) ?? [rule.create(settings)];

  let state = states[states.length - 1]!;
  for (let i = steps; i < upto; i++) {
    const option = archive.levels[i]?.options[path[i]!];
    if (option === undefined) throw new Error(`棋谱第 ${i + 1} 步缺失`);

    const actor = rule.current(state);
    if (actor !== option.player) {
      throw new Error(
        `棋谱第 ${i + 1} 步的落子方有误，当时应由 ${actor === 0 ? 'X' : 'O'} 方落子`,
      );
    }
    state = rule.apply(state, grid, decodeMove(option.move));
    moves.push(option.move);
    states.push(state);
  }

  if (upto > 0) {
    // 延长原线才覆盖。切到旁支时，保留主线以便直接返回。
    if (base && steps === base.moves.length) chains.splice(at, 1);
    chains.unshift({ rule, settings, grid, moves, states });
    if (chains.length > MAX_CHAINS) chains.length = MAX_CHAINS;
  }
  return states;
}

export function position(
  rule: Rule, archive: Archive, grid: Grid, upto: number, path: readonly number[] = branchPath(archive),
): Position {
  return statesThrough(rule, archive, grid, upto, path)[upto]!;
}

/** 下标 0 为初始局面，末项为该分支末尾。短分支不暴露缓存中的后续着法。 */
export function branchPositions(rule: Rule, archive: Archive, grid: Grid, name = archive.branch): readonly Position[] {
  const path = branchPath(archive, name);
  const states = statesThrough(rule, archive, grid, path.length, path);
  return states.slice(0, path.length + 1);
}

export function displayPosition(rule: Rule, archive: Archive, grid: Grid): Position {
  return position(rule, archive, grid, archive.cursor);
}

export function branchEndPosition(rule: Rule, archive: Archive, grid: Grid): Position {
  return position(rule, archive, grid, branchLength(archive));
}

export function declaredMaxMoves(rule: Rule, state: Position, grid: Grid): number {
  return rule.maxMoves?.(state, grid) ?? FALLBACK_MAX_MOVES;
}

export function maxMovesOf(rule: Rule, archive: Archive, grid: Grid, state: Position): number {
  const fromRule = rule.maxMoves?.(state, grid);
  const bound = archive.config.maxMoves > 0 ? archive.config.maxMoves : FALLBACK_MAX_MOVES;
  return Math.min(bound, fromRule ?? bound);
}

type Verdict =
  | { readonly kind: 'over'; readonly outcome: Outcome }
  | { readonly kind: 'stuck' }
  | { readonly kind: 'limit'; readonly max: number }
  | { readonly kind: 'ongoing'; readonly legal: readonly Move[] };

function verdictOf(
  rule: Rule,
  archive: Archive,
  grid: Grid,
  state: Position,
  steps: number,
): Verdict {
  const ruled = rule.outcome(state, grid);
  if (ruled !== null) return { kind: 'over', outcome: ruled };

  const legal = rule.legal(state, grid);
  if (legal.length === 0) return { kind: 'stuck' };

  const max = maxMovesOf(rule, archive, grid, state);
  if (steps >= max) return { kind: 'limit', max };
  return { kind: 'ongoing', legal };
}

export function outcomeAt(
  rule: Rule,
  archive: Archive,
  grid: Grid,
  state: Position,
  steps: number,
): Outcome | null {
  const verdict = verdictOf(rule, archive, grid, state, steps);
  switch (verdict.kind) {
    case 'over':
      return verdict.outcome;
    case 'stuck':
      return { kind: 'draw' };
    case 'limit':
      return { kind: 'aborted', reason: `达到步数上限 ${verdict.max}` };
    case 'ongoing':
      return null;
  }
}

export function branchOutcome(rule: Rule, archive: Archive, grid: Grid): Outcome | null {
  const state = branchEndPosition(rule, archive, grid);
  return outcomeAt(rule, archive, grid, state, branchLength(archive));
}

type Playability =
  | { readonly ok: true; readonly legal: readonly Move[] }
  | { readonly ok: false; readonly reason: string };

export function playability(
  rule: Rule,
  archive: Archive,
  grid: Grid,
  state: Position,
  steps: number,
): Playability {
  const verdict = verdictOf(rule, archive, grid, state, steps);
  switch (verdict.kind) {
    case 'over':
      return { ok: false, reason: '对局已结束' };
    case 'stuck':
      return { ok: false, reason: '无处落子' };
    case 'limit':
      return { ok: false, reason: `已达步数上限 ${verdict.max}` };
    case 'ongoing':
      return { ok: true, legal: verdict.legal };
  }
}
