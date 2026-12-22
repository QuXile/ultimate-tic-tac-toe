import { routingName, routingOf, ROUTING_SETTING } from './routing';
import { onlyBoardOf } from './moves';
import { EMPTY, describeGridSettings, resolveGrid } from '../grid';
import type { Grid } from '../grid';
import type { Mark, SettingDef, Settings } from '../types';
import { openingLabel, parseOpening } from './opening';

export type LockWhen = 'line' | 'anyStuck' | 'bothStuck' | 'never';

export type LockRoute = 'end' | 'free';

interface MechanicsDefaults {
  readonly firstCells: string;
  readonly lockWhen: LockWhen;
  readonly lockRoute: LockRoute;
}

const LOCK_WHEN_TEXT: Readonly<Record<LockWhen, string>> = {
  line: '任意一方在宫内连成一线，该宫立即封锁。',
  anyStuck: '一方无法再连线就封宫。',
  bothStuck: '双方都无法再连线才封宫。',
  never: '宫内有空格就能落子。',
};

const LOCK_ROUTE_TEXT: Readonly<Record<LockRoute, string>> = {
  end: '目标宫已封锁或填满时，立即结算本局。',
  free: '目标宫封锁或填满后，可任选可用的宫。',
};

export function mechanicsFor(defaults: MechanicsDefaults) {
  function firstCellsOf(values: Settings) {
    return String(values['firstCells'] ?? defaults.firstCells);
  }

  const firstCells: SettingDef = {
    key: 'firstCells',
    label: '第一步限制',
    type: 'text',
    default: defaults.firstCells,
    validate: (value, values) => {
      if (typeof value !== 'string') return '请选择第一步可落子的位置。';
      let grid: Grid;
      try {
        grid = resolveGrid(values);
      } catch {
        return null;
      }
      return parseOpening(firstCellsOf(values), grid).error;
    },
  };

  const lockWhen: SettingDef = {
    key: 'lockWhen',
    label: '封宫条件',
    type: 'select',
    default: defaults.lockWhen,
    options: [
      { value: 'line', label: '宫内首次连线' },
      { value: 'anyStuck', label: '一方无法再连线' },
      { value: 'bothStuck', label: '双方无法再连线' },
      { value: 'never', label: '不封宫' },
    ],
    description: (value, values) => LOCK_WHEN_TEXT[readLockWhen(value, defaults.lockWhen)] +
      (value !== 'line' && !('crossLines' in values) ? '宫的归属不变。' : ''),
  };

  const lockRoute: SettingDef = {
    key: 'lockRoute',
    label: '目标宫不可用时',
    type: 'select',
    default: defaults.lockRoute,
    options: [
      { value: 'end', label: '立即结算' },
      { value: 'free', label: '自由选宫' },
    ],
    description: (value) => LOCK_ROUTE_TEXT[readLockRoute(value, defaults.lockRoute)],
  };

  return {
    settings: [firstCells, lockWhen, lockRoute, ROUTING_SETTING],
    create(values: Settings) {
      const grid = resolveGrid(values);
      const opening = parseOpening(firstCellsOf(values), grid);
      if (opening.error) throw new Error(opening.error);
      return {
        grid,
        cells: new Array<Mark>(grid.boards * grid.cells).fill(EMPTY),
        current: 0 as const,
        nextBoard: onlyBoardOf(opening.moves),
        routes: routingOf(grid, values['routing']),
        opening: opening.moves,
        lockWhen: readLockWhen(values['lockWhen'], defaults.lockWhen),
        lockRoute: readLockRoute(values['lockRoute'], defaults.lockRoute),
      };
    },
    describe(values: Settings, ...extra: string[]) {
      return describeGridSettings(values, ...extra, openingLabel(values, firstCellsOf(values)),
        ...(values['routing'] && values['routing'] !== 'same' ? [routingName(values['routing'])] : []),
        describeLock(values['lockWhen'], defaults.lockWhen),
        describeRoute(values['lockRoute'], defaults.lockRoute),
      );
    },
  };
}

function readLockWhen(raw: unknown, fallback: LockWhen): LockWhen {
  return raw === 'line' || raw === 'anyStuck' || raw === 'bothStuck' || raw === 'never' ? raw : fallback;
}

function readLockRoute(raw: unknown, fallback: LockRoute): LockRoute {
  return raw === 'end' || raw === 'free' ? raw : fallback;
}

function describeLock(when: unknown, fallback: LockWhen): string {
  switch (readLockWhen(when, fallback)) {
    case 'line':
      return '连线即封宫';
    case 'anyStuck':
      return '一方无法再连线时封宫';
    case 'bothStuck':
      return '双方无法再连线时封宫';
    case 'never':
      return '不封宫';
  }
}

function describeRoute(route: unknown, fallback: LockRoute): string {
  return readLockRoute(route, fallback) === 'end' ? '目标宫不可用时结算' : '目标宫不可用时自由选宫';
}
