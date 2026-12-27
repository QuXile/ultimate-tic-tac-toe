import { routingName, routingOf, ROUTING_SETTING } from './routing';
import { startBoard } from './moves';
import { EMPTY, describeGridSettings, resolveGrid } from '../grid';
import type { Grid } from '../grid';
import type { Mark, SettingDef, Settings } from '../types';
import { openingLabel, OPENING_PATTERNS, parseOpening } from './opening';
import { restrictions, type Restriction } from './access';

const defaults = { firstBoards: '*', firstCells: '*', ban: 'line', unavailable: 'free' } as const;
const firstBoards: SettingDef = {
  key: 'firstBoards', label: '首步可选宫', type: 'select', default: defaults.firstBoards,
  options: OPENING_PATTERNS.map(p => ({ value: p.value, label: p.label + '宫' })),
};

const firstCells: SettingDef = {
  key: 'firstCells',
  label: '首步可选格',
  type: 'text',
  default: defaults.firstCells,
  validate: (value, values) => {
    if (typeof value !== 'string') return '请选择首步可落子的位置。';
    let grid: Grid;
    try {
      grid = resolveGrid(values);
    } catch {
      return null;
    }
    if (!OPENING_PATTERNS.some(p => p.value === values['firstBoards'])) return null;
    return parseOpening(values, grid).error;
  },
};

const options = Object.entries(restrictions)
  .map(([value, [, label]]) => ({ value, label }));

function restriction(key: string, label: string): SettingDef {
  return {
    key, label, type: 'select', default: defaults.ban, options,
    description: value => restrictions[value as Restriction]?.[2] ?? '',
  };
}

function access(values: Settings) {
  const x = (values['banX'] ?? defaults.ban) as Restriction;
  const o = (values['banO'] ?? defaults.ban) as Restriction;
  const unavailable = values['unavailable'] ?? defaults.unavailable;
  if (![x, o].every(value => options.some(option => option.value === value)) ||
      unavailable !== 'free' && unavailable !== 'end') throw new Error('落子限制无效。');
  return { ban: [x, o], unavailable } as const;
}

const unavailable: SettingDef = {
  key: 'unavailable', label: '目标宫不可用时', type: 'select', default: defaults.unavailable,
  options: [
    { value: 'free', label: '自由选宫' },
    { value: 'end', label: '立即结算' },
  ],
  description: value => value === 'end'
    ? '目标宫已满或下一方不得在此落子时，立即结算本局。'
    : '目标宫已满或下一方不得在此落子时，可另选能下的宫。无处可下时结算。',
};

export const mechanics = {
  settings: [firstBoards, firstCells, ROUTING_SETTING, restriction('banX', '先手不得落子'), restriction('banO', '后手不得落子'), unavailable],
  create(values: Settings) {
    const grid = resolveGrid(values);
    const opening = parseOpening({ ...defaults, ...values }, grid);
    if (opening.error) throw new Error(opening.error);
    const mask = (1 << grid.boards) - 1;
    return {
      grid,
      cells: new Array<Mark>(grid.boards * grid.cells).fill(EMPTY),
      current: 0 as const, ply: 0, filled: 0, open: [mask, mask] as const, settled: null,
      nextBoard: startBoard(grid.cells, opening.moves),
      routes: routingOf(grid, values['routing']),
      opening: opening.moves,
      ...access(values),
    };
  },
  describe(values: Settings, ...extra: string[]) {
    const { ban: [x, o], unavailable } = access(values);
    const limit = (rule: Restriction) => rule === 'never' ? '不限制落子' : restrictions[rule][1] + '时不得落子';
    return describeGridSettings(values, ...extra, openingLabel({ ...defaults, ...values }),
      ...(values['routing'] && values['routing'] !== 'same' ? [routingName(values['routing'])] : []),
      ...x === o ? [limit(x)] : ['先手 · ' + limit(x), '后手 · ' + limit(o)],
      unavailable === 'end' ? '目标宫不可用时结算' : '目标宫不可用时自由选宫',
    );
  },
};
