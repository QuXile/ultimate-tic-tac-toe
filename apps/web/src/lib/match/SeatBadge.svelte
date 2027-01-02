<script lang="ts">
  import { resolveAiSettings, seatIssue, type Seat } from '@uttt/core';
  import { HOST, type Member } from '../../../lan/protocol';
  import { modelEntry } from '../../../models/catalog';
  import { game } from '../game.svelte';
  import { prefs } from '../prefs.svelte';
  import { activeSettings, aiPresets, currentPreset } from '../settings/presets';

  let { seat, holder, detail = false }: { seat?: Seat; holder?: Member; detail?: boolean } = $props();

  const preset = $derived.by(() => {
    if (seat?.kind !== 'ai' || seat.aiId === 'random' || seatIssue(seat, game.seatModels)) return;
    const factory = game.rule.ais.find(item => item.id === seat.aiId)!;
    const valueOnly = seat.aiId === 'gnn' && modelEntry(game.seatModels, seat.settings['model'])?.heads === 'value';
    const defs = factory.settings();
    const levels = aiPresets(defs, resolveAiSettings(factory), game.seatModels.profile, valueOnly);
    const custom = game.room.guest ? [] : prefs.presets['ai:' + factory.id] ?? [];
    return currentPreset([...levels, ...custom], activeSettings(defs, seat.settings))?.name ?? '自定义';
  });
</script>

{#if preset}
  <span class={{ preset: true, detail }}>{preset}</span>
{:else if holder}
  {const host = $derived(holder.id === HOST && holder.name !== '房主')}
  {const me = $derived(holder.id === game.room.id)}
  {#if host && (!seat || (!me && !holder.away))}<span>房主</span>{/if}
  {#if me}<span>我</span>
  {:else if holder.away}<span class="away">重连中</span>
  {:else if detail && !host}<span>在线</span>{/if}
{/if}

<style>
  span {
    display: block; flex: none; padding: 0 7px; border-radius: 999px;
    background: var(--accent-soft); color: var(--accent-strong);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, currentColor 12%, transparent);
    font-size: var(--fs-xs); line-height: 20px; font-weight: 550; white-space: nowrap;
  }
  .preset:not(.detail) { max-width: min(46%, max(4.2em, 100% - 7.5em)); overflow: hidden; text-overflow: ellipsis; }
  .away { background: var(--warn-soft); color: var(--warn); }
  @media (max-width: 380px) {
    span { padding-inline: 6px; font-size: var(--fs-dense); line-height: 18px; }
  }
</style>
