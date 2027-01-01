import {
  ANY_OPENING, EVALUATIONS, budgetIsOff, evaluationIssue, resolveEvaluation, validateConfig, type Settings,
} from '@uttt/core';
import { modelsFor } from '../../../models/catalog';
import { game } from '../game.svelte';
import { prefs } from '../prefs.svelte';
import { params, type EvaluationTarget } from '../params.svelte';
import { evaluationSource, evaluationPatch, type Method } from './copy';

const opening = $derived(game.room.guest || params.inspectRules ? game.config : prefs.draft.config);
// 首步不影响模型适用性和手数上限。仅首步草稿非法时，热力图仍能评估全盘。
const heatmap = $derived(opening
  ? { ...opening, settings: { ...opening.settings, ...ANY_OPENING } }
  : validateConfig(game.rule, { ...prefs.settings, ...ANY_OPENING }, prefs.seats).config);
const openingModels = $derived.by(() => {
  const config = opening ?? heatmap;
  return !config || config === game.config ? game.analysisModels : modelsFor(config.settings, game.catalog);
});

export function evaluationTarget(id: EvaluationTarget) {
  const source = id === 'rating' ? game.config : opening;
  const config = id === 'heatmap' ? heatmap : source;
  const models = id === 'rating' ? game.analysisModels : openingModels;
  const raw = id === 'rating' ? prefs.rating : prefs.appSettings;
  return { id, models, config, source: source ?? config, raw, ...evaluationSource(id, raw) };
}

export function openingEvaluation(id: keyof typeof EVALUATIONS) {
  const { config, models } = evaluationTarget(id);
  const budget = resolveEvaluation(prefs.options[`${id}Budget`], models, id);
  const goal = prefs.options[`${id}Tolerance`];
  const allowed = game.room.ratesAllowed;
  const blocked = !allowed ? '房间已关闭评估' : budgetIsOff(budget) ? '已关闭'
    : !config ? '请先修正规则设置' : evaluationIssue(budget, models);
  return { config, budget, goal, allowed, blocked };
}

export function applyMethod(id: EvaluationTarget, method: Method) {
  applyEvaluation(id, evaluationPatch(id, method));
}

export function applyEvaluation(id: EvaluationTarget, patch: Settings) {
  if (id === 'rating') return prefs.setRating(patch);
  const { enabled } = EVALUATIONS[id];
  if (patch[enabled] && !prefs.appSettings[enabled]) params.openingPaused[id] = false;
  prefs.setAppSettings(patch);
}
