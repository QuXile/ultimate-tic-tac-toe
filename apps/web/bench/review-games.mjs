import { readFileSync, writeFileSync } from 'node:fs';

// 只将已校验分支的走法和规则交给基准。棋手配置、用时、备注和未选分支不进报告。
export function reviewGames(api, flags, size) {
  const { gameRule: game } = api;
  if (flags.input !== undefined) {
    if (flags.preset || flags.size || flags.save || Number(flags.games) > 1)
      throw Error('读入存档时不能再指定预设、尺寸、导出文件或多局抽样。');
    const archive = api.loadArchive(game, JSON.parse(readFileSync(flags.input, 'utf8').replace(/^\uFEFF/, '')));
    const branch = flags.branch ?? archive.branch;
    if (!archive.branches.some(b => b.name === branch)) throw Error('未找到指定分支。');
    const line = api.branchMoves(archive, branch).map(api.decodeMove);
    if (!line.length) throw Error('该分支还没有落子。');
    const settings = archive.config.settings;
    return [{ preset: api.ruleName(settings), settings, line }];
  }
  if (flags.branch) throw Error('指定分支需要同时提供 --input。');
  const presets = flags.preset ? [flags.preset] : flags.save ? ['standard-default']
    : ['standard-default', 'scoring-default', 'scoring-cross-balanced'];
  return presets.map(preset => ({ preset, settings: {
    ...api.presetSettings(preset), ...(size !== 3 && api.ANY_OPENING), rows: size, cols: size,
  } }));
}

export function positions(api, settings, seed, all, line, step) {
  const { gameRule: game } = api, rng = api.createRng(seed);
  const rows = [], moves = [];
  let s = game.create(settings);
  while (line ? moves.length < line.length : !s.settled) {
    const legal = game.legal(s, s.grid);
    const move = line ? line[moves.length] : legal[rng.int(legal.length)];
    if (!move) throw Error('回放遇到无合法走法的未终局局面。');
    const id = move.board * s.grid.cells + move.cell;
    rows.push({ state: s, id, count: legal.length });
    s = game.apply(s, s.grid, move);
    moves.push(id);
  }
  if (step !== undefined) {
    if (!Number.isInteger(step) || !rows[step - 1]) throw Error('步号不在本分支内。');
    return { moves, cases: [rows[step - 1]] };
  }
  const sample = [0, 1, 12, Math.floor(rows.length / 2), rows.length - 7,
    rows.findIndex((r, i) => i > 0 && r.count > s.grid.cells), rows.findIndex(r => r.count === 1)];
  return { moves, cases: all ? rows : [...new Set(sample)].filter(i => rows[i]).map(i => rows[i]) };
}

// 复现基准中的一盘棋。固定人类座位和时钟，以免读档后自动走棋。
export function saveGame(api, settings, seed, step, file) {
  if (!file.toLowerCase().endsWith('.json')) throw Error('请用 .json 文件名导出棋局。');
  const { gameRule: game } = api;
  const { moves } = positions(api, settings, seed, false, undefined, step);
  const config = api.matchConfig(game, settings, [{ kind: 'human' }, { kind: 'human' }]);
  const host = { request() { throw Error('重放棋局不应调用 AI。'); }, dispose() {} };
  const session = new api.Session(game, host, config, { now: () => 0 });
  try {
    session.start();
    const cells = game.grid(settings).cells;
    for (const id of moves) {
      const result = session.play({ board: Math.floor(id / cells), cell: id % cells });
      if (!result.ok) throw Error(result.error);
    }
    if (step !== undefined && !session.jumpTo(step).ok) throw Error('未能定位指定步数。');
    const save = api.saveUntimedExample(session);
    const loaded = api.loadArchive(game, save);
    if (api.branchMoves(loaded).length !== moves.length || loaded.cursor !== (step ?? moves.length))
      throw Error('重放步数或光标不一致。');
    writeFileSync(file, JSON.stringify(save) + '\n', { flag: 'wx' });
    return { seed, steps: moves.length, cursor: loaded.cursor, file };
  } finally { session.dispose(); }
}
