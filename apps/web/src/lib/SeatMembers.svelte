<script lang="ts">
  import type { Player, Seat } from '@uttt/core';
  import { HOST } from '../../lan/protocol';
  import { game } from './game.svelte';
  import Icon from './Icon.svelte';
  import SeatMove from './SeatMove.svelte';

  let { player, seat }: { player: Player; seat: Seat } = $props();
  const room = game.room;
  const holder = $derived(room.occupant(player));
  const self = $derived(room.mine === player);
  const visitors = $derived(room.watchers.filter(person => person.id !== room.id && !person.away));
  const label = $derived(seat.kind === 'ai' ? game.seatLabel(player, seat.aiId) : holder?.name ?? '空位');
  let selected = $state(0);
  const recipient = $derived(visitors.find(person => person.id === selected));
</script>

{#if seat.kind === 'human' || room.spectator || (room.host && visitors.length)}
  <section class="block">
    <div class="row">
      <h3 class="block-title"><Icon name="seats" size={18}/><span class="truncate" title={label}>{label}</span></h3>
      {#if self}<small>我</small>
      {:else if holder?.away}<small>重连中</small>
      {:else if holder?.id === HOST && holder.name !== '房主'}<small>房主</small>
      {:else if seat.kind === 'ai'}<small>AI 执子</small>{/if}
      <div class="actions">
        <SeatMove {player}/>
        {#if holder && !self && room.host}
          <button disabled={room.locked} onclick={() => room.stand(player)}>腾空座位</button>
        {/if}
      </div>
    </div>
    {#if seat.kind === 'ai' && room.spectator && room.guest}
      <p>房主同意后，你将接替 AI，对局暂停。</p>
    {/if}
    {#if (room.host || self) && visitors.length}
      <div class="row">
        <select aria-label="选择观战成员" value={recipient?.id ?? 0}
          onchange={event => selected = Number(event.currentTarget.value)} disabled={room.locked || room.inviting}>
          <option value={0} disabled>选择观战成员</option>
          {#each visitors as person (person.id)}
            <option value={person.id}>{person.name}</option>
          {/each}
        </select>
        <button disabled={room.locked || room.inviting || !recipient || holder?.away}
          onclick={() => recipient && room.sit(player, recipient.id)}>
          <Icon name="seats" size={16}/>{room.inviting ? '等待答复' : self ? '让座' : '邀请入座'}
        </button>
      </div>
      <p>{seat.kind === 'ai' ? '对方同意后接替 AI，对局暂停。' :
        holder && !self ? '受邀者和在座棋手都同意后换人。' :
        !room.host && room.view?.options.approveSeats ? '对方和房主同意后换人。' : '对方同意后入座。'}</p>
    {/if}
  </section>
{/if}

<style>
  .row, .actions, button { display: flex; align-items: center; gap: 7px; min-width: 0; }
  .actions { margin-left: auto; flex: none; }
  h3 { min-width: 0; }
  button, select { font-size: 13px; padding: 6px 10px; height: var(--control-h); }
  button { flex: none; white-space: nowrap; gap: 5px; }
  select { min-width: 0; flex: 1; text-overflow: ellipsis; }
  p, small { font-size: 12px; color: var(--fg-3); margin: 0; }
  small { white-space: nowrap; }
  @media (max-width: 380px) { button { padding-inline: 6px; } }
</style>
