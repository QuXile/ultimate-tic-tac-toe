import { completedLines, linesOf, resolveGrid, type Grid } from '../grid';
import { boardView, commonRules, createPosition, defaultSettings, gameSettings, mechanics, type Position } from '../mechanics';
import { goalsOf, goalsSummary, METRICS, WEIGHTS } from '../mechanics/goals';
import { withAIs } from '../ai';
import type { Outcome, RuleInfo, Settings } from '../types';

type Column = 'score' | 'territory' | 'local' | 'cross' | 'macro';
const short = { score: '总分', territory: '宫数', local: '宫内线', cross: '宫间线', macro: '全盘连宫' };
const victory = { macro: '全盘连宫', score: '总分达标', territory: '达到目标宫数',
  local: '宫内连线达标', cross: '宫间连线达标' };

function decision(s: Position) {
  const key = s.decision;
  if (!key) return '按平局规则获胜';
  if (key === 'earlier' || key === 'fewer') return METRICS[key];
  if (s.end === 'victory') return victory[key];
  return key === 'score' ? '总分更高' : METRICS[key] + '更多';
}

export function metricCounts(s: Position, key: Column): readonly [number, number] {
  if (key === 'score') return s.scores;
  if (key === 'cross') return s.spanning;
  if (key === 'local') return s.local;
  const counts: [number, number] = [0, 0];
  if (key === 'territory') {
    for (const owner of s.owners) if (owner !== null) counts[owner]++;
  } else {
    for (const line of linesOf({ ...s.grid, k: s.goals.macroK })) {
      const owner = s.owners[line[0]!];
      if (owner != null && line.every(i => s.owners[i] === owner)) counts[owner]++;
    }
  }
  return counts;
}

function info(s: Position, _grid: Grid, outcome: Outcome | null): RuleInfo | null {
  const g = s.goals;
  const parts = WEIGHTS.filter(({ key }) => g[key]);
  const targets = { score: g.goalScore, territory: g.target, local: g.goalLocal, cross: g.goalCross, macro: 0 };
  const columns = new Set<Column>();
  for (const key of Object.keys(targets) as Column[]) if (targets[key]) columns.add(key);
  for (const key of g.ranking) if (key !== 'earlier' && key !== 'fewer') columns.add(key);
  if (parts.length) columns.add('score');
  if (g.ownership !== 'none') columns.add('territory');
  const [main, ...others] = columns;
  const same = parts.length === 1 && g[parts[0]!.key] === 1 ? parts[0]!.metric : undefined;
  if (!main) return null;
  const duplicate = main === 'score' ? same : main === same ? 'score' : undefined;
  const extra = others.find(key => key !== duplicate || targets[main] && targets[key]);
  return {
    title: targets[main] ? short[main] + ' / ' + targets[main] : METRICS[main],
    values: metricCounts(s, main), decision: outcome?.kind === 'win' ? decision(s) : undefined,
    extra: extra ? { title: short[extra], values: metricCounts(s, extra) } : undefined,
    curves: main === 'score' ? [{ label: '分差', value: s.scores[0] - s.scores[1], axis: 'right', centered: true }] : undefined,
  };
}

export const gameRule = withAIs<Position>({
  ...commonRules,
  meta: { id: 'uttt', name: '终极井字棋', version: '3.0.0', description: '自定义落子、归属、计分和胜负条件。' },
  settings: () => gameSettings,
  defaults: () => ({ ...defaultSettings }),
  create: createPosition,
  view(s, grid, selectable) {
    const view = boardView(s, grid, selectable);
    const g = s.goals;
    return g.localWeight || g.goalLocal || g.crossK || g.ranking.includes('local')
      ? { ...view, ...completedLines(s) } : view;
  },
  info,
  describeSettings(values: Settings) {
    return mechanics.describe(values, ...goalsSummary(goalsOf(values, resolveGrid(values))));
  },
});

export function ruleById(id: string) {
  if (id !== gameRule.meta.id) throw Error('不支持这一版本的对局规则。');
  return gameRule;
}
