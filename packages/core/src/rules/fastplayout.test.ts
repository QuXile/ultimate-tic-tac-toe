import { expect, it } from 'vitest';
import { hasLineThrough } from '../grid';
import { createRng } from '../rng';
import { other, type Move, type Player } from '../types';
import { RULES, type ScoringState, type StandardState } from '.';

it('位图模拟与规则逐步执行的结果一致，包含跨宫计分、非空前缀和截断', () => {
  for (const rule of RULES) {
    for (const [cols, rows, k, lockWhen, lockRoute, crossLines, tieBreak] of [
      [2, 2, 2, 'never', 'end', false, 'moves'],
      [2, 2, 2, 'line', 'end', false, 'first'],
      [3, 3, 3, 'never', 'free', false, 'moves'],
      [3, 3, 3, 'line', 'free', false, 'none'],
      [4, 3, 2, 'bothStuck', 'free', true, 'second'],
      [3, 4, 3, 'anyStuck', 'end', false, 'first'],
      [4, 4, 4, 'never', 'end', true, 'moves'],
      [4, 5, 3, 'never', 'end', true, 'moves'],
      [5, 5, 5, 'line', 'free', false, 'none'],
      [5, 5, 4, 'line', 'free', true, 'none'],
      [5, 5, 5, 'never', 'end', true, 'moves'],
      [3, 3, 3, 'never', 'end', true, 'moves'],
    ] as const) {
      const routing = cols === 3 && rows === 3 ? '3x3:2,2,5,4,3,7,8,2,1' : 'flipX';
      const settings = { ...rule.defaults(), cols, rows, k, lockWhen, lockRoute, crossLines, tieBreak, routing, race: !crossLines };
      const grid = rule.grid(settings);
      const full = grid.cells * grid.boards;
      const start = rule.create(settings);
      for (let seed = 0; seed < 8; seed++) {
        const rng = createRng(103 + seed);
        let s = start;
        const advance = (n: number) => {
          const path: Move[] = [];
          while (path.length < n && !rule.outcome(s, grid)) {
            const legal = rule.legal(s, grid);
            const move = legal[rng.int(legal.length)]!;
            s = rule.apply(s, grid, move);
            path.push(move);
          }
          return path;
        };
        advance(seed % 2 ? Math.floor(full / 4) : 0);
        const engine = rule.fastPlayout!(s, grid);
        const cap = seed === 2 ? 3 : full;
        const roll = createRng(seed);
        const mcts = seed % 4 !== 0 && !rule.outcome(s, grid);
        let result, proven;
        if (mcts) {
          const path = advance(seed % 3);
          const legal = rule.legal(s, grid);
          if (!legal.length) continue;
          const index = rng.int(legal.length);
          result = engine.expand(createRng(seed), cap, path, path.length ? index : legal[index]!);
          s = rule.apply(s, grid, legal[index]!);
          proven = result.proven;
          expect(result.move).toEqual(legal[index]);
          expect(result.replies).toBe(rule.legal(s, grid).length);
        } else result = engine.runWith(createRng(seed), cap);

        let plies = 0;
        const decisions = new Set<Player>();
        while (plies < cap && !rule.outcome(s, grid)) {
          let moves = rule.legal(s, grid);
          if (moves.length > 1) decisions.add(rule.current(s));
          const state = s as StandardState | ScoringState;
          const local = !('crossLines' in state && state.crossLines) || k < Math.max(rows, cols);
          if (mcts && local) {
            const wins = (p: Player) => moves.filter(m => state.owners?.[m.board] == null &&
              hasLineThrough(state.cells, grid, m.board, m.cell, p));
            const take = wins(state.current);
            if (state.nextBoard !== null) {
              const preferred = take.length ? take : wins(other(state.current));
              if (preferred.length) moves = preferred;
            } else if (state.owners && take.length) {
              const ends = take.filter(m => (rule.apply(s, grid, m) as StandardState).winner === state.current);
              const options = ends.length ? ends : take;
              const boards = [...new Set(options.map(m => m.board))];
              const board = boards[roll.int(boards.length)];
              moves = options.filter(m => m.board === board);
            }
          }
          s = rule.apply(s, grid, moves[roll.int(moves.length)]!);
          plies++;
        }
        expect(result.plies).toBe(plies);
        const end = rule.outcome(s, grid);
        expect(result.outcome).toEqual(end ?? { kind: 'draw' });
        if (mcts) expect(proven).toBe(!!end && [...decisions].every(p => end.kind === 'win' && end.winner === p));
      }
    }
  }
});
