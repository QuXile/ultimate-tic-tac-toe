import { EVALUATIONS, type Settings } from '@uttt/core';
import { game } from '../game.svelte';
import { prefs } from '../prefs.svelte';
import { params, type EvaluationTarget } from '../params.svelte';
import { evaluationSource, evaluationPatch, type Method } from './copy';

export function evaluationTarget(id: EvaluationTarget) {
  const models = id === 'heatmap' ? game.heatmapModels : id === 'fairness' ? game.fairnessModels : game.analysisModels;
  const config = id === 'heatmap' ? game.heatmapConfig : id === 'fairness' ? game.fairnessConfig : game.config;
  const raw = id === 'rating' ? prefs.rating : prefs.appSettings;
  return { id, models, config, raw, ...evaluationSource(id, raw) };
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
