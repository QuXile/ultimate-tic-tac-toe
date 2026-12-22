<script lang="ts">
  import type { SeatTarget } from './params.svelte';
  import { game } from './game.svelte';
  import { playerName } from './settings/format';

  let { target }: { target: SeatTarget } = $props();
  const seat = $derived(game.seatFor(target));
  const active = $derived(seat.kind === 'ai' ? seat.aiId : 'human');
  const access = $derived(game.seatAccess(target));
</script>

<div class="choice segments" role="group" aria-label={target === 'hint' ? '建议算法' : playerName(target) + '由谁落子'}>
  {#if target !== 'hint'}
    <button disabled={access.disabled} aria-pressed={active === 'human'}
      onclick={() => active !== 'human' && game.chooseSeat(target, 'human')}>人类</button>
  {/if}
  {#each game.rule.ais as ai (ai.id)}
    <button disabled={access.disabled} aria-pressed={ai.id === active} title={ai.description}
      onclick={() => active !== ai.id && game.chooseSeat(target, ai.id)}>{game.seatLabel(target, ai.id)}</button>
  {/each}
</div>

<style>
  .choice { min-width: 0; container-type: inline-size; }
  .choice button { flex: 1 0 auto; }
  @container (max-width: 328px) { .choice button { font-size: 12px; padding-inline: 2px; } }
</style>
