import type { AnyRule, Rule } from '../../rule';
import { pairedStreams, randomRng } from '../../rng';
import type { NeuralEvaluation, WinRateEstimate } from '../../types';
import { decidedRate } from '../../winRate';
import { graphEncoder, type Position, type Predictor } from './graph';
import { infer, neuralSearch } from './search';

export async function evaluateNeural(
  game: AnyRule, state: unknown, options: NeuralEvaluation, timeLimitMs: number,
  load: () => Promise<Predictor>, rng = randomRng(),
): Promise<WinRateEstimate> {
  const rule = game as Rule<Position>;
  const initial = state as Position;
  const { grid } = initial;
  const outcome = rule.outcome(initial, grid);
  if (outcome) return decidedRate(outcome);
  const predict = await load();
  const { mode, visits, exploration, model } = options;
  const start = performance.now();
  const encode = graphEncoder(initial);
  if (mode === 'value') {
    const { probabilities } = await infer(predict, encode(initial, rule.legal(initial, grid)));
    if (initial.current === 1) probabilities.reverse();
    return {
      engine: mode, model, probabilities, proven: false, visits: 1,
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
  for (const streams of pairedStreams(rng)) {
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
    engine: mode, wins, draws, playouts: 2, plies, elapsedMs: performance.now() - start,
    decided: false, truncated: false,
  };
}
