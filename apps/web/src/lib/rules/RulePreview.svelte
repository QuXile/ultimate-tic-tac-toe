<script lang="ts">
  import {
    FALLBACK, METRICS, OWNERSHIP, resolveStrategy, resolveModel, gameRule, openingLabel, openingMasks, routingName,
    scoring, victoryLabels, type Settings,
  } from '@uttt/core';
  import { modelsFor, seatIssue } from '../../../models/catalog';
  import { game } from '../game.svelte';
  import Mark from '../Mark.svelte';
  import OpeningMini from './OpeningMini.svelte';

  let { settings }: { settings: Settings } = $props();
  const state = $derived(gameRule.create(settings));
  const grid = $derived(state.grid);
  const goals = $derived(state.goals);
  const masks = $derived(openingMasks(grid, settings));
  const lines = $derived([
    '宫内连 ' + grid.k + ' 子',
    goals.crossK && '跨宫连 ' + goals.crossK + ' 子',
    (goals.winMacro || goals.macroWeight || goals.ranking.includes('macro')) && '大盘连 ' + goals.macroK + ' 宫',
  ].filter(Boolean).join(' · '));
  const finish = $derived([
    '无处可下', state.unavailable === 'end' && '目标宫不可用',
    goals.limit && '满 ' + goals.limit + ' 手', goals.allOwned && '所有宫均有归属',
  ].filter(Boolean).join('、'));
  const order = $derived([...goals.ranking.map(key => METRICS[key]), FALLBACK[goals.fallback]]);
  const models = $derived(modelsFor(settings, game.shared ? undefined : game.catalog));
  const affected = $derived(game.config.seats.flatMap((seat, i) =>
    seatIssue(seat, models) ? [i === 0 ? '先手' : '后手'] : []));
  const bans = gameRule.settings().find(f => f.key === 'banX')!.options!;
  const ban = (side: 0 | 1) => bans.find(o => o.value === state.ban[side])!.label;
</script>

{#if affected.length}
  <p class="issue">{affected.join('和')}的 AI 设置不适用于这套规则。选用后需在座位设置中重新选择。</p>
{/if}
<div class="opening">
  <OpeningMini {grid} {masks} size={60}/>
  <div>
    <strong>{grid.cols} × {grid.rows} · {openingLabel(settings)}</strong>
    <span>{lines}</span>
    <span>{routingName(settings['routing'])} · 目标宫不可用时{state.unavailable === 'end' ? '立即结算' : '自由选宫'}</span>
  </div>
</div>
<dl>
  <dt>即时获胜</dt><dd>{victoryLabels(goals).join(' 或 ') || '仅在终局比较'}</dd>
  <dt>计分方式</dt><dd>{scoring(goals).formula || '不计分'}</dd>
  <dt>结算时机</dt><dd>{finish}</dd>
  <dt>终局比较</dt><dd>{order.join(' → ')}</dd>
  <dt>归属判定</dt><dd>{OWNERSHIP[goals.ownership][0]}</dd>
  <dt>禁落条件</dt>
  <dd>
    {#if state.ban[0] === state.ban[1]}{ban(0)}
    {:else}
      <span class="ban"><Mark inline player={0}/> {ban(0)}</span>
      <span class="ban"><Mark inline player={1}/> {ban(1)}</span>
    {/if}
  </dd>
  {#if String(settings['routing']).includes(':')}
    <dt>各格指向</dt><dd>{state.routes.map(n => n + 1).join(' · ')}</dd>
  {/if}
  <dt>自动匹配</dt><dd>
    MCTS · {resolveStrategy(models.profile, 'mcts')?.name}<br/>
    Minimax · {resolveStrategy(models.profile, 'minimax')?.name ?? '需手动选择'}<br/>
    神经网络 · {resolveModel(models)?.name ?? '暂无匹配模型'}
  </dd>
  <dt>{game.shared ? '随附模型' : '本机模型'}</dt><dd>{models.available.length ? models.available.length + ' 个可选，' + models.available.filter(m => m.verified).length + ' 个已验证' : '无可用模型'}</dd>
</dl>

<style>
  .issue { font-size: 13px; padding: 8px 12px; color: var(--warn); background: var(--warn-soft); border-radius: var(--r-sm); }
  .opening {
    margin-top: 16px; display: flex; align-items: center; gap: 16px; border-radius: var(--r-md);
    padding: 14px; background: var(--surface-2); font-size: 13px; color: var(--fg-2);
  }
  .opening :global(svg) { flex: none; }
  .opening div { display: grid; gap: 4px; }
  strong { font-weight: 600; color: var(--fg); }
  .ban { white-space: nowrap; margin-right: 10px; }
  @media (max-width: 430px) {
    .opening { gap: 10px; padding: 10px; font-size: 12px; }
  }
</style>
