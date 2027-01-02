import {
  ANY_OPENING, EVALUATIONS, budgetIsOff, evaluationIssue, resolveEvaluation, searchPlan, validateConfig,
} from '@uttt/core';
import { modelsFor } from '../../../models/catalog';
import { game } from '../game.svelte';
import { prefs } from '../prefs.svelte';
import { params } from '../params.svelte';

const opening = $derived(game.room.guest || params.inspectRules ? game.config : prefs.draft.config);
// 首步不影响模型适用性和手数上限。仅首步草稿非法时，热力图仍能评估全盘。
const heatmap = $derived(opening
  ? { ...opening, settings: { ...opening.settings, ...ANY_OPENING } }
  : validateConfig(game.rule, { ...prefs.settings, ...ANY_OPENING }, prefs.seats).config);
const openingModels = $derived.by(() => {
  const config = opening ?? heatmap;
  return !config || config === game.config ? game.analysisModels : modelsFor(config.settings, game.catalog);
});

export function openingEvaluation(id: keyof typeof EVALUATIONS) {
  const config = id === 'heatmap' ? heatmap : opening;
  const models = openingModels;
  const budget = resolveEvaluation(prefs.options[`${id}Budget`], models, id);
  const goal = prefs.options[`${id}Tolerance`];
  const blocked = !game.room.ratesAllowed ? '房间已关闭评估' : budgetIsOff(budget) ? '已关闭'
    : !config ? '请先修正规则设置' : evaluationIssue(budget, models);
  // 逐手对弈使用棋手搜索，快速模拟使用估算优化。两种范围都以规则页的草稿为准。
  const plan = !blocked && !budget.neural ? searchPlan(models.profile, 'mcts', budget.strategy, !budget.movePlayouts) : undefined;
  return { config, models, budget, goal, blocked, plan };
}
