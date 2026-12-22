import { expect, it } from 'vitest';
import { createRng } from '../rng';
import { RULES } from '../rules';
import { other } from '../types';

it('随机 AI 遵守轮次和落子限制，注入相同随机源时走法一致', async () => {
  for (const rule of RULES) {
    const grid = rule.grid(rule.defaults());
    const ai = () => rule.ais.find(a => a.id === 'random')!.create({}, undefined, createRng(7));
    const a = ai(), b = ai();
    let state = rule.create(rule.defaults());
    expect(() => a.selectMove(state, other(rule.current(state)))).toThrow();
    while (!rule.outcome(state, grid)) {
      const player = rule.current(state);
      const move = await a.selectMove(state, player);
      expect(move).toEqual(await b.selectMove(state, player));
      state = rule.apply(state, grid, move);
    }
    expect(() => a.selectMove(state, rule.current(state))).toThrow();
  }
});
