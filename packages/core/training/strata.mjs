const quotas = { natural: 6, opening: 5, middle: 4, tactical: 3, repeat: 2 };
const cycle = Object.entries(quotas).flatMap(([kind, count]) =>
  Array.from({ length: count }, (_, n) => ({ kind, n, at: (n + .5) / count }))
).sort((a, b) => a.at - b.at);
const tactics = ['onlyDefense', 'trap', 'claim', 'free', 'endgame'];
const code = m => m.board * 9 + m.cell;

export function makeStrata({ gameRule: rule, createRng, linesOf }) {
  const root = rule.create(rule.defaults()), { grid } = root;
  const groups = rule.symmetryGroups(root, grid, rule.legal(root, grid));
  const minimax = rule.ais.find(a => a.id === 'minimax');
  const play = (state, move) => rule.apply(state, grid, move);
  const legal = state => rule.legal(state, grid);
  const wins = state => legal(state).some(m => play(state, m).settled?.kind === 'win');

  function suitable(state, moves, tactic) {
    if (moves.length < 2) return false;
    if (tactic === 'free' && !moves.some(m => m.board !== moves[0].board)) return false;
    const claimed = state.owners.map(owner => owner !== null);
    if (tactic === 'endgame' && claimed.filter(Boolean).length < 6) return false;
    if (!linesOf(grid).some(line => [0, 1].some(p => line.every(b => !claimed[b] || state.owners[b] === p)))) return false;
    const children = moves.map(m => play(state, m));
    if (children.some(s => s.settled?.kind === 'win')) return false;
    const safe = children.filter(s => !wins(s));
    if (tactic === 'onlyDefense') return safe.length === 1;
    if (safe.length < 2) return false;
    if (tactic === 'trap') return safe.length < moves.length;
    if (tactic === 'claim') return safe.some(s => s.owners !== state.owners) && safe.some(s => s.owners === state.owners);
    return true;
  }

  return index => {
    const { kind, n } = cycle[index % cycle.length];
    if (kind === 'natural') return { kind, moves: [] };
    const rank = Math.floor(index / cycle.length) * quotas[kind] + n;
    const repeatGroup = Math.floor(rank / 100) * 5 + rank % 5;
    const repeated = kind === 'repeat';
    const ordinal = repeated ? repeatGroup : rank;
    const openingClass = ordinal % groups.length;
    const round = Math.floor(ordinal / groups.length);
    const orbit = groups[openingClass];
    const first = orbit[round % orbit.length];
    const meta = { kind, openingClass };
    if (repeated) Object.assign(meta, { repeatGroup, repeatIndex: Math.floor(rank / 5) % 20 });
    if (kind === 'tactical') meta.tactic = tactics[(ordinal + round) % tactics.length];

    // 同组复弈只复用起点种子。探索前缀不计入参考棋手的标签。
    const rng = createRng(618210000 + (repeated ? 100000 + repeatGroup : index));
    const length = kind === 'opening' ? (round % 5 === 0 ? 1 : 5 + rng.int(8))
      : kind === 'middle' ? 13 + rng.int(24)
      : kind === 'tactical' ? 20 + rng.int(15)
      : repeatGroup % 34 === 0 ? 1 : [7, 14, 25, 37][repeatGroup % 4] + rng.int(6);
    const prefix = minimax.create({ budget: 'work', depth: 3, temperature: 4 }, undefined, rng);
    for (;;) {
      let state = play(root, first);
      const moves = [code(first)];
      while (!rule.outcome(state, grid)) {
        const options = legal(state);
        if (moves.length >= length) {
          if (length <= 12 || suitable(state, options, meta.tactic)) return { ...meta, moves };
          if (!meta.tactic) break;
        }
        const explore = moves.length < 12 && rng.int(5) === 0;
        const move = explore ? options[rng.int(options.length)] : prefix.selectMove(state, state.current);
        moves.push(code(move));
        state = play(state, move);
      }
    }
  };
}
