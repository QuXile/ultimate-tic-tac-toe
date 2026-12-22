<script lang="ts">
  import { EVALUATIONS } from '@uttt/core';
  import { game } from './game.svelte';
  import { params } from './params.svelte';
  import { prefs } from './prefs.svelte';
  import { playerName } from './settings/format';
  import Mark from './Mark.svelte';
  import Icon from './Icon.svelte';

  let { summary = false }: { summary?: boolean } = $props();
  const slot = $derived(typeof params.panel === 'number' ? params.panel : params.panel === 'hint' ? 2 : 3);
  const enabled = $derived(Object.values(EVALUATIONS).filter(p => prefs.appSettings[p.selector.key] !== 'off').length);
</script>

<div class={['sides', summary ? 'summary' : 'segments']} role="group" aria-label="设置对象"
  style:--slot={slot} style:--count={game.room.ratesAllowed ? 4 : 3}>
  {#each game.seats as row (row.player)}
    {const label = $derived(row.seat.kind === 'human' && game.shared && !game.reviewing
      ? game.room.occupant(row.player)?.name ?? '空位'
      : game.seatLabel(row.player, row.seat.kind === 'ai' ? row.seat.aiId : 'human'))}
    {const reading = $derived(!game.seatAccess(row.player).editable)}
    <button class="player" aria-pressed={params.panel === row.player} aria-label={playerName(row.player) + '设置'} title={reading ? label + ' · 设置只读' : label}
      onclick={() => params.editAi(row.player)}>
      <span><Mark player={row.player}/></span><b>{playerName(row.player)}</b>
      {#if summary}
        <small class="truncate">{#if reading}<Icon name="lock" size={12}/>{/if}{label}</small>
        <Icon name="chevronRight" size={14}/>
      {/if}
    </button>
  {/each}
  <button class="hint" aria-pressed={params.panel === 'hint'} aria-label="建议设置" title="落子建议" onclick={() => params.editAi('hint')}>
    <span><Icon name="hint" size={17}/></span><b>{summary ? '落子建议' : '建议'}</b>
    {#if summary}<small class="truncate">{game.seatLabel('hint', game.hintSeat.aiId)}</small><Icon name="chevronRight" size={14}/>{/if}
  </button>
  {#if game.room.ratesAllowed}
    <button aria-pressed={params.evaluation !== null} aria-label="评估设置" title="局面胜率、公平性与首步热力图"
      onclick={() => params.editAi(params.lastEvaluation)}>
      <span><Icon name="chart" size={17}/></span><b>评估</b>
      {#if summary}<small>{enabled ? `已开启 ${enabled} 项` : '已关闭'}</small><Icon name="chevronRight" size={14}/>{/if}
    </button>
  {/if}
</div>

<style>
  .sides { flex: 1; min-width: 0; container-type: inline-size; }
  .summary { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  button { min-width: 0; }
  b { font-weight: 600; }
  span { display: grid; place-items: center; flex: none; width: 19px; height: 19px; color: var(--accent); }
  .summary button {
    display: flex; align-items: center; text-align: left; gap: 6px; min-height: 44px;
    color: var(--fg-3); padding: 6px 9px; font-size: var(--fs-sm); border-color: var(--line-strong);
  }
  .summary .hint:last-child { grid-column: 1/-1; }
  .segments button { gap: 3px; padding-inline: 1px; }
  .summary b { color: var(--fg); }
  .summary button > :global(svg) { transition: transform var(--reveal) var(--settle); }
  @media (hover: hover) {
    .summary button:hover { color: var(--accent-strong); background: var(--accent-soft); border-color: var(--accent); }
    .summary button:hover > :global(svg) { transform: translateX(2px); }
  }
  small { min-width: 0; margin-left: auto; font-size: var(--fs-xs); color: var(--fg-2); }
  small :global(svg) { vertical-align: -1px; margin-right: 3px; }
  @container (max-width: 356px) {
    .summary button { padding-inline: 5px; gap: 4px; }
    .segments button { font-size: 12px; gap: 2px; padding: 0; }
    span { width: 16px; height: 16px; }
  }
  @container (max-width: 380px) {
    .segments .player b, .segments button:not(.player) span { display: none; }
    .summary button { display: grid; grid-template-columns: 18px minmax(0,1fr) 14px; gap: 2px 6px; }
    .summary button > :global(svg) { grid-area: 1/3/3; }
    small { grid-column: 2; margin: 0; }
  }
</style>
