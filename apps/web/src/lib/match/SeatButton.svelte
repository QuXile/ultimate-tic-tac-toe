<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import type { Player, Seat } from '@uttt/core';
  import SeatBadge from './SeatBadge.svelte';
  import { game } from '../game.svelte';
  import { params } from '../params.svelte';
  import { playerName } from '../settings/format';
  import Icon from '../Icon.svelte';
  import Mark from '../Mark.svelte';

  let { player, seat, current = false, lobby = false, preview, children }: {
    player: Player; seat: Seat; current?: boolean; lobby?: boolean; preview?: HTMLButtonAttributes; children?: Snippet;
  } = $props();
  const info = $props.id();
  const room = game.room;
  const live = $derived(game.shared && (lobby || !game.reviewing));
  const holder = $derived(live && seat.kind === 'human' ? room.occupant(player) : undefined);
  const empty = $derived(live && seat.kind === 'human' && !holder);
  const label = $derived(holder?.name ?? game.seatLabel(player, seat));
  const settings = $derived(playerName(player) + '座位设置');
  const detail = $derived(playerName(player) + '详情');
  const reading = $derived(room.guest || (!lobby && !game.seatsEditable));
  const title = $derived((reading ? '查看' : '调整') + settings);

  function open() {
    if (!lobby) return params.editAi(player);
    room.panel = false;
    if (game.reviewing) game.goLive();
    params.closePanel();
    params.editAi(player);
  }
</script>

<div class={['seat', { player: !lobby, current, review: !lobby && game.reviewing }]} style:--ink="var(--ink-{player})">
  <button {...preview} class={['name', { open: empty, separate: empty || !lobby }]}
    disabled={empty && room.sitDisabled}
    aria-label={empty ? `入座 ${player === 0 ? 'X' : 'O'}` : lobby ? settings : detail} aria-describedby={info}
    title={empty ? room.sitLabel : lobby ? label + ' · ' + title : undefined}
    onclick={empty ? () => room.sit(player) : lobby ? open : preview?.onclick}>
    <span class="info" id={info}>
      <span class="identity">
        <span class="stone"><Mark {player}/></span>
        {#if empty}
          空位 · {room.needsApproval ? '申请' : room.sitLabel}
        {:else}
          <span class="truncate">{label}</span>
          <SeatBadge {seat} {holder}/>
        {/if}
      </span>
      {@render children?.()}
    </span>
    {#if lobby && !empty}<span class="gear"><Icon name={reading ? 'eye' : 'adjust'} size={16}/></span>{/if}
  </button>
  {#if empty || !lobby}
    <button class="gear" aria-label={settings} {title} onclick={open}><Icon name={reading ? 'eye' : 'adjust'} size={16}/></button>
  {/if}
</div>

<style>
  .seat, .name { display: grid; align-items: center; min-width: 0; }
  .seat { grid-template-columns: minmax(0, 1fr) 32px; }
  .player { grid-column: 1 / -1; grid-template-columns: subgrid; }
  button { border: 0; background: transparent; padding: 0; height: 32px; }
  .name { grid-template-columns: subgrid; grid-column: 1 / -1; color: var(--fg-2); text-align: center; }
  .name.separate { grid-column-end: -2; }
  .info { display: contents; }
  .identity {
    display: flex; gap: 6px; min-width: 0; align-items: center; text-align: left;
    color: var(--fg); font-weight: 550; white-space: nowrap;
  }
  .identity, .gear { transition: color var(--dur), background-color var(--dur); }
  .stone {
    display: flex; width: 1.6em; height: 1.6em; flex: none; border-radius: var(--r-sm);
    transition: background-color var(--dur), scale var(--reveal) var(--settle);
  }
  .current .stone { background: color-mix(in srgb, var(--ink) 9%, transparent); scale: 1.08; }
  .review .stone { transition: none; }
  .open .identity { color: var(--accent-strong); }
  .gear { display: grid; place-items: center; justify-self: end; width: 30px; color: var(--fg-3); }
  @media (hover: hover) {
    button:hover:not(:disabled) { background: var(--accent-soft); color: var(--accent-strong); }
    button:hover .gear, button:hover .identity { color: inherit; }
  }
  @media (max-width: 380px) {
    .identity { gap: 4px; font-size: var(--fs-sm); }
  }
</style>
