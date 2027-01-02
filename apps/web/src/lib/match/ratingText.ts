import {
  CALIBRATION_MAX, CALIBRATION_MIN, formatCount, LOSS_LIMITS,
  type Assessment, type Settings, type RatingAnalysis, type RatingCandidate, type calibrationFor,
} from '@uttt/core';
import { distanceCode, distanceLabel, drawSummary, readDistance, separateLength } from '../decide/distance';
import { hasSteps } from '../ai/ratingSettings';
import type { RatedStep } from '../ai/ratings.svelte';
import { aiLabel, aiMark, aiSymbol, lossBounds, tempoMark, solved, specialMarks, stepReading, resultCodes, resultNames } from './marks';
import type { GradeChange } from '../ai/gradeHistory';

export function points(score?: number) {
  if (score === undefined) return '—';
  return score > 0 && score < .0005 ? '<0.1' : (score * 100).toFixed(1);
}

export function calibrationText(analysis: RatingAnalysis, step: number, method: ReturnType<typeof calibrationFor>) {
  const count = analysis.choices.filter(c => c.rawRates).length;
  if (count) return count + ' / ' + analysis.choices.length + ' 个落点已校准';
  if (!method) return '当前模拟方式不适用';
  if (method === 'scoring' && step < 7) return '宫内连线从第 7 步开始';
  if (!analysis.units) return '未完成复查';
  const attempts = analysis.choices.some(c => c.first !== undefined && c.second === undefined) ? analysis.units : analysis.units / 2;
  if (attempts < CALIBRATION_MIN) return '每轮不足 ' + formatCount(CALIBRATION_MIN) + ' 次';
  if (attempts > CALIBRATION_MAX) return '每轮超过 ' + formatCount(CALIBRATION_MAX) + ' 次';
  return '本轮无适用的模拟结果';
}

export function lossText(loss: number) {
  const end = LOSS_LIMITS.find(v => loss * 100 + 1e-9 < v && Math.round(loss * 1000) === v * 10);
  return end ? '<' + end : points(loss);
}

export function assessmentLoss(entry: Pick<Assessment, 'loss'>) {
  return lossRangeText(lossBounds(entry.loss));
}

// 两路有差异时保留零值，避免把 AI 首选误读成求解最优。
export function lossSummary(entry: Assessment, both: boolean) {
  const { ai, loss } = entry;
  if (entry.grade === 'forced' || entry.aiReason === 'symmetric') return '';
  if (both && ai && loss !== null && (ai.loss || loss))
    return 'AI 损失 ' + lossText(ai.loss) + ' · 求解损失 ' + assessmentLoss(entry);
  if (loss !== null) return loss ? '已证损失 ' + assessmentLoss(entry) + ' 分' : '';
  return ai?.loss ? 'AI 损失 ' + lossText(ai.loss) + ' 分' : '';
}

export function lossRangeText(bounds: ReturnType<typeof lossBounds>) {
  if (!bounds) return '—';
  return bounds.low === bounds.high ? lossText(bounds.low) : '≥' + bounds.low * 100;
}

const changedAfter = {
  check: 'AI 复查', initial: '更新初评', refresh: '重新估算',
};

export function changeText(change: GradeChange) {
  return changedAfter[change.source] + '后，实着从「' + aiLabel(change.from) + '」改为「' + aiLabel(change.to) + '」。';
}

// 只有下界严格超过其他所有上界，才能排除尚未查明的并列。
export function uniqueSave({ actual }: Pick<Assessment, 'actual'>, { choices }: RatingAnalysis) {
  return choices.length > 1 && actual.low >= .5 && choices.every(c => c.id === actual.id || c.high < actual.low);
}

// 逐一核对并列首选，AI 分数相同的候选可能有不同的证明。未分档时没有 AI 首选。
export function conflictChoice({ ai, analysis: { choices } }: Pick<RatedStep, 'ai' | 'analysis'>) {
  if (!ai) return;
  const top = choices.find(c => c.id === ai.leader)?.estimate;
  if (top === undefined) return;
  const guaranteed = choices.reduce((best, c) => Math.max(best, c.low), 0);
  return choices.find(c => c.estimate === top && c.high < guaranteed);
}

export function conflict({ ai }: Assessment, analysis: RatingAnalysis) {
  return !!conflictChoice({ ai, analysis });
}

function lostOutcome({ actual, loss }: Assessment) {
  if (!loss) return '';
  if (typeof loss === 'object') return '至少损失 ' + loss.low * 100 + ' 分';
  if (loss === 1) return '胜转负';
  return actual.low === .5 ? '错失胜局' : '错失和棋';
}

export function consequence(entry: Assessment, analysis: RatingAnalysis): string {
  const { actual, grade, loss } = entry;
  if (grade === 'forced') return '唯一合法着';
  if (entry.aiReason === 'symmetric') return '对称等价';
  if (entry.reason === 'equal') return actual.low === 1 ? '全部必胜' : actual.low === 0 ? '全部必负' : '全部必和';
  if (loss !== 0) return lostOutcome(entry);
  if (uniqueSave(entry, analysis)) return actual.low === 1 ? '唯一胜着' : actual.exact ? '唯一保和' : '唯一不败';
  if (!actual.exact) return '已证最优';
  return actual.low === 1 ? '保持胜势' : '守住和棋';
}

export function resultReading(c: RatingCandidate, compact = false, distances = true, drawLimit?: number) {
  const result = solved(c);
  // 只证得一侧界限时尚不能确定胜和负，不能附加步数或步数问号。
  if (result === 'lower' || result === 'upper') {
    const code = compact ? resultCodes[result] : '';
    return { result, distance: undefined, code, text: code || resultNames[result] };
  }
  const distance = c.exact && distances ? readDistance(c.steps) : undefined;
  // 问号只修饰步数。胜率条和图表的剩余步数仍只使用可证明的 distanceCode。
  if (compact && result) {
    const letter = resultCodes[result];
    const code = distances ? distanceCode(c.low, distance, drawLimit) || letter + '?' : letter;
    return { result, distance, code, text: code };
  }
  const label = result ? resultNames[result] : '—';
  const suffix = result === 'win' ? '胜' : result === 'loss' ? '负' : '和';
  const length = distanceLabel(distance);
  const text = !length ? label : separateLength(distance) ? '必和 · ' + length : length + suffix;
  return { result, distance, code: '', text };
}

export function resultText(c: RatingCandidate, compact = false, distances = true) {
  return resultReading(c, compact, distances).text;
}

// 零分有效，缺少估分时不能借用求解后的分数。
export function candidateReading(entry: Assessment, settings: Settings, both: boolean, numeric: boolean, drawLimit?: number) {
  const { actual } = entry;
  const symbol = aiSymbol(entry, settings);
  const result = solved(actual);
  const ai = symbol !== 'missing' && (actual.estimate !== undefined || !result) ? symbol : undefined;
  const hasAI = !!ai || numeric && actual.estimate !== undefined;
  const showProof = result && (both || !hasAI || settings['exactRates'] !== false);
  const showAI = hasAI && (both || !showProof);
  if (!showProof && !showAI) return;
  return {
    ai: showAI ? ai : undefined,
    score: showAI && numeric && actual.estimate !== undefined ? points(actual.estimate) : '',
    result: showProof ? result : undefined,
    proof: showProof && numeric ? resultReading(actual, true, hasSteps(settings), drawLimit).code : '',
    tempo: showProof ? tempoMark(entry, settings) : undefined,
  };
}

export function tempoLabel(entry: Pick<Assessment, 'tempo'>) {
  return entry.tempo === 'fastest' ? '最快胜' : entry.tempo === 'longest' ? '最长抵抗' : '';
}

export function checkText(entry: Assessment) {
  if (!entry.ai?.checks) return '';
  const [a, b] = entry.ai.checks;
  const low = Math.min(a, b) * 100 + 1e-9, high = Math.max(a, b) * 100 + 1e-9;
  const crossed = LOSS_LIMITS.filter(limit => low < limit && limit <= high);
  return crossed.length ? '本轮复核跨过 ' + crossed.join('、') + ' 分的分档线。' : '';
}

function specialMark(symbol: ReturnType<typeof aiSymbol>): symbol is typeof specialMarks[number] | 'blind' {
  return symbol === 'blind' || specialMarks.some(mark => mark === symbol);
}

// 初看、复核和本轮估分独立于求解。直接预测没有初看，预算不足时可能只完成一次复核。
function specialScores({ actual, ai }: Assessment) {
  const stages = [['weak', '初看'], ['first', '复核一'], ['second', '复核二']] as const;
  return stages.filter(([key]) => actual[key] !== undefined && (actual.weak !== undefined || !!ai?.checks));
}

export function specialEvidence(entry: Assessment, choices: readonly Assessment[], label: (id: number) => string, settings?: Settings) {
  const { actual, ai } = entry;
  const symbol = aiSymbol(entry, settings);
  if (!ai || !specialMark(symbol)) return;
  const original = aiMark(entry);
  const title = symbol === 'blind'
    ? 'AI 盲点 · 原判' + aiLabel(original) + (original === 'best' ? '' : '（首选）')
    : aiLabel(symbol) + ' · 计入' + aiLabel(ai.grade);
  const rows = [];
  for (const [key, stage] of [...specialScores(entry), ['estimate', '本轮'] as const]) {
    const value = actual[key];
    if (value === undefined) continue;
    // 陷阱的两次复核都与同一个本轮首选比较。其余按各阶段最高的其他着法比较。
    let rival: RatingCandidate | undefined;
    for (const { actual: c } of choices) {
      if (c.id === actual.id || entry.trap && key !== 'weak' && c.id !== ai.leader) continue;
      if (c[key] === undefined) { rival = undefined; break; }
      if (!rival || c[key] > rival[key]! || c[key] === rival[key] && c.id < rival.id) rival = c;
    }
    let detail = '';
    if (rival) {
      const gap = value - rival[key]!;
      detail = gap === 0 ? '与' + label(rival.id) + '并列最高'
        : (gap > 0 ? '领先' : '落后') + label(rival.id) + ' ' + lossText(Math.abs(gap)) + ' 分';
    }
    rows.push({ stage, value: points(value), detail });
  }
  if (symbol === 'blind') {
    const safe = choices.reduce((best, c) => c.actual.low > best.low ? c.actual : best, actual);
    const better = safe.low > actual.high ? label(safe.id) + resultText(safe, false, false) + '，' : '';
    rows.push({ stage: '已证', value: resultText(actual, false, false), detail: better + '损失 ' + assessmentLoss(entry) + ' 分' });
  }
  return { symbol, title, rows };
}

export function gradeText(entry: Assessment, settings?: Settings) {
  const { actual, ai } = entry;
  const { symbol, grade, result, distance, tempo, proofLoss } = stepReading(entry, settings);
  const code = distanceCode(actual.low, distance);
  const length = distance?.kind === 'draws' ? drawSummary(distance) : distanceLabel(distance);
  const label = symbol === 'missing' ? 'AI 估分未完成' :
    symbol === 'forced' || symbol === 'symmetric' ? aiLabel(symbol) : symbol && 'AI ' + aiLabel(entry.trap ? ai?.grade : grade ?? symbol);
  return [
    symbol === 'blind' ? '原判 ' + label + ' · AI 盲点' : label, entry.trap && aiLabel(grade), entry.reason === 'equal' && '所有落点同结果',
    specialMark(symbol) && specialScores(entry).map(([key, stage]) => stage + ' ' + points(actual[key])).join(' · '),
    actual.estimate !== undefined && '估分 ' + points(actual.estimate),
    ai && 'AI 损失 ' + lossText(ai.loss) + ' 分', ai?.unstable && '估分有波动',
    result && '求解' + resultNames[result] + (code ? ' ' + code + '（含本手）' : ''),
    result && actual.propagated && '含反推', (!code || separateLength(distance)) && length,
    tempo && tempoLabel(entry),
    typeof entry.loss === 'number' && (entry.loss ? lostOutcome(entry) : '已证最优'),
    proofLoss && '求解损失 ' + lossRangeText(proofLoss) + ' 分',
  ].filter(Boolean).join(' · ');
}

export function stepEvidence(c: RatingCandidate, solving: boolean) {
  const d = readDistance(c.steps);
  if (d === undefined) {
    if (!solving) return '精确求解已关闭，暂无步数证明。';
    if (!c.exact) return '尚未确定终局步数。';
    return c.low === .5 ? '保和步数未定，未判明步数是否唯一。' : '胜负已定，步数未知。';
  }
  if (d.kind === 'draws') return drawSummary(d);
  if (c.low === .5 && d.kind === 'exact') return '保和需 ' + d.count + ' 步，含本手。';
  const length = d.kind === 'exact' ? '恰好 ' + d.count : !d.upper ? '至少 ' + d.lower
    : d.lower <= 1 ? '至多 ' + d.upper : d.lower + '～' + d.upper;
  return '双方最优应对，' + length + ' 步结束，含本手。';
}

export function aiReading(entry: Assessment, settings?: Settings) {
  const symbol = aiSymbol(entry, settings);
  return symbol === 'missing' ? '未完成' : aiLabel(symbol);
}

// 先报能从界限确定的改走方向。其它情况只引用同轮 AI 的比较。
export function takeaway(entry: Assessment, analysis: RatingAnalysis, label: (id: number) => string, settings?: Settings) {
  const { actual, ai, best, loss } = entry;
  if (entry.grade === 'forced') return '';
  if (entry.aiReason === 'symmetric') return '所有合法落点对称等价';
  if (tempoMark(entry, settings)) {
    const win = entry.tempo === 'fastest';
    const prefix = entry.reason !== 'equal' ? '' : win ? '所有落点都能赢，' : '所有落点都必负，';
    const times = analysis.choices.filter(c => c.score === actual.score).map(c => c.steps);
    const tied = times.filter(d => d === actual.steps).length;
    if (tied > 1) return prefix + (win ? tied + ' 个落点并列最快' : '有 ' + tied + ' 种走法能抵抗最久');
    // 区间足以证明快慢，也未必知道差几步。只有同结果的步数都已确定才比较差值。
    if (times.length > 1 && times.every(d => typeof d === 'number')) {
      const gap = Math.abs(times[0]! - times[1]!);
      return (prefix || '与其他胜着相比，') + (win ? '这步至少快 ' : '这步至少多撑 ') + gap + ' 步';
    }
    return prefix + (win ? '这步能最快取胜' : '这步能抵抗最久');
  }
  if (entry.reason === 'equal') return '所有落点的胜负和结果相同';
  if (loss && best) {
    // 综合建议可能优先尝试尚未证实的高估分落点，说明中的保和或必胜只能引用已证下界。
    const safe = analysis.choices.reduce((a, b) => b.low > a.low ? b : a, best);
    const only = uniqueSave({ actual: safe }, analysis);
    const action = safe.low === 1 ? '取胜' : '保和';
    const favorite = ai?.loss === 0 && analysis.choices.every(c => c === actual || c.estimate !== actual.estimate);
    const conflict = !favorite ? '' : actual.high === 0 ? 'AI 首选必负，' : actual.exact ? 'AI 首选只能和棋，' : 'AI 首选无法取胜，';
    return conflict + (only ? '只有' : '') + label(safe.id) + '能' + action;
  }
  if (entry.exact) {
    if (uniqueSave(entry, analysis)) {
      const unique = actual.low === 1 ? '只有这步能取胜' : '只有这步能保和';
      return ai?.loss ? unique + '，AI 另有首选' : unique;
    }
    return '已证实没有更好的走法';
  }
  if (actual.high === 0) return '此着必负，其他落点尚未判明';
  if (actual.low === .5) return actual.exact ? '能保和，其他落点仍可能赢' : '至少能保和，仍有可能赢';
  if (actual.high === .5) return '此着无法取胜，保和仍有可能';
  const mark = aiMark(entry);
  if (mark === 'brilliant') return 'AI 复查后，这步从落后反超为唯一首选';
  if (mark === 'critical') return '两次复核中，这步都领先其他落点至少 10 分';
  if (entry.trap && ai) return '初看接近首选，复查后落后 ' + lossText(ai.loss) + ' 分';
  if (ai) return ai.loss ? 'AI 首选' + label(ai.leader) : '本轮 AI 给此着的估分最高';
  return entry.aiReason === 'flat' ? '所有候选的 AI 估分相同' : '尚未完成一轮估算';
}

// 对照表已列出评级和步数，只解释已证损失或结果未定却能证明最优的原因。
export function explanation({ actual, loss }: Assessment) {
  if (loss === null) return '';
  if (loss === 0) {
    if (actual.exact) return '';
    return actual.low === .5 ? '此着至少能保和，其他走法至多和。' : '其他走法都必负，此着已证最优。';
  }
  if (typeof loss === 'object') return actual.exact
    ? '此着必负。若存在必胜着，损失 100 分，否则损失 50 分。'
    : '已有必胜着。此着若和损失 50 分，若负损失 100 分。';
  if (actual.low === .5) return '已有必胜着，此着只能保和。';
  return (loss === 1 ? '已有必胜着' : '最优结果为和棋') + '，此着必负。';
}
