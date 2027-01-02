<script lang="ts">
  import type { Player } from '@uttt/core';
  import { game } from '../game.svelte';
  import Icon from '../Icon.svelte';

  let { player }: { player: Player } = $props();
  const room = game.room;
  const holder = $derived(room.occupant(player));
  const ai = $derived(room.view?.game.archive.config.seats[player].kind === 'ai');
</script>

{#if room.mine === player}
  <button disabled={room.locked} onclick={() => room.stand(player)}>
    <Icon name="eye" size={15}/>去观战
  </button>
{:else if !ai && !holder}
  <button class="accent" disabled={room.sitDisabled} onclick={() => room.sit(player)}>{room.sitLabel}</button>
{:else if room.spectator && !holder?.away && !(ai && room.trial)}
  {#if ai && room.host}
    <button class="accent" disabled={room.locked} onclick={() => room.sit(player)}>亲自接手</button>
  {:else}
    <button aria-label="申请接替 {player === 0 ? 'X' : 'O'}" disabled={room.locked || room.inviting}
      title={ai ? '房主同意后接替 AI' : room.needsApproval ? '在座棋手和房主同意后换人' : '棋手同意后换人'}
      onclick={() => room.sit(player)}>申请接替</button>
  {/if}
{/if}

<style>
  button {
    display: flex; align-items: center; gap: 5px; font-size: var(--fs-sm); white-space: nowrap;
    padding: 6px 10px; height: 32px;
  }
  @media (max-width: 500px) { button { padding-inline: 6px; } }
</style>
