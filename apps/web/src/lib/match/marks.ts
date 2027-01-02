import { GRADE_NAMES, type AiGrade, type Assessment, type BoardBan, type Player, type RatingCandidate, type Settings, type SettingValue } from '@uttt/core';
import { hasSteps } from '../ai/ratingSettings';
import { readDistance } from '../decide/distance';

export const resultNames = { win: '必胜', lower: '至少和', draw: '必和', upper: '至多和', loss: '必负' } as const;
export type Solved = keyof typeof resultNames;
export const resultCodes = { win: 'W', lower: 'W/D', draw: 'D', upper: 'D/L', loss: 'L' } as const satisfies Record<Solved, string>;
export const resultKinds = Object.keys(resultNames) as Solved[];
export const aiGrades: readonly AiGrade[] = ['best', 'good', 'inaccuracy', 'mistake', 'blunder'];
export const specialMarks = ['critical', 'brilliant', 'trap', 'trapSevere'] as const;
export type AiMark = AiGrade | typeof specialMarks[number];
export const neutralNames = { forced: '唯一合法着', symmetric: '对称等价', flat: '全部同分' } as const;
export type AiSymbol = AiMark | 'blind' | keyof typeof neutralNames;
export function aiLabel(grade: AiSymbol | undefined) {
  if (!grade) return '';
  if (grade === 'forced' || grade === 'symmetric' || grade === 'flat') return neutralNames[grade];
  if (grade === 'brilliant') return '妙手';
  if (grade === 'critical') return '关键着';
  if (grade === 'trap') return '陷阱';
  if (grade === 'trapSevere') return '严重陷阱';
  if (grade === 'blind') return '盲点';
  return grade === 'best' ? '首选' : GRADE_NAMES[grade];
}

// 特殊评级按原档位计分，另供统计和定位。
export function aiMark(entry: Assessment): AiMark | undefined {
  const grade = entry.ai?.grade;
  if (entry.trap && grade === 'mistake') return 'trap';
  if (entry.trap && grade === 'blunder') return 'trapSevere';
  if (grade !== 'best') return grade;
  return entry.brilliant ? 'brilliant' : entry.critical ? 'critical' : grade;
}

export function tempoMark(entry: Assessment, settings?: Settings) {
  if (settings && !hasSteps(settings)) return;
  return entry.tempo;
}

// 判断依据只取这一着的胜负和界限。评级已证时，结果仍可能未知。
export function solved(c: Pick<RatingCandidate, 'low' | 'high'>): Solved | undefined {
  if (c.low === c.high) return c.low === 1 ? 'win' : c.low === 0 ? 'loss' : 'draw';
  if (c.low === .5) return 'lower';
  if (c.high === .5) return 'upper';
}

export function blindSpotsEnabled(settings?: Settings) {
  return settings?.['showBlindSpots'] !== false;
}

// 只替换这一个落点的图标。并列首选中可能只有部分落点已证有损失。
export function aiSymbol(row: Assessment, settings?: Settings): AiSymbol | 'missing' | undefined {
  if (row.grade === 'forced') return 'forced';
  if (row.aiReason === 'incomplete' || row.aiReason === 'shallow') return 'missing';
  if (row.ai?.grade === 'best' && row.loss && blindSpotsEnabled(settings) &&
      (typeof row.loss === 'number' ? row.loss : row.loss.low) > 0) return 'blind';
  return row.aiReason ?? aiMark(row);
}

export function lossBounds(loss: Assessment['loss'] | undefined) {
  if (loss == null) return;
  return typeof loss === 'number' ? { low: loss, high: loss } : loss;
}

function markReading(row: Assessment, settings?: Settings) {
  const result = solved(row.actual);
  return { result, symbol: aiSymbol(row, settings), tempo: result ? tempoMark(row, settings) : undefined };
}

// 保留同一着的两路证据。只有显示时才按宽度或单标偏好隐藏方标，统计和导出始终读完整证据。
export function stepReading(row: Assessment, settings?: Settings) {
  const { actual, ai } = row;
  const distances = !settings || hasSteps(settings);
  return {
    ...markReading(row, settings), grade: aiMark(row), base: ai?.grade,
    distance: actual.exact && distances ? readDistance(actual.steps) : undefined,
    proofLoss: lossBounds(row.loss), aiLoss: lossBounds(ai?.loss),
  };
}
export type StepReading = ReturnType<typeof stepReading>;

export function centerMarkSize(cell: number) {
  return Math.min(34, Math.round(cell * .48));
}

export const MARK_GAP = 2;

// 两枚等大标记至少各占 14 像素。单标保留原尺寸，避免把小格里的唯一结论也缩小。
export function pairSize(size: number, available: number) {
  const fit = Math.min(size, Math.floor((available - MARK_GAP) / 2));
  return fit >= 14 ? fit : 0;
}

// 双标也展示同分、对称、强制和未完成的状态。这些方标不产生评级或损失。
export function hasBothMarks(row: Assessment, settings?: Settings) {
  return settings?.['bothMarks'] === true && !!aiSymbol(row) && !!solved(row.actual);
}

export function visibleMarks(row: Assessment, settings?: Settings, compact = false) {
  const { symbol, result, tempo } = markReading(row, settings);
  const ai = !result || !compact && settings?.['bothMarks'] === true ? symbol : undefined;
  return { ai, result, tempo };
}

export function hasMark(row: Assessment) {
  return !!(solved(row.actual) || aiSymbol(row));
}

// 直接看两路证据。即使 AI 方标被求解圆标覆盖，仍能定位该着。
export function keySource(entry: Assessment, settings?: Settings) {
  if (tempoMark(entry, settings) || entry.loss) return 'proof';
  const grade = entry.ai?.grade;
  if (entry.brilliant || entry.critical || grade === 'mistake' || grade === 'blunder') return 'ai';
}

export function banMarkMode(ban: BoardBan, current: Player, style?: SettingValue) {
  if (ban === null || ban === 'full') return;
  if (style === 'icons') return 'icons';
  return ban === 'both' || ban === current ? 'hatch' : 'corner';
}

// 实着单独控制，即使分析时它也是候选，也只画一次。
export function boardMarkMode(entry: Assessment, place: 'history' | 'current' | 'candidate', settings: Settings,
    candidates?: SettingValue, recommended = false) {
  if (!hasMark(entry)) return;
  if (place === 'current') {
    if (settings['boardCurrent']) return 'always';
  } else {
    const mode = place === 'candidate' ? candidates : settings['board'];
    if (mode === 'all' || mode === 'key' && (recommended || keySource(entry, settings))) return 'always';
    if (place === 'candidate') return mode === 'key' || mode === 'hover' ? 'hover' : undefined;
  }
  return settings['boardHover'] ? 'hover' : undefined;
}
