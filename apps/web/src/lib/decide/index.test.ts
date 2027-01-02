import { expect, it } from 'vitest';
import { Session, asBoardId, asCellId, assessMoves, byEstimate, presetSettings, gameRule as rule, type RatingCandidate, type RatedStep } from '@uttt/core';
import { rawAnalysis } from '../test/analysis';
import { previewMove } from '../board/preview';
import { chartReading, chartView } from '../chart/view';
import { chartSvg } from '../chart/export';
import { ratingSummary } from '../ai/ratingSummary';
import { boardAt, boardCells, fairnessViewOf, historyRows, primaryAction, statusLine, undoPlan, type Snap } from './index';
import { branchRates, candidateRate, compactVerdict, openingVerdict, pickLabel, positionRate, ratePct, rateSeries, recommendation, sharesPick } from './rate';
import { resultReading, resultText } from '../match/ratingText';
import { logText } from './actions';
import { tableFrame } from '../table';
import { liveClockRuns } from './clock';
import { alternativeBranches, followReview, LIVE_VIEW, reviewAt } from './review';

function game(steps = 0, settings = rule.defaults()) {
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
  play(steps);
  return { session, play, snap };
}

it('试落、候选应手和实战沿用同一组可选宫，终局不再提示对方落子', () => {
  const { play, snap } = game();
  let state = rule.create(rule.defaults()), multiple = false;
  expect(statusLine(snap()).placement).toBe('可选任意宫');
  while (!state.settled) {
    const preview = previewMove(state, rule.legal(state, state.grid)[0]!);
    play(1);
    const after = snap(), { placement } = statusLine(after);
    expect(preview.targets).toEqual(new Set(after.view.selectable));
    if (preview.targets.size > 1) {
      multiple = true;
      expect(preview.destination).toBe(placement);
      expect(preview.reply).toBe('对方' + placement);
    } else if (preview.targets.size === 1) {
      expect(preview.reply).toBe('对方在' + preview.destination + '落子');
    } else {
      expect(placement).toBe('');
      expect(preview.reply).toBe(preview.destination);
      expect(preview.reply).toMatch(/本步获胜|本步落败|和棋/);
    }
    state = preview.next;
  }
  expect(multiple).toBe(true);
});

it('同一手补齐五宫中排，在标准规则下占宫并放开应手，在计分规则下只加分并指向五宫', () => {
  function closeLine(preset: string) {
    let state = rule.create({ ...presetSettings(preset), firstBoards: '*', firstCells: '*' });
    for (const [board, cell] of [[4, 3], [3, 4], [4, 5], [5, 4]] as const) {
      const move = rule.legal(state, state.grid).find(m => m.board === board && m.cell === cell)!;
      state = rule.apply(state, state.grid, move);
    }
    return previewMove(state, { board: asBoardId(4), cell: asCellId(4) });
  }
  const standard = closeLine('standard-default'), scoring = closeLine('scoring-default');
  expect(standard.effects).toContain('取得本宫');
  expect(standard.effects).toContain('本宫封闭');
  expect(standard.targets.size).toBe(8);
  expect(scoring.effects).toBe('形成 1 条宫内线 · 得 1 分');
  expect([...scoring.targets]).toEqual([4]);
});

it('实战切换分支时，回看第零步的观众留在原分支，棋手与跟随实战的观众同步切换', () => {
  const { session } = game(3);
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

it('同一步对照只列相同走法前缀后的不同实着，跳过推演和已在早先分歧的分支', () => {
  const { session, snap } = game(3);
  const root = session.state.archive.branch;
  const fork = (at: number, board: number, cell: number, trial = false) => {
    expect(session.forkMove({ board: asBoardId(board), cell: asCellId(cell) }, root, at, trial).ok).toBe(true);
    return session.state.archive.branch;
  };
  const other = fork(1, 0, 2);
  expect(session.play({ board: asBoardId(2), cell: asCellId(0) }, 'paused').ok).toBe(true);
  session.setNote(1, '主线第二手', root);
  expect(historyRows(snap())[1]?.note).toBe('');
  const same = fork(1, 0, 1);
  expect(session.play({ board: asBoardId(1), cell: asCellId(1) }, 'paused').ok).toBe(true);
  expect(historyRows(snap())[1]?.note).toBe('主线第二手');
  fork(0, 1, 0);
  session.play({ board: asBoardId(0), cell: asCellId(1) }, 'paused');
  expect(historyRows(snap())[1]).toMatchObject({ text: '一宫二格', note: '' });
  fork(1, 0, 3, true);
  const archive = { ...session.state.archive, branch: root };
  expect(alternativeBranches(archive, 1).map(row => row.move)).toEqual(['二宫一格']);
  expect(alternativeBranches(archive, 2)).toEqual([{ name: other, move: '一宫三格' }]);
  expect(alternativeBranches(archive, 3)).toEqual([{ name: same, move: '二宫二格' }]);
});

it('回看另一分支时保留实战 AI 和计时状态，暂存答案后停表', () => {
  const { session } = game(3);
  const saved = session.state.archive.branch;
  session.createBranch(1, false);
  const { live, base } = tableFrame({ ...session.progress(), run: 'paused', thinking: true }, 2, saved);
  expect(base).toMatchObject({ reviewing: true, thinking: false, archive: { branch: saved, cursor: 2 } });
  expect(live).toMatchObject({ thinking: true, archive: { cursor: 1 } });
  expect(liveClockRuns(live)).toBe(true);
  expect(liveClockRuns({ ...live, run: 'playing', thinking: false, staged: true })).toBe(false);
});

it('撤销申请生效只让申请人跟随新末尾，其他人可继续回看更早的落子', () => {
  const { session } = game(5);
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
  const { session, snap } = game(3);
  session.pause();
  session.jumpTo(0);
  const plan = undoPlan(snap())!;
  expect(plan).toMatchObject({ to: 0, deleted: 3, confirm: true });
  session.undoTo(plan.to);
  expect([snap().run, primaryAction(snap()).kind, statusLine(snap()).phase]).toEqual(['paused', 'resume', 'paused']);
});

const move: RatingCandidate = { id: 0, low: 0, high: 1, exact: false, rates: [.4567, .2223, .321] };
const analysis = rawAnalysis([move]);
const policy = { reversal: .1, tolerance: .06 };
const opening = assessMoves(analysis, policy);

function proved(score: number, steps?: RatingCandidate['steps']): RatingCandidate {
  return { ...move, exact: true, low: score, high: score, score, steps };
}

it('联机回看隐藏范围外的胜率，图表不误报待分析，棋谱不导出后续读数', () => {
  const { snap, session } = game(3);
  session.jumpTo(1);
  const position = snap();
  const rates = rateSeries(position, [move, move, move], opening, null, {}, position.archive.cursor);
  expect(rates.map(r => r.source)).toEqual(['estimate', 'estimate', 'hidden', 'hidden']);
  expect(rates[0]!.title).not.toContain('一宫一格');
  const block = chartView(position, rule, rates, []).blocks.find(b => b.key === 'rate')!;
  expect(block.partialText).toBe(rates[2]!.title);
  expect(block.series[0]!.values).toEqual([56.8, 56.8, null, null]);
  expect(logText(position, rates).match(/和棋平分/g)).toHaveLength(1);
});

it('仅有保和界限时对局栏和导出保留证明，胜率曲线留空', () => {
  const s = game(2).snap();
  const half = { ...move, rates: undefined, low: .5 };
  const moves = [half, { ...half, low: 0, high: .5 }];
  const incomplete = assessMoves({ ...analysis, choices: [half, { ...move, id: 1, rates: undefined }] }, policy);
  expect(recommendation(incomplete)).toBeUndefined();
  const rates = rateSeries(s, moves, incomplete, null, {});
  expect(rates.map(r => [r.source, r.proofOnly, ratePct(r, 0)])).toEqual(Array(3).fill(['bound', ['至少和', '至多和'], null]));
  expect(rates[0]!.label).toContain('开局先手至少和');
  expect(rates.map(r => [compactVerdict(r, 0), compactVerdict(r, 1)])).toEqual(Array(3).fill(['W/D', 'D/L']));
  expect(compactVerdict(rates[2]!)).toBe('后手 D/L');
  const text = logText(s, rates);
  expect(text).toContain('此着后手至多和');
  expect(text).not.toContain('0.0%');
  const points = rateSeries(s, moves, opening, null, {});
  const block = chartView(s, rule, points, []).blocks.find(b => b.key === 'rate')!;
  expect(block.series[0]!.values).toEqual([56.8, null, null]);
  expect(block.partialText).toContain('2 个局面仅有求解结果');
});

it('落子建议和分析只把可比较的最佳落点称为首选', () => {
  const pair = { ...analysis, choices: [{ ...move, weak: .6, score: .6 }, { ...move, id: 1, weak: .4, score: .4 }] };
  expect(pickLabel(recommendation(opening)!)).toBe('唯一合法着');
  const equal = assessMoves({ ...pair, equivalent: true }, policy);
  for (const [choices, label, count] of [[assessMoves(pair, policy), '暂选', 1], [equal, '对称等价', 2]] as const) {
    const picked = recommendation(choices);
    expect(pickLabel(picked!)).toBe(label);
    expect(choices.filter(c => sharesPick(c, picked))).toHaveLength(count);
  }
  expect(sharesPick(equal[0]!, { ...equal[1]!, tempo: 'fastest' })).toBe(false);
});

it('开局评级已证不等于已知胜负，能保证的结果取全体候选的界限', () => {
  const opening = assessMoves({ ...analysis, choices: [
    { ...move, low: .5, score: .6, estimate: .6 },
    { ...move, id: 1, high: .5, score: .4, estimate: .4 },
  ] }, policy);
  expect(opening[0]).toMatchObject({ exact: true, grade: 'best', actual: { exact: false } });
  expect(rateSeries(game().snap(), [], opening, null, {})[0])
    .toMatchObject({ source: 'estimate', title: expect.stringContaining('开局先手至少和') });
});

it('首步同分时，AI 首选、候选排序、开局胜率和落子建议优先同一个稳定落点', () => {
  const choices = assessMoves({ ...analysis, choices: [
    { ...move, score: .5, estimate: .5, first: .37, second: .63, rates: [0, 1, 0] },
    { ...move, id: 1, score: .5, estimate: .5, first: .5, second: .5, rates: [.5, 0, .5] },
    { ...move, id: 2, score: .415, estimate: .415, first: .63, second: .2, rates: [.415, 0, .585] },
  ] }, policy);
  expect(recommendation(choices)?.actual.id).toBe(1);
  expect(choices.map(c => c.ai?.leader)).toEqual([1, 1, 1]);
  expect([...choices].sort(byEstimate).map(c => c.actual.id)).toEqual([1, 0, 2]);
  expect(rateSeries(game().snap(), [], choices, null, {})[0]).toMatchObject({ p0: 50, p1: 50, draws: 0 });
});

it('分析只读落子前的局面，显示未来落子仍留空实着且不提前改变归属', () => {
  const { session, play, snap } = game();
  const frames = [snap()];
  while (!frames.at(-1)!.displayOutcome) {
    play(1);
    frames.push(snap());
  }
  const last = frames.length - 1;
  session.jumpTo(1);
  const base = snap();
  const hidden = { ...base, showAhead: false };
  const start = boardAt(hidden, 0, 'analysis');
  expect(start.cells.every(c => !c.last && !c.step && !c.legal)).toBe(true);
  for (const [i, before] of frames.slice(0, last).entries()) {
    const step = i + 1;
    const board = boardAt(hidden, step, 'analysis');
    expect(board.view).toEqual(before.view);
    expect(board.current).toBe(before.current);
    expect(board.cells.filter(c => c.step)).toHaveLength(i);
    expect(board.cells.some(c => c.legal || c.ahead)).toBe(false);
    const ahead = boardAt(base, step, 'analysis');
    expect(ahead.cells.filter(c => c.ahead)).toHaveLength(last - step);
    expect(ahead.cells.every(c => !c.legal && (!c.ahead || c.step! > step))).toBe(true);
    expect(ahead.cells.find(c => c.last)).toEqual(board.cells.find(c => c.last));
    expect(ahead.view).toEqual(before.view);
    const actual = boardCells(frames[step]!).find(c => c.last)!;
    expect(board.cells.filter(c => c.last)).toEqual([
      expect.objectContaining({ index: actual.index, step: null, player: null, available: true }),
    ]);
  }
  const preview = boardAt(base, 1, 'preview');
  expect(preview.cells.find(c => c.last)).toMatchObject({ player: 0, step: 1 });
  expect(preview.cells.filter(c => c.ahead)).toHaveLength(last - 1);
  expect(base.archive.cursor).toBe(1);
  expect(session.state.archive.cursor).toBe(1);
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
    expect(rates.every(point => point.ready)).toBe(true);
    expect(logText(s, rates)).toContain('先手 56.8% · 后手 43.2%');
    expect(rateSeries(s, [move], opening, null, { rates: false })).toEqual([]);
  }
});

const palette = {
  surface: '#fff', ink: '#222', ink2: '#333', ink3: '#555', line: '#eee',
  mark0: '#009', mark1: '#900', font: 'sans-serif',
};

it('和棋平分按落子方的上下界修正，单列或关闭精确优先保留原始概率', () => {
  const lower = { ...move, low: .5 }, upper = { ...move, high: .5 };
  expect(candidateRate(lower, 1, {})).toMatchObject({ p0: 50, p1: 50, source: 'adjusted', verdict: '后手至少和' });
  expect(candidateRate(upper, 0, {})).toMatchObject({ p0: 50, p1: 50, source: 'adjusted', verdict: '先手至多和' });
  expect(candidateRate(lower, 0, {})).toMatchObject({ p0: 56.8, p1: 43.2, source: 'estimate', verdict: '先手至少和' });
  expect(candidateRate(upper, 1, {})).toMatchObject({ p0: 56.8, p1: 43.2, source: 'estimate', verdict: '后手至多和' });
  expect(candidateRate(lower, 1, { exactRates: false })).toMatchObject({ p0: 56.8, p1: 43.2, source: 'estimate' });
  expect(candidateRate(lower, 1, { splitDraw: false })).toMatchObject({ p0: 45.7, p1: 32.1, draws: 22.2, source: 'estimate' });
  expect(candidateRate({ ...lower, high: .5, exact: true }, 0, {})).toMatchObject({ p0: 50, p1: 50, source: 'proved', verdict: '必和' });
  expect(candidateRate({ ...lower, rates: undefined }, 1, {}).ready).toBe(false);
  expect(candidateRate(lower, 1, { rates: false }).source).toBe('hidden');
});

it('落子后优先使用实着估计，只有可见应手全体的证明可以修正同一局面', () => {
  const s = game(2).snap();
  const lost = { ...proved(0, 4), estimate: .1 };
  const replies = (other: RatingCandidate): RatedStep => {
    const raw = { ...analysis, choices: [lost, { ...other, id: 1 }] };
    const choices = assessMoves(raw, policy);
    return { ...choices[0]!, analysis: raw, choices };
  };
  const prefs = { goal: 'steps' };
  const read = (next: RatedStep, through = 2, actual: RatingCandidate | undefined = move) =>
    rateSeries(s, [actual, lost], opening, null, prefs, through, [undefined, next])[1]!;
  const undecided = replies({ ...move, estimate: .8, rates: [.1, .2, .7] });
  expect(read(undecided)).toMatchObject({ p0: 56.8, source: 'estimate' });
  expect(read(undecided, 2, { ...move, rates: undefined })).toMatchObject({ p0: 20, source: 'estimate' });
  const forcedLoss = replies({ ...lost, steps: 6 });
  expect(read(forcedLoss)).toMatchObject({ p0: 100, source: 'proved', ending: { winner: 0, code: 'W6' } });
  expect(read(forcedLoss, 1)).toMatchObject({ p0: 56.8, source: 'estimate' });
  const held = replies({ ...move, low: .5 });
  expect(read(held)).toMatchObject({ p0: 50, source: 'adjusted', verdict: '先手至多和' });
  expect(read(held, 2, { ...move, low: .5 })).toMatchObject({ p0: 50, source: 'proved', verdict: '必和' });
});

it('胜着取最快，败着取最慢，候选包含本手，尚可能更快的应手不能给出确切步数', () => {
  const prefs = { goal: 'steps' };
  const win = proved(1, 5), loss = proved(0, 4);
  expect(candidateRate({ ...win, steps: 1 }, 0, prefs).title).not.toContain('W0');
  const position = (...moves: RatingCandidate[]) =>
    positionRate(assessMoves({ ...analysis, choices: moves }, policy), 1, prefs);
  expect(position(win, { ...win, id: 1, steps: 7 })).toMatchObject({ ending: { winner: 1, code: 'W5' }, p1: 100 });
  expect(position(loss, { ...loss, id: 1, steps: 8 })).toMatchObject({ ending: { winner: 0, code: 'W8' }, p0: 100 });
  expect(position(win, { ...move, id: 1 }).ending).toBeUndefined();
  expect(candidateRate(loss, 0, prefs).ending).toMatchObject({ winner: 1, code: 'W3' });
  const held = proved(.5, 8);
  expect(candidateRate(held, 1, prefs).ending).toEqual({ winner: null, code: 'D7', label: '7 步' });
  expect(candidateRate(held, 1, { goal: 'outcome' }).ending).toBeUndefined();
  expect(candidateRate(held, 1, { ...prefs, exactRates: false }).ending).toBeUndefined();
  expect(candidateRate({ ...held, steps: 1 }, 0, prefs).ending).toBeUndefined();
});

it('折算图和导出共用双色填充、修正点及稀疏步数标注，悬停仍保留每步读数', () => {
  const s = game(5).snap();
  const win = proved(1, 5), lost = proved(0, 4);
  const rates = rateSeries(s, [win, lost, lost, { ...move, low: .5 }, move], opening, { kind: 'draw' }, { goal: 'steps' });
  const block = chartView(s, rule, rates, []).blocks[0]!;
  expect(block.series).toHaveLength(1);
  expect(block.endings).toEqual([{ player: 0, step: 1, text: 'W4' }, { player: 1, step: 3, text: 'W3' }]);
  expect(chartReading(block, 2, 1).label).toContain('先手必胜 W3');
  expect(chartReading(block, 0, null).items.map(i => i.text)).toEqual(['56.8%', '43.2%']);
  expect(rates.at(-1)).toMatchObject({ p0: 50, p1: 50, source: 'end', verdict: '和棋' });
  const svg = chartSvg([block], { palette, steps: 5 });
  expect(svg.match(/<polygon /g)).toHaveLength(2);
  expect(svg).toContain('rotate(45)');
  expect(svg.match(/>W\d+</g)).toEqual(['>W4<', '>W3<']);
});

it('棋谱与图表使用相同的胜率、积分、每手和累计用时，导出与光标位置无关', () => {
  const { session, snap } = game(8, presetSettings('scoring-default'));
  const totals: (number | null)[] = [null, null];
  let previous: string | undefined;
  for (let step = 1; step <= 8; step++) {
    session.jumpTo(step);
    const s = snap();
    const row = historyRows(s)[step - 1]!;
    const rates = rateSeries(s, Array(8).fill(move), opening, null, { splitDraw: false });
    const { blocks, steps } = chartView(s, rule, rates, []);
    const values = (key: string) => blocks.find(b => b.key === key)!.series.map(line => line.values[step]);
    expect(values('rate')).toEqual([45.7, 32.1, 22.2]);
    const reading = chartReading(blocks.find(b => b.key === 'rate')!, step, row.player);
    expect(reading.items.map(item => item.text)).toEqual(['45.7%', '32.1%', '22.2%']);
    expect(reading.speech).toContain('和棋 22.2%');
    totals[row.player] = (totals[row.player] ?? 0) + row.thinkingMs!;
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

it('未计时的一方不画零线，已记录的零毫秒与缺失用时分开统计', () => {
  const s = game(4).snap();
  const levels = s.archive.levels.map(({ options }, step) => ({
    options: options.map(({ thinkingMs: _time, ...option }) => step === 1 ? { ...option, thinkingMs: 0 } : option),
  }));
  const partial = { ...s, archive: { ...s.archive, levels } };
  const time = chartView(partial, rule, [], []).blocks.find(b => b.key === 'time')!;
  expect(time.series.map(l => l.player)).toEqual([1, 1]);
  expect(time.series[0]!.values).toEqual([null, null, 0, null, null]);
  expect(time.series[1]!.values).toEqual([null, null, 0, 0, 0]);
  expect(chartReading(time, 1, 0).items).toEqual([]);
  expect(chartReading(time, 1, 0).label).toBe('本步未计时');
  expect(chartReading(time, 2, 1).label).toBe('');
  expect(historyRows(partial).map(r => r.thinkingMs)).toEqual([null, 0, null, null]);
});

it('当前评估按主读数比较胜率，少量对局不冒充模型预测的精度', () => {
  const prediction = {
    engine: 'value', model: 'test', probabilities: [.43, .22, .35], visits: 1,
    proven: false, elapsedMs: 1, decided: false, playouts: 0,
  } as const;
  const tally = { playouts: 8, wins: [1, 5] as const, draws: 2, plies: 72, elapsedMs: 1 };
  const sample = { tally, checks: [], tolerance: Infinity };
  const snapshot = { groups: [[0]], symmetry: [], covered: 1, settled: 0, state: 'running' as const, elapsedMs: 2, error: null };
  const predicted = fairnessViewOf({ ...snapshot, points: [{ ...sample, prediction }] });
  expect(predicted.reading).toEqual({ p0: 43, draws: 22, p1: 35 });
  expect(predicted.comparison).toEqual({ leader: 0, text: '高 8.0 个百分点' });
  expect(predicted.precisionText).toBeUndefined();
  expect(openingVerdict(prediction)).toBe('先手占优');
  expect(openingVerdict({ ...prediction, probabilities: [.34, .3, .36] })).toBe('接近均衡');
  expect(openingVerdict(tally)).toBe('评估中');
  expect(openingVerdict({ ...tally, playouts: 100, wins: [49, 51], draws: 0 })).toBe('暂难判断');
  expect(openingVerdict({ ...tally, playouts: 100, wins: [15, 85], draws: 0 })).toBe('后手占优');
  expect(predicted.rows.map(row => row.count)).toEqual(['1', '2', '5']);
  const early = fairnessViewOf({ ...snapshot, points: [sample] });
  expect(early.comparison).toEqual({ text: '样本较少' });
  expect(early.rows.every(row => !row.error)).toBe(true);
});

it('同一批样本在图表、棋谱提示和公平性评估中按同一精度舍入', () => {
  const s = game(1).snap();
  const sample = { playouts: 2000, wins: [3, 5] as const, draws: 1992, plies: 10000,
    elapsedMs: 1, truncated: false, decided: false };
  const fair = fairnessViewOf({ points: [{ tally: sample, checks: [], tolerance: Infinity }],
    groups: [[0]], symmetry: [], covered: 1, settled: 0, state: 'running', elapsedMs: 1, error: null });
  const point = rateSeries(s, [{ ...move, rates: [.0015, .996, .0025] }], opening, null, { splitDraw: false })[1]!;
  expect(point.p0).toBe(0.2);
  expect(fair.reading?.p0).toBe(point.p0);
  expect(point.title).toContain('0.2%');
  const tiny: RatingCandidate = { ...move, rates: [.0005, 0, .9995] };
  for (const player of [0, 1] as const)
    expect(candidateRate(tiny, player, {})).toMatchObject({ p0: .1, p1: 99.9 });
});

it('单独翻步复用整条分支的读数，切显示选项、结果或可见范围立即更新', () => {
  const { snap, session } = game(3);
  const generate = branchRates();
  const moves = [proved(1, 4), move, move];
  const options = { exactRates: false, goal: 'steps', splitDraw: true };
  const read = (through?: number) => generate(snap(), moves, opening, null, options, through);
  const all = read();
  session.jumpTo(1);
  expect(read()).toBe(all);
  expect(all[1]?.source).toBe('estimate');
  options.exactRates = true;
  expect(read()[1]).toMatchObject({ p0: 100, source: 'proved', title: expect.stringContaining('先手必胜 W3') });
  options.goal = 'outcome';
  expect(read()[1]?.title).not.toContain('W3');
  options.splitDraw = false;
  expect(read()[2]?.draws).toBe(22.2);
  expect(read(1)[2]?.source).toBe('hidden');
  expect(read()[2]?.source).toBe('estimate');
  const end = (winner: 0 | 1) => generate(snap(), moves, opening, { kind: 'win', winner }, options);
  expect(end(0)[3]?.p0).toBe(100);
  expect(end(1)[3]?.p1).toBe(100);
});

it('紧凑列只用问号表示步数证据不足，隐藏步数时只读结果', () => {
  for (const [score, steps, code] of [
    [1, 1, 'W1'], [1, 5, 'W5'], [0, 4, 'L4'], [.5, 23, 'D23'],
    [1, { lower: 0, upper: 12 }, 'W≤12'], [0, { lower: 18, upper: 0 }, 'L≥18'],
    [1, { lower: 5, upper: 9 }, 'W5~9'], [0, { lower: 33, upper: 48 }, 'L33~48'],
    [.5, { draws: [4, 8], complete: true }, 'D4/8'],
    [.5, { draws: [4], complete: false }, 'D?'],
    [.5, { draws: [4, 8], complete: false }, 'D×n'],
    [.5, { draws: [101, 105, 117], complete: true }, 'D×3'],
    [.5, { draws: [2, 4, 6, 8], complete: true }, 'D×4'],
  ] satisfies [number, RatingCandidate['steps'], string][]) {
    expect(resultText(proved(score, steps), true)).toBe(code);
  }
  for (const [score, letter] of [[1, 'W'], [.5, 'D'], [0, 'L']] as const) {
    expect(resultText(proved(score, 5), true, false)).toBe(letter);
    expect(resultText(proved(score), true)).toBe(letter + '?');
  }
  const draw = proved(.5, { draws: [4, 8], complete: true });
  expect(resultReading(draw, true, true, 3).code).toBe('D×2');
  expect(resultReading(draw, true, false, 3).code).toBe('D');
  expect(resultText(move, true)).toBe('—');
  for (const [candidate, code, name] of [
    [{ ...move, low: .5 }, 'W/D', '至少和'],
    [{ ...move, high: .5 }, 'D/L', '至多和'],
  ] as const) {
    expect(resultReading(candidate, true)).toMatchObject({ text: code, code, distance: undefined });
    expect(resultText(candidate, true, false)).toBe(code);
    expect(resultText(candidate)).toBe(name);
  }
});

it('候选包含本手，剩余距离两端和每一种保和步数各减一，部分证明不冒充确证', () => {
  const s = game(2).snap();
  const win = proved(1, { lower: 5, upper: 9 });
  const draw = proved(.5, { draws: [4, 8], complete: true });
  expect(resultText(win)).toBe('5～9 步胜');
  const loss = proved(0, { lower: 33, upper: 48 });
  expect(resultReading(loss, true)).toMatchObject({
    result: 'loss', code: 'L33~48', distance: { kind: 'range', lower: 33, upper: 48 },
  });
  expect(candidateRate(loss, 1, { goal: 'steps' }).distance).toEqual({ kind: 'range', lower: 32, upper: 47 });
  expect(resultText(draw)).toBe('4 或 8 步和');
  const longDraw = proved(.5, { draws: [101, 105, 117], complete: true });
  const remaining = candidateRate(longDraw, 1, { goal: 'full' });
  expect(remaining.ending?.code).toBe('D×3');
  expect(remaining.title).toContain('100、104、116 步');
  const incomplete = proved(.5, { draws: [4, 8], complete: false });
  expect(candidateRate(incomplete, 1, { goal: 'full' }).distance).toEqual({ kind: 'draws', complete: false, draws: [3, 7] });
  expect(candidateRate(incomplete, 1, { goal: 'full' }).ending).toBeUndefined();
  const rates = rateSeries(s, [win, draw], opening, null, { goal: 'steps' });
  expect(rates[1]?.distance).toEqual({ kind: 'range', lower: 4, upper: 8 });
  expect(rates[2]?.distance).toEqual({ kind: 'draws', complete: true, draws: [3, 7] });
  expect(rates[1]?.title).toContain('还需 4～8 步');
  expect(rates[2]?.title).toContain('还需 3 或 7 步');
  expect(rates[1]?.ending).toBeUndefined();
  expect(rates[2]?.ending).toEqual({ winner: null, code: 'D3/7', label: '3 或 7 步' });
  expect(chartView(s, rule, rates, []).blocks[0]?.endings).toContainEqual({ step: 2, player: null, text: 'D3/7' });
  expect(logText(s, rates)).toContain('必和 D3/7');
  const bounded = rateSeries(s, [{ ...move, low: .5 }, { ...move, high: .5 }], opening, null, {});
  expect(compactVerdict(bounded[1]!)).toBe('先手 W/D');
  expect(compactVerdict(bounded[2]!)).toBe('后手 D/L');
  expect(bounded[1]?.title).toContain('先手至少和');
  expect(bounded[2]).toMatchObject({ title: expect.stringContaining('后手至多和'), source: 'estimate' });
});

it('单列和棋时只替换已证胜和负，开局、棋谱、图表与导出共用同一读数', () => {
  const s = game(5).snap();
  const win = proved(1, 4);
  const lost = { ...proved(0), rates: undefined };
  const draw = { ...proved(.5), propagated: true };
  const bound = { ...move, low: .5 };
  const choices = [{ ...opening[0]!, actual: win }, { ...opening[0]!, actual: bound }];
  const rates = rateSeries(s, [win, lost, draw, bound, win], choices, { kind: 'draw' }, { splitDraw: false });
  expect(rates.slice(0, 3).map(r => [r.source, r.p0, r.draws, r.p1])).toEqual(Array(3).fill(['proved', 100, 0, 0]));
  expect(rates[1]?.title).toContain('AI 估计');
  expect(rates[3]).toMatchObject({ p0: 0, draws: 100, p1: 0, label: expect.stringContaining('反推已证') });
  expect(rates[4]).toMatchObject({ p0: 45.7, p1: 32.1, source: 'estimate', proof: expect.stringContaining('后手至少和') });
  expect(rates[5]).toMatchObject({ source: 'end', draws: 100 });
  const chart = chartView(s, rule, rates, []).blocks.find(b => b.key === 'rate')!;
  expect(chart.evidence).toEqual([true, true, true, true, false, true]);
  expect(chart.partialText).toBe('');
  expect(logText(s, rates)).toContain('反推已证 · 必和 · 先胜 0.0% · 和 100.0%');
  expect(rateSeries(s, [win], choices, null, { exactRates: false, splitDraw: false })[1]?.p0).toBe(45.7);
});

it('开局证明的来源取决于支撑结论的候选，不依赖步数标记或 AI 首选', () => {
  const s = game(1).snap();
  const root = (...list: [number, boolean][]) => rateSeries(s, [], list.map(([score, propagated]) => ({
    ...opening[0]!, actual: { ...move, exact: true, low: score, high: score, propagated },
  })), null, { exactRates: true })[0]!.label;
  expect(root([0, false], [1, true])).toBe('反推已证 · 先手必胜');
  expect(root([1, true], [1, false])).toBe('已证 · 先手必胜');
  expect(root([.5, false], [0, true])).toBe('反推已证 · 必和');
});

it('AI 概率与求解结果独立，双方视角、剩余步数、终局和导出一致', () => {
  const s = game(2).snap();
  const win = proved(1, 4);
  const prefs = { exactRates: false, splitDraw: false, goal: 'steps' };
  const rates = rateSeries(s, [win, win], opening, null, prefs);
  expect(rates[1]).toMatchObject({ p0: 45.7, p1: 32.1, source: 'estimate', proof: expect.stringContaining('先手必胜') });
  expect(rates[2]).toMatchObject({ p0: 45.7, p1: 32.1, source: 'estimate', proof: expect.stringContaining('后手必胜') });
  const solved = { ...win, rates: undefined };
  const withoutAI = rateSeries(s, [solved, solved], opening, null, { ...prefs, goal: 'outcome' });
  expect(withoutAI[1]).toMatchObject({ ready: false, source: 'proved', proofOnly: ['必胜', '必负'] });
  expect(withoutAI[2]?.proofOnly).toEqual(['必负', '必胜']);
  const draw = { ...proved(.5), rates: undefined };
  expect(rateSeries(s, [draw], opening, null, prefs)[1]?.proofOnly).toEqual(['必和', '必和']);
  const text = logText(s, withoutAI);
  expect(text.match(/已证 · .手必胜/g)).toEqual(['已证 · 先手必胜', '已证 · 后手必胜']);
  expect(text).not.toMatch(/还需|%/);
  const proofChart = chartView(s, rule, withoutAI, []).blocks.find(b => b.key === 'rate')!;
  expect(proofChart.series[0]!.values).toEqual([45.7, null, null]);
  expect(rates[2]?.title).toContain('后手必胜 W3');
  expect(logText(s, rates)).toContain('后手必胜 W3');
  const estimated = rateSeries(s, [win, win], opening, { kind: 'draw' }, prefs);
  expect(estimated[1]).toMatchObject({ p0: 45.7, source: 'estimate', proof: expect.stringContaining('先手必胜') });
  expect(estimated[1]?.title).toContain('先手必胜');
  expect(estimated[2]).toMatchObject({ draws: 100, source: 'end' });
  const a: RatedStep = { actual: move, analysis, grade: 'unrated', choices: [], brilliant: false, loss: null, exact: false,
    ai: { grade: 'good', leader: 1, loss: .032, unstable: false } };
  const b: RatedStep = { ...a, actual: win, loss: 0, grade: 'best', exact: true };
  const { blocks } = chartView(s, rule, rates, [a, b]);
  expect(blocks.slice(0, 3).map(block => block.evidence)).toEqual([
    [false, false, false], [false, false, false], [false, false, true],
  ]);
  expect(blocks[2]?.series.map(l => l.values)).toEqual([[null, null, null], [null, null, 0]]);
  expect(blocks[1]?.series.map(l => l.values)).toEqual([[null, 3.2, null], [null, null, 3.2]]);
  expect(chartView(s, rule, [], []).blocks.map(b => b.key)).not.toContain('rate');
  const both: RatedStep = { ...b, critical: true, tempo: 'fastest',
    ai: { grade: 'best', leader: win.id, loss: 0, unstable: false } };
  const reading = (goal: string, visible = rates) =>
    chartReading(chartView(s, rule, visible, [a, both], { goal }).blocks[0]!, 2, 1).speech;
  expect(reading('steps')).toContain('实着 · 最快胜');
  expect(reading('outcome')).not.toContain('最快胜');
  expect(reading('steps', rateSeries(s, [win, win], opening, null, {}, 1))).not.toContain('最快胜');
  const labels = (goal: string) => chartView(s, rule, [], [a, both], { goal })
    .blocks.filter(block => block.key === 'aiLoss' || block.key === 'loss').map(block => block.labels?.[2]);
  expect(labels('outcome')).toEqual(['AI 关键着 · 损失 0.0 分', '必胜 · 损失 0.0 分']);
  expect(labels('steps')).toEqual(['AI 关键着 · 损失 0.0 分', '必胜 · 最快胜 · 损失 0.0 分']);
});

it('已证评级只知损失上下限时，统计与图表保留范围，最大值重叠时不指定步号', () => {
  const s = game(7).snap();
  const best: RatedStep = { actual: move, analysis, grade: 'best', choices: [], brilliant: false, loss: 0, exact: true };
  const lost: RatedStep = { ...best, grade: 'blunder', loss: .5 };
  const range = { ...lost, loss: { low: .5, high: 1 } };
  const estimate: RatedStep = { ...lost, loss: null, exact: false, ai: { grade: 'blunder', loss: .25, leader: 1, unstable: false } };
  const entries = [best, estimate, lost, undefined, range, undefined, range];
  const rows = historyRows(s);
  expect(ratingSummary(entries, rows, 0, 5).proof).toMatchObject({ average: '33.3～50', count: 3, highest: '≥50', turn: 5 });
  expect(ratingSummary(entries, rows, 0, 7).proof).toMatchObject({ average: '37.5～62.5', highest: '≥50', turn: 0 });
  expect(ratingSummary(entries, rows, 1, 7).ai).toMatchObject({ average: '25.0', highest: '25.0', turn: 2 });
  const blocks = chartView(s, rule, [], entries).blocks;
  const block = blocks.find(b => b.key === 'loss')!;
  expect(blocks.find(b => b.key === 'aiLoss')?.labels?.[2]).toContain('25.0');
  expect(block.labels?.[2]).toBe('');
  expect(block.labels?.[5]).toContain('≥50');
  expect(block.max).toBe(100);
  expect(block.lossUpper?.[5]).toBe(100);
  expect(block.lossUpper?.[2]).toBeUndefined();
  expect(chartSvg([block], { palette, steps: 7 })).toContain('竖虚线标出损失上下限');
});
