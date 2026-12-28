import { expect, it } from 'vitest';
import { createArchive, MAX_THINKING_MS, withNote } from '../archive';
import { createBranch, jumpTo, play } from '../edit';
import { gameRule as rule } from '../rules';
import { ai, config, grid, human, line, must } from '../test/game';
import { withDefaults } from '../settings';
import { mv } from '../test/mv';
import { loadArchive, saveArchive } from './save';
import { addSave, EMPTY_SAVE_LIST, parseSaves, removeSaves, saveRow, serializeSaves, setActiveSave } from './persist';

const root = withNote(line(2, [human, ai]), 0, '共用的开局');
const fork = must(createBranch(root, 1, false));
const child = must(play(rule, fork, grid, mv(0, 3), 90_000_000));
const trial = must(createBranch(withNote(child, 1, '变化'), 2, true));
const archive = { ...must(jumpTo(trial, 1)), turnElapsedMs: 4567 };
const text = JSON.stringify(saveArchive(archive));

it('分支、推演、光标、座位、备注和计时存读往返一致', () => {
  const read = loadArchive(rule, JSON.parse(text));
  expect(read).toEqual(archive);
  expect(JSON.stringify(saveArchive(read))).toBe(text);
  expect(read.levels[1]!.options[1]!.thinkingMs).toBe(MAX_THINKING_MS);
});

it('只读当前版本，不猜缺失的棋盘设置或 AI 选项', () => {
  const file = JSON.parse(text);
  expect(() => loadArchive(rule, archive)).toThrow();
  expect(() => loadArchive(rule, { ...file, formatVersion: 1 })).toThrow();
  expect(() => loadArchive(rule, { ...file, format: undefined })).toThrow();
  delete file.archive.config.settings.routing;
  expect(() => loadArchive(rule, file)).toThrow();
  const partial = JSON.parse(text);
  partial.archive.config.seats[0] = { kind: 'ai', aiId: 'mcts', settings: { iterations: 300 } };
  expect(() => loadArchive(rule, partial)).toThrow();
});

it('多次落子共用一份座位设置，换座前后都能还原', () => {
  const a = line(7, [human, ai]);
  const b = { ...a, config: { ...a.config, seats: config.seats } };
  const file = JSON.parse(JSON.stringify(saveArchive(b)));
  expect(file.history).toHaveLength(1);
  const loaded = loadArchive(rule, file);
  expect(loaded).toEqual(b);
  expect(saveArchive(loaded)).toEqual(file);
});

it('混合决策同名策略共用标识，独立选择分别保存在当前和历史座位中', () => {
  const dual = rule.ais.find(a => a.id === 'dual')!;
  const settings = withDefaults(dual.settings(), { strategy: 'line', minimaxStrategy: 'line' });
  const shared = { kind: 'ai', aiId: dual.id, settings } as const;
  const mixed = { ...shared, settings: { ...settings, strategy: 'classic' } };
  const game = line(2, [shared, mixed]);
  const file = JSON.parse(JSON.stringify(saveArchive(game)));
  expect(file.archive.config.seats[0].settings.minimaxStrategy).toBeUndefined();
  expect(file.archive.config.seats[1].settings.minimaxStrategy).toBe('line');
  expect(loadArchive(rule, file)).toEqual(game);
  delete file.archive.config.seats[1].settings.minimaxStrategy;
  expect(() => loadArchive(rule, file)).toThrow();
});

it('拒绝损坏、跨版本、分支成环、备注不可达及非当前分支上的非法走法', () => {
  for (const [path, value] of [
    ['formatVersion', 3],
    ['archive.config.ruleVersion', '旧版'],
    ['archive.config.seats.1.aiId', '不存在'],
    ['archive.config.settings.k', 1],
    ['archive.config.maxMoves', 1],
    ['archive.config.settings.limit', 48],
    ['archive.config.settings.ranking', 'territory,territory'],
    ['archive.cursor', 3],
    ['archive.branch', '无'],
    ['archive.branches.1.forkAt', 3],
    ['archive.branches.1.parent', archive.branches[1]!.name],
    ['archive.notes.8-8', '不可达'],
    ['archive.notes.0-0', ''],
    ['archive.notes.0-0', '长'.repeat(501)],
    ['archive.levels.1.0.1', 0],
    ['archive.levels.1.0.0', '0-0'],
    ['archive.levels.1.0.2', 99],
    ['archive.levels.1.0.3', -1],
    ['archive.levels.1.0.4', ['1', '1']],
  ] as const) {
    const file = JSON.parse(text);
    const keys = path.split('.');
    const key = keys.pop()!;
    keys.reduce((obj, k) => obj[k], file)[key] = value;
    expect(() => loadArchive(rule, file), path).toThrow();
  }
});

const row = (id: string) => saveRow(archive, rule, id, 100, 200);
const one = setActiveSave(addSave(EMPTY_SAVE_LIST, row('a')), 'a');

it('列表显示分支末尾的步数和胜负，删除当前局不动其他行', () => {
  const settings = { ...rule.defaults(), cols: 2, rows: 2, k: 2 };
  let match = createArchive({ ...config, settings, maxMoves: 16 });
  for (const [b, c] of [[0, 0], [0, 1], [1, 0], [0, 2], [2, 0], [1, 2], [2, 1], [1, 3]] as const) {
    match = must(play(rule, match, rule.grid(settings), mv(b, c)));
  }
  expect(row('a').moves).toBe(2);
  const two = addSave(one, saveRow(must(jumpTo(match, 1)), rule, 'b', 100, 200));
  expect(removeSaves(two, ['b'])).toEqual(one);
  expect(removeSaves(two, ['a'])).toMatchObject({ activeId: null, rows: [{ id: 'b', moves: 8, outcomeKind: 'win', winner: 1 }] });
});

it('超过 30 行或 2 MB 时保存新局不会挤掉旧局', () => {
  let list = one;
  for (let i = 0; i < 36; i++) {
    list = addSave(list, { ...row(String(i)), settings: '格'.repeat(30_000) });
  }
  const read = parseSaves(serializeSaves(list));
  expect(read.rows).toHaveLength(37);
  expect(read.rows.find(r => r.id === 'a')?.archive).toEqual(archive);
});
