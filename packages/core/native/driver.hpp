// 选点和温度采样与搜索一起执行，通常只需把最终落点传回宿主。
static int choose(double *values, int count, double temperature, Rng &rng) {
  int best = 0;
  for (int i = 1; i < count; ++i) if (values[i] > values[best]) best = i;
  if (temperature <= 0 || count < 2) return best;
  const double high = values[best];
  double sum = 0;
  for (int i = 0; i < count; ++i) sum += values[i] = exponential((values[i] - high) / temperature);
  double t = rng.uniform() * sum;
  for (int i = 0; i < count; ++i) if ((t -= values[i]) < 0) return i;
  return best;
}

static int selectChild(int unit, double temperature, Rng &rng) {
  if (reply.count <= 1) return 0;
  const int lost = 2 - request.side;
  int available = 0, only = 0, draw = -1;
  for (int i = 0; i < reply.count; ++i) {
    const int outcome = reply.children[i][3];
    if (outcome == request.side + 1) return i;
    if (outcome != lost) { ++available; only = i; }
    if (outcome == 3 && draw < 0) draw = i;
  }
  if (available == 1) return only;
  double values[MOVES];
  for (int i = 0; i < reply.count; ++i) {
    const auto &c = reply.children[i];
    if (available && c[3] == lost) { values[i] = -__builtin_inf(); continue; }
    const double rank = c[1] + .5 * c[2] / (double(c[1]) * unit + abs(c[2]));
    values[i] = temperature > 0 ? logarithm(rank) : rank;
  }
  const int best = choose(values, reply.count, temperature, rng);
  const auto &c = reply.children[best];
  return draw >= 0 && !c[3] && c[2] < .5 * c[1] * unit ? draw : best;
}

template<class State, bool general = false>
static bool simulate(double exploration, int batch, double temperature) {
  if (!grow(1 + rootMoves.count)) return false;
  SearchTree<State, general> tree(request);
  int remaining = request.work - reply.reused;
  do {
    const int n = batch ? min(remaining, batch) : remaining;
    const bool ok = request.job == Estimate ? tree.template advance<false>(n, exploration)
                                            : tree.template advance<true>(n, exploration);
    if (!ok) return false;
    remaining -= n;
    if (!remaining || pool[0].count < 0) break;
    if (checkTime()) { reply.timedOut = 1; break; }
  } while (true);
  tree.finish(reply, rootMoves.count);
  if (request.job != Estimate) {
    Rng rng{reply.seed};
    const auto &child = reply.children[selectChild(State::unit, temperature, rng)];
    reply.pick = rootMoves.pickImage(child[0], rng);
    reply.selected = child[1];
    reply.seed = rng.seed;
  }
  return true;
}

static void insert(Candidate *moves, int i, int m, int rank) {
  while (i && rank > moves[i - 1].rank) {
    moves[i] = moves[i - 1];
    --i;
  }
  moves[i] = {m, rank};
}

template<class Engine> static Engine &minimaxEngine() {
  static Engine engine;
  return engine;
}

// 按深度提交整轮排序。超时只能返回上一轮，初始候选由正式规则给出。
template<class Engine, class Board>
static bool minimax(int batch, double temperature, bool deadline) {
  const int margin = temperature == 0 ? 0 : 1 + int(__builtin_ceil(40 * temperature));
  Engine &engine = minimaxEngine<Engine>();
  Board root;
  root.init();
  const int n = rootMoves.count, limit = min(request.work, grid.n * grid.n - request.ply);
  const bool timed = batch != 0;
  interval = countdown = min(256, batch);
  const int checkMask = n > 4 * grid.n ? 3 : 31;
  if (!engine.reset(limit, (request.cap > 0 || deadline) && limit >= 14)) return false;
  Candidate moves[MOVES];
  int ranks[MOVES];
  engine.order(root, -1, ranks, true);
  for (int i = 0; i < n; ++i) {
    const int m = rootMoves.items[i];
    insert(moves, i, m, ranks[m]);
  }
  reply.pick = moves[0].m;
  double scores[MOVES];
  reply.visits = 0;
  for (int d = min(2, limit); d <= limit; ++d) {
    if (timed && checkTime()) { reply.timedOut = 1; break; }
    int alpha = -INF;
    for (int i = 0; i < n; ++i) {
      if (timed && i && !(i & checkMask) && checkTime()) { reply.timedOut = 1; break; }
      const int m = moves[i].m, v = engine.probe(root, m, d, alpha, INF, i != 0);
      if (reply.timedOut) break;
      alpha = max(alpha, v - margin);
      insert(moves, i, m, v);
    }
    if (reply.timedOut) break;
    reply.visits = d;
    reply.pick = moves[0].m;
    if (temperature > 0) for (int i = 0; i < n; ++i) {
      reply.children[i][0] = moves[i].m;
      scores[i] = moves[i].rank;
    }
    if (abs(alpha + margin) >= MATE - MOVES) break;
  }
  if (temperature > 0 && reply.visits) {
    Rng rng{request.seed};
    reply.pick = reply.children[choose(scores, n, temperature, rng)][0];
    reply.seed = rng.seed;
  }
  reply.nodes = u32(engine.nodes);
  reply.high = u32(engine.nodes >> 32);
  return true;
}

static void randomGames(int batch) {
  general::State start{};
  start.init();
  Rng rng{request.seed};
  const int cap = request.cap > 0 ? request.cap : MOVES;
  int results[4]{};
  for (int i = 0; i < request.work; ++i) {
    if (i && batch && !(i % batch) && checkTime()) { reply.timedOut = 1; break; }
    general::State s = start;
    const int m = rootMoves.items[rng.sample(rootMoves.count)];
    int result = s.put(m / grid.n, m % grid.n), steps = 1;
    while (!result && steps < cap) {
      result = s.play(s.at(rng.sample(s.count())));
      ++steps;
    }
    ++results[result ? result : 3];
    reply.plies += steps;
    ++reply.visits;
  }
  reply.firstWins = results[1];
  reply.secondWins = results[2];
  reply.draws = results[3];
  reply.seed = rng.seed;
}

static int run(double exploration, int batch, double temperature, bool timed) {
  if (!request.valid()) return -1;
  grid.configure();
  if (!request.classic() && request.strategy != grid.profile) return -1;
  __builtin_memset(&reply, 0, __builtin_offsetof(Reply, children));
  reply.seed = request.seed;
  reply.kernel = request.classic() || (request.cap && request.job != Minimax) ? General : request.kernel(grid.profile);
  if (request.job == Random) {
    Turn t;
    t.load();
    rootMoves.list(t);
  } else rootMoves.prepare(request.job != Minimax);
  if (!rootMoves.count) return -1;
  // 策略标注用空分布表示被迫走法。对称合并后只剩一个代表时仍需区分等价落点。
  if (request.job == Label && rootMoves.count == 1 && rootMoves.sym == 1) {
    reply.pick = rootMoves.items[0] & 1023;
    return 1;
  }
  if (batch) {
    const int shift = grid.n > 16 ? (rootMoves.count > 4 * grid.n ? 6 : 4) : grid.n > 9 ? 1 : 0;
    batch = max(1, batch >> shift);
  }
  if (request.job == Random) { randomGames(batch); return 1; }
  if (!request.work) {
    Rng rng{request.seed};
    reply.pick = rootMoves.items[rng.sample(rootMoves.count)] & 1023;
    reply.seed = rng.seed;
    reply.nodes = 1;
    return 1;
  }
  // 仅选点时唯一候选只需走一次。标注策略和评估仍按完整预算采样。
  if (rootMoves.count == 1 && (request.job == Mcts || request.job == Minimax)) request.work = 1;
  if (reply.kernel == Scoring || (request.job == Minimax && !grid.scoring && grid.small())) {
    prepareSmall(grid.scoring);
    if (grid.lead) prepareLead();
    if (request.job == Minimax) prepareBounds(grid.scoring);
  }
  if (request.job == Minimax) {
    switch (reply.kernel) {
      case Standard:
        prepareMacro();
        return minimax<standard::Engine, standard::Board>(batch, temperature, timed);
      case Scoring: return minimax<points::Engine, points::Board>(batch, temperature, timed);
      default: return minimax<general::Engine, general::Board>(batch, temperature, timed);
    }
  }
  switch (reply.kernel) {
    case Standard: return simulate<standard::State>(exploration, batch, temperature);
    case Scoring: return simulate<points::State>(exploration, batch, temperature);
    default: return simulate<general::State, true>(exploration, batch, temperature);
  }
}
