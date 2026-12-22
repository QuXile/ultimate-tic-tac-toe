import { expect, it } from 'vitest';
import { Session, scoringRule, standardRule, type AnyRule, type WinRateEstimate } from '@uttt/core';
import { chartView } from './chart';
import { chartSvg } from './chartExport';
import { boardCells, fairnessViewOf, historyRows, primaryAction, rateSeries, statusLine, undoPlan, winRateView, type Snap } from './decide';
import { tableFrame } from './table';

function game(rule: AnyRule = standardRule) {
  let now = 0;
  const settings = rule.defaults();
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
      ratesHidden: base.trial ? 'trial' : null, showAhead: true };
  }
  function play(steps: number) {
    for (let n = 0; n < steps; n++) {
      now += 305 * (n + 1);
      expect(session.play(session.snapshot().legal[0]!).ok).toBe(true);
    }
  }
  return { session, play, snap };
}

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
  const { session, play, snap } = game(scoringRule);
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
    const { blocks, steps } = chartView(s, scoringRule, false);
    const values = (key: string) => blocks.find(b => b.key === key)!.series.map(line => line.values[step]);
    expect(row.rate).toEqual(winRateView(s));
    expect(values('rate')).toEqual([row.rate.p0, row.rate.p1, row.rate.draws]);
    totals[row.player]! += row.thinkingMs!;
    expect(values('time')[row.player]).toBe(row.thinkingMs);
    expect(values('time').slice(2)).toEqual(totals);
    const scores = tableFrame(session.progress()).info;
    if (scores?.kind !== 'versus') throw Error('缺少积分');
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
