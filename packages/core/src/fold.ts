import type { Move, Outcome, Player } from './types';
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
  readonly rule: unknown;
  readonly settings: unknown;
  readonly grid: unknown;
  readonly moves: readonly string[];
  readonly actors: readonly Player[];
  readonly states: readonly unknown[];
}

const MAX_CHAINS = 4;
const chains: FoldChain[] = [];

function matchChain(
  rule: unknown,
  settings: unknown,
  grid: unknown,
  archive: Archive,
  path: readonly number[],
  upto: number,
): { at: number; steps: number } {
  let at = -1;
  let steps = 0;
  for (let index = 0; index < chains.length; index++) {
    const chain = chains[index]!;
    if (chain.rule !== rule || chain.settings !== settings || chain.grid !== grid) {
      continue;
    }
    const limit = Math.min(chain.moves.length, upto);
    let matched = 0;
    while (matched < limit) {
      const option = archive.levels[matched]?.options[path[matched]!];
      if (
        option === undefined ||
        option.move !== chain.moves[matched] ||
        option.player !== chain.actors[matched]
      ) {
        break;
      }
      matched += 1;
    }
    if (matched > steps) {
      at = index;
      steps = matched;
    }
  }
  return { at, steps };
}

export function position<S>(
  rule: Rule<S>,
  archive: Archive,
  grid: Grid,
  upto: number,
  path: readonly number[] = branchPath(archive),
): S {
  if (!Number.isInteger(upto) || upto < 0) throw new Error(`要回看的步数 ${upto} 无效`);
  if (upto > path.length) throw new Error(`当前分支只有 ${path.length} 步，无法回看第 ${upto} 步`);

  const settings = archive.config.settings;
  const { at, steps } = matchChain(rule, settings, grid, archive, path, upto);
  if (at >= 0 && steps === upto) {
    return chains[at]!.states[upto] as S;
  }

  const base = at >= 0 ? chains[at]! : null;
  const moves: string[] = base === null ? [] : base.moves.slice(0, steps);
  const actors: Player[] = base === null ? [] : base.actors.slice(0, steps);
  const states: unknown[] = base === null ? [rule.create(settings)] : base.states.slice(0, steps + 1);

  let state = states[states.length - 1] as S;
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
    actors.push(option.player);
    states.push(state);
  }

  if (upto > 0) {
    if (at >= 0) chains.splice(at, 1);
    chains.unshift({ rule, settings, grid, moves, actors, states });
    if (chains.length > MAX_CHAINS) chains.length = MAX_CHAINS;
  }
  return state;
}

export function displayPosition<S>(rule: Rule<S>, archive: Archive, grid: Grid): S {
  return position(rule, archive, grid, archive.cursor);
}

export function branchEndPosition<S>(rule: Rule<S>, archive: Archive, grid: Grid): S {
  return position(rule, archive, grid, branchLength(archive));
}

export function declaredMaxMoves<S>(rule: Rule<S>, state: S, grid: Grid): number {
  return rule.maxMoves?.(state, grid) ?? FALLBACK_MAX_MOVES;
}

export function maxMovesOf<S>(rule: Rule<S>, archive: Archive, grid: Grid, state: S): number {
  const fromRule = rule.maxMoves?.(state, grid);
  const bound = archive.config.maxMoves > 0 ? archive.config.maxMoves : FALLBACK_MAX_MOVES;
  return Math.min(bound, fromRule ?? bound);
}

type Verdict =
  | { readonly kind: 'over'; readonly outcome: Outcome }
  | { readonly kind: 'stuck' }
  | { readonly kind: 'limit'; readonly max: number }
  | { readonly kind: 'ongoing'; readonly legal: readonly Move[] };

function verdictOf<S>(
  rule: Rule<S>,
  archive: Archive,
  grid: Grid,
  state: S,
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

export function outcomeAt<S>(
  rule: Rule<S>,
  archive: Archive,
  grid: Grid,
  state: S,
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

export function branchOutcome<S>(rule: Rule<S>, archive: Archive, grid: Grid): Outcome | null {
  const state = branchEndPosition(rule, archive, grid);
  return outcomeAt(rule, archive, grid, state, branchLength(archive));
}

type Playability =
  | { readonly ok: true; readonly legal: readonly Move[] }
  | { readonly ok: false; readonly reason: string };

export function playability<S>(
  rule: Rule<S>,
  archive: Archive,
  grid: Grid,
  state: S,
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
