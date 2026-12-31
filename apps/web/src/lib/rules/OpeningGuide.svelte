<script lang="ts">
  import { describeSetting, routingName, victoryLabels, scoring, METRICS, FALLBACK } from '@uttt/core';
  import { game } from '../game.svelte';
  import Mark from '../Mark.svelte';
  import RouteMap from './RouteMap.svelte';

  const grid = $derived(game.projection.grid);
  const legal = $derived(game.projection.legal);
  const example = $derived(legal.length < grid.cells * grid.boards ? legal[0]?.cell : undefined);
  const settings = $derived(game.config.settings);
  const goals = $derived(game.goals);
  const wins = $derived(victoryLabels(goals));
  const formula = $derived(scoring(goals).formula);
  const routing = $derived(settings['routing']);
  function note(key: string) {
    const def = game.rule.settings().find(d => d.key === key);
    return def && def.visibleWhen?.(settings) !== false ? describeSetting(def, settings) : '';
  }
</script>

<div class="guide">
  <div>
    <h3>{routing && routing !== 'same' ? routingName(routing) : '落在哪一格，对方就去哪一宫'}</h3>
    <p>点击左图中的格子，虚线框会标出对方的目标宫。{note('unavailable')}</p>
  </div>
  {#key game.config.settings}
    <RouteMap {grid} {routing} {example}/>
  {/key}
  <div class="goal">
    <h3>如何获胜</h3>
    <p>宫内连成 {grid.k} 子算一条线。{note('ownership')}</p>
    {#if goals.crossK}<p>宫间连线需要连成 {goals.crossK} 子，且跨过至少一道宫界。</p>{/if}
    {#if !goals.winMacro && (goals.macroWeight || goals.ranking.includes('macro'))}
      <p>全盘连宫要求同一方的 {goals.macroK} 个宫连成一线。</p>
    {/if}
    {#if formula}<p>{formula}。</p>{/if}
    <p>{wins.length ? wins.join('或') + '即胜。' : ''}{goals.limit ? '下满 ' + goals.limit + ' 手结算。' : ''}{goals.allOwned ? '所有宫均有归属时结算。' : ''}
      {goals.ranking.length ? '终局依次比' + goals.ranking.map(key => METRICS[key]).join('、') + '。' : ''}未分胜负则{FALLBACK[goals.fallback]}。</p>
    {#if settings['banX'] === settings['banO']}
      <p>{note('banX')}</p>
    {:else}
      <p><Mark player={0} inline/> {note('banX')}</p>
      <p><Mark player={1} inline/> {note('banO')}</p>
    {/if}
  </div>
</div>

<style>
  .guide {
    margin-left: var(--panel-x); width: calc(100cqi - var(--panel-x) * 2); padding-bottom: var(--panel-y);
    display: grid; align-content: start; gap: clamp(14px, 2vh, 24px);
  }
  h3 { margin: 0; font-size: var(--fs-md); font-weight: 600; }
  p { color: var(--fg-2); margin: 6px 0 0; line-height: 1.7; }
  .goal { padding-top: 16px; border-top: 1px solid var(--line); }
  @media (max-height: 810px), (max-width: 1100px) {
    .guide { gap: 12px; }
    .goal { padding-top: 12px; }
    p { margin-top: 4px; }
  }
</style>
