import { GRADE_NAMES, LOSS_LIMITS, type Assessment, type RatingCandidate } from '@uttt/core';
import { distanceLabel, drawSummary, separateLength } from '../decide/distance';
import type { RatedStep } from '../ai/ratings.svelte';

export function points(score?: number) {
  if (score === undefined) return '—';
  return score > 0 && score < .0005 ? '<0.1' : (score * 100).toFixed(1);
}

export function lossText(loss: number) {
  const end = LOSS_LIMITS.find(v => loss * 100 + 1e-9 < v && Math.round(loss * 1000) === v * 10);
  return end ? '<' + end : points(loss);
}

export function assessmentLoss(entry: Assessment) {
  if (entry.loss === null) return '—';
  if (typeof entry.loss === 'object') return '≥' + entry.loss.low * 100;
  const text = lossText(entry.loss);
  return entry.exact || text.startsWith('<') ? text : '≈' + text;
}

export function outcome(c: RatingCandidate) {
  if (!c.exact) return c.low === .5 ? '至少和' : c.high === .5 ? '至多和' : '—';
  return c.low === 1 ? '胜' : c.low === 0 ? '负' : '和';
}

export function resultText(c: RatingCandidate, compact = false) {
  const label = outcome(c);
  if (!c.exact) return label;
  const length = distanceLabel(c.steps, 0, compact);
  if (!length) return '必' + label;
  if (separateLength(c.steps)) return compact ? '和 · ' + length : '必和 · ' + length;
  return length + label;
}

export function tempoLabel(entry: Assessment) {
  return entry.tempo === 'fastest' ? '最快胜' : entry.tempo === 'longest' ? '最长抵抗' : '';
}

export function isKeyMove(entry: Assessment) {
  return !!entry.tempo || entry.brilliant || entry.grade === 'mistake' || entry.grade === 'blunder';
}

export function certainty(entry: Assessment) {
  const { actual, exact, grade } = entry;
  const rating = exact ? '评级已证' : grade === 'unrated' ? '' : 'AI 估计';
  const result = actual.low > 0 || actual.high < 1 ? (exact ? '' : '已证') + (actual.exact ? '必' : '') + outcome(actual) : '结果未定';
  return [rating, result, actual.propagated && '含反推'].filter(Boolean).join(' · ');
}

export function gradeText(entry: Assessment) {
  const detail = entry.loss === null ? '' : '损失 ' + assessmentLoss(entry) + ' 分';
  const steps = entry.actual.steps;
  const length = typeof steps === 'object' && 'draws' in steps ? drawSummary(steps) : distanceLabel(steps);
  const label = entry.grade === 'unrated' ? '评级未定' : GRADE_NAMES[entry.grade];
  return [label, entry.brilliant && '妙手', tempoLabel(entry), certainty(entry), detail, length].filter(Boolean).join(' · ');
}

export function stepEvidence(c: RatingCandidate, distances: boolean, solving: boolean) {
  if (!distances) return '当前目标不追查步数。';
  const d = c.steps;
  if (d === undefined) {
    if (!solving) return '精确求解已关闭，暂无步数证明。';
    if (!c.exact) return '尚未确定终局步数。';
    return c.low === .5 ? '尚未确定保和需要多少步，也未判明步数是否唯一。' : '胜负已定，尚未确定需要多少步。';
  }
  if (typeof d === 'object' && 'draws' in d) return drawSummary(d);
  if (c.low === .5) return '所有保和路线均为 ' + d + ' 步，含本手。';
  const length = typeof d === 'number' ? '恰好 ' + d : !d.upper ? '至少 ' + d.lower
    : d.lower <= 1 ? '至多 ' + d.upper : d.lower + '～' + d.upper;
  return '胜方尽快取胜、负方尽量拖延时，' + length + ' 步结束，含本手。';
}

export function firstChoice({ actual, analysis }: Pick<RatedStep, 'actual' | 'analysis'>) {
  if (actual.weak === undefined) return;
  const rival = analysis.choices.reduce((a, b) => (a.weak ?? -1) >= (b.weak ?? -1) ? a : b);
  return rival.weak! > actual.weak ? rival : undefined;
}

export function explanation(entry: Assessment, analysis: RatedStep['analysis']) {
  const { grade, exact, reason, actual, best, loss } = entry;
  if (entry.tempo === 'fastest') return '能以最少步数确保获胜。其他必胜着也不扣分。';
  if (entry.tempo === 'longest') return '所有走法都必负。此着能让对方最晚取胜，不计入平均损失。';
  if (grade === 'forced') return '只有一个合法落点，不计入平均损失。';
  if (reason === 'equal') return '所有合法落点都' + (actual.score === .5 ? '能保和' : actual.score ? '能获胜' : '会落败') + '，不计入平均损失。';
  if (grade === 'unrated' && actual.high === 0)
    return '此着必负，尚未证明其他走法能保和。若所有走法都必负，则属于同结果。';
  if (grade === 'unrated' && actual.exact && actual.low === .5)
    return '此着能保和。若另有必胜着，损失 50 分。若无人能强制取胜，此着也是最佳选择。';
  if (reason === 'shallow') return '复查未全部完成，暂不计分。可增加用时再分析。';
  if (reason === 'symmetric') return '所有合法落点经旋转或镜像后局面相同。胜和负尚未证实，不计入平均损失。';
  if (reason === 'flat') return '可比较落点的估分相同，暂时无法区分优劣。';
  if (reason === 'unstable') return '两次复查的损失分歧较大。可以增加计算量再试。';
  if (reason === 'conflict') return '现有估分和证明不足以可靠比较此着与首选，暂不计分。';
  if (reason === 'incomplete') return '尚未完成可比较的分析。可增加用时或调整计算上限。';
  if (entry.brilliant) {
    const rival = firstChoice({ actual, analysis })!;
    return '初看落后首选 ' + points(rival.weak! - actual.weak!) + ' 分，' + (exact ? '求解' : '复查') + '后反超，成为唯一最佳。';
  }
  if (exact && loss) {
    if (typeof loss === 'object') return actual.exact
      ? '别处至少能保和，此着必负。若存在必胜着，损失 100 分，否则损失 50 分。'
      : '已有必胜着，此着至多和。和棋损失 50 分，落败损失 100 分。';
    if (actual.low === .5) return '已有必胜着，此着只能保和。';
    return (loss === 1 ? '已有必胜着' : '最优结果为和棋') + '，此着却会落败。';
  }
  if (exact) {
    if (!actual.exact) return actual.low === .5
      ? '此着至少能保和，其他走法至多和。无论此着最终是胜是和，都已确定最优。'
      : '其他走法都必负。即便此着也会落败，仍没有更好的选择。';
    const tied = analysis.choices.filter(c => c.exact && c.low === actual.low).length;
    const open = analysis.choices.some(c => !c.exact && c.high >= actual.low);
    if (tied > 1) return (open ? '至少有 ' : '有 ') + tied + ' 个已证实的最佳落点，此着是其中之一。';
    if (open) return '此着已确定最优，其他落点仍可能与它并列。';
    return actual.low === 1 ? '只有这一步能确保获胜。' : '只有这一步能保和。';
  }
  if (!loss) {
    if (actual.exact && actual.low === .5) return '此着可以保和，暂列首选。若其他落点能确保获胜，此着将损失 50 分。';
    return '本次估算中，此着得分最高。进一步搜索可能改变排序。';
  }
  return 'AI 估计首选 ' + points(best?.estimate) + ' 分，此着 ' + points(actual.estimate) + ' 分。';
}
