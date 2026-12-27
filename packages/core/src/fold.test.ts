import { expect, it } from 'vitest';
import { branchPath, createArchive, FALLBACK_MAX_MOVES } from './archive';
import { createBranch, jumpTo, play } from './edit';
import { branchEndPosition, declaredMaxMoves, displayPosition, maxMovesOf, outcomeAt, position } from './fold';
import { gameRule as rule } from './rules';
import { config, grid, line, must } from './test/game';
import { mv } from './test/mv';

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
