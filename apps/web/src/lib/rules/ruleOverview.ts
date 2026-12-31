import {
  FALLBACK, METRICS, OWNERSHIP, gameRule, openingLabel, openingMasks, routingName,
  scoring, victoryLabels, type Settings,
} from '@uttt/core';

const bans = gameRule.settings().find(f => f.key === 'banX')!.options!;

// 预设摘要按生效规则显示连线长度和结算条件。
export function ruleOverview(settings: Settings) {
  const state = gameRule.create(settings);
  const { grid, goals } = state;
  const lines = [
    '宫内连 ' + grid.k + ' 子',
    goals.crossK && '宫间连 ' + goals.crossK + ' 子',
    (goals.winMacro || goals.macroWeight || goals.ranking.includes('macro')) && '全盘连 ' + goals.macroK + ' 宫',
  ].filter(Boolean).join(' · ');
  const finish = [
    '无处可下', state.unavailable === 'end' && '目标宫不可用',
    goals.limit && '满 ' + goals.limit + ' 手', goals.allOwned && '所有宫均有归属',
  ].filter(Boolean).join('、');
  const ban = state.ban.map(value => bans.find(o => o.value === value)!.label);
  const { formula } = scoring(goals);
  return {
    state, grid, masks: openingMasks(grid, settings), ban,
    size: grid.cols + ' × ' + grid.rows, lines, finish, opening: openingLabel(settings),
    routing: routingName(settings['routing']), ownership: OWNERSHIP[goals.ownership][0],
    victory: victoryLabels(goals).join(' 或 ') || '仅在终局比较',
    scoring: formula || '不计分',
    order: [...goals.ranking.map(key => METRICS[key]), FALLBACK[goals.fallback]].join(' → '),
  };
}
