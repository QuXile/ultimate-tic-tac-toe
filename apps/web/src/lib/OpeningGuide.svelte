<script lang="ts">
  import { routingName } from '@uttt/core';
  import { game } from './game.svelte';
  import RouteMap from './RouteMap.svelte';

  const grid = $derived(game.projection.grid);
  const legal = $derived(game.projection.legal);
  const example = $derived(legal.length < grid.cells * grid.boards ? legal[0]?.cell : undefined);
  const target = $derived(Number(game.config.settings['target']) || Math.floor(grid.boards / 2) + 1);
  const objective = $derived(
    game.config.ruleId === 'scoring-uttt' ? `每连成 ${grid.k} 子得 1 分。${game.config.settings['crossLines'] ? '跨宫连线也计分。' : ''}对局结束时积分高者胜。` :
    game.config.ruleId === 'conquest-uttt' ? `在宫内先连成 ${grid.k} 子即可赢下该宫。抢到 ${target} 宫即胜。` :
    `在宫内先连成 ${grid.k} 子即可赢下该宫。将赢下的 ${grid.k} 个宫连成一线即胜。`
  );
  const ownership = $derived(game.config.ruleId !== 'scoring-uttt' && game.config.settings['lockWhen'] !== 'line'
    ? '只要宫未封锁，双方仍可在空格落子，宫的归属不变。' : '');
  const routing = $derived(game.config.settings['routing']);
  const ending = $derived.by(() => {
    const settings = game.config.settings;
    if (settings['race']) return '无人达成目标时比宫数。宫数相同则先达到该数量者胜，双方都为零则和棋。';
    if (game.config.ruleId === 'conquest-uttt') return '无人达成目标时比宫数，宫数相同则和棋。';
    switch (settings['tieBreak']) {
      case 'moves': return '同分时用子少的一方胜，用子数也相同则和棋。';
      case 'first': return '同分时先手胜。';
      case 'second': return '同分时后手胜。';
      case 'none': return '同分则和棋。';
      default: return '双方都未连成一线则和棋。';
    }
  });
</script>

<div class="guide">
  <div>
    <h3>{routing && routing !== 'same' ? routingName(routing) : '落在哪一格，对方就去哪一宫'}</h3>
    <p>点击左图中的格子，虚线框会标出对方的目标宫。{game.config.settings['lockRoute'] === 'end' ? '目标宫封锁或填满时，立即结算。' : '目标宫封锁或填满时，对方可自由选宫。'}</p>
  </div>
  {#key game.config.settings}
    <RouteMap {grid} {routing} {example}/>
  {/key}
  <div class="goal">
    <h3>如何获胜</h3>
    <p>{objective}{ownership}{ending}</p>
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
