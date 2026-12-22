<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Player, Seat } from '@uttt/core';
  import { HOST } from '../../lan/protocol';
  import { game } from './game.svelte';
  import { params } from './params.svelte';
  import { playerName } from './settings/format';
  import Icon from './Icon.svelte';
  import Mark from './Mark.svelte';

  let { player, seat, current = false, lobby = false, children }: {
    player: Player; seat: Seat; current?: boolean; lobby?: boolean; children?: Snippet;
  } = $props();
  const info = $props.id();
  const room = game.room;
  const live = $derived(game.shared && (lobby || !game.reviewing));
  const holder = $derived(live && seat.kind === 'human' ? room.occupant(player) : undefined);
  const empty = $derived(live && seat.kind === 'human' && !holder);
  const label = $derived(holder?.name ?? game.seatLabel(player, seat.kind === 'ai' ? seat.aiId : 'human'));
  const settings = $derived(playerName(player) + '座位设置');
  const reading = $derived(room.guest || (!lobby && !game.seatsEditable));
  const title = $derived((reading ? '查看' : '调整') + settings);

  function open() {
    if (!lobby) return params.togglePanel(player);
    room.panel = false;
    if (game.reviewing) game.goLive();
    params.closePanel();
    params.togglePanel(player);
  }
</script>

<div class={['seat', { player: !lobby, current }]} style:--ink="var(--ink-{player})">
  <button class={['name', { open: empty }]}
    disabled={empty && room.sitDisabled}
    aria-label={empty ? `入座 ${player === 0 ? 'X' : 'O'}` : settings} aria-describedby={info}
    title={empty ? room.sitLabel : label + ' · ' + title} onclick={empty ? () => room.sit(player) : open}>
    <span class="info" id={info}>
      <span class="identity">
        <span class="stone"><Mark {player}/></span>
        {#if empty}
          空位 · {room.needsApproval ? '申请' : room.sitLabel}
        {:else}
          <span class="truncate">{label}</span>
          {#if holder?.id === room.id}<small>我</small>
          {:else if holder?.away}<small class="away">重连中</small>
          {:else if holder?.id === HOST && holder.name !== '房主'}<small>房主</small>{/if}
        {/if}
      </span>
      {@render children?.()}
    </span>
    {#if !empty}<span class="gear"><Icon name={reading ? 'eye' : 'adjust'} size={16}/></span>{/if}
  </button>
  {#if empty}
    <button class="gear" aria-label={settings} {title} onclick={open}><Icon name={reading ? 'eye' : 'adjust'} size={16}/></button>
  {/if}
</div>

<style>
  .seat, .name { display: grid; align-items: center; min-width: 0; }
  .seat { grid-template-columns: minmax(0, 1fr) 32px; }
  .player { grid-column: 1 / -1; grid-template-columns: subgrid; }
  button { border: 0; background: transparent; padding: 0; height: 32px; }
  .name { grid-template-columns: subgrid; grid-column: 1 / -1; color: var(--fg-2); text-align: center; }
  .name.open { grid-column-end: -2; }
  .info { display: contents; }
  .identity {
    display: flex; gap: 6px; min-width: 0; max-width: var(--name-width, none); align-items: center; text-align: left;
    color: var(--fg); font-weight: 550; white-space: nowrap;
  }
  .identity, .gear { transition: color var(--dur); }
  .stone { display: flex; width: 1.6em; height: 1.6em; flex: none; border-radius: var(--r-sm); transition: background-color var(--dur); }
  .current .stone { background: color-mix(in srgb, var(--ink) 9%, transparent); }
  small, .open .identity { color: var(--accent-strong); }
  small { font-size: 12px; }
  .away { color: var(--warn); }
  .gear { display: grid; place-items: center; justify-self: end; width: 30px; color: var(--fg-3); }
  button:hover:not(:disabled) { background: var(--accent-soft); color: var(--accent-strong); }
  button:hover .gear, button:hover .identity { color: inherit; }
  @media (max-width: 380px) {
    .identity { gap: 4px; font-size: 13px; }
  }
</style>
