import type { Outcome, Player, SettingDef, Settings } from '../types';
import { formatCount } from '../format';
import { readSwitch } from './util';

const NOTE_INFO_KEY = 'noteInfo';

export function noteInfoSetting(description: string): SettingDef {
  return {
    key: NOTE_INFO_KEY,
    label: '记录搜索信息',
    type: 'bool',
    default: false,
    description,
  };
}

export function readNoteInfo(settings: Settings): boolean {
  return readSwitch(settings, NOTE_INFO_KEY, false);
}

interface MctsSearchReport {
  readonly iterations: number;
  readonly maxIterations: number;
  readonly nodes: number;
  readonly reused?: number;
  readonly elapsedMs: number;
  readonly timedOut: boolean;
  readonly nodeCapped: boolean;
  readonly selectedVisits: number | null;
  readonly proof: Outcome | null;
  readonly player: Player;
}

export interface MinimaxSearchReport {
  readonly depth: number;
  readonly maxDepth: number;
  readonly nodeCapped: boolean;
  readonly nodes: number;
  readonly reused?: number;
  readonly elapsedMs: number;
  readonly timedOut: boolean;
}

export function mctsInfoText(report: MctsSearchReport): string {
  const parts = [
    `模拟 ${formatCount(report.iterations)}/${formatCount(report.maxIterations)} 次`,
    `节点 ${formatCount(report.nodes)}`,
    `用时 ${Math.round(report.elapsedMs)} 毫秒`,
  ];
  if (report.reused) parts.push(`沿用 ${formatCount(report.reused)} 次`);
  const selectedVisits = report.selectedVisits;
  const hasShare = selectedVisits !== null && report.iterations > 0;
  if (hasShare) {
    const share = Math.round((selectedVisits / report.iterations) * 100);
    parts.push(`本手模拟占比 ${share}%`);
  }

  let text = `MCTS · ${parts.join('，')}。`;
  if (report.proof) {
    const verdict = report.proof.kind !== 'win' ? '必和' : report.proof.winner === report.player ? '必胜' : '必负';
    text += `双方都采取最优走法时，本方${verdict}，步数未定。`;
  } else if (report.timedOut) text += '已达时间上限。';
  else if (report.nodeCapped) text += '已达节点上限。';
  return text;
}

export function minimaxInfoText(report: MinimaxSearchReport): string {
  return (
    `Minimax · 深度 ${report.depth}/${report.maxDepth}，` +
    `节点 ${formatCount(report.nodes)}，` +
    (report.reused ? `沿用 ${formatCount(report.reused)} 条搜索记录，` : '') +
    `用时 ${Math.round(report.elapsedMs)} 毫秒。` +
    (report.nodeCapped ? '已达节点上限。' : report.timedOut ? '已达时间上限。' : '')
  );
}
