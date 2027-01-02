import { expect, it } from 'vitest';
import { createArchive, MAX_THINKING_MS, withNote } from '../archive';
import { createBranch, jumpTo, play } from '../edit';
import { gameRule as rule } from '../rules';
import { resolveAiSettings } from '../ai/util';
import { ai, config, conquest, grid, human, line, must } from '../test/game';
import { mv } from '../test/mv';
import { loadArchive, saveArchive, validateArchive } from './save';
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

it('格式 2 旧方案只在读档时归一，保留历史 Minimax 身份和经典模拟偏好', () => {
  const seat = (aiId: string, strategy: string) => ({
    kind: 'ai', aiId, settings: { ...resolveAiSettings(rule.ais.find(a => a.id === aiId)!), strategy },
  } as const);
  const b = line(2, [seat('minimax', 'claim'), seat('mcts', 'claim')]);
  const saved = saveArchive({ ...b, config: { ...config, settings: conquest, seats: [seat('mcts', 'classic'), seat('minimax', 'auto')] } });
  const restored = loadArchive(rule, saved);
  const history = restored.levels[0]!.options[0]!.seats;
  expect(history).toMatchObject([{ aiId: 'minimax' }, { settings: { strategy: 'auto' } }]);
  expect(restored.config.seats[0]).toMatchObject({ settings: { strategy: 'classic' } });
  expect(history[0]).not.toHaveProperty('settings.strategy');
  expect(restored.config.seats[1]).not.toHaveProperty('settings.strategy');
  expect(restored.levels[1]!.options[0]!.seats).toBe(history);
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

const retired = {
  kind: 'ai', aiId: 'dual',
  settings: { strategy: 'auto', budget: 'work', timeLimitMs: 600, iterations: 512, depth: 4, nodeLimit: 2000, noteInfo: false },
} as const;

it('当前座位和历史座位都拒绝已移除的 AI，不擅自替换棋手', () => {
  const match = line(2, [human, ai]);
  const saved = JSON.stringify(saveArchive({ ...match, config: { ...match.config, seats: config.seats } }));
  for (const history of [false, true]) {
    const file = JSON.parse(saved);
    const seats = history ? file.history[0] : file.archive.config.seats;
    seats[1] = retired;
    expect(() => loadArchive(rule, file)).toThrow('存档中的 AI 不可用');
  }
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

it('不兼容的旧 AI 存档可列出、导出和单独删除，不影响同列表的正常存档', () => {
  const legacy = saveRow(line(2, [human, retired]), rule, 'old', 100, 200);
  const saved = serializeSaves(addSave(one, legacy));
  const list = parseSaves(saved);
  expect(serializeSaves(list)).toBe(saved);
  expect(() => validateArchive(rule, list.rows.find(r => r.id === 'old')!.archive)).toThrow('存档中的 AI 不可用');
  const kept = removeSaves(list, ['old']);
  expect(kept).toEqual(one);
  expect(validateArchive(rule, kept.rows[0]!.archive)).toEqual(archive);
});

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
