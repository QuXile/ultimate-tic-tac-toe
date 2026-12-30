import { expect, it } from 'vitest';
import { Session, assessMoves, presetSettings, gameRule as rule, type RatingCandidate, type RatingAnalysis, type RatedStep } from '@uttt/core';
import { chartView } from '../chart/view';
import { chartSvg } from '../chart/export';
import { ratingSummary } from '../ai/ratingSummary';
import { boardCells, fairnessViewOf, historyRows, primaryAction, statusLine, undoPlan, type Snap } from './index';
import { rateSeries, recommendation } from './rate';
import { resultText } from '../match/ratingText';
import { logText } from './actions';
import { tableFrame } from '../table';
import { followReview, LIVE_VIEW, reviewAt } from './review';

function game(settings = rule.defaults()) {
  let now = 0;
  const session = new Session(rule, { request() { throw Error('双人局不应搜索'); }, dispose() {} }, {
    settings, ruleId: rule.meta.id, ruleVersion: rule.meta.version, maxMoves: 81,
    seats: [{ kind: 'human' }, { kind: 'human' }],
  }, { now: () => now });
  session.start();
  function snap(): Snap {
    const { base, displayOutcome } = tableFrame(session.progress());
    return { ...base, displayOutcome, showAhead: true };
  }
  function play(steps: number) {
    for (let n = 0; n < steps; n++) {
      now += 305 * (n + 1);
      expect(session.play(session.snapshot().legal[0]!).ok).toBe(true);
    }
  }
  return { session, play, snap };
}

it('实战切换分支时，回看第零步的观众留在原分支，棋手与跟随实战的观众同步切换', () => {
  const { session, play } = game();
  play(3);
  const before = session.state.archive;
  const start = reviewAt(before, before.branch, 0);
  session.createBranch(1, false);
  const after = session.state.archive;
  const spectator = { id: 3, mayPropose: false, requests: [] };
  const kept = followReview(start, before, after, spectator);
  expect(kept).toEqual({ branch: before.branch, cursor: 0 });
  expect(followReview(LIVE_VIEW, before, after, spectator)).toEqual(LIVE_VIEW);
  expect(followReview(start, before, after, { ...spectator, mayPropose: true })).toEqual(LIVE_VIEW);
  expect(followReview(kept, after, before, spectator)).toEqual(start);
});

it('撤销申请生效只让申请人跟随新末尾，其他人可继续回看更早的落子', () => {
  const { session, play } = game();
  play(5);
  const before = session.state.archive;
  const { branch } = before;
  const review = reviewAt(before, branch, 1);
  const request = { id: 1, action: 'undo' as const, branch, to: 3, from: 2, voters: [1], approved: [], expires: 0 };
  session.undoTo(request.to);
  const after = session.state.archive;
  const author = { id: request.from, mayPropose: true, requests: [request] };
  expect(followReview(review, before, after, author)).toEqual(LIVE_VIEW);
  expect(followReview(review, before, after, { ...author, id: 1 })).toEqual(review);
});

it('撤销到开局仍是进行过的对局，状态和主操作一致', () => {
  const { session, play, snap } = game();
  play(3);
  session.pause();
  session.jumpTo(0);
  const plan = undoPlan(snap())!;
  expect(plan).toMatchObject({ to: 0, deleted: 3, confirm: true });
  session.undoTo(plan.to);
  expect([snap().run, primaryAction(snap()).kind, statusLine(snap()).phase]).toEqual(['paused', 'resume', 'paused']);
});

const move: RatingCandidate = { id: 0, low: 0, high: 1, exact: false, rates: [.4567, .2223, .321] };
const analysis: RatingAnalysis = { choices: [move], nodes: 0, proved: 0, weakUnits: 0, units: 0, elapsedMs: 1 };
const policy = { reversal: .1, tolerance: .06 };
const opening = assessMoves(analysis, policy);

it('开局评级已证不等于已知胜负，能保证的结果取全体候选的界限', () => {
  const opening = assessMoves({ ...analysis, choices: [
    { ...move, low: .5, score: .6, estimate: .6 },
    { ...move, id: 1, high: .5, score: .4, estimate: .4 },
  ] }, policy);
  expect(opening[0]).toMatchObject({ exact: true, grade: 'best', actual: { exact: false } });
  expect(rateSeries(game().snap(), [], opening, null, { preferProof: true })[0])
    .toMatchObject({ source: 'estimate', title: expect.stringContaining('开局先手至少和') });
});

it('首步同分但复查稳定性不同时，开局胜率和灯泡取同一个落点', () => {
  const choices = assessMoves({ ...analysis, choices: [
    { ...move, score: .5, estimate: .5, first: .37, second: .63, rates: [0, 1, 0] },
    { ...move, id: 1, score: .5, estimate: .5, first: .5, second: .5, rates: [.5, 0, .5] },
    { ...move, id: 2, score: .415, estimate: .415, first: .63, second: .2, rates: [.415, 0, .585] },
  ] }, policy);
  expect(recommendation(choices)?.actual.id).toBe(1);
  expect(rateSeries(game().snap(), [], choices, null, {})[0]).toMatchObject({ p0: 50, p1: 50, draws: 0 });
});

it('从开局推演，棋盘、棋谱、图表与当前位置的读数同步', () => {
  const { session, play, snap } = game();
  session.createBranch(0, true);
  play(3);
  for (const step of [0, 1, 3]) {
    session.jumpTo(step);
    const s = snap();
    const rows = historyRows(s);
    const cells = boardCells(s).filter(c => c.step != null).sort((a, b) => a.step! - b.step!);
    expect(cells.map(c => [c.step, c.player, c.ahead, c.hollow]))
      .toEqual(rows.map(r => [r.step, r.player, r.ahead, r.hollow]));
    const rates = rateSeries(s, [move, move, move], opening, null, {});
    expect(rates.map(point => point.source)).toEqual(['estimate', 'hidden', 'hidden', 'hidden']);
    expect(rates[step]!.ready).toBe(step === 0);
    expect(logText(s, rates)).not.toContain('45.7%');
  }
});

const palette = {
  surface: '#fff', ink: '#222', ink2: '#333', ink3: '#555', line: '#eee',
  mark0: '#009', mark1: '#900', font: 'sans-serif',
};

it('棋谱与图表使用相同的胜率、积分、每手和累计用时，导出与光标位置无关', () => {
  const { session, play, snap } = game(presetSettings('scoring-default'));
  play(8);
  const totals = [0, 0];
  let previous: string | undefined;
  for (let step = 1; step <= 8; step++) {
    session.jumpTo(step);
    const s = snap();
    const row = historyRows(s)[step - 1]!;
    const rates = rateSeries(s, Array(8).fill(move), opening, null, {});
    const { blocks, steps } = chartView(s, rule, rates, []);
    const values = (key: string) => blocks.find(b => b.key === key)!.series.map(line => line.values[step]);
    expect(values('rate')).toEqual([45.7, 32.1, 22.2]);
    totals[row.player]! += row.thinkingMs!;
    expect(values('time')[row.player]).toBe(row.thinkingMs);
    expect(values('time').slice(2)).toEqual(totals);
    const scores = tableFrame(session.progress()).info;
    if (!scores) throw Error('缺少积分');
    expect(values('rule')).toEqual([...scores.values, scores.values[0] - scores.values[1]]);
    const svg = chartSvg(blocks, { palette, steps });
    previous ??= svg;
    expect(svg).toBe(previous);
  }
});

it('同一批样本在图表、棋谱提示和公平性评估中按同一精度舍入', () => {
  const { play, snap } = game();
  play(1);
  const sample = { playouts: 2000, wins: [3, 5] as const, draws: 1992, plies: 10000,
    elapsedMs: 1, truncated: false, decided: false };
  const s = snap();
  const fair = fairnessViewOf({ points: [{ tally: sample, checks: [], tolerance: Infinity }],
    groups: [[0]], symmetry: [], covered: 1, settled: 0, state: 'running', elapsedMs: 1, error: null });
  const point = rateSeries(s, [{ ...move, rates: [.0015, .996, .0025] }], opening, null, {})[1]!;
  expect(point.p0).toBe(0.2);
  expect(fair.reading?.p0).toBe(point.p0);
  expect(point.title).toContain('0.2%');
});

it('候选包含本手，剩余距离两端和每一种保和步数各减一，部分证明不冒充确证', () => {
  const { play, snap } = game();
  play(2);
  const win = { ...move, exact: true, low: 1, high: 1, score: 1, steps: { lower: 5, upper: 9 } };
  const draw = { ...move, exact: true, low: .5, high: .5, score: .5, steps: { draws: [4, 8], complete: true } };
  expect(resultText(win)).toBe('5～9 步胜');
  expect(resultText(draw)).toBe('4 或 8 步和');
  const rates = rateSeries(snap(), [win, draw], opening, null, { preferProof: true });
  expect(rates[1]?.title).toContain('还需 4～8 步');
  expect(rates[2]?.title).toContain('还需 3 或 7 步');
  const bounded = rateSeries(snap(), [{ ...move, low: .5 }, { ...move, high: .5 }], opening, null, { preferProof: true });
  expect(bounded[1]?.title).toContain('先手至少和');
  expect(bounded[2]).toMatchObject({ title: expect.stringContaining('后手至多和'), source: 'estimate' });
});

it('实着已证与评级已证独立，双方视角、剩余步数、终局和导出一致', () => {
  const { play, snap } = game();
  play(2);
  const win = { ...move, exact: true, low: 1, high: 1, steps: 4 };
  const s = snap();
  const rates = rateSeries(s, [win, win], opening, null, { preferProof: true });
  expect(rates[1]).toMatchObject({ p0: 100, p1: 0, source: 'proved' });
  expect(rates[2]).toMatchObject({ p0: 0, p1: 100, source: 'proved' });
  expect(rates[2]?.title).toContain('还需 3 步');
  expect(logText(s, rates)).toContain('后手必胜 · 还需 3 步');
  const estimated = rateSeries(s, [win, win], opening, { kind: 'draw' }, { preferProof: false });
  expect(estimated[1]).toMatchObject({ p0: 45.7, source: 'estimate', alternateProof: true });
  expect(estimated[1]?.title).toContain('先手必胜');
  expect(estimated[2]).toMatchObject({ draws: 100, source: 'end' });
  const a: RatedStep = { actual: move, analysis, grade: 'good', choices: [], brilliant: false, loss: .032, exact: false };
  const b: RatedStep = { ...a, actual: win, loss: 0, grade: 'best', exact: true };
  const { blocks } = chartView(s, rule, rates, [a, b]);
  expect(blocks[0]?.evidence).toEqual([false, true, true]);
  expect(blocks[1]?.evidence).toEqual([false, false, true]);
  expect(blocks[1]?.series.map(l => l.values)).toEqual([[null, 3.2, null], [null, null, 0]]);
  expect(chartView(s, rule, [], []).blocks.map(b => b.key)).not.toContain('rate');
});

it('已证评级只知损失上下限时，统计与图表保留范围，最大值重叠时不指定步号', () => {
  const { play, snap } = game();
  play(7);
  const s = snap();
  const best: RatedStep = { actual: move, analysis, grade: 'best', choices: [], brilliant: false, loss: 0, exact: true };
  const lost: RatedStep = { ...best, grade: 'blunder', loss: .5 };
  const range = { ...lost, loss: { low: .5, high: 1 } };
  const estimate = { ...lost, loss: .25, exact: false };
  const entries = [best, estimate, lost, undefined, range, undefined, range];
  const rows = historyRows(s);
  expect(ratingSummary(entries, rows, 0, 5)).toMatchObject({ average: '33.3～50', count: 3, exact: 3, highest: '≥50', turn: 5 });
  expect(ratingSummary(entries, rows, 0, 7)).toMatchObject({ average: '37.5～62.5', highest: '≥50', turn: 0 });
  expect(ratingSummary(entries, rows, 1, 7)).toMatchObject({ average: '≈25.0', highest: '≈25.0', turn: 2 });
  const block = chartView(s, rule, [], entries).blocks[0]!;
  expect(block.labels?.[2]).toContain('≈25.0');
  expect(block.labels?.[5]).toContain('≥50');
  expect(block.max).toBe(100);
  expect(block.lossUpper?.[5]).toBe(100);
  expect(block.lossUpper?.[2]).toBeUndefined();
  expect(chartSvg([block], { palette, steps: 7 })).toContain('竖虚线标出损失上下限');
});
