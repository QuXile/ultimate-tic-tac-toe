import { seatIssue, type ModelSet, type Seat } from '@uttt/core';
import { settingsEqual } from '../settings/format';
import { choiceSummary } from './library';

// 试用模型按接收方已确认的选择判断。
export function seatCopy(source: Seat, target: Seat, models: ModelSet) {
  if (source.kind !== 'ai' || seatIssue(source, models)) return null;
  const sameAI = target.kind === 'ai' && target.aiId === source.aiId;
  const same = sameAI && settingsEqual(target.settings, source.settings);
  let trial: string | undefined;
  if (source.aiId === 'gnn' && (!sameAI || target.settings['model'] !== source.settings['model'])) {
    const model = choiceSummary(models, String(source.settings['model'] ?? 'auto'), 'seat');
    if (model.warning) trial = model.name;
  }
  return { seat: { ...source, settings: { ...source.settings } }, same, trial };
}
