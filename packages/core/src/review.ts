import type { Position } from './engine';
import { cellIndex } from './grid';
import { commonRules as rule } from './mechanics/moves';
import type { Move, Player } from './types';
import { other } from './types';

type OutcomeScore = 0 | 0.5 | 1;
type Estimate = (child: Position, player: Player, round: number) => number;
type Line = { reply: number; finish: number | null };
interface Evidence {
  score?: OutcomeScore;
  lines?: Line[];
  concedes?: boolean;
  losingReply?: number;
}

function result(s: Position, p: Player) {
  if (s.settled?.kind === 'win') return s.settled.winner === p ? 1 : 0;
  if (s.settled?.kind === 'draw') return .5;
}

// 穷举对手的每个应手。找到一条可赢的变化，并不能排除其他防守。
function tactics(child: Position, p: Player): Evidence {
  const score = result(child, p);
  if (score !== undefined) return { score };
  const grid = child.grid;
  const id = (m: Move) => cellIndex(grid, m.board, m.cell);
  const lines: Line[] = [];
  let forced = true, concedes = true;
  for (const reply of rule.legal(child, grid)) {
    const next = rule.apply(child, grid, reply);
    const end = result(next, p);
    if (end === 0) return { score: 0, losingReply: id(reply) };
    if (!forced) continue;
    if (next.owners[reply.board] !== other(p) || child.owners[reply.board] === other(p)) concedes = false;
    const finish = next.settled ? null : rule.legal(next, grid).find(m => result(rule.apply(next, grid, m), p) === 1);
    if (end !== 1 && !finish) forced = false;
    else lines.push({ reply: id(reply), finish: finish ? id(finish) : null });
  }
  return forced && lines.length ? { score: 1, lines, concedes } : {};
}

function band(loss: number) {
  return loss < .02 ? '接近最佳' : loss < .05 ? '好棋' : loss < .1 ? '不精确' : loss < .2 ? '失误' : '严重失误';
}

// 求解器必须给出整组合法走法的结果。估计和证明都从落子方的视角计分。
export function reviewPosition(s: Position, estimate: Estimate, solved?: ReadonlyMap<number, OutcomeScore>) {
  const { grid, current: p } = s;
  if (s.settled) throw Error('对局已经结束。');
  const legal = rule.legal(s, grid);
  if (solved && solved.size !== legal.length) throw Error('求解结果与合法走法不符。');
  let bestA = 0, bestB = 0;
  const groups = rule.symmetryGroups(s, grid, legal);
  const choices = groups.flatMap(group => {
    let shared: [number, number] | undefined;
    return group.map(move => {
      const id = cellIndex(grid, move.board, move.cell);
      const child = rule.apply(s, grid, move);
      const proof = tactics(child, p);
      const known = solved?.get(id);
      if (solved && (known === undefined || proof.score !== undefined && proof.score !== known))
        throw Error('战术结论、合法走法与求解结果不一致。');
      const exact = known ?? proof.score;
      const [a, b] = exact === undefined
        ? shared ??= [estimate(child, p, 0), estimate(child, p, 1)] : [exact, exact] as const;
      if (!(a >= 0 && a <= 1 && b >= 0 && b <= 1)) throw Error('落子估值超出范围。');
      bestA = Math.max(bestA, a);
      bestB = Math.max(bestB, b);
      const lines = child.local[p] + child.spanning[p] - s.local[p] - s.spanning[p];
      const tags: string[] = [];
      if (proof.lines) tags.push('三手内必胜');
      if (proof.concedes) tags.push('让宫制胜');
      if (child.end === 'unavailable') tags.push('主动结算');
      if (lines > 1) tags.push('一手多线');
      if (child.settled && exact === 1) tags.push('直接获胜');
      return { id, a, b, score: (a + b) / 2, exact: exact !== undefined, tags, lines: proof.lines, losingReply: proof.losingReply };
    });
  });
  const complete = choices.every(c => c.exact);
  const best = Math.max(...choices.map(c => c.score));
  const top = choices.filter(c => c.score === best);
  const same = complete && top.length === choices.length;
  const bestKnown = complete || top.some(t => t.exact && t.score === 1);
  const rated = choices.map(({ a, b, ...c }) => {
    const loss = best - c.score;
    const proven = c.exact && bestKnown;
    const tags = c.tags;
    let grade: string;
    if (choices.length === 1) grade = '强制';
    else if (same) grade = best === 0 ? '已无解' : '结果相同';
    else if (proven) {
      grade = loss ? '严重失误' : '最佳';
      if (loss) tags.unshift(best === 1 ? '错失胜机' : '痛失和局');
      else if (complete && top.length === 1) tags.unshift(best === 1 ? '唯一胜着' : '唯一保和');
      if (loss && c.losingReply !== undefined) tags.push('漏防');
      if (!loss && complete && top.length === 1 && c.lines && tags.includes('让宫制胜')) grade = '妙手候选';
    } else {
      const unstable = Math.abs((bestA - a) - (bestB - b)) >= .05;
      grade = unstable ? '待复核' : band(loss);
    }
    return { ...c, grade, proven, loss: same || choices.length === 1 ? null : loss };
  });
  return { complete, best, choices: rated.sort((a, b) => b.score - a.score || a.id - b.id) };
}
