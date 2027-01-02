import type { Rule } from '../../rule';
import { pairedStreams, randomRng } from '../../rng';
import type { ModelPrediction, Move, NeuralEvaluation, WinRateBudget, WinRateEstimate } from '../../types';
import { decidedRate } from '../../winRate';
import { graphEncoder, type Predictor } from './graph';
import type { Position } from '../../engine';
import { infer, neuralSearch } from './search';

export async function evaluateNeural(
  rule: Rule, initial: Position, { neural: options, timeLimitMs, playouts }: WinRateBudget & { neural: NeuralEvaluation },
  load: () => Promise<Predictor>, rng = randomRng(),
): Promise<WinRateEstimate> {
  const { grid } = initial;
  const outcome = rule.outcome(initial, grid);
  if (outcome) return decidedRate(outcome);
  const predict = await load();
  const { mode, visits, exploration, model } = options;
  const start = performance.now();
  const encode = graphEncoder(initial);
  if (mode === 'value') {
    const legal = rule.legal(initial, grid);
    // 首步后限制已失效。只在实际可选格中选代表，判断等价性时仍保留落子映射。
    const groups = !initial.ply && predict.symmetric
      ? rule.symmetryGroups?.({ ...initial, nextBoard: null, opening: null }, grid, legal) : undefined;
    const choices = initial.ply ? [undefined] : groups?.map(([m]) => m!) ?? legal;
    const readings: { move: Move; probabilities: ModelPrediction['probabilities'] }[] = [];
    let opening: Move | undefined, probabilities: ModelPrediction['probabilities'] | undefined;
    let best = -Infinity, buffer: Float32Array | undefined;
    for (const move of choices) {
      const state = move ? rule.apply(initial, grid, move) : initial;
      const end = move && rule.outcome(state, grid);
      let p: ModelPrediction['probabilities'];
      if (end) p = end.kind !== 'win' ? [0, 1, 0] : end.winner ? [0, 0, 1] : [1, 0, 0];
      else {
        const graph = encode(state, move ? rule.legal(state, grid) : legal, buffer);
        buffer = graph.nodes;
        const { probabilities: [win, draw, loss] } = await infer(predict, graph, 'value');
        p = state.current ? [loss, draw, win] : [win, draw, loss];
      }
      if (move) readings.push({ move, probabilities: p });
      const score = p[0] + p[1] / 2;
      if (score > best) {
        best = score;
        probabilities = p;
        opening = move;
      }
    }
    if (!probabilities) throw Error('当前局面没有合法落点。');
    return {
      engine: mode, model, probabilities, opening, proven: false, visits: choices.length,
      ...(opening && { openings: { symmetric: !!groups, choices: readings } }),
      elapsedMs: performance.now() - start, decided: false, playouts: 0,
    };
  }
  if (mode === 'puct') {
    const result = await neuralSearch(rule, initial, predict, {
      mode: 'evaluate', limit: visits, timeLimitMs, exploration, temperature: 0, rng,
    }, encode);
    return {
      engine: mode, model, probabilities: result.probabilities, proven: result.proven,
      visits: result.visits, elapsedMs: result.elapsed, decided: false, playouts: 0,
    };
  }

  const wins: [number, number] = [0, 0];
  let draws = 0, plies = 0;
  for (const streams of pairedStreams(rng, playouts)) {
    let current = initial;
    for (let step = 0; ; step++) {
      const end = rule.outcome(current, grid);
      if (end) {
        if (end.kind === 'win') wins[end.winner]++;
        else draws++;
        plies += step;
        break;
      }
      const { move } = await neuralSearch(rule, current, predict, {
        mode: 'puct', limit: visits, exploration, timeLimitMs: 0, temperature: step < 8 ? 1 : 0, rng: streams[current.current],
      }, encode);
      current = rule.apply(current, grid, move);
    }
  }
  return {
    engine: mode, neural: options, wins, draws, playouts, plies, elapsedMs: performance.now() - start,
    decided: false, truncated: false,
  };
}
