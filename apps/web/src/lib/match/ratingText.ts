import { GRADE_NAMES, LOSS_LIMITS, type Assessment, type RatingCandidate } from '@uttt/core';
import { distanceLabel, separateLength } from '../decide/distance';
import type { RatedStep } from '../ai/ratings.svelte';

export function points(score?: number) {
  if (score === undefined) return '—';
  return score > 0 && score < .0005 ? '<0.1' : (score * 100).toFixed(1);
}

export function lossText(loss: number) {
  const end = LOSS_LIMITS.find(v => loss * 100 + 1e-9 < v && Math.round(loss * 1000) === v * 10);
  return end ? '<' + end : points(loss);
}

export function outcome(c: RatingCandidate) {
  if (!c.exact) return c.low === .5 ? '至少和' : c.high === .5 ? '至多和' : '—';
  return c.score === 1 ? '胜' : c.score === 0 ? '负' : '和';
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
  const { exact, loss, actual, best } = entry;
  const proof = actual.propagated ? '反推' : '已证';
  if (exact) return proof + ' ' + (loss && best ? resultText(best) + ' → ' : '') + resultText(actual);
  if (actual.exact) return proof + ' ' + resultText(actual) + ' · 最优结果未定';
  if (actual.low === .5 || actual.high === .5) return proof + ' ' + outcome(actual) + ' · 结果未定';
  if (entry.reason === 'symmetric') return '对称等价';
  if (entry.reason === 'shallow') return '复查未完成';
  if (entry.reason === 'flat') return '估分相同';
  if (entry.reason === 'unstable') return '复查有分歧';
  if (entry.reason === 'conflict') return '估算与求解有分歧';
  if (entry.reason === 'incomplete') return '计算量不足';
  return entry.grade === 'forced' ? '唯一落点' : 'AI 估计';
}

export function gradeText(entry: Assessment) {
  const detail = !entry.exact && entry.loss ? '损失 ' + lossText(entry.loss) + ' 分' : '';
  return [GRADE_NAMES[entry.grade], entry.brilliant && '妙手', tempoLabel(entry), certainty(entry), detail].filter(Boolean).join(' · ');
}

export function firstChoice({ actual, analysis }: Pick<RatedStep, 'actual' | 'analysis'>) {
  if (actual.weak === undefined) return;
  const rival = analysis.choices.reduce((a, b) => (a.weak ?? -1) >= (b.weak ?? -1) ? a : b);
  return rival.weak! > actual.weak ? rival : undefined;
}

export function explanation(entry: Assessment, analysis: RatedStep['analysis']) {
  const { grade, exact, reason, actual, best } = entry;
  if (entry.tempo === 'fastest') return '能以最少步数确保获胜。其他必胜着也不扣分。';
  if (entry.tempo === 'longest') return '所有走法都必负。此着能让对方最晚取胜，不计入平均损失。';
  if (grade === 'forced') return '只有一个合法落点，不计入平均损失。';
  if (reason === 'equal') return '所有合法落点都' + (actual.score === .5 ? '能保和' : actual.score ? '能获胜' : '会落败') + '，不计入平均损失。';
  if (reason === 'shallow') return '复查未全部完成，暂不计分。可增加用时再分析。';
  if (reason === 'symmetric') return '所有合法落点经旋转或镜像后局面相同。胜和负尚未证实，不计入平均损失。';
  if (reason === 'flat') return '各落点评分相同，暂时无法区分优劣。';
  if (reason === 'unstable') return '两次复查的损失分歧较大。可以增加计算量再试。';
  if (reason === 'conflict') return '首选与此着只解出了一边。用已证结果替换估分才会判为失误，暂不计分。';
  if (reason === 'incomplete') return '尚未完成可比较的分析。可增加用时或调整计算上限。';
  if (actual.exact && !exact && actual.score === 0) return '此着必负，评级仍取决于其他落点的估分。';
  if (entry.brilliant) {
    const rival = firstChoice({ actual, analysis })!;
    return '初看落后 ' + points(rival.weak! - actual.weak!) + ' 分，' + (exact ? '求解' : '复查') +
      '后反超初看首选 ' + points(actual.score! - rival.score!) + ' 分，成为唯一最佳。';
  }
  if (exact && best) {
    if (actual.score !== best.score) return '原本可以' + (best.score === 1 ? '获胜' : '保和') + '，走此着后对方可以' + (actual.score ? '保和。' : '取胜。');
    const tied = analysis.choices.filter(c => c.exact && c.score === best.score).length;
    if (tied > 1) return (analysis.proved < analysis.choices.length ? '至少有 ' : '有 ') + tied + ' 个已证实的最佳落点，此着是其中之一。';
    if (analysis.proved < analysis.choices.length) return (actual.score === 1 ? '此着可确保获胜。' : '此着能保和，没有获胜的走法。') + '其他落点尚未全部解出。';
    return actual.score === 1 ? '只有这一步能确保获胜。' : '只有这一步能保和。';
  }
  if (!entry.loss) return '本次估算中，此着' + (analysis.choices[1]?.score === actual.score ? '并列第一' : '得分最高') + '。进一步搜索可能改变排序。';
  return '首选 ' + points(best?.score) + ' 分，此着 ' + points(actual.score) + ' 分。';
}
