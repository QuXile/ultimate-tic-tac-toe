import { expect, it } from 'vitest';
import { chartSvg } from './export';
import { endingLabels, seriesGeometry } from './geometry';
import { DOT_LIMIT, type ChartBlock, type ChartSeries } from './view';

const block: ChartBlock = {
  key: 'time', title: '思考时间', min: 0, max: 100, series: [], yFormat: 'elapsed',
  breakAtGaps: false, legendNote: '', emptyText: '', partialText: '',
};
const length = DOT_LIMIT * 4;
const series = (values: (number | null)[], player: 0 | 1 = 0): ChartSeries =>
  ({ key: String(player), player, label: '', values });

it('长棋谱中的单个计时点可见，色觉辅助按双方各自的有效手数取样', () => {
  const sparse = series(Array.from({ length }, (_, step) => step === 3 ? 0 : null));
  expect(seriesGeometry(sparse, block).dots).toHaveLength(1);
  for (const player of [0, 1] as const) {
    const times = series(Array.from({ length }, (_, step) => step % 2 === player ? step : null), player);
    const geometry = seriesGeometry(times, block, true);
    expect(geometry.dots).toHaveLength(DOT_LIMIT);
    expect(geometry.square).toBe(player === 0);
  }
});

it('长胜率图保留空心预测点和每个已证结果', () => {
  const curve = series(Array(length).fill(60));
  const evidence = Array.from({ length }, (_, step) => step === 5 || step === 6);
  const { dots } = seriesGeometry(curve, { ...block, key: 'rate', yFormat: 'percent', evidence });
  expect(dots.some(d => d.ring)).toBe(true);
  expect(dots.filter(d => !d.ring)).toHaveLength(2);
});

it('折算胜率只在相邻读数之间填色，越过中线时共用交点，不跨越缺失局面', () => {
  const curve = series([75, 0, null, 25, 50, 80]);
  const { areas } = seriesGeometry(curve, { ...block, key: 'rate', yFormat: 'percent', breakAtGaps: true, split: true });
  expect(areas.map(a => a.player)).toEqual([0, 1, 1, 0]);
  expect(areas[0]!.points.at(-1)).toEqual(areas[1]!.points[0]);
  expect(areas[1]!.points[0]![0]).toBeCloseTo(1 / 15);
  expect(areas[1]!.points.at(-1)![0]).toBe(.2);
  expect(areas[2]!.points[0]![0]).toBe(.6);
});

it('窄图同一行的步数标记避免重叠，折算胜率中胜和负分行显示', () => {
  const endings = [
    { step: 0, player: 0, text: 'W8' }, { step: 1, player: null, text: 'D3/7' },
    { step: 2, player: 1, text: 'W6' }, { step: 3, player: null, text: 'D5' },
  ] as const;
  expect(endingLabels({ ...block, endings }, 50, 200)).toHaveLength(1);
  const labels = endingLabels({ ...block, endings, split: true }, 50, 200, 82);
  expect(labels.map(m => m.text)).toEqual(['W8', 'D3/7', 'W6']);
  expect(labels[1]!.y).toBeGreaterThan(labels[0]!.y);
  expect(labels[1]!.y).toBeLessThan(labels[2]!.y);
  expect(labels[1]!.textX).toBe(0);
});

it('和棋步数导出为中性色的离散长度，不附带任一方的棋子', () => {
  const palette = {
    surface: '#fff', ink: '#111', ink2: '#222', ink3: '#333', line: '#ccc',
    mark0: '#00f', mark1: '#f00', font: 'sans-serif',
  };
  const endings = [{ step: 3, player: null, text: 'D3/7' }];
  const svg = chartSvg([{ ...block, key: 'rate', endings }], { palette, steps: 4 });
  expect(svg).toContain('>D3/7</text>');
  expect(svg).not.toContain(palette.mark0);
  expect(svg).not.toContain(palette.mark1);
});
