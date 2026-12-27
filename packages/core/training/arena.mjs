import { configuration as standard } from './corpus.mjs';
import { configuration as local, cross } from './scoring.mjs';

const presets = {
  standard: { preset: 'standard-default', configure: standard },
  'local-lines': { preset: 'scoring-default', configure: local },
  'cross-lines': { preset: 'scoring-cross-balanced', configure: cross.configuration },
};

export function arenaRules(asset) {
  const match = presets[asset.split('/')[0]];
  if (!match) throw Error('未登记对战规则 ' + asset);
  return match;
}
