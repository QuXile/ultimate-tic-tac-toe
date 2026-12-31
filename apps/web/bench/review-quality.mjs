// 用独立线程求出残局的所有候选结果，不把它们送进受测分析。只比较同一局面的完整表。
function truthOf(raw) {
  if (raw.choices.some(c => !c.exact)) return;
  const scores = new Map(raw.choices.map(c => [c.id, c.low]));
  const high = Math.max(...scores.values());
  const best = [...scores.keys()].filter(id => scores.get(id) === high);
  return { scores, best, high };
}

function checkPredictions(result, choices, pick, truth) {
  const { scores, high, best } = truth;
  const meaningful = best.length < scores.size;
  if (meaningful) {
    result.decisions++;
    if (pick) {
      result.recommended++;
      if (best.includes(pick.actual.id)) result.optimal++;
    }
    if (high === .5 && best.length === 1) {
      result.uniqueDraw++;
      if (pick?.actual.id !== best[0]) result.missedDraw++;
    }
  }
  for (const { actual, exact, grade, loss, ai } of choices) {
    const score = scores.get(actual.id);
    if (score === undefined) throw Error('求解与评估的合法落点不一致。');
    const delta = high - score;
    if (actual.low > 0 || actual.high < 1) {
      result.bounds++;
      if (score < actual.low || score > actual.high) result.wrongBounds++;
    }
    // 同结果和最佳都没有结果损失。其余已证分差最小为和棋与胜负间的 50 分。
    if (exact) {
      result.certified++;
      const bad = delta === 0 ? !['equal', 'best'].includes(grade) : grade !== 'blunder';
      const outside = typeof loss === 'number' ? loss !== delta : loss && (loss.low > delta || loss.high < delta);
      if (bad || outside) result.wrongGrades++;
    }
    if (!meaningful) continue;
    result.candidates++;
    if (!ai) result.unrated++;
    if (!delta) {
      result.optimalMoves++;
      if (ai?.grade === 'mistake' || ai?.grade === 'blunder') result.harsh++;
    } else if (ai?.grade === 'best') result.falseBest++;
  }
}

function compareSeeds(stats, a, b) {
  stats.pairs++;
  if (a.pick !== undefined && b.pick !== undefined) {
    stats.pickedBoth++;
    if (a.pick === b.pick) stats.samePick++;
    const common = a.picks.filter(id => b.picks.includes(id)).length;
    if (common) stats.overlap++;
    if (common === a.picks.length && common === b.picks.length) stats.sameSet++;
  }
  const key = a.grade + '/' + b.grade;
  stats.transitions[key] = (stats.transitions[key] ?? 0) + 1;
  if (a.grade === 'unrated' || b.grade === 'unrated') return;
  stats.ratedBoth++;
  if (a.grade === b.grade) stats.sameGrade++;
  if (typeof a.loss !== 'number' || typeof b.loss !== 'number') return;
  stats.numeric++;
  if (Math.abs(a.loss - b.loss) < .05) stats.underFive++;
}

export async function quality({ api, options, createHost, values, replay, measure, flags, repeat, seed }) {
  const games = Number(flags.games ?? (flags.input ? 1 : 4)), tail = Number(flags.tail), nodes = Number(flags.oracle);
  if (![games, tail, nodes].every(n => Number.isSafeInteger(n) && n > 0) || nodes > 256_000_000)
    throw Error('请检查 --games、--tail 和 --oracle（求解节点数）。');
  const truthHost = createHost();
  const proof = { ...options, proofNodes: nodes, goal: 'outcome', stepMs: 0, totalMs: 0, share: 1 };
  const quality = {
    games, tail, nodes, forced: 0, positions: 0, solved: 0, distinct: 0,
    elapsedMs: 0, searched: 0, proved: 0, rated: 0,
    decisions: 0, recommended: 0, optimal: 0, uniqueDraw: 0, missedDraw: 0,
    candidates: 0, unrated: 0, optimalMoves: 0, harsh: 0, falseBest: 0,
    bounds: 0, wrongBounds: 0, certified: 0, wrongGrades: 0,
  };
  const stability = { pairs: 0, pickedBoth: 0, samePick: 0, overlap: 0, sameSet: 0,
    ratedBoth: 0, sameGrade: 0, numeric: 0, underFive: 0, transitions: {} };
  const cases = [];
  try {
    await truthHost.prepare(proof, true);
    for (let i = 0; i < games; i++) {
      const gameSeed = (seed + i * 65537) >>> 0;
      const { cases: rows, moves } = replay(gameSeed, true);
      const samples = [], positions = [];
      for (const { state, count, id } of flags.all ? rows : rows.slice(-tail)) {
        if (count === 1) { quality.forced++; continue; }
        quality.positions++;
        const solved = await truthHost.analyze(state, proof, 0, true);
        if (solved.choices.length !== count) throw Error('求解返回的落点数与棋谱不符。');
        const truth = truthOf(solved);
        if (truth) {
          quality.solved++;
          if (truth.best.length !== count) quality.distinct++;
        }
        const readings = [];
        samples.push({ state, count, id, truth, readings });
        positions.push({ step: state.ply + 1, id, count, best: truth?.best, scores: truth && Object.fromEntries(truth.scores), readings });
      }
      // 每轮重建受测线程。保留同一轮中按棋谱顺序的查表复用，禁止第二轮接着第一轮求解。
      if (flags.reverse) samples.reverse();
      for (let n = 0; n < repeat && samples.length; n++) {
        const host = createHost();
        try {
          await host.prepare(options);
          for (const { state, count, id, truth, readings } of samples) {
            const searchSeed = (gameSeed + n * 1000001 + state.ply) >>> 0;
            const raw = await measure(host, state, searchSeed);
            const analysis = api.projectAnalysis(raw, true, api.ratingPolicy(values).distances);
            const choices = api.assessMoves(analysis, api.ratingPolicy(values));
            const pick = api.recommendation(choices);
            const actual = choices.find(c => c.actual.id === id);
            if (!actual || choices.length !== count) throw Error('受测局面的落点与棋谱不符。');
            quality.elapsedMs += raw.elapsedMs;
            quality.searched += raw.nodes;
            if (actual.exact) quality.proved++;
            if (actual.ai) quality.rated++;
            if (truth) checkPredictions(quality, choices, pick, truth);
            const picks = choices.filter(c => api.sharesPick(c, pick)).map(c => c.actual.id);
            readings.push({ searchSeed, grade: actual.ai?.grade ?? 'unrated', critical: actual.critical, brilliant: actual.brilliant, tempo: actual.tempo,
              loss: actual.ai?.loss, proofGrade: actual.grade, proofLoss: actual.loss, pick: pick?.actual.id,
              picks, units: raw.units, nodes: raw.nodes, proved: raw.proved });
            if (n % 2) compareSeeds(stability, readings[n - 1], readings[n]);
          }
        } finally { host.dispose(); }
      }
      if (flags.json) cases.push({ gameSeed, moves, positions });
    }
  } finally { truthHost.dispose(); }
  quality.elapsedMs = Math.round(quality.elapsedMs);
  if (quality.wrongBounds || quality.wrongGrades) process.exitCode = 1;
  return { quality, stability, ...(flags.json && { cases }) };
}
