<script lang="ts">
  import { resolveStrategy, resolveModel, type Settings } from '@uttt/core';
  import { ruleOverview } from './ruleOverview';
  import { modelsFor } from '../../../models/catalog';
  import { game } from '../game.svelte';
  import Mark from '../Mark.svelte';
  import OpeningMini from './OpeningMini.svelte';

  let { settings }: { settings: Settings } = $props();
  const info = $derived(ruleOverview(settings));
  const models = $derived(modelsFor(settings, game.shared ? undefined : game.catalog));
  const current = $derived(models.available.filter(m => !m.archived));
</script>

<div class="opening">
  <OpeningMini grid={info.grid} masks={info.masks} size={60}/>
  <div>
    <strong>{info.size} · {info.opening}</strong>
    <span>{info.lines}</span>
    <span>{info.routing}{info.state.unavailable === 'end' ? '' : ' · 目标宫不可用时自由选宫'}</span>
  </div>
</div>
<dl aria-label="落子与归属">
  <dt>归属判定</dt><dd>{info.ownership}</dd>
  <dt>禁落条件</dt>
  <dd>
    {#if info.state.ban[0] === info.state.ban[1]}{info.ban[0]}
    {:else}
      <span class="ban"><Mark inline player={0}/> {info.ban[0]}</span>
      <span class="ban"><Mark inline player={1}/> {info.ban[1]}</span>
    {/if}
  </dd>
  {#if String(settings['routing']).includes(':')}
    <dt>各格指向</dt><dd>{info.state.routes.map(n => n + 1).join(' · ')}</dd>
  {/if}
</dl>
<h4>计分与胜负</h4>
<dl>
  <dt>即时获胜</dt><dd>{info.victory}</dd>
  <dt>计分方式</dt><dd>{info.scoring}</dd>
  <dt>结算时机</dt><dd>{info.finish}</dd>
  <dt>终局比较</dt><dd>{info.order}</dd>
</dl>
<h4>AI 自动匹配</h4>
<dl>
  <dt>MCTS</dt><dd>{resolveStrategy(models.profile, 'mcts')?.name ?? '需手动选择'}</dd>
  <dt>Minimax</dt><dd>{resolveStrategy(models.profile, 'minimax')?.name ?? '需手动选择'}</dd>
  <dt>神经网络</dt><dd>{resolveModel(models)?.name ?? '暂无匹配模型'}</dd>
  {#if current.length}
    <dt>{game.shared ? '随附模型' : '本机模型'}</dt><dd>{current.length} 个常用 · {current.filter(m => m.verified).length} 个已验证</dd>
  {/if}
</dl>

<style>
  .opening {
    margin-top: 10px; display: flex; align-items: center; gap: 12px; border-radius: var(--r-md);
    padding: 10px; background: var(--surface-2); font-size: 13px; color: var(--fg-2);
  }
  .opening :global(svg) { flex: none; }
  .opening div { display: grid; gap: 4px; min-width: 0; overflow-wrap: anywhere; }
  h4 { margin: 10px 0 0; font-size: var(--fs-sm); font-weight: 650; padding-top: 10px; border-top: 1px solid var(--line); }
  .opening + dl, h4 + dl { margin: 7px 0 0; gap: 4px 12px; grid-template-columns: 5em minmax(0, 1fr); }
  strong { font-weight: 600; color: var(--fg); }
  .ban { white-space: nowrap; margin-right: 10px; }
  @container (max-width: 340px) {
    .opening { gap: 10px; padding: 10px; font-size: 12px; }
    .opening :global(svg) { width: 48px; height: 48px; }
    .opening + dl, h4 + dl { font-size: 12px; gap: 4px 8px; }
  }
</style>
