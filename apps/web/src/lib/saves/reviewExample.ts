import {
  Session, asBoardId, asCellId, gameRule, matchConfig, presetSettings, saveArchive,
  type ActionResult, type SavedGame,
} from '@uttt/core';

// 标准规则，bench:review --seed 732371。编号从 0 开始，先按宫再按格。
// 第二条分支在 40 步后改走唯一保和着，后续每一步都用终局求解核对过。
const original = [
  71, 76, 43, 63, 6, 56, 23, 50, 51, 54, 8, 72, 2, 19, 12, 29, 18, 3, 30, 27,
  4, 36, 35, 78, 60, 61, 65, 24, 59, 46, 16, 70, 67, 37, 17, 74, 20, 25, 69, 55,
  14, 52, 9, 39, 31, 38, 22, 53, 34, 15, 45, 26,
];
const drawingLine = [10, 14, 48, 32, 45, 13, 38, 21, 28, 11, 22, 39, 31, 40, 41, 15, 26, 33, 34, 42];
const move = (id: number) => ({ board: asBoardId(Math.floor(id / 9)), cell: asCellId(id % 9) });

function check(action: ActionResult) {
  if (!action.ok) throw Error(action.error);
}

// 用正式对局生成当前格式存档。示例不携带 AI 结果，也不改变正在进行的对局。
export function reviewExample(): SavedGame {
  const config = matchConfig(gameRule, presetSettings('standard-default'), [{ kind: 'human' }, { kind: 'human' }]);
  const game = new Session(gameRule, {
    request() { throw Error('双人复盘不应请求 AI 落子。'); }, dispose() {},
  }, config, { now: () => 0 });
  try {
    const root = game.state.archive.branch;
    check(game.start());
    for (const id of original) check(game.play(move(id)));
    check(game.setNote(39, '轮到先手在二宫落子。六个选择中，只有一格能保和。试着自己找，再对照两条分支的第 41 步。'));
    check(game.setNote(40, '二宫六格把对方送入六宫，对方可以迫使先手落败。点「分析」里的「对照分支」可查看保和着。'));
    check(game.forkMove(move(drawingLine[0]!), root, 40));
    check(game.start());
    for (const id of drawingLine.slice(1)) check(game.play(move(id)));
    check(game.setNote(40, '二宫二格把对方留在二宫，是唯一能保和的选择。沿本分支往后看，双方每一步都保住了和棋。'));
    check(game.setNote(41, '后手现在可以下二宫六格。轮到先手去六宫，这次也只有一格能保和。'));
    check(game.switchBranch(root));
    check(game.jumpTo(41));
    return saveUntimedExample(game);
  } finally { game.dispose(); }
}

// 内置示例与 bench:review 的模拟时钟都不表示棋手实际用时。真实棋谱仍由 saveArchive 保留 0 毫秒。
export function saveUntimedExample<S>(game: Session<S>): SavedGame {
  const archive = game.frozenArchive();
  const levels = archive.levels.map(({ options }) => ({
    options: options.map(({ thinkingMs: _time, ...option }) => option),
  }));
  return saveArchive({ ...archive, levels });
}
