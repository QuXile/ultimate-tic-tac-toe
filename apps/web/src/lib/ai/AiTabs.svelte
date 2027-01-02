<script lang="ts">
  import { game } from '../game.svelte';
  import { playerName } from '../settings/format';
  import Mark from '../Mark.svelte';
  import Icon from '../Icon.svelte';
  import SideDetail from '../SideDetail.svelte';
  import SeatSettings from './SeatSettings.svelte';

  const reading = $derived(!game.seatAccess.editable);
</script>

<div class="sides" role="group" aria-label="棋手">
  {#each game.seats as { player, seat } (player)}
    {const title = $derived(playerName(player) + '设置')}
    {const label = $derived(seat.kind === 'ai'
      ? game.seatLabel(player, seat.aiId)
      : game.shared && !game.reviewing ? game.room.occupant(player)?.name ?? '空位' : '人类')}
    <SideDetail name={player === 0 ? 'seat0' : 'seat1'} {title} icon="person" width={440} scroll={false} placement="workspace">
      {#snippet trigger(props)}
        <button {...props} aria-label={title} title={reading ? label + ' · 设置只读' : label}>
          <span><Mark {player}/></span><b>{playerName(player)}</b>
          <small class="truncate">{#if reading}<Icon name="lock" size={12}/>{/if}{label}</small>
          <Icon name="chevronLeft" size={15}/>
        </button>
      {/snippet}
      <SeatSettings target={player}/>
    </SideDetail>
  {/each}
</div>

<style>
  .sides { display: grid; grid-template-columns: minmax(0, 1fr); gap: 3px; }
  button {
    display: grid; grid-template-columns: 19px max-content minmax(0, 1fr) 15px; align-items: center;
    min-width: 0; text-align: left; gap: 8px; min-height: var(--control-h); margin-inline-start: -5px; padding: 4px 0 4px 5px;
    color: var(--fg-3); font-size: var(--fs-md); border: 0; background: none;
  }
  span { display: grid; place-items: center; width: 19px; height: 19px; }
  b { color: var(--fg); font-weight: 500; white-space: nowrap; }
  small { min-width: 0; text-align: right; font-size: var(--fs-sm); color: var(--fg-2); }
  small :global(svg) { vertical-align: -1px; margin-right: 3px; }
  button[aria-expanded=true] :is(b, small) { color: var(--accent-strong); }
</style>
