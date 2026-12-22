import { expect, it } from 'vitest';
import { RULES } from '../rules';

it('混合决策在每套规则使用相同局面、执子方和限时，按对局进度合并建议', async () => {
  for (const rule of RULES) {
    const grid = rule.grid(rule.defaults());
    let state = rule.create(rule.defaults());
    const notes: string[] = [];
    const moves = () => rule.legal(state, grid);
    const dual = rule.ais.find(ai => ai.id === 'dual')!;
    const ai = dual.create({ timeLimitMs: 200, noteInfo: true }, {
      async run(request) {
        expect(request.state).toBe(state);
        expect(request.player).toBe(rule.current(state));
        expect(request.settings['timeLimitMs']).toBe(200);
        return moves()[request.aiId === 'mcts' ? 0 : 1]!;
      },
      note: text => notes.push(text),
    }, { next: () => 0, int: () => 0 });
    for (const index of [0, 1]) {
      const answer = await ai.selectMoveAsync!(state, rule.current(state));
      expect(answer).toEqual(moves()[index]);
      state = rule.apply(state, grid, answer);
    }
    expect(notes[0]).toContain('采用 MCTS');
    expect(notes[1]).toContain('采用 Minimax');
  }
});
