import { expect, it, vi } from 'vitest';
import { branchOptions, branchPath, createArchive, FALLBACK_MAX_MOVES } from './archive';
import { createBranch, jumpTo, play } from './edit';
import { branchEndPosition, branchPositions, declaredMaxMoves, displayPosition, maxMovesOf, outcomeAt, position } from './fold';
import { gameRule as rule } from './rules';
import { config, grid, line, must } from './test/game';
import { mv } from './test/mv';

it('图表按步读取已回放的分支，短分支只到分叉点，往返只补算新着', () => {
  const counted = { ...rule, apply: vi.fn(rule.apply) };
  const main = line(12);
  const end = branchEndPosition(counted, main, grid);
  const review = must(jumpTo(main, 4));
  expect(branchOptions(review)).toBe(branchOptions(main));
  expect(branchPositions(counted, review, grid).at(-1)).toBe(end);
  const fork = must(createBranch(main, 1, false));
  expect(branchPositions(counted, fork, grid)).toHaveLength(2);
  const side = must(play(rule, fork, grid, mv(0, 7)));
  const other = branchPositions(counted, side, grid);
  expect(other).toHaveLength(3);
  expect(other[1]).toBe(position(counted, main, grid, 1));
  expect(other[2]).toEqual(branchEndPosition(rule, side, grid));
  expect(branchPositions(counted, side, grid, '1').at(-1)).toBe(end);
  expect(counted.apply).toHaveBeenCalledTimes(13);
});

it('分支折叠按实际走法复用前缀，回看与分支末尾分别对应正确局面', () => {
  const root = line(4);
  const start = branchEndPosition(rule, root, grid);
  const prefix = position(rule, root, grid, 1);
  for (let cell = 2; cell < 9; cell++) {
    const a = must(play(rule, must(createBranch(root, 1, false)), grid, mv(0, cell)));
    const review = must(jumpTo(a, 1));
    expect(displayPosition(rule, review, grid)).toEqual(prefix);
    expect(branchEndPosition(rule, review, grid)).toEqual(rule.apply(prefix, grid, mv(0, cell)));
    expect(position(rule, a, grid, 4, branchPath(a, '1'))).toEqual(start);
  }
  expect(() => position(rule, root, grid, 5)).toThrow();
  for (const mutation of [{ player: 0 }, { move: '0-0' }]) {
    const a = line(2);
    branchEndPosition(rule, a, grid);
    Object.assign(a.levels[1]!.options[0]!, mutation);
    expect(() => branchEndPosition(rule, a, grid)).toThrow();
  }
});

it('先按规则结算，无处落子才判和，仍可下且到上限才中止', () => {
  const a = createArchive({ ...config, maxMoves: 1 });
  const start = rule.create(a.config.settings);
  expect(outcomeAt(rule, a, grid, start, 0)).toBeNull();
  expect(outcomeAt(rule, a, grid, start, 1)).toMatchObject({ kind: 'aborted' });
  expect(outcomeAt(rule, a, grid, { ...start, settled: { kind: 'win', winner: 1 } }, 1)).toEqual({ kind: 'win', winner: 1 });
  expect(outcomeAt({ ...rule, legal: () => [] }, a, grid, start, 1)).toEqual({ kind: 'draw' });

  const big = rule.create({ ...rule.defaults(), cols: 5, rows: 5 });
  expect(declaredMaxMoves(rule, big, big.grid)).toBe(625);
  expect(maxMovesOf(rule, a, big.grid, big)).toBe(1);
  const { maxMoves: _, ...unbounded } = rule;
  expect(declaredMaxMoves(unbounded, big, big.grid)).toBe(FALLBACK_MAX_MOVES);
});
