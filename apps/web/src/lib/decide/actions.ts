import {
  branchEndPosition,
  branchLength,
  forkPoint,
  formatElapsed,
  isTrial,
  openingMasks,
  outcomeAt,
  routingOf,
  ruleById, ruleName,
  type MatchConfig,
  undoPlan as archiveUndoPlan,
} from '@uttt/core';
import { playerName } from '../settings/format';
import type { WinRateView } from './rate';
import { historyRows } from './panels';
import { ctxOf, type Snap } from './snap';

export function resetAsk(snap: Snap, next?: MatchConfig): string | null {
  const moves = ctxOf(snap).branchLength;
  const others = snap.archive.branches.length - 1;
  if (!moves && !others && !snap.outcome) return null;
  const summary = next
    ? `新棋盘将使用「${ruleName(next.settings)}」。\n${ruleById(next.ruleId).describeSettings(next.settings)}`
    : '新棋盘沿用当前规则和座位。';
  return [
    `本局已走 ${moves} 步。${others ? `还有 ${others} 条分支。` : ''}`,
    summary,
    '保留存档后可随时继续本局。删除存档后无法恢复。',
  ].join('\n');
}

interface UndoPlan {
  readonly to: number;
  readonly deleted: number;
  readonly label: '撤销上步' | '撤销到此处';
  readonly title: string;
  readonly confirm: boolean;
  readonly confirmLabel: string;
  readonly confirmTitle: string;
  readonly confirmMessage: string;
  readonly severity: 'warning' | 'error' | 'notice';
  readonly alt: { readonly label: string; readonly to: number; readonly deleted: number } | null;
}

export function undoPlan(snap: Snap): UndoPlan | null {
  const plan = archiveUndoPlan(snap.archive);
  if (plan.kind === 'nothing') return null;

  const { to, deleted, atEnd, trial, barrier } = plan;
  const label = atEnd ? ('撤销上步' as const) : ('撤销到此处' as const);

  const toStart = !atEnd && to === 0;
  const title = trial
    ? `从第 ${to + 1} 步起删除 ${deleted} 步推演落子，其他分支不受影响`
    : atEnd
      ? `撤销上步，删除 ${deleted} 步`
      : toStart
        ? `撤回到开局，删除 ${deleted} 步`
        : `撤销到第 ${to} 步，删除 ${deleted} 步`;

  const crosses = barrier !== null;
  const length = branchLength(snap.archive);
  const forkAt = forkPoint(snap.archive, snap.archive.branch);

  const alt =
    to < forkAt && length - forkAt > 0
      ? { label: '撤销到分支点', to: forkAt, deleted: length - forkAt }
      : null;

  const note = crosses ? '其他分支不受影响。' : '';

  return {
    to,
    deleted,
    label,
    title,
    confirm: deleted > 2 || alt !== null,
    confirmLabel: alt === null ? label : '继续撤销',
    confirmTitle:
      alt === null
        ? trial
          ? '撤销推演？'
          : atEnd
            ? '撤销？'
            : `撤销到第 ${to} 步？`
        : '选择撤销范围',
    confirmMessage:
      alt === null
        ? (trial ? `删除 ${deleted} 步推演落子，删除后无法恢复。` : `删除 ${deleted} 步，删除后无法恢复。`) +
          note
        : `这次撤销会越过分支点，只删除当前分支的落子。\n` +
          `「${alt.label}」撤到第 ${alt.to} 步，删除 ${alt.deleted} 步。\n` +
          `「继续撤销」撤到第 ${to} 步，删除 ${deleted} 步。\n` +
          '其他分支不受影响，已删除的落子无法恢复。',
    severity: alt !== null ? 'notice' : trial ? 'warning' : 'error',
    alt,
  };
}

export function logText(snap: Snap, rates: readonly WinRateView[], grades?: readonly (string | undefined)[]): string {
  const { archive } = snap;
  const { ruleId, ruleVersion, settings } = archive.config;
  const rule = ruleById(ruleId);
  const routes = routingOf(snap.grid, settings['routing']);
  const starts = openingMasks(snap.grid, settings);
  const full = (1 << snap.grid.cells) - 1;
  const unrestricted = starts.every(mask => mask === full);
  const lines = [
    '# Ultimate Tic-Tac-Toe · 棋谱',
    `# 规则　${ruleName(settings)}（${ruleId}@${ruleVersion}）`,
    `# 设置　${rule.describeSettings(settings)}`,
    ...starts.flatMap((mask, board) => {
      if (!mask || unrestricted) return [];
      const cells = mask === full ? '全部' : starts.flatMap((_, c) => mask & (1 << c) ? c + 1 : []).join(' ');
      return `# 首步 · 第 ${board + 1} 宫可选格　${cells}`;
    }),
    `# 目标宫（从第 1 格起）　${routes.map(board => board + 1).join(' ')}`,
    `# 分支　${archive.branch}${isTrial(archive) ? '（推演）' : ''}`,
  ];

  for (const row of historyRows(snap)) {
    const time = row.manual ? '  (人类落子)' : row.thinkingMs === null ? '' : `  (${formatElapsed(row.thinkingMs)})`;
    const grade = grades?.[row.step - 1];
    const rate = rates[row.step];
    const odds = rate?.ready ? '  [' + rate.label + (rate.split
      ? ' · 和棋平分 · 先手 ' + rate.p0.toFixed(1) + '% · 后手 '
      : ' · 先胜 ' + rate.p0.toFixed(1) + '% · 和 ' + rate.draws.toFixed(1) + '% · 后胜 ') + rate.p1.toFixed(1) + '%]'
      : rate?.proofOnly ? '  [' + rate.label + ']' : '';
    const proof = rate?.proof ? '  [' + rate.proof + ']' : '';
    lines.push(`${row.step}. ${playerName(row.player)} ${row.text}${time}` + (grade ? '  [' + grade + ']' : '') + odds + proof);
  }
  const end = branchEndPosition(rule, archive, snap.grid);
  const outcome = outcomeAt(rule, archive, snap.grid, end, branchLength(archive));
  if (outcome !== null) {
    const cause = rule.view(end, snap.grid, []).endReason;
    if (cause) lines.push(`# 结算　${cause}，立即结算`);
    const info = rule.info?.(end, snap.grid, outcome);
    const reason = info?.decision ? `（${info.decision}）` : '';
    lines.push(
      outcome.kind === 'win'
        ? `# 结果　${playerName(outcome.winner)}胜${reason}`
        : outcome.kind === 'draw'
          ? '# 结果　和棋'
          : `# 结果　中止（${outcome.reason}）`,
    );
  }
  return `${lines.join('\n')}\n`;
}
