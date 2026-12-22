<script lang="ts">
  import type { Player } from '@uttt/core';
  import { MARK_HOLLOW_STROKE, MARK_O_HOLLOW_RS, MARK_O_R, MARK_STROKE, MARK_X, MARK_X_HOLLOW } from './markGeometry';

  let { player, hollow = false }: { player: Player; hollow?: boolean } = $props();

  const strokeWidth = $derived(hollow ? MARK_HOLLOW_STROKE : MARK_STROKE);
</script>

<svg
  class={[`mark mark-${player}`, { hollow }]}
  viewBox="0 0 24 24"
  preserveAspectRatio="xMidYMid meet"
  aria-hidden="true"
  focusable="false"
>
  {#if player === 0}
    {#if hollow}
      <path d={MARK_X_HOLLOW} stroke-width={strokeWidth} />
    {:else}
      <path d={MARK_X} stroke-width={strokeWidth} />
    {/if}
  {:else}
    {#if hollow}
      {#each MARK_O_HOLLOW_RS as r (r)}
        <circle cx="12" cy="12" {r} stroke-width={strokeWidth} />
      {/each}
    {:else}
      <circle cx="12" cy="12" r={MARK_O_R} stroke-width={strokeWidth} />
    {/if}
  {/if}
</svg>

<style>
  .mark {
    display: block;
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
  }

  .mark path,
  .mark circle {
    fill: none;
    stroke: currentColor;
    stroke-linecap: round;
  }

  .mark.hollow path,
  .mark.hollow circle {
    stroke-linecap: butt;
    stroke-linejoin: round;
  }

  .mark-0 {
    color: var(--mark-0);
  }

  .mark-1 {
    color: var(--mark-1);
  }
</style>
