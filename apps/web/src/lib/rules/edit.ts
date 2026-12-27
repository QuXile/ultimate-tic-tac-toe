import { GOALS, METRIC_KEYS, WEIGHTS, gameRule, ownershipBan, readRanking, scoring, type Metric, type Settings } from '@uttt/core';

type Score = ReturnType<typeof scoring>;

// 总分和它的所有分项中，最后比较的一项已由前面各项决定。
function implied(order: readonly Metric[], score: Score) {
  const keys: Metric[] = ['score', ...score.parts.map(p => p.metric)];
  const compared = order.filter(k => keys.includes(k));
  if (compared.length !== keys.length) return;
  const last = compared.at(-1);
  return last === 'territory' && order.includes('earlier') ? undefined : last;
}

function singleGoal(score: Score) {
  if (score.parts.length !== 1) return;
  const part = score.parts[0]!;
  return Object.entries(GOALS).find(([, metric]) => metric === part.metric)?.[0];
}

export function winChoices(s: Settings, score: Score) {
  const single = singleGoal(score);
  return Object.entries(GOALS).filter(([key, metric]) => {
    if (s[key]) return true;
    if (metric === 'territory' && s['ownership'] === 'none') return false;
    if (metric === 'score') return !!score.parts.length && (!single || !s[single] && single !== 'target');
    return key !== single || key === 'target' && !s['goalScore'];
  });
}

export function comparisonChoices(s: Settings, order: Metric[], score: Score) {
  const single = score.parts.length === 1 && score.parts[0]!.metric;
  return METRIC_KEYS.filter(key => {
    if (key === 'earlier' || order.includes(key) || key === 'macro' && s['winMacro']) return false;
    if ((key === 'territory' || key === 'macro') && s['ownership'] === 'none') return false;
    if (single === 'territory' ? key === 'score' : key === single) return false;
    return implied([...order, key], score) !== key;
  });
}

export function editRules(before: Settings, patch: Settings) {
  const next = { ...before, ...patch };
  const cols = Number(next['cols']), rows = Number(next['rows']);
  const boards = cols * rows, short = Math.min(cols, rows);
  const own = next['ownership'] !== 'none';

  for (const key of ['k', 'macroK', 'crossK']) {
    if (Number(next[key]) > (key === 'crossK' ? short ** 2 : short)) next[key] = 0;
  }
  if (Number(next['target']) > boards) next['target'] = -1;
  if (Number(next['limit']) > boards ** 2) next['limit'] = boards ** 2;

  if (!own) {
    for (const key of ['banX', 'banO']) if (ownershipBan(next[key])) next[key] = 'never';
    Object.assign(next, { winMacro: false, target: 0, allOwned: false, boardWeight: 0, macroWeight: 0 });
  }
  const score = scoring(next);
  if (!score.parts.length) next['goalScore'] = 0;
  const order = readRanking(next['ranking']).filter(metric => {
    if (metric === 'macro') return own && !next['winMacro'];
    if (metric === 'territory') return own;
    if (metric === 'earlier') return next['ownership'] === 'first';
    return metric !== 'score' || score.parts.length > 0;
  });

  if ('ownership' in patch || WEIGHTS.some(p => p.key in patch)) {
    const duplicate = implied(order, score);
    if (duplicate) order.splice(order.indexOf(duplicate), 1);
    const goal = singleGoal(score);
    if (goal && next[goal] && next['goalScore']) {
      const count = next[goal] === -1 ? Math.floor(boards / 2) + 1 : Number(next[goal]);
      const byPoints = Math.ceil(Number(next['goalScore']) / Number(next[score.parts[0]!.key]));
      next[count < byPoints || count === byPoints && goal === 'target' ? 'goalScore' : goal] = 0;
    }
  }
  next['ranking'] = order.join(',');

  const adjusted = gameRule.settings().filter(({ key }) => !(key in patch) && before[key] !== next[key]).map(def => def.label);
  return { before, next, adjusted };
}
