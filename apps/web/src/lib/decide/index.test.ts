import { expect, it } from 'vitest';
import { Session, presetSettings, gameRule as rule, type WinRateEstimate } from '@uttt/core';
import { calibrationFor } from '../ai/calibration';
import { chartView } from '../chart/view';
import { chartSvg } from '../chart/export';
import { boardCells, fairnessViewOf, historyRows, primaryAction, rateSeries, statusLine, undoPlan, winRateView, type Snap } from './index';
import { tableFrame } from '../table';
import { followReview, LIVE_VIEW, reviewAt } from './review';

function game(settings = rule.defaults()) {
  let now = 0;
  const session = new Session(rule, { request() { throw Error('双人局不应搜索'); }, dispose() {} }, {
    settings, ruleId: rule.meta.id, ruleVersion: rule.meta.version, maxMoves: 81,
    seats: [{ kind: 'human' }, { kind: 'human' }],
  }, { now: () => now });
  session.start();
  const rates: WinRateEstimate[] = Array.from({ length: 10 }, (_, n) => ({
    playouts: 1000, wins: [n * 71, 300], draws: 700 - n * 71,
    decided: false, elapsedMs: 1, plies: 0, truncated: false,
  }));
  function snap(): Snap {
    const { base, displayOutcome } = tableFrame(session.progress());
    return { ...base, displayOutcome, rates, rateWall: [],
      ratesHidden: base.trial ? 'trial' : null, calibration: false, showAhead: true };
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
    expect(rateSeries(s).map(point => point.p0)).toEqual([0, null, null, null]);
    expect(winRateView(s).ready).toBe(step === 0);
    expect(rows.some(row => row.rate.ready)).toBe(false);
  }
});

it('棋谱与图表使用相同的胜率、积分、每手和累计用时，导出与光标位置无关', () => {
  const { session, play, snap } = game(presetSettings('scoring-default'));
  play(8);
  const totals = [0, 0];
  const palette = {
    surface: '#fff', ink: '#222', ink2: '#333', ink3: '#555', line: '#eee',
    mark0: '#009', mark1: '#900', font: 'sans-serif',
  };
  let previous: string | undefined;
  for (let step = 1; step <= 8; step++) {
    session.jumpTo(step);
    const s = snap();
    const row = historyRows(s)[step - 1]!;
    const { blocks, steps } = chartView(s, rule, false);
    const values = (key: string) => blocks.find(b => b.key === key)!.series.map(line => line.values[step]);
    expect(row.rate).toEqual(winRateView(s));
    expect(values('rate')).toEqual([row.rate.p0, row.rate.p1, row.rate.draws]);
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
  const s = { ...snap(), rates: [undefined, sample] };
  const fair = fairnessViewOf({ points: [{ tally: sample, checks: [], tolerance: Infinity }],
    groups: [[0]], symmetry: [], covered: 1, settled: 0, state: 'running', elapsedMs: 1, error: null });
  const point = rateSeries(s)[1]!;
  expect(point.p0).toBe(0.2);
  expect(fair.reading?.p0).toBe(point.p0);
  expect(historyRows(s)[0]!.rate.title).toContain('0.2%');
});

it('切换校准时棋谱缓存和图表跟随每一步的读数，保留原始模拟', () => {
  const { play, snap } = game();
  play(2);
  const sample = { engine: 'mcts', wins: [4567, 3210], draws: 2223, playouts: 10000, nodes: 9910,
    plies: 384000, elapsedMs: 10, truncated: false, decided: false } as const;
  const raw = { ...snap(), rates: [undefined, sample, sample] };
  const initial = historyRows(raw);
  const config = { settings: { ...rule.defaults(), firstCells: 'center' } };
  expect(calibrationFor(config, 'classic')).toBe(false);
  const calibrated: Snap = { ...raw, calibration: calibrationFor(config) };
  const rows = historyRows(calibrated);
  const block = chartView(calibrated, rule, false).blocks[0]!;
  expect(block.legendNote).toContain('已校准');
  for (const { step, rate } of rows) {
    expect(rate).toMatchObject({ p0: 33.1, p1: 15.9, draws: 51.1 });
    expect(rate.title).toContain('原始模拟');
    expect(rate).toEqual(winRateView(calibrated, step));
    expect(block.series.map(line => line.values[step])).toEqual([rate.p0, rate.p1, rate.draws]);
  }
  expect(historyRows(raw)).toEqual(initial);
  expect(winRateView(raw).p0).toBe(45.7);
});

it('逐手对弈、实际次数不足和终局保留原始结果', () => {
  const { play, snap } = game();
  play(3);
  const sample = { engine: 'mcts', wins: [6000, 4000], draws: 0, playouts: 10000, plies: 300000,
    elapsedMs: 10, truncated: false, decided: false } as const;
  const s: Snap = { ...snap(), calibration: 'standard', rates: [sample, { ...sample, engine: 'duel' },
    { ...sample, wins: [3, 2], playouts: 5, truncated: true },
    { ...sample, wins: [10000, 0], decided: true }] };
  expect(rateSeries(s).map(p => p.calibrated)).toEqual([true, false, false, false]);
  expect(chartView(s, rule, false).blocks[0]!.legendNote).toContain('部分局面');
  expect(winRateView(s).p0).toBe(100);
});


it('宫内连线从第七手开始校准，将后手视角的预测换回棋谱顺序', () => {
  const sample = { engine: 'mcts', wins: [392, 9127], draws: 481, playouts: 10000, plies: 300000,
    elapsedMs: 10, truncated: false, decided: false } as const;
  const settings = { ...presetSettings('scoring-default'), firstBoards: '*', firstCells: '*' };
  const s: Snap = { ...game().snap(), calibration: calibrationFor({ settings }), rates: Array(42).fill(sample) };
  expect(winRateView(s, 6)).toMatchObject({ p0: 3.9, p1: 91.3, calibrated: false });
  expect(winRateView(s, 7)).toMatchObject({ calibrated: true });
  expect(winRateView(s, 41)).toMatchObject({ p0: .6, draws: 2.5, p1: 96.8, calibrated: true });
});
