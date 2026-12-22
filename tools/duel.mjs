import { advance, load } from './engine.mjs';

const { GAMES = '20', AI = 'minimax', OPPONENT, ITERATIONS = '2000', DEPTH = '6', MS = '1000',
  RULE, SIZE = '3', START = '0,3,6,9,12,15,18,24', SEED = '24520', CROSS } = process.env;
const openings = START.split(',').map(Number);
const current = await load();
const opponent = process.argv[2] ? await load(process.argv[2]) : current;
const opponentId = OPPONENT ?? (opponent === current ? 'mcts' : AI);
const settings = { budget: +MS ? 'both' : 'work', iterations: +ITERATIONS, depth: +DEPTH, timeLimitMs: +MS };
for (const rule of current.RULES) {
  if (RULE && !rule.meta.id.startsWith(RULE)) continue;
  const rival = opponent.RULES.find(r => r.meta.id === rule.meta.id);
  if (!rival) continue;
  const config = { ...rule.defaults(), cols: +SIZE, rows: +SIZE };
  if (rule.meta.id.startsWith('scoring') && CROSS === '1') config.crossLines = true;
  const grid = rule.grid(config);
  const rivalGrid = rival.grid(config);
  const results = [0, 0, 0];
  const elapsed = [0, 0];
  const moves = [0, 0];
  const factories = [rule.ais.find(a => a.id === AI), rival.ais.find(a => a.id === opponentId)];
  if (factories.some(a => !a)) continue;
  for (let i = 0; i < +GAMES; i++) {
    const pair = Math.floor(i / 2);
    const seed = +SEED + pair * 157;
    const ais = factories.map((f, j) => f.create(settings, undefined, current.createRng(seed + (i % 2 ^ j))));
    const opening = openings[pair % openings.length];
    let state = advance(current, rule, config, opening, seed);
    let other = advance(opponent, rival, config, opening, seed);
    if (rule.outcome(state, grid)) {
      state = rule.create(config);
      other = rival.create(config);
    }
    while (!rule.outcome(state, grid)) {
      const side = i % 2 ^ state.current;
      const start = performance.now();
      const move = ais[side].selectMove(side ? other : state, state.current);
      elapsed[side] += performance.now() - start;
      moves[side]++;
      state = rule.apply(state, grid, move);
      other = rival.apply(other, rivalGrid, move);
    }
    const result = rule.outcome(state, grid);
    const check = rival.outcome(other, rivalGrid);
    if (result.kind !== check?.kind || result.winner !== check.winner) throw new Error('两个版本的终局判定不一致');
    results[result.kind === 'win' ? i % 2 ^ result.winner : 2]++;
  }
  console.log(rule.meta.name, SIZE, AI, 'vs', opponentId, '胜/负/和', results.join('/'),
    '每步毫秒', elapsed.map((t, i) => (t / moves[i]).toFixed(2)).join(' / '));
}
