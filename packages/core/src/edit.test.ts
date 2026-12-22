import { expect, it } from 'vitest';
import {
  activeOf, assertArchive, branchLength, branchMoves, branchNames, branchPath, forkPoint,
  isTrial, optionOn, withNote, type Archive,
} from './archive';
import { createBranch, deleteBranch, jumpTo, play, setSeats, switchBranch, undoPlan, undoTo } from './edit';
import { branchEndPosition, position } from './fold';
import { createRng } from './rng';
import { standardRule as rule } from './rules';
import { ai, grid, human, line, must } from './test/game';
import { mv } from './test/mv';

it('回看只能导航，开分支后才能从中间落子，推演不能继续分叉', () => {
  const root = line(4);
  const review = must(jumpTo(root, 1));
  expect(review.levels).toBe(root.levels);
  expect(activeOf(review)).toBe(4);
  expect(play(rule, review, grid, mv(0, 3)).ok).toBe(false);
  expect(setSeats(review, [ai, ai]).ok).toBe(false);
  const trial = must(createBranch(review, 1, true));
  expect(isTrial(trial)).toBe(true);
  expect(createBranch(trial, 1, true).ok).toBe(false);
  expect(setSeats(trial, [ai, ai]).ok).toBe(false);
  const next = must(play(rule, trial, grid, mv(0, 3)));
  expect(branchMoves(next, '1')).toEqual(branchMoves(root));
  expect(branchMoves(next)).toEqual(['0-0', '0-3']);
});

it('相同走法合并节点，备注只沿相同前缀共享。删分支、撤销只清不可达的备注', () => {
  const first = withNote(line(1), 0, '  开局  ');
  const root = withNote(must(play(rule, first, grid, mv(0, 1))), 1, '主线');
  const fork = must(createBranch(root, 0, false));
  const other = must(play(rule, fork, grid, mv(2, 0)));
  const both = withNote(must(play(rule, other, grid, mv(0, 1))), 1, '变化');
  expect(both.levels[1]!.options).toHaveLength(1);
  expect(optionOn(both, '1', 1)?.branches).toEqual(['1', both.branch]);
  expect(both.notes).toEqual({ '0-0': '开局', '0-0/0-1': '主线', '2-0/0-1': '变化' });
  const trial = must(createBranch(both, 2, true));
  const removed = must(deleteBranch(trial, both.branch));
  expect(branchNames(removed)).toEqual(['1']);
  expect(removed.notes).toEqual(root.notes);
  expect(must(undoTo(removed, 0)).notes).toBeUndefined();
  expect(deleteBranch(removed, '1').ok).toBe(false);
});

it('撤销区分人机、全 AI、推演与回看，撤过分叉点时保留另一分支的全部步数', () => {
  const root = line(4, [human, ai]);
  expect(undoPlan(root)).toMatchObject({ to: 2, deleted: 2 });
  expect(undoPlan(line(4, [ai, ai]))).toMatchObject({ to: 3, deleted: 1 });
  expect(undoPlan(must(jumpTo(root, 0)))).toMatchObject({ to: 0, deleted: 4 });
  const trial = must(createBranch(root, 4, true));
  expect(undoPlan(trial)).toMatchObject({ to: 3, barrier: 4 });
  const shorter = must(undoTo(trial, 1));
  expect(forkPoint(shorter)).toBe(1);
  expect(branchLength(shorter, '1')).toBe(4);
  const cut = must(undoTo(must(switchBranch(trial, '1')), 0));
  expect(branchLength(cut, trial.branch)).toBe(4);
  expect(forkPoint(cut, trial.branch)).toBe(0);
  expect(must(deleteBranch(cut, trial.branch)).levels).toEqual([]);
});

it('混合编辑后每条分支都能从开局重放，索引连续且光标有效', () => {
  const rng = createRng(31);
  let a: Archive = line(3);
  for (let i = 0; i < 500; i++) {
    const names = branchNames(a);
    const name = names[rng.int(names.length)]!;
    const at = rng.int(activeOf(a) + 1);
    switch (rng.int(7)) {
      case 0: a = createBranch(a, at, rng.next() < 0.3).archive; break;
      case 1: a = must(switchBranch(a, name)); break;
      case 2: a = deleteBranch(a, name).archive; break;
      case 3: a = must(undoTo(a, at)); break;
      default: {
        const moves = rule.legal(branchEndPosition(rule, a, grid), grid);
        if (moves.length) a = must(play(rule, must(jumpTo(a, activeOf(a))), grid, moves[rng.int(moves.length)]!));
      }
    }
    assertArchive(a);
    for (const branch of a.branches) {
      const path = branchPath(a, branch.name);
      position(rule, a, grid, path.length, path);
    }
  }
});
